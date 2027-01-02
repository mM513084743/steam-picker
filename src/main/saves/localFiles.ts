import fs from 'node:fs';
import path from 'node:path';
import { canonical, maxBytes, maxFiles, sha, type SaveFile } from './archive';
import { GuardedDirectory } from './directory';
import { safePart, segments, type Plan } from './paths';
import type { ArchiveRef, SaveStorage } from './workflow';

const key = (value: string) => sha(Buffer.from(value)).slice(0, 32);
const normalized = (value: string) => process.platform === 'win32' ? canonical(value) : value;

export function contains(parent: string, child: string) {
  const rel = path.relative(parent, child);
  return rel === '' || (rel !== '..' && !rel.startsWith('..' + path.sep) && !path.isAbsolute(rel));
}

// A selected regular directory, including all its ancestors. Do not follow
// junctions, symbolic links, UNC paths, mounted archives, or filesystem aliases.
function directory(root: string) {
  if (!path.isAbsolute(root) || path.resolve(root) !== root || root.startsWith('\\\\') ||
      root.startsWith('//') || /(?:^|[/\\])[^/\\]*\.asar(?:[/\\]|$)/i.test(root))
    throw Error('请选择本机的普通文件夹');
  const base = path.parse(root).root;
  let current = base;
  let info = fs.lstatSync(base, { bigint: true });
  for (const name of root.slice(base.length).split(path.sep)) {
    current = path.join(current, safePart(name));
    info = fs.lstatSync(current, { bigint: true });
    if (!info.isDirectory() || info.isSymbolicLink()) throw Error('存档路径含有链接或特殊目录');
  }
  if (!info.ino || normalized(fs.realpathSync.native(root)) !== normalized(root))
    throw Error('无法确认存档文件夹的实际位置');
  return [info.dev, info.ino, info.birthtimeNs].join(':');
}

// Keep the device key with this backup collection. Migrate the original
// hashed host key once so that renaming a PC never strands an active journal.
export function saveDevice(root: string, initial: string) {
  directory(root);
  const store = new GuardedDirectory(root);
  const file = 'device-v1';
  const saved = store.read(file,64);
  const name = saved?.toString('ascii') ?? 'pc-' + key(initial).slice(0,16);
  if (!/^pc-[a-f0-9]{16}$/.test(name)) throw Error('本机存档设备标识无效');
  if (!saved) {
    // Never silently bypass an existing journal under another device key.
    const journal = sha(Buffer.from(JSON.stringify([canonical(name)]))) + '.json';
    if (store.list('recovery').some(item=>item !== journal)) throw Error('有其他设备待恢复的存档，请先检查原备份目录');
    store.write(file,Buffer.from(name));
  }
  return name;
}

export type FolderGrant = { path: string; slot: string; identity: string };
export function grantFolder(selected: string, options: {
  protected: string[]; broad: string[]; steamRoot?: string | null; steamRemote?: string;
}): FolderGrant {
  const root = path.resolve(selected);
  const remote = options.steamRemote;
  if ((/(^|[/\\])userdata([/\\]|$)/i.test(root) || (options.steamRoot && contains(options.steamRoot, root))) &&
      (!remote || normalized(root) !== normalized(remote))) {
    throw Error('Steam 文件夹仅允许当前账号下这款游戏的 remote 目录');
  }
  if (!path.isAbsolute(selected) || path.normalize(selected) !== root || root === path.parse(root).root ||
      path.dirname(root) === path.parse(root).root ||
      options.protected.some(p => p && (contains(root, p) || contains(p, root))) ||
      options.broad.some(p => p && contains(root, p)) ||
      (/(?:^|[/\\])Program Files(?: \(x86\))?[/\\]/i.test(root) &&
        (!options.steamRemote || normalized(root) !== normalized(options.steamRemote))) ||
      /(?:^|[/\\])(?:\.ssh|\.gnupg|\.aws|\.git|\.config[/\\]google-chrome|Windows|ProgramData|System Volume Information|Start Menu|Microsoft[/\\]Credentials|Google[/\\]Chrome|Mozilla[/\\]Firefox|Cookies|Local Storage|Session Storage|\.picker-publish)(?:[/\\]|$)/i.test(root))
    throw Error('请选择这款游戏专用的存档文件夹，不能选择系统、共享或软件目录');
  return { path: root, slot: 'save-' + key(normalized(root)), identity: directory(root) };
}

