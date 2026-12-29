import fs from 'node:fs';
import { randomUUID } from 'node:crypto';
import { canonical, decodeArchive, encodeArchive, maxBytes, maxZip, sha, type Snapshot } from './archive';
import { type Cloud, type SaveGame } from './manifest';
import { planLocations, resolveKey, type Plan, type Device, safePart } from './paths';
import { SaveSandbox } from './sandbox';

export type State = 'running' | 'stopped' | 'unknown';
export type Request = { game: SaveGame; device: Device; confirmedCloud?: Cloud };
export type ArchiveRef = { relative: string; sha256: string; kind: Snapshot['kind'] };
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
  if (game.cloud === 'unknown') return confirmed;
  return confirmed === 'unknown' || game.cloud === confirmed ? game.cloud : 'unknown';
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
    private lab: SaveSandbox,
    private state: (id: number) => State,
    private remaining = () => {
      const s = fs.statfsSync(lab.root);
      return s.bavail * s.bsize;
    },
  ) {}

  private safe(id: number, bytes = 0) {
    if (this.state(id) !== 'stopped') throw Error('游戏正在运行或状态未知');
    if (this.remaining() < bytes) throw Error('剩余空间不足');
  }

  private async publish(plan: Plan, snapshot: Snapshot, check: () => void) {
    const bytes = await encodeArchive(snapshot);
    await decodeArchive(bytes, snapshot, snapshot.kind);
    this.safe(plan.appid, bytes.length);
    check();
    const stamp = new Date().toISOString().replace(/[-:.]/g, '');
    const name = [plan.appid, safePart(plan.device.name), stamp, randomUUID()].join('_');
    const relative = ['archives', plan.device.account, plan.appid, snapshot.kind, name + '.zip'].join('/');
    this.lab.write(relative, bytes);
    const digest = sha(bytes);
    if (sha(this.lab.read(relative, maxZip)!) !== digest) throw Error('归档写入校验失败');
    return { relative, sha256: digest, kind: snapshot.kind };
  }

  async exportBatch(requests: Request[], scope: 'all' | 'no-cloud') {
    if (!['all', 'no-cloud'].includes(scope)) throw Error('导出范围无效');
    const rows: ExportRow[] = [];
    for (const { game, device, confirmedCloud } of requests) {
      const appid = game.appid,
        cloud = cloudStatus(game, confirmedCloud);
      const row: ExportRow = { appid, cloud, status: 'skipped' };
      rows.push(row);
      if (scope === 'no-cloud' && cloud !== 'no') {
        row.reason = cloud === 'yes' ? '支持云存档' : '云状态未知';
        continue;
      }
      try {
        if (this.state(appid) !== 'stopped') {
          row.reason = '游戏正在运行或状态未知';
          continue;
        }
        const plan = planLocations(game, device);
        row.unsupported = plan.skipped.length + Number(game.registry);
        if (!plan.locations.length) {
          row.reason = game.ambiguous ? 'AppID 存在冲突' : '没有适用的存档路径';
          continue;
        }
        const { files, total } = this.lab.collect(plan);
        if (!files.length) {
          row.reason = '未找到存档';
          continue;
        }
        const data: Snapshot = { kind: 'save', account: device.account, appid, files, absent: [] };
        const digest = fingerprint(data);
        const archive = await this.publish(plan, data, () => {
          if (fingerprint({ ...data, files: this.lab.collect(plan).files }) !== digest)
            throw Error('备份期间存档已变化');
        });
        Object.assign(row, { archive, count: files.length, bytes: total, status: 'saved' });
      } catch (error) {
        row.status = 'failed';
        row.reason = error instanceof Error ? error.message : '备份失败';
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
    const bytes = this.lab.read(ref.relative, maxZip);
    if (!bytes || sha(bytes) !== ref.sha256) throw Error('备份缺失或已发生变化');
    const incoming = await decodeArchive(bytes, { account, appid: plan.appid }, ref.kind);
    const before: Snapshot = { kind: 'rollback', account, appid: plan.appid, files: [], absent: [] };
    const targets = new Map<string, string>(),
      names = new Set<string>();
    const keys = [...incoming.files.map((f) => f.key), ...incoming.absent];
    let size = 0;
    for (const key of keys) {
      const file = resolveKey(plan, key);
      if (!file.startsWith('devices/' + safePart(name) + '/') || names.has(canonical(file)))
        throw Error('目标冲突');
      this.lab.assertExactCase(file);
      names.add(canonical(file));
      targets.set(key, file);
      const old = this.lab.read(file, maxBytes - size);
      if (old) {
        before.files.push({ key, bytes: old });
        size += old.length;
      } else before.absent.push(key);
    }
    const token = sha(
      Buffer.from(JSON.stringify([ref.sha256, account, plan.appid, [...targets], fingerprint(before)])),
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

  async preview(plan: Plan, ref: ArchiveRef) {
    return (await this.inspect(plan, ref)).preview;
  }

  async restore(plan: Plan, ref: ArchiveRef, confirmation: { confirmed: boolean; token: string }) {
    if (confirmation?.confirmed !== true) throw Error('恢复需要手动确认');
    const { preview, before, incoming, targets } = await this.inspect(plan, ref);
    if (confirmation.token !== preview.token) throw Error('预览已过期，请重新确认');
    this.safe(plan.appid, preview.bytes + preview.rollbackBytes);
    const rollback = await this.publish(plan, before, () => {});
    const check = await this.preview(plan, ref);
    if (check.token !== preview.token) throw Error('目标已变化，请重新确认');
    this.safe(plan.appid, preview.bytes);
    const original = new Map(before.files.map((f) => [f.key, f.bytes]));
    const written = new Map(incoming.files.map((f) => [f.key, f.bytes]));
    const assertCurrent = (key: string, expected: Buffer | undefined) => {
      const actual = this.lab.read(targets.get(key)!);
      if (expected ? !actual?.equals(expected) : actual !== null) throw Error('写入期间目标已变化');
    };
    const touched: string[] = [];
    try {
      for (const { key, bytes } of incoming.files) {
        this.safe(plan.appid, bytes.length);
        const path = targets.get(key)!;
        assertCurrent(key, original.get(key));
        this.lab.write(path, bytes, original.has(key));
        touched.push(key);
        if (!this.lab.read(path)?.equals(bytes)) throw Error('恢复校验失败');
      }
      // Only a locally created rollback contains previously absent entries.
      for (const key of incoming.absent) {
        if (!original.has(key)) continue;
        this.safe(plan.appid);
        assertCurrent(key, original.get(key));
        this.lab.remove(targets.get(key)!);
        touched.push(key);
      }
    } catch (error) {
      try {
        for (const key of touched.reverse()) {
          this.safe(plan.appid);
          const old = original.get(key),
            dest = targets.get(key)!;
          assertCurrent(key, written.get(key));
          if (old) this.lab.write(dest, old, true);
          else this.lab.remove(dest);
        }
      } catch (cause) {
        throw new RecoveryRequired(rollback, cause);
      }
      throw error;
    }
    return { rollback, changed: touched.length };
  }
}
