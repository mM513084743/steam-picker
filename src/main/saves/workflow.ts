import fs from 'node:fs';
import { randomUUID } from 'node:crypto';
import { canonical, decodeArchive, encodeArchive, maxBytes, maxZip, sha, type Snapshot } from './archive';
import { type Cloud, type SaveGame } from './manifest';
import { planLocations, resolveKey, type Plan, type Device, safePart } from './paths';
import { type GuardedDirectory, PublicationPending, stageId } from './directory';
import { reconcileCloud } from '../../core/cloud';

export type SaveStorage = Pick<GuardedDirectory, 'root' | 'read' | 'write' | 'remove' | 'collect' | 'assertExactCase'> & {
  record?: (ref: ArchiveRef) => void;
  checkDestinations?: (writes: Map<string,number>) => void;
  retireStages?: (nonce: string, targets: Iterable<string>) => void;
};

export type State = 'running' | 'stopped' | 'unknown';
export type Request = { game: SaveGame; device: Device; confirmedCloud?: Cloud };
export type ArchiveRef = { target?: string; relative: string; sha256: string; kind: Snapshot['kind'] };
export type ExportRow = {
  appid: number;
  cloud: Cloud;
  status: 'saved' | 'skipped' | 'failed';
  reason?: string;
  count?: number;
  bytes?: number;
  archive?: ArchiveRef;
  unsupported?: number;
};

export function cloudStatus(game: SaveGame, confirmed: Cloud = 'unknown'): Cloud {
  return reconcileCloud(game.cloud, confirmed);
}

// A save may travel to a different device. Its automatic undo is valid only
// for the exact destination and directory rules where the write took place.
function recoveryTarget(plan: Plan) {
  const { account, name, platform, osUser, installDir } = plan.device;
  const locations = plan.locations
    .map((l) => JSON.stringify([l.anchor, l.folder, l.pattern, l.windows]))
    .sort();
  return sha(
    Buffer.from(JSON.stringify([account, plan.appid, name, platform, osUser, installDir, locations])),
  );
}

function fingerprint(data: Snapshot) {
  return sha(
    Buffer.from(
      JSON.stringify({
        files: data.files.map((f) => [f.key, sha(f.bytes)]),
        absent: data.absent,
      }),
    ),
  );
}

export class RecoveryRequired extends Error {
  constructor(
    readonly rollback: ArchiveRef,
    cause: unknown,
  ) {
    super('恢复中断，需手动检查回滚备份', { cause });
  }
}

export class SaveWorkflow {
  constructor(
    private storage: SaveStorage,
    private state: (id: number, consecutive?: boolean) => State,
    private remaining = () => {
      const s = fs.statfsSync(storage.root);
      return s.bavail * s.bsize;
    },
  ) {}

  private safe(id: number, bytes = 0, consecutive = false) {
    if (this.state(id,consecutive) !== 'stopped') throw Error('游戏正在运行或状态未知');
    if (bytes > 0 && this.remaining() < bytes) throw Error('剩余空间不足');
  }

  private async publish(plan: Plan, snapshot: Snapshot, check: () => void) {
    const bytes = await encodeArchive(snapshot);
    await decodeArchive(bytes, snapshot, snapshot.kind);
    this.safe(plan.appid, bytes.length);
    check();
    const stamp = new Date().toISOString().replace(/[-:.]/g, '');
    const name = [plan.appid, safePart(plan.device.name), stamp, randomUUID()].join('_');
    const relative = ['archives', plan.device.account, plan.appid, snapshot.kind, name + '.zip'].join('/');
    this.storage.write(relative, bytes);
    const digest = sha(bytes);
    if (sha(this.storage.read(relative, maxZip)!) !== digest) throw Error('归档写入校验失败');
    const ref = {
      relative,
      sha256: digest,
      kind: snapshot.kind,
      ...(snapshot.kind === 'rollback' ? { target: snapshot.target } : {}),
    };
    this.storage.record?.(ref);
    return ref;
  }