function assertFolder(folder: FolderGrant) {
  if (directory(folder.path) !== folder.identity) throw Error('文件夹已移动或替换，请重新选择');
}

// Restrict both backup and restore. Reject the entire folder on a mismatch
// instead of silently creating an incomplete or executable backup.
function saveName(relative: string) {
  const parts = segments(relative);
  if (parts.some(p => p.startsWith('.') || /\.asar$/i.test(p)) ||
      /(?:^|[._-])(?:cookies?|login|passwords?|credentials?|tokens?|oauth|secrets?|accounts?|session)(?:$|[._-])/i.test(parts.at(-1)!) ||
      !/\.(?:sav\d*|save\d*|savegame|saves|sg[0-9]*|sl2|sfs|ess|fos|rsv|rpgsave|rvdata2|rxdata|dat|bin|bak|backup|slot\d*|profile|json|xml|txt|db|sqlite|yaml|yml|ini|vdf|png|jpg|jpeg|zip|gz|data|gci|srm|es[0-9]|lsv|zks|plr|wld)$/i.test(relative))
    throw Error('目录含有无法确认为存档的文件，请改选更具体的文件夹');
  return relative;
}

const zipName = /^\d+_[a-z0-9-]+_\d{8}T\d{9}Z_[a-f0-9-]{36}\.zip$/;
type Receipt = ArchiveRef & { savedAt: number };

