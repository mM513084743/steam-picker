import { decodeArchive, maxZip, sha } from './archive';
import { validId } from './manifest';
import { safePart, type Plan } from './paths';
import { SaveSandbox } from './sandbox';
import type { ArchiveRef, State } from './workflow';

const suffix = /^\d{8}T\d{9}Z_[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}\.zip$/;
type Version = { ref: ArchiveRef; bytes: number; pinned: boolean };
const hash = (value: unknown) => sha(Buffer.from(JSON.stringify(value)));
const pin = (ref: ArchiveRef) => 'pins/' + hash(ref.relative);

function root(plan: Plan) {
  if (!validId(plan.appid) || !validId(plan.device.account)) throw Error('档案或游戏无效');
  return 'archives/' + plan.device.account + '/' + plan.appid + '/save/';
}

function prefix(plan: Plan) {
  return plan.appid + '_' + safePart(plan.device.name) + '_';
}

function checkName(plan: Plan, ref: ArchiveRef) {
  const start = root(plan) + prefix(plan);
  if (
    ref.kind !== 'save' ||
    !ref.relative.startsWith(start) ||
    !suffix.test(ref.relative.slice(start.length))
  )
    throw Error('只能处理当前设备、档案和游戏的普通存档');
}

function read(store: SaveSandbox, ref: ArchiveRef) {
  const bytes = store.read(ref.relative, maxZip);
  if (!bytes || sha(bytes) !== ref.sha256) throw Error('存档缺失或已变化');
  return bytes;
}

// These stores are both freshly generated sandbox roots, never a user's cloud mount.
export class SaveVault {
  constructor(
    private lab: SaveSandbox,
    private state: (id: number) => State,
  ) {}

  private stopped(plan: Plan) {
    if (this.state(plan.appid) !== 'stopped') throw Error('游戏正在运行或状态未知');
  }

  setPinned(plan: Plan, ref: ArchiveRef, pinned: boolean) {
    checkName(plan, ref);
    read(this.lab, ref);
    const marker = pin(ref);
    if (pinned) this.lab.write(marker, Buffer.from(ref.sha256), true);
    else this.lab.remove(marker);
  }

  // Pinning is additional to the newest N regular versions. Other devices,
  // unknown filenames, and pre-restore rollbacks are never rotation candidates.
  async retention(plan: Plan, keep: number) {
    plan = structuredClone(plan);
    if (!Number.isInteger(keep) || keep < 3 || keep > 5) throw Error('请保留 3 至 5 个常规版本');
    this.stopped(plan);
    const versions: Version[] = [];
    const folder = root(plan);
    for (const name of this.lab.list(folder.slice(0, -1)).reverse()) {
      if (!name.startsWith(prefix(plan)) || !suffix.test(name.slice(prefix(plan).length))) continue;
      const relative = folder + name;
      const bytes = this.lab.read(relative, maxZip);
      if (!bytes) throw Error('预览期间存档已变化');
      await decodeArchive(bytes, { account: plan.device.account, appid: plan.appid });
      this.stopped(plan);
      const ref: ArchiveRef = { relative, sha256: sha(bytes), kind: 'save' };
      // Even an unreadable or stale marker must not silently unpin a version.
      const marker = this.lab.read(pin(ref), 64);
      if (marker && marker.toString() !== ref.sha256) throw Error('固定版本已变化');
      versions.push({ ref, bytes: bytes.length, pinned: !!marker });
    }
    const expired = versions.filter((v) => !v.pinned).slice(keep);
    return {
      versions,
      expired,
      bytes: expired.reduce((sum, v) => sum + v.bytes, 0),
      token: hash([plan.device.name, plan.device.account, plan.appid, keep, versions]),
    };
  }

  async prune(plan: Plan, keep: number, confirmation: { token: string; confirmed: boolean }) {
    if (confirmation?.confirmed !== true) throw Error('请先确认清理预览');
    plan = structuredClone(plan);
    confirmation = { ...confirmation };
    const preview = await this.retention(plan, keep);
    if (preview.token !== confirmation.token) throw Error('清理预览已过期');
    // Check all retained copies too. A lost good copy invalidates the rotation.
    for (const { ref, pinned } of preview.versions) {
      read(this.lab, ref);
      const marker = this.lab.read(pin(ref), 64);
      if (!!marker !== pinned || (marker && marker.toString() !== ref.sha256)) throw Error('固定状态已变化');
    }
    this.stopped(plan);
    const survivors = preview.versions.filter((v) => !v.pinned).slice(0, keep);
    for (const { ref } of preview.expired) {
      this.stopped(plan);
      // Revalidate the 3–5 newest ordinary backups before each deletion.
      // A sync client may have removed or replaced one after the last check.
      for (const retained of survivors) {
        read(this.lab, retained.ref);
        if (this.lab.read(pin(retained.ref), 64)) throw Error('固定状态已变化');
      }
      read(this.lab, ref);
      if (this.lab.read(pin(ref), 64)) throw Error('固定状态已变化');
      this.stopped(plan);
      this.lab.remove(ref.relative);
    }
    return preview.expired.length;
  }

  async copyTo(target: SaveSandbox, plan: Plan, ref: ArchiveRef) {
    plan = structuredClone(plan);
    ref = { ...ref };
    this.stopped(plan);
    checkName(plan, ref);
    const bytes = read(this.lab, ref);
    await decodeArchive(bytes, { account: plan.device.account, appid: plan.appid });
    this.stopped(plan);
    read(this.lab, ref);
    const existing = target.read(ref.relative, maxZip);
    if (existing?.equals(bytes)) return { status: 'identical' as const, ref };
    // Stable conflict name: retrying a copy must not create a third version.
    const id = ref.sha256.slice(0, 32).replace(/^(.{8})(.{4})(.{4})(.{4})(.{12})$/, '$1-$2-$3-$4-$5');
    const relative = existing
      ? ref.relative.replace(/_[a-f0-9-]{36}\.zip$/, '_' + id + '.zip')
      : ref.relative;
    const saved = { ...ref, relative };
    checkName(plan, saved);
    if (existing && target.read(relative, maxZip)?.equals(bytes))
      return { status: 'identical' as const, ref: saved };
    this.stopped(plan);
    target.write(relative, bytes);
    read(target, saved);
    return { status: existing ? ('conflict-kept-both' as const) : ('local-copy' as const), ref: saved };
  }
}

// No polling or real process access. Feed observations for a single launch only.
// Unknown state breaks the chain, and the fingerprint must be stable after exit.
export class ExitGate {
  private running = false;
  private first?: { at: number; digest: string };
  private previous = -1;
  observe(state: State, ms: number, digest?: string) {
    if (!Number.isSafeInteger(ms) || ms < 0 || ms < this.previous) throw Error('观察时间无效');
    this.previous = ms;
    if (state !== 'stopped') {
      this.running = state === 'running';
      this.first = undefined;
      return false;
    }
    if (!this.running || !digest) {
      this.first = undefined;
      return false;
    }
    if (this.first?.digest !== digest) this.first = { at: ms, digest };
    if (ms - this.first.at < 3000) return false;
    this.running = false;
    this.first = undefined;
    return true;
  }
}