  private scan(request: Request, scope: 'all' | 'no-cloud') {
    const { game, device, confirmedCloud } = request;
    const { appid } = game;
    const cloud = cloudStatus(game, confirmedCloud);
    const row: ExportRow = { appid, cloud, status: 'skipped' };
    const skip = (reason: string) => ({ row: { ...row, reason } });
    if (scope === 'no-cloud' && cloud !== 'no') return skip(cloud === 'yes' ? '支持云存档' : '云状态未知');
    if (this.state(appid) !== 'stopped') return skip('游戏正在运行或状态未知');
    const plan = planLocations(game, device);
    if (this.pendingRecovery(plan)) return skip('上次恢复未完成');
    row.unsupported = plan.skipped.length + Number(game.registry);
    if (!plan.locations.length) return skip(game.ambiguous ? 'AppID 存在冲突' : '没有适用的存档路径');
    const { files, total } = this.storage.collect(plan);
    if (!files.length) return skip('未找到存档');
    row.count = files.length;
    row.bytes = total;
    const data: Snapshot = { kind: 'save', account: device.account, appid, files, absent: [] };
    const digest = fingerprint(data);
    const token = sha(Buffer.from(JSON.stringify([scope, cloud, appid, device, plan.locations, digest])));
    return { row, plan, data, digest, token };
  }

  // Do not hold the contents of an entire library in memory, or leak its paths.
  previewBatch(requests: Request[], scope: 'all' | 'no-cloud', display?: (key: string) => string) {
    if (!['all', 'no-cloud'].includes(scope)) throw Error('导出范围无效');
    const rows = requests.map((request) => {
      try {
        const scan = this.scan(request, scope);
        return {
          ...scan.row,
          status: 'data' in scan ? ('ready' as const) : ('skipped' as const),
          token: 'token' in scan ? scan.token : null,
          names: display && 'data' in scan ? scan.data.files.map(f => display(f.key)) : [],
        };
      } catch (error) {
        return {
          appid: request.game.appid,
          cloud: cloudStatus(request.game, request.confirmedCloud),
          status: 'failed' as const,
          reason: error instanceof Error ? error.message : '扫描失败',
          token: null,
          names: [],
          bytes: 0,
          count: 0,
        };
      }
    });
    return {
      rows,
      bytes: rows.reduce((sum, r) => sum + (r.bytes ?? 0), 0),
      ready: rows.filter((r) => r.status === 'ready').length,
      unknownCloud: rows.filter((r) => r.cloud === 'unknown').length,
    };
  }

  async exportBatch(requests: Request[], scope: 'all' | 'no-cloud', expected?: (string | null)[]) {
    // Bind all rows, including later items, to the original request. No
    // save payloads are preloaded. Caller edits cannot redirect a ZIP.
    requests = structuredClone(requests);
    expected = expected?.slice();
    if (!['all', 'no-cloud'].includes(scope) || (expected && expected.length !== requests.length))
      throw Error('导出范围无效');
    const rows: ExportRow[] = [];
    for (const [i, request] of requests.entries()) {
      try {
        const scan = this.scan(request, scope);
        if (!('data' in scan)) {
          rows.push(scan.row);
          continue;
        }
        const { plan, data, digest, token, row } = scan;
        if (expected && expected[i] !== token) throw Error('存档预览已变化，请重新扫描');
        const archive = await this.publish(plan, data, () => {
          if (
            this.pendingRecovery(plan) ||
            fingerprint({ ...data, files: this.storage.collect(plan).files }) !== digest
          )
            throw Error('备份期间存档已变化');
        });
        rows.push({ ...row, status: 'saved', archive });
      } catch (error) {
        rows.push({
          appid: request.game.appid,
          cloud: cloudStatus(request.game, request.confirmedCloud),
          status: 'failed',
          reason: error instanceof Error ? error.message : '备份失败',
        });
      }
    }
    return rows;
  }