export class LocalSaveFiles implements SaveStorage {
  private vault: GuardedDirectory;
  private readonly identity: string;
  private readonly base: string;
  private readonly prefix: string;
  constructor(readonly root: string, readonly plan: Plan, private grants: FolderGrant[],
    private check: () => void) {
    this.identity = directory(root);
    this.vault = new GuardedDirectory(root);
    const { account, name } = plan.device;
    this.base = ['archives',account,plan.appid].join('/');
    this.prefix = ['devices',name,'manual',account,plan.appid,''].join('/');
  }
  private guard() {
    this.check();
    if (directory(this.root) !== this.identity) throw Error('备份目录已变化');
  }
  private route(rel: string) {
    this.guard();
    if (rel.startsWith(this.prefix)) {
      const [slot,...parts] = segments(rel.slice(this.prefix.length));
      const folder = this.grants.find(g => g.slot === slot);
      if (!folder) throw Error('未授权这个存档目录');
      assertFolder(folder);
      return { store: new GuardedDirectory(folder.path,true), file: saveName(parts.join('/')) };
    }
    const [kind, name, ...other] = rel.slice(this.base.length + 1).split('/');
    if (/^recovery\/[a-f0-9]{64}\.json$/.test(rel) ||
        (rel.startsWith(this.base + '/') && (kind === 'save' || kind === 'rollback') &&
        !other.length && zipName.test(name) && name.startsWith(this.plan.appid + '_')))
      return { store: this.vault, file: this.physical(rel) };
    throw Error('未授权这个存档位置');
  }
  private physical(rel: string) {
    // The legacy ZIP header uses a 32-bit number. Partition disk access by
    // the longer profile key as well. A recovery lock spans all profiles.
    return rel.startsWith('archives/') ? 'profiles/' + safePart(this.plan.device.osUser) + '/' + rel : rel;
  }
  archivePath(ref: ArchiveRef) {
    const {store,file} = this.route(ref.relative);
    if (store !== this.vault || store.kind(file) !== 'file') throw Error('备份位置无效');
    return path.join(this.root,file);
  }
  read(rel: string, limit?: number) {
    const { store, file } = this.route(rel);
    return store.read(file, limit);
  }
  assertExactCase(rel: string) {
    const { store, file } = this.route(rel);
    store.assertExactCase(file);
  }
  write(rel: string, data: Buffer, replace = false, nonce?: string) {
    const { store, file } = this.route(rel);
    if (replace && store === this.vault) throw Error('备份不可覆盖');
    store.write(file, data, replace, nonce);
  }
  remove(rel: string) {
    const { store, file } = this.route(rel);
    if (store === this.vault && !rel.startsWith('recovery/')) throw Error('不能移除备份');
    store.remove(file);
  }
  collect(plan: Plan) {
    this.guard();
    const files: SaveFile[] = [];
    const seen = new Set<string>();
    let total = 0, visits = 0;
    for (const loc of plan.locations) {
      const folder = this.grants.find(g => g.slot === loc.pattern);
      if (!folder || loc.anchor !== 'manual' || loc.folder + '/' !== this.prefix) throw Error('存档目录不匹配');
      const dir = new GuardedDirectory(folder.path,true);
      const walk = (parent: string) => {
        assertFolder(folder);
        for (const name of dir.list(parent)) {
          if (++visits > 2048) throw Error('扫描范围过大');
          if (!parent && name === '.picker-publish') {
            dir.checkStages();
            continue;
          }
          const rel = parent ? parent + '/' + name : name;
          if (segments(rel).length > 18 || name.startsWith('.') || /\.asar$/i.test(name)) throw Error('文件层级过深或含有隐藏文件');
          const normalized = canonical(loc.pattern + '/' + rel);
          if (seen.has(normalized)) throw Error('存在大小写冲突');
          seen.add(normalized);
          if (dir.kind(rel) === 'folder') { walk(rel); continue; }
          if (files.length >= maxFiles) throw Error('单款存档超过 256 个文件');
          const bytes = this.read(this.prefix + loc.pattern + '/' + saveName(rel), maxBytes - total);
          if (!bytes) throw Error('文件已移动，请重新预览');
          total += bytes.length;
          files.push({ key: 'manual/' + loc.pattern + '/' + rel, bytes });
        }
      };
      walk('');
    }
    return { files, total };
  }
  record(ref: ArchiveRef) {
    this.route(ref.relative);
    const value: Receipt = { ...ref, savedAt: Date.now() };
    this.vault.write(this.physical(ref.relative) + '.json', Buffer.from(JSON.stringify(value)));
  }
  versions() {
    this.guard();
    const result: Receipt[] = [];
    for (const kind of ['save','rollback'] as const) {
      const root = this.base + '/' + kind;
      for (const file of this.vault.list(this.physical(root))) {
        if (!file.endsWith('.zip.json') || !zipName.test(file.slice(0,-5))) continue;
        const receipt = this.vault.read(this.physical(root) + '/' + file, 2048);
        if (!receipt) continue;
        const ref = JSON.parse(receipt.toString()) as Receipt;
        if (ref.kind !== kind || ref.relative !== root + '/' + file.slice(0,-5) ||
            !Number.isSafeInteger(ref.savedAt) || !/^[a-f0-9]{64}$/.test(ref.sha256)) throw Error('本机备份记录无效');
        this.route(ref.relative);
        result.push(ref);
      }
    }
    return result.sort((a,b) => b.savedAt - a.savedAt);
  }
  private destination(rel: string) {
    if (!rel.startsWith(this.prefix)) throw Error('存档目录不匹配');
    const [slot] = segments(rel.slice(this.prefix.length));
    const grant = this.grants.find(g=>g.slot === slot);
    if (!grant) throw Error('未授权这个存档目录');
    return grant;
  }
  retireStages(nonce: string, targets: Iterable<string>) {
    this.guard();
    const touched = new Set(Array.from(targets,rel=>this.destination(rel)));
    for (const grant of touched) {
      assertFolder(grant);
      new GuardedDirectory(grant.path,true).checkStages(nonce);
    }
  }
  // Backup ZIPs and recovery records use the vault. A full source drive
  // must not prevent a read-only backup to another drive.
  available() {
    this.guard();
    const stats = fs.statfsSync(this.root);
    return stats.bavail * stats.bsize;
  }
  checkDestinations(writes: Map<string,number>) {
    this.guard();
    const volumes = new Map<string,{root:string;bytes:number}>();
    const touched = new Set<FolderGrant>();
    for (const [rel,size] of writes) {
      const grant = this.destination(rel);
      touched.add(grant);
      const device = grant.identity.split(':')[0];
      const volume = volumes.get(device) ?? {root:grant.path,bytes:0};
      volume.bytes += size;
      volumes.set(device,volume);
    }
    for (const grant of touched) assertFolder(grant);
    for (const {root,bytes} of volumes.values()) {
      const stats = fs.statfsSync(root);
      if (stats.bavail * stats.bsize < bytes) throw Error('存档目标盘剩余空间不足');
    }
  }
}
