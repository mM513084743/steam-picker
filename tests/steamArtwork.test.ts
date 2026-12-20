import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { CoverCache } from '../src/main/coverCache';

let root: string, app: string, cache: CoverCache;
const hash = 'a'.repeat(40);
const fetchImage = vi.fn(
  async () => new Response(Buffer.from([255, 216, 255, 217]), { headers: { 'content-type': 'image/jpeg' } }),
);
// Minimal JPEG frame markers for metadata scanning, not for rendering.
function frame(w: number, h: number, tag = 1) {
  const b = Buffer.from([255, 216, 255, 192, 0, 11, 8, 0, 0, 0, 0, 1, tag, 17, 0, 255, 217]);
  b.writeUInt16BE(h, 7);
  b.writeUInt16BE(w, 9);
  return b;
}
function put(name: string, data = frame(460, 215)) {
  const file = path.join(root, 'appcache', 'librarycache', name);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, data);
  return file;
}
const get = async (kind: string, id = 1) =>
  Buffer.from(await (await cache.handle(new Request('steamcover://' + kind + '/' + id))).arrayBuffer());
beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'steam-art-'));
  app = path.join(root, 'own');
  fetchImage.mockClear();
  cache = new CoverCache(
    app,
    fetchImage,
    { imageIds: () => [1, 2], getMeta: () => null, setMeta: () => {} },
    undefined,
    () => root,
  );
});
afterEach(() => {
  cache.close();
  fs.rmSync(root, { recursive: true, force: true, maxRetries: 3 });
});
it('legacy, app folders and hash folders reuse headers without copying or double counting', async () => {
  put('1_header.jpg');
  put('1/' + hash + '/library_hero.jpg', frame(1920, 620));
  put('2/library_header.jpg');
  const status = await cache.command('sync');
  expect(status).toMatchObject({ steamFiles: 3, steamSlots: 5, counts: [2, 1, 2], files: 0, complete: 1 });
  expect(await get('capsule')).toEqual(frame(460, 215));
  expect(await get('hero')).toEqual(frame(1920, 620));
  expect(fs.readdirSync(app)).toEqual([]);
  await cache.command('all');
  await vi.waitFor(async () => expect((await cache.command('status')).complete).toBe(2));
  expect(fetchImage).toHaveBeenCalledTimes(1);
});
it('localized header takes precedence and a cached dedicated capsule retains its original quality', async () => {
  put('1/header.jpg');
  put('1/header_schinese.jpg', frame(460, 215, 3));
  fs.writeFileSync(path.join(app, '1.jpg'), frame(460, 215, 2));
  fs.writeFileSync(path.join(app, 'capsule_616x353-1.jpg'), frame(616, 353));
  await cache.command('sync');
  expect(await get('cover')).toEqual(frame(460, 215, 3));
  expect(await get('capsule')).toEqual(frame(616, 353));
  expect(fetchImage).not.toHaveBeenCalled();
});
it('corrupt, portrait, low resolution and unrelated files are ignored', async () => {
  put('1/header.jpg', Buffer.from('invalid'));
  put('1/library_hero.jpg', frame(200, 100));
  put('2/header.jpg', frame(600, 900));
  put('2/logo.jpg');
  put('2/library_hero_blur.jpg', frame(1920, 620));
  expect((await cache.command('scan')).steamSlots).toBe(0);
});
it('rescan detects Steam additions, removal falls back to app or CDN', async () => {
  fs.writeFileSync(path.join(app, '1.jpg'), frame(460, 215, 2));
  expect((await cache.command('sync')).steamSlots).toBe(0);
  expect(await get('cover')).toEqual(frame(460, 215, 2));
  const file = put('1/header.jpg');
  expect((await cache.command('scan')).steamFiles).toBe(1);
  fs.unlinkSync(file);
  expect(await get('cover')).toEqual(frame(460, 215, 2));
  expect(fetchImage).not.toHaveBeenCalled();
  await get('capsule');
  expect(fetchImage).toHaveBeenCalledTimes(1);
});
it('clear and orphan cleanup never remove Steam artwork', async () => {
  const file = put('1/header.jpg');
  const unused = put('99/header.jpg');
  fs.writeFileSync(path.join(app, '99.jpg'), frame(460, 215));
  fs.writeFileSync(path.join(app, '1.jpg'), frame(460, 215));
  expect((await cache.command('clean')).files).toBe(1);
  expect((await cache.command('clear')).steamSlots).toBe(2);
  expect(fs.readFileSync(file)).toEqual(frame(460, 215));
  expect(fs.readFileSync(unused)).toEqual(frame(460, 215));
  expect(fs.readdirSync(app)).toEqual([]);
});

it('accepts widescreen Steam backgrounds but rejects low-resolution thumbnails', async () => {
  put('1/library_hero.jpg', frame(1920, 1080));
  put('2/library_hero.jpg', frame(1280, 720));
  put('1/header.jpg', frame(160, 75));
  put('2/header.jpg', frame(460, 181));
  expect((await cache.command('sync')).counts).toEqual([1, 2, 1]);
  expect(await get('hero')).toEqual(frame(1920, 1080));
  expect(fetchImage).not.toHaveBeenCalled();
});
