import { expect, it } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { CoverCache } from '../src/main/coverCache';

it('独立缓存 Capsule、Hero 和旧封面，离线可复用', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'picker-cover-'));
  try {
    let calls = 0;
    const cache = new CoverCache(dir, async (url) => {
      calls++;
      return new Response(Buffer.concat([Buffer.from([255, 216]), Buffer.from(String(url).split('/').pop()!)]), {
        headers: { 'content-type': 'image/jpeg' },
      });
    });
    const get = (kind: string) => cache.handle(new Request('steamcover://' + kind + '/123'));
    const local = (kind: string) => cache.handle(new Request('steamcover://' + kind + '/123?local'));
    expect((await local('poster')).status).toBe(404);
    expect(calls).toBe(0);
    for (let pass = 0; pass < 2; pass++) {
      expect(await (await get('hero')).text().then((x) => x.slice(2))).toBe('library_hero.jpg');
      expect(await (await get('capsule')).text().then((x) => x.slice(2))).toBe('capsule_616x353.jpg');
      expect(await (await get('cover')).text().then((x) => x.slice(2))).toBe('header.jpg');
    }
    const cached = await local('cover');
    expect(cached.status).toBe(200);
    expect(cached.headers.get('Access-Control-Allow-Origin')).toBe('null');
    expect(calls).toBe(3);
    expect((await cache.stats()).files).toBe(3);
    expect((await get('invalid')).status).toBe(404);
    await cache.clear();
    expect((await cache.stats()).files).toBe(0);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 3 });
  }
});
it('官方横图不可用时仍可读取旧版缓存，失败不重复请求', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'picker-cache-fallback-'));
  try {
    fs.writeFileSync(path.join(dir, '10.jpg'), 'legacy');
    let count = 0;
    const cache = new CoverCache(dir, async () => {
      count++;
      throw Error('offline');
    });
    const get = (kind: string) => cache.handle(new Request('steamcover://' + kind + '/10'));
    expect((await get('capsule')).status).toBe(404);
    const once = count;
    expect((await get('capsule')).status).toBe(404);
    expect(await (await get('cover')).text()).toBe('legacy');
    expect(count).toBe(once);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 3 });
  }
});
