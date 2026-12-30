import fs from 'node:fs/promises';
import path from 'node:path';

type Entry = { file: string; size: number; rank: number; mtime: number };
const pattern = /^(header|library_header|library_hero|library_600x900|capsule_616x353)(_schinese)?\.jpg$/i;
const limit = 8 * 1024 * 1024;

// Read JPEG frame dimensions without decoding thousands of full-size backgrounds.
function dimensions(b: Buffer) {
  if (b[0] !== 255 || b[1] !== 216) return;
  for (let i = 2; i + 9 < b.length; ) {
    if (b[i++] !== 255) return;
    while (b[i] === 255) i++;
    const marker = b[i++];
    if (i + 8 > b.length || marker === 218) return;
    const length = b.readUInt16BE(i);
    if (length < 2) return;
    if ([192, 193, 194].includes(marker) && length >= 8)
      return [b.readUInt16BE(i + 5), b.readUInt16BE(i + 3)];
    i += length;
  }
}
function suitable(b: Buffer, hero: boolean, poster = false) {
  const [w, h] = dimensions(b) ?? [0, 0];
  if (poster) return w >= 300 && h >= 450 && Math.abs(w / h - 2 / 3) < 0.02;
  return hero
    ? w >= 960 && h >= 300 && w / h >= 1.7 && w / h <= 4
    : w >= 400 && h >= 180 && w / h >= 1.5 && w / h <= 2.6;
}
export function validPoster(b: Buffer) {
  return b.length >= 16 && b.readUInt16BE(b.length - 2) === 0xffd9 && suitable(b, false, true);
}
// Index large collections without reading every poster into memory.
export async function checkArtworkFile(file: string, size: number, hero: boolean, poster: boolean) {
  if (size < 16) return false;
  const fd = await fs.open(file, 'r');
  try {
    const header = Buffer.alloc(Math.min(size, 8192));
    const { bytesRead } = await fd.read(header, 0, header.length, 0);
    if (!suitable(header.subarray(0, bytesRead), hero, poster)) return false;
    const end = Buffer.alloc(2);
    await fd.read(end, 0, 2, size - 2);
    return end.readUInt16BE(0) === 0xffd9;
  } finally {
    await fd.close();
  }
}
async function list(dir: string) {
  try {
    return await fs.readdir(dir, { withFileTypes: true });
  } catch {
    return [];
  }
}

// The index holds paths and sizes only. There are deliberately no writes to Steam.
export class SteamArtwork {
  private entries = new Map<string, Entry>();
  private checked = new Set<number>();
  private work = new Map<number, Promise<void>>();
  private folders = new Set<number>();
  private legacy = new Map<number, string[]>();
  private root = '';
  private ready?: Promise<void>;
  available = false;
  constructor(private locate: () => string | null) {}
  private async init() {
    const root = this.locate();
    if (!root) return;
    this.root = path.join(root, 'appcache', 'librarycache');
    const files = await list(this.root);
    this.available = files.length > 0;
    for (const f of files) {
      if (f.isDirectory() && /^\d+$/.test(f.name)) this.folders.add(Number(f.name));
      const match = /^(\d+)_(.+)$/.exec(f.name);
      if (match && f.isFile() && pattern.test(match[2])) {
        const id = Number(match[1]);
        this.legacy.set(id, [...(this.legacy.get(id) ?? []), f.name]);
      }
    }
  }
  async ensure(id: number) {
    await (this.ready ??= this.init().catch(() => {}));
    if (this.checked.has(id)) return;
    if (!this.work.has(id))
      this.work.set(
        id,
        this.index(id).finally(() => {
          this.checked.add(id);
          this.work.delete(id);
        }),
      );
    await this.work.get(id);
  }
  async scan(ids: number[]) {
    let i = 0;
    await Promise.all(
      Array.from({ length: 10 }, async () => {
        while (i < ids.length) await this.ensure(ids[i++]);
      }),
    );
  }
  private async index(id: number) {
    for (const file of this.legacy.get(id) ?? []) await this.inspect(id, this.root, file);
    if (!this.folders.has(id)) return;
    const dir = path.join(this.root, String(id));
    for (const f of await list(dir)) {
      if (f.isFile() && pattern.test(f.name)) await this.inspect(id, dir, f.name);
      if (f.isDirectory() && /^[a-f0-9]{32,64}$/i.test(f.name)) {
        const sub = path.join(dir, f.name);
        for (const child of await list(sub))
          if (child.isFile() && pattern.test(child.name)) await this.inspect(id, sub, child.name);
      }
    }
  }
  private async inspect(id: number, dir: string, name: string) {
    const match = pattern.exec(name.replace(/^\d+_/, ''));
    if (!match) return;
    const kind = match[1].toLowerCase(),
      hero = kind === 'library_hero',
      poster = kind === 'library_600x900';
    const file = path.join(dir, name);
    try {
      const stat = await fs.lstat(file);
      if (!stat.isFile() || stat.size < 16 || stat.size > limit) return;
      if (!(await checkArtworkFile(file, stat.size, hero, poster))) return;
      const key = hero || poster || kind === 'capsule_616x353' ? kind + '-' + id : String(id);
      const rank = (match[2] ? 2 : 0) + (kind === 'header' ? 1 : 0);
      const prev = this.entries.get(key);
      if (!prev || prev.rank < rank || (prev.rank === rank && prev.mtime < stat.mtimeMs))
        this.entries.set(key, { file, size: stat.size, rank, mtime: stat.mtimeMs });
    } catch {
      /* Steam may replace files during a scan. */
    }
  }
  source(key: string, own: boolean) {
    return (
      this.entries.get(key) ??
      (!own && key.startsWith('capsule_616x353-') ? this.entries.get(key.split('-')[1]) : undefined)
    );
  }
  // The index walks real app and hash directories only. A link introduced
  // after scanning can still resolve to the original file but hide it on restart.
  async canRescan(entry: Entry) {
    const parts = path.relative(this.root, entry.file).split(path.sep);
    let dir = this.root;
    for (const part of parts.slice(0, -1)) {
      dir = path.join(dir, part);
      if (!(await fs.lstat(dir)).isDirectory()) return false;
    }
    return true;
  }
  async read(key: string, own: boolean): Promise<Buffer | null> {
    const entry = this.source(key, own);
    if (!entry) return null;
    try {
      const stat = await fs.lstat(entry.file);
      if (stat.isFile() && stat.size <= limit) {
        const b = await fs.readFile(entry.file);
        if (
          b.length >= 16 &&
          b.readUInt16BE(b.length - 2) === 0xffd9 &&
          suitable(b, key.startsWith('library_hero-'), key.startsWith('library_600x900-'))
        )
          return b;
      }
    } catch {}
    for (const [k, v] of this.entries) if (v === entry) this.entries.delete(k);
    return this.read(key, own);
  }
}