  private async inspect(plan: Plan, ref: ArchiveRef) {
    this.safe(plan.appid);
    const { account, name } = plan.device;
    if (
      !['save', 'rollback'].includes(ref.kind) ||
      !ref.relative.startsWith(['archives', account, plan.appid, ref.kind, ''].join('/'))
    )
      throw Error('备份与目标不匹配');
    const bytes = this.storage.read(ref.relative, maxZip);
    if (!bytes || sha(bytes) !== ref.sha256) throw Error('备份缺失或已发生变化');
    const incoming = await decodeArchive(bytes, { account, appid: plan.appid }, ref.kind);
    const target = recoveryTarget(plan);
    if (ref.kind === 'rollback' && (incoming.target !== target || ref.target !== target))
      throw Error('回滚位置已变化，请使用原设备和目录');
    const before: Snapshot = { kind: 'rollback', target, account, appid: plan.appid, files: [], absent: [] };
    const targets = new Map<string, string>();
    // An empty destination has no spelling to check on disk. Validate the
    // complete target tree including implicit folders and overlapping anchors.
    const nodes = new Map<string, { name: string; directory: boolean }>();
    const keys = [...incoming.files.map((f) => f.key), ...incoming.absent];
    let size = 0;
    for (const key of keys) {
      const file = resolveKey(plan, key);
      if (!file.startsWith('devices/' + safePart(name) + '/')) throw Error('目标冲突');
      const segments = file.split('/');
      let prefix = '';
      for (const [i, part] of segments.entries()) {
        prefix = prefix ? prefix + '/' + part : part;
        const id = canonical(prefix),
          directory = i < segments.length - 1;
        const node = nodes.get(id);
        if (node && (!directory || !node.directory || node.name !== prefix))
          throw Error('目标路径大小写、字符规范或文件类型冲突');
        nodes.set(id, { name: prefix, directory });
      }
      this.storage.assertExactCase(file);
      targets.set(key, file);
      const old = this.storage.read(file, maxBytes - size);
      if (old) {
        before.files.push({ key, bytes: old });
        size += old.length;
      } else before.absent.push(key);
    }
    const token = sha(
      Buffer.from(
        JSON.stringify([ref.sha256, target, account, plan.appid, [...targets], fingerprint(before)]),
      ),
    );
    const preview = {
      token,
      overwrite: before.files.filter((f) => !incoming.absent.includes(f.key)).map((f) => f.key),
      create: before.absent.filter((k) => !incoming.absent.includes(k)),
      remove: incoming.absent.filter((k) => !before.absent.includes(k)),
      bytes: incoming.files.reduce((sum, f) => sum + f.bytes.length, 0),
      rollbackBytes: size,
    };
    return { preview, before, incoming, targets };
  }

  private journal(plan: Plan) {
    // Accounts and alternate AppIDs can share a physical save folder.
    // Use one recovery lock per virtual device. Only the original target
    // can see the rollback reference. Other devices remain independent.
    const key = [canonical(safePart(plan.device.name))];
    return 'recovery/' + sha(Buffer.from(JSON.stringify(key))) + '.json';
  }

  // A new workflow can discover interrupted work. This never authorizes a restore.
  pendingRecovery(plan: Plan): (ArchiveRef & { nonce?: string }) | null {
    const data = this.storage.read(this.journal(plan), 4096);
    if (!data) return null;
    const ref = JSON.parse(data.toString());
    if (ref?.target !== recoveryTarget(plan))
      throw Error('这台设备上次恢复未完成，回滚位置已变化，请使用原游戏、原档案和目录');
    const prefix = ['archives', plan.device.account, plan.appid, 'rollback', ''].join('/');
    if (
      ref?.kind !== 'rollback' ||
      (ref.nonce !== undefined && (typeof ref.nonce !== 'string' || !stageId.test(ref.nonce))) ||
      typeof ref.relative !== 'string' ||
      !ref.relative.startsWith(prefix) ||
      !/^[a-f0-9]{64}$/.test(ref.sha256)
    )
      throw Error('回滚记录无效');
    const archive = this.storage.read(ref.relative, maxZip);
    if (!archive || sha(archive) !== ref.sha256) throw Error('回滚备份缺失或已变化');
    return ref;
  }

