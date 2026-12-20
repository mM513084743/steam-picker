/** 封面本地缓存（steamcover:// 协议）。有容量上限，离线时返回 404 由界面显示占位图。 */
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import type { FetchLike } from '../core/familyGateway';

const REMOTE_HEADER_URLS = [
  (appid: number) => `https://shared.fastly.steamstatic.com/store_item_assets/steam/apps/${appid}/header.jpg`,
  (appid: number) => `https://cdn.cloudflare.steamstatic.com/steam/apps/${appid}/header.jpg`,
  (appid: number) => `https://shared.akamai.steamstatic.com/store_item_assets/steam/apps/${appid}/header.jpg`,
];
const MAX_COVER_BYTES = 3 * 1024 * 1024;
const FAIL_COOLDOWN_MS = 5 * 60 * 1000;

export class CoverCache {
  private failed = new Map<string, number>();
  private pruning = false;

  constructor(
    private readonly cacheDir: string,
    private readonly maxBytes: () => number,
    private readonly fetchImpl: FetchLike,
  ) {
    fs.mkdirSync(cacheDir, { recursive: true });
  }

  private fileFor(appid: string): string {
    return path.join(this.cacheDir, `${appid}.jpg`);
  }

  private notFound(): Response {
    return new Response(null, { status: 404 });
  }

  private async touch(file: string): Promise<void> {
    try {
      const now = new Date();
      await fsp.utimes(file, now, now);
    } catch {
      /* ignore */
    }
  }

  private async readCached(appid: string): Promise<Buffer | null> {
    const file = this.fileFor(appid);
    try {
      const stat = await fsp.stat(file);
      if (!stat.isFile() || stat.size === 0) return null;
      const data = await fsp.readFile(file);
      void this.touch(file);
      return data;
    } catch {
      return null;
    }
  }

  private async fetchRemote(appid: number, asset:string): Promise<Buffer | null> {
    for (const buildUrl of REMOTE_HEADER_URLS) {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 7000);
      try {
        const response = await this.fetchImpl(buildUrl(appid).replace('header.jpg',asset+'.jpg'), {
          method: 'GET',
          headers: { Accept: 'image/jpeg,image/*;q=0.8' },
          signal: controller.signal,
        });
        if (!response.ok) continue;
        const contentType = (response.headers.get('content-type') ?? '').toLowerCase();
        if (contentType && !contentType.includes('image/')) continue;
        const buf = Buffer.from(await response.arrayBuffer());
        if (buf.length === 0 || buf.length > MAX_COVER_BYTES) continue;
        return buf;
      } catch {
        // Try the next Steam CDN.
      } finally {
        clearTimeout(timer);
      }
    }
    return null;
  }

  async pruneIfNeeded(): Promise<void> {
    if (this.pruning) return;
    this.pruning = true;
    try {
      const limit = this.maxBytes();
      const names = await fsp.readdir(this.cacheDir);
      const files: { file: string; size: number; mtimeMs: number }[] = [];
      let total = 0;
      for (const name of names) {
        if (!name.endsWith('.jpg')) continue;
        const file = path.join(this.cacheDir, name);
        try {
          const stat = await fsp.stat(file);
          if (!stat.isFile()) continue;
          files.push({ file, size: stat.size, mtimeMs: stat.mtimeMs });
          total += stat.size;
        } catch {
          /* ignore */
        }
      }
      if (total <= limit) return;
      files.sort((a, b) => a.mtimeMs - b.mtimeMs);
      const target = Math.floor(limit * 0.9);
      for (const f of files) {
        if (total <= target) break;
        try {
          await fsp.unlink(f.file);
          total -= f.size;
        } catch {
          /* ignore */
        }
      }
    } finally {
      this.pruning = false;
    }
  }

  /** 处理 steamcover://cover/{appid} 请求。 */
  async handle(request: Request): Promise<Response> {
    let appid = 0, asset='header';
    try {
      const url = new URL(request.url);
      if(url.hostname==='hero')asset='library_hero';
      else if(url.hostname==='capsule')asset='capsule_616x353';
      else if (url.hostname !== 'cover') return this.notFound();
      appid = Number(url.pathname.replace(/^\/+/, '').split('/')[0]);
    } catch {
      return this.notFound();
    }
    if (!Number.isInteger(appid) || appid <= 0 || appid > 3_000_000_000) return this.notFound();

    const key = asset==='header'?String(appid):asset+'-'+appid;
    const cached = await this.readCached(key);
    if (cached) {
      return new Response(new Uint8Array(cached), {
        status: 200,
        headers: { 'Content-Type': 'image/jpeg', 'Cache-Control': 'public, max-age=86400' },
      });
    }

    const failedAt = this.failed.get(key);
    if (failedAt && Date.now() - failedAt < FAIL_COOLDOWN_MS) return this.notFound();

    const data = await this.fetchRemote(appid,asset);
    if (!data) {
      this.failed.set(key, Date.now());
      if (this.failed.size > 2000) {
        // 防止长期运行时 Map 无限增长
        const cutoff = Date.now() - FAIL_COOLDOWN_MS;
        for (const [id, ts] of this.failed) if (ts < cutoff) this.failed.delete(id);
      }
      return this.notFound();
    }
    this.failed.delete(key);
    try {
      await fsp.writeFile(this.fileFor(key), data);
      void this.pruneIfNeeded();
    } catch {
      // 磁盘写入失败时仍返回本次获取到的图片
    }
    return new Response(new Uint8Array(data), {
      status: 200,
      headers: { 'Content-Type': 'image/jpeg', 'Cache-Control': 'public, max-age=86400' },
    });
  }

  async clear(): Promise<void> {
    this.failed.clear();
    try {
      for (const name of await fsp.readdir(this.cacheDir)) {
        if (!name.endsWith('.jpg')) continue;
        try {
          await fsp.unlink(path.join(this.cacheDir, name));
        } catch {
          /* ignore */
        }
      }
    } catch {
      /* ignore */
    }
  }

  async stats(): Promise<{ files: number; bytes: number }> {
    let files = 0;
    let bytes = 0;
    try {
      for (const name of await fsp.readdir(this.cacheDir)) {
        if (!name.endsWith('.jpg')) continue;
        try {
          const stat = await fsp.stat(path.join(this.cacheDir, name));
          files++;
          bytes += stat.size;
        } catch {
          /* ignore */
        }
      }
    } catch {
      /* ignore */
    }
    return { files, bytes };
  }
}
