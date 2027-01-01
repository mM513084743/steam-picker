import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { canonical, maxBytes, maxFiles, maxZip, sha, type SaveFile } from './archive';
import { matches, safePart, type Plan } from './paths';

// A publication succeeded but its private staging link could not be removed.
// The workflow must keep its journal because the target may already exist.
export class PublicationPending extends Error {}

const staging = '.picker-publish';
const stageFile = /^[a-f0-9]{64}-[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/;
export const stageId = /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/;
const stageKey = (relative: string, bytes: Buffer) =>
  sha(Buffer.from(JSON.stringify([relative, sha(bytes)]))) + '-';

// All files are relative to the checked root. The laboratory always supplies
// a fresh temporary root. The desktop adapter validates each user grant first.
export class GuardedDirectory {
  constructor(readonly root: string, private readonly gameFolder = false) {}

  private stageDir(create = false) {
    const folder = path.join(this.root, staging);
    if (create && !fs.lstatSync(folder, { throwIfNoEntry: false })) fs.mkdirSync(folder, { mode: 0o700 });
    const st = fs.lstatSync(folder, { throwIfNoEntry: false });
    if (!st) return null;
    if (st.isSymbolicLink() || !st.isDirectory() || st.dev !== fs.lstatSync(this.root).dev)
      throw Error('临时目录异常');
    return folder;
  }

  // A hard link publishes without clobbering a concurrently created file.
  // Exit between link and unlink leaves two names. Only retire our private
  // matching stage (same device, inode, path digest and contents). An
  // unrelated second link must still block access.
  private finishLink(relative: string, file: string, st: fs.Stats) {
    const dir = this.stageDir();
    if (!dir || st.size > maxZip || !st.ino) return;
    const names = fs.readdirSync(dir);
    if (names.length > 8192) throw Error('临时目录过大');
    const same = (item: fs.Stats | undefined) =>
      item?.isFile() &&
      item.dev === st.dev &&
      item.ino === st.ino &&
      item.nlink === 2 &&
      item.size === st.size;
    const fd = fs.openSync(file, fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW ?? 0));
    let prefix;
    try {
      if (!same(fs.fstatSync(fd))) return;
      const bytes = Buffer.alloc(st.size);
      if (fs.readSync(fd, bytes, 0, st.size, 0) !== st.size) return;
      prefix = stageKey(relative, bytes);
    } finally {
      fs.closeSync(fd);
    }
    for (const name of names) {
      if (
        !name.startsWith(prefix) ||
        !/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/.test(name.slice(prefix.length))
      )
        continue;
      const temp = path.join(dir, name);
      if (
        !same(fs.lstatSync(temp, { throwIfNoEntry: false })) ||
        !same(fs.lstatSync(file, { throwIfNoEntry: false }))
      )
        continue;
      fs.rmSync(temp, { force: true });
      this.dropEmptyStage();
      return;
    }
  }

  private entry(relative: string) {
    const parts = relative.split('/');
    if (canonical(parts[0]) === staging) throw Error('保留的临时目录');
    if (parts.length > 48) throw Error('路径过深');
    let file = this.root;
    const root = fs.lstatSync(file);
    if (!root.isDirectory() || root.isSymbolicLink()) throw Error('沙盒根目录失效');
    for (const [i, part] of parts.entries()) {
      file = path.join(file, safePart(part));
      let stat = fs.lstatSync(file, { throwIfNoEntry: false });
      if (!stat) continue;
      if (i === parts.length - 1 && stat.dev === root.dev && stat.isFile() && stat.nlink === 2) {
        this.finishLink(relative, file, stat);
        stat = fs.lstatSync(file);
      }
      if (
        stat.isSymbolicLink() ||
        stat.dev !== root.dev ||
        (i < parts.length - 1
          ? !stat.isDirectory()
          : !stat.isDirectory() && (!stat.isFile() || stat.nlink !== 1))
      ) {
        throw Error('不能使用链接、设备文件或跨卷路径');
      }
    }
    return file;
  }

  assertExactCase(relative: string) {
    this.entry(relative);
    let dir = this.root;
    for (const name of relative.split('/')) {
      if (!fs.existsSync(dir)) return;
      if (fs.readdirSync(dir).some((entry) => entry !== name && canonical(entry) === canonical(name)))
        throw Error('目标路径大小写或字符规范冲突');
      dir = path.join(dir, name);
    }
  }

  private dropEmptyStage() {
    if (!this.gameFolder) return;
    try {
      const dir = this.stageDir();
      if (dir) fs.rmdirSync(dir); // Only an empty directory can be removed.
    } catch { /* A busy or non-empty staging directory is safe to leave. */ }
  }

  // A process may exit before linking its private stage. Only a nonce recorded
  // in the recovery journal authorizes cleanup. Never remove unrelated names,
  // earlier unclaimed stages, links, or directories. Scans stay read-only.
  checkStages(retire?: string) {
    if (retire && !stageId.test(retire)) throw Error('临时写入标识无效');
    const dir = this.stageDir();
    if (!dir) return;
    const names = fs.readdirSync(dir);
    if (names.length > 512) throw Error('临时目录过大');
    for (const name of names) {
      const ours = retire && stageFile.test(name) && name.endsWith('-' + retire);
      if (retire && !ours) continue;
      const temp = path.join(dir,name);
      const st = fs.lstatSync(temp);
      if (!stageFile.test(name) || !st.isFile() || st.nlink !== 1 || st.size > maxZip ||
          st.dev !== fs.lstatSync(this.root).dev) throw Error('临时目录有无法确认的文件，请检查存档文件夹');
      if (ours) fs.unlinkSync(temp);
    }
    if (retire) this.dropEmptyStage();
  }

  kind(relative: string) {
    const file = this.entry(relative);
    return fs.lstatSync(file).isDirectory() ? 'folder' : 'file';
  }

  list(relative: string) {
    const dir = relative ? this.entry(relative) : this.root;
    if (!fs.existsSync(dir)) return [];
    const files = fs.readdirSync(dir);
    if (files.length > 8192) throw Error('目录过大');
    return files.sort();
  }

  read(relative: string, limit = maxBytes) {
    const file = this.entry(relative);
    const stat = fs.lstatSync(file, { throwIfNoEntry: false });
    if (!stat) return null;
    if (!stat.isFile() || stat.size > limit) throw Error('存档类型或体积超限');
    const fd = fs.openSync(file, fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW ?? 0));
    try {
      const before = fs.fstatSync(fd);
      if (
        !before.isFile() ||
        before.nlink !== 1 ||
        before.ino !== stat.ino ||
        before.dev !== stat.dev ||
        before.size !== stat.size
      )
        throw Error('读取前文件已变化');
      const content = Buffer.alloc(before.size);
      let offset = 0;
      while (offset < content.length) {
        const count = fs.readSync(fd, content, offset, content.length - offset, null);
        if (!count) throw Error('读取期间存档已变化');
        offset += count;
      }
      const after = fs.fstatSync(fd);
      if (after.size !== before.size || after.mtimeMs !== before.mtimeMs || after.ctimeMs !== before.ctimeMs)
        throw Error('读取期间存档已变化');
      return content;
    } finally {
      fs.closeSync(fd);
    }
  }

  write(relative: string, bytes: Buffer, replace = false, nonce?: string) {
    if (nonce !== undefined && !stageId.test(nonce)) throw Error('临时写入标识无效');
    if (bytes.length > maxZip) throw Error('文件过大');
    const target = this.entry(relative);
    fs.mkdirSync(path.dirname(target), { recursive: true, mode: 0o700 });
    this.entry(relative);
    const createdStage = !this.stageDir();
    const temp = path.join(this.stageDir(true)!, stageKey(relative, bytes) + (nonce ?? randomUUID()));
    let created = false, linked = false,
      renamed = false;
    try {
      const fd = fs.openSync(temp,'wx',0o600);
      created = true;
      try {
        fs.writeFileSync(fd,bytes);
        fs.fsyncSync(fd);
      } finally { fs.closeSync(fd); }
      if (!fs.readFileSync(temp).equals(bytes)) throw Error('临时文件校验失败');
      if (replace) {
        fs.renameSync(temp, this.entry(relative));
        renamed = true;
      } else {
        // Publish without replacing an entry created by another writer.
        if (fs.existsSync(this.entry(relative))) throw Error('目标已存在');
        try {
          fs.linkSync(temp, this.entry(relative));
          linked = true;
        } catch (cause) {
          const code = (cause as NodeJS.ErrnoException).code;
          if (!this.gameFolder || !nonce || !['ENOSYS','ENOTSUP','EOPNOTSUPP','EPERM','EINVAL'].includes(code ?? ''))
            throw cause;
          // FAT/exFAT may not support hard links. Exclusive creation never
          // replaces a racing writer. A partial write MUST keep its journal.
          const out = fs.openSync(this.entry(relative),'wx',0o600);
          linked = true;
          try {
            try {
              fs.writeFileSync(out,bytes);
              fs.fsyncSync(out);
            } finally { fs.closeSync(out); }
          } catch (error) {
            throw new PublicationPending('新文件未能完整写入，请按记录回滚', {cause:error});
          }
        }
      }
    } finally {
      if (created && !renamed) {
        try {
          fs.rmSync(temp, { force: true });
        } catch (cause) {
          if (linked || nonce) throw new PublicationPending('临时文件尚未清理', { cause });
          throw cause;
        }
      }
      if (createdStage) this.dropEmptyStage();
    }
  }

  remove(relative: string) {
    fs.rmSync(this.entry(relative), { force: true });
  }

  collect(plan: Plan) {
    const found = new Map<string, string>();
    let visits = 0;
    for (const location of plan.locations) {
      const pattern = location.pattern.split('/');
      const normalize = (s: string) => (location.windows ? s.toLowerCase() : s);
      const seen = new Set<string>();
      function matchesPart(name: string, part: string) {
        return path.posix.matchesGlob(normalize(name), normalize(part));
      }
      const walk = (name: string, index: number): void => {
        const mark = index + ':' + name;
        if (seen.has(mark)) return;
        seen.add(mark);
        if (++visits > 8192) throw Error('扫描范围过大');
        const rel = location.folder + (name ? '/' + name : '');
        const dir = this.entry(rel);
        const info = fs.lstatSync(dir, { throwIfNoEntry: false });
        if (!info) return;
        if (info.isFile()) {
          if (!name || !matches(location, name)) return;
          const key = location.anchor + '/' + name;
          if (!found.has(rel)) found.set(rel, key);
          if (found.size > maxFiles) throw Error('文件数量超限');
          return;
        }
        if (name.split('/').length >= 22) throw Error('目录过深');
        const part = pattern[index];
        if (part === '**') walk(name, index + 1);
        const children = fs.readdirSync(dir);
        if (children.length > 8192) throw Error('目录过大');
        for (const child of children.sort()) {
          if (part && part !== '**' && !matchesPart(child, part)) continue;
          const next = name ? name + '/' + child : child;
          walk(next, !part || part === '**' ? index : index + 1);
        }
      };
      walk('', 0);
    }
    const unique = new Set<string>();
    let total = 0;
    const files: SaveFile[] = [];
    for (const [rel, key] of found) {
      if (unique.has(canonical(rel))) throw Error('存在大小写冲突');
      unique.add(canonical(rel));
      const bytes = this.read(rel, maxBytes - total);
      if (!bytes) throw Error('存档已移动');
      total += bytes.length;
      files.push({ key, bytes });
    }
    return { files, total };
  }
}