  async preview(plan: Plan, ref: ArchiveRef) {
    plan = structuredClone(plan);
    ref = { ...ref };
    this.pendingRecovery(plan);
    return (await this.inspect(plan, ref)).preview;
  }

  async restore(plan: Plan, ref: ArchiveRef, confirmation: { confirmed: boolean; token: string }) {
    if (confirmation?.confirmed !== true) throw Error('恢复需要手动确认');
    plan = structuredClone(plan);
    ref = { ...ref };
    confirmation = { ...confirmation };
    const assertRecovery = () => {
      const pending = this.pendingRecovery(plan);
      if (
        pending &&
        (pending.kind !== ref.kind || pending.relative !== ref.relative || pending.sha256 !== ref.sha256)
      )
        throw Error('上次恢复未完成，请先预览回滚备份');
      return pending;
    };
    assertRecovery();
    const { preview, before, incoming, targets } = await this.inspect(plan, ref);
    if (confirmation.token !== preview.token) throw Error('预览已过期，请重新确认');
    const capacity = this.storage.checkDestinations;
    this.safe(plan.appid, capacity ? 0 : preview.bytes + preview.rollbackBytes);
    const rollback = await this.publish(plan, before, () => {});
    const check = await this.preview(plan, ref);
    if (check.token !== preview.token) throw Error('目标已变化，请重新确认');
    if (capacity) {
      // The rollback archive already exists. Account for the current free
      // space on each destination, including folders sharing one volume.
      capacity.call(this.storage,new Map(incoming.files.map(f=>[targets.get(f.key)!,f.bytes.length])));
    }
    this.safe(plan.appid, capacity ? 0 : preview.bytes);
    const original = new Map(before.files.map((f) => [f.key, f.bytes]));
    const written = new Map(incoming.files.map((f) => [f.key, f.bytes]));
    const assertCurrent = (key: string, expected: Buffer | undefined) => {
      const actual = this.storage.read(targets.get(key)!);
      if (expected ? !actual?.equals(expected) : actual !== null) throw Error('写入期间目标已变化');
    };
    // From here to the commit all writes are synchronous. Keep the earliest
    // pending rollback across a failed recovery attempt, including process exit.
    const pending = assertRecovery();
    const journal = this.journal(plan);
    const nonce = pending ? pending.nonce : this.storage.retireStages ? randomUUID() : undefined;
    if (pending && nonce) this.storage.retireStages?.(nonce,targets.values());
    if (!pending) {
      try {
        this.storage.write(journal, Buffer.from(JSON.stringify({...rollback,nonce})));
      } catch (error) {
        if (error instanceof PublicationPending) throw new RecoveryRequired(rollback, error);
        throw error;
      }
    }
    const touched: string[] = [];
    try {
      for (const { key, bytes } of incoming.files) {
        this.safe(plan.appid, capacity ? 0 : bytes.length, true);
        const path = targets.get(key)!;
        assertCurrent(key, original.get(key));
        this.storage.write(path, bytes, original.has(key),nonce);
        touched.push(key);
        if (!this.storage.read(path)?.equals(bytes)) throw Error('恢复校验失败');
      }
      // Only a locally created rollback contains previously absent entries.
      for (const key of incoming.absent) {
        if (!original.has(key)) continue;
        this.safe(plan.appid,0,true);
        assertCurrent(key, original.get(key));
        this.storage.remove(targets.get(key)!);
        touched.push(key);
      }
      this.safe(plan.appid);
    } catch (error) {
      if (error instanceof PublicationPending) throw new RecoveryRequired(pending ?? rollback, error);
      try {
        this.safe(plan.appid);
        for (const key of touched.reverse()) {
          this.safe(plan.appid,0,true);
          const old = original.get(key),
            dest = targets.get(key)!;
          assertCurrent(key, written.get(key));
          if (old) this.storage.write(dest, old, written.has(key),nonce);
          else this.storage.remove(dest);
        }
      } catch (cause) {
        throw new RecoveryRequired(pending ?? rollback, cause);
      }
      if (!pending) this.storage.remove(journal);
      throw error;
    }
    this.storage.remove(journal);
    return { rollback, changed: touched.length };
  }
}
