import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { canonical, maxBytes, maxFiles, maxZip, type SaveFile } from './archive';
import { matches, safePart, type Plan } from './paths';

// The lab never accepts a root directory. Even restore tests operate only on
// generated fixtures in a private temporary workspace.
export class SaveSandbox {
  readonly root = fs.mkdtempSync(path.join(os.tmpdir(), 'picker-saves-'));
  dispose() {
    fs.rmSync(this.root, { recursive: true, force: true });
  }

  private entry(relative: string) {
    const parts = relative.split('/');
    if (parts.length > 48) throw Error('路径过深');
    let file = this.root;
    const root = fs.lstatSync(file);
    if (!root.isDirectory() || root.isSymbolicLink()) throw Error('沙盒根目录失效');
    for (const [i, part] of parts.entries()) {
      file = path.join(file, safePart(part));
      const stat = fs.lstatSync(file, { throwIfNoEntry: false });
      if (!stat) continue;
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

  list(relative: string) {
    const dir = this.entry(relative);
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

  write(relative: string, bytes: Buffer, replace = false) {
    if (bytes.length > maxZip) throw Error('文件过大');
    const target = this.entry(relative);
    fs.mkdirSync(path.dirname(target), { recursive: true });
    const temp = path.join(path.dirname(target), '.stage-' + randomUUID());
    try {
      fs.writeFileSync(temp, bytes, { flag: 'wx', mode: 0o600, flush: true });
      if (!fs.readFileSync(temp).equals(bytes)) throw Error('临时文件校验失败');
      if (replace) fs.renameSync(temp, this.entry(relative));
      else {
        // Publish without replacing an entry created by another writer.
        if (fs.existsSync(this.entry(relative))) throw Error('目标已存在');
        fs.linkSync(temp, this.entry(relative));
      }
    } finally {
      fs.rmSync(temp, { force: true });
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
