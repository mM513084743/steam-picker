import { expect, it, afterEach, vi } from 'vitest';
import { parseMetadata } from '../src/main/storeApi';
import { CoverCache } from '../src/main/coverCache';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
const dirs: string[] = [];
const caches: CoverCache[] = [];
afterEach(() => {
  for (const c of caches.splice(0)) c.close();
  for (const dir of dirs.splice(0)) fs.rmSync(dir, { recursive: true, force: true, maxRetries: 3 });
});
const ok = () =>
  new Response(new Uint8Array([255, 216, 255, 192, 0, 11, 8, 3, 132, 2, 88, 1, 1, 17, 0, 255, 217]), {
    headers: { 'content-type': 'image/jpeg' },
  });
const delay = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
function setup(ids: number[], fetch: (url: string) => Promise<Response>, space?: () => Promise<number>) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'images-'));
  dirs.push(dir);
  let saved = '';
  const boot = () => {
    const c = new CoverCache(
      dir,
      fetch,
      {
        getMeta: () => saved || null,
        setMeta: (_, s) => {
          saved = s;
        },
        imageIds: () => ids,
      },
      space,
    );
    caches.push(c);
    return c;
  };
  return { boot, dir };
}
async function until(c: CoverCache, phase: string) {
  await vi.waitFor(async () => expect((await c.command('status')).phase).toBe(phase), { timeout: 4000 });
  return c.command('status');
}
it('四种图片共享四个下载槽，新增和移除后只处理差量', async () => {
  let calls = 0,
    active = 0,
    peak = 0;
  const ids = [1, 2, 3, 4];
  const { boot } = setup(ids, async () => {
    calls++;
    peak = Math.max(peak, ++active);
    await delay(8);
    active--;
    return ok();
  });
  const c = boot();
  expect((await c.command('sync')).prompt).toBe(true);
  expect(calls).toBe(0);
  await c.command('all', true);
  const req = new Request('steamcover://hero/1');
  await Promise.all([c.handle(req), c.handle(req)]);
  expect((await until(c, 'idle')).complete).toBe(4);
  expect(peak).toBe(4);
  expect(calls).toBe(16);
  ids.splice(0, 1, 5);
  await c.command('sync');
  expect((await until(c, 'idle')).unused).toBe(4);
  expect((await c.command('clean')).files).toBe(16);
  expect(calls).toBe(20);
  c.close();
  const s = await boot().command('sync');
  expect(s.prompt).toBe(false);
  expect(s.complete).toBe(4);
});
it('暂停和退出保留剩余任务，重启不重新下载已有图片', async () => {
  const calls: string[] = [];
  let release!: () => void;
  const firstBatch = new Promise<void>(resolve => { release = resolve; });
  const { boot } = setup([10, 11, 12], async url => {
    calls.push(new URL(url).pathname);
    await firstBatch;
    return ok();
  });
  const c = boot();
  await c.command('all');
  try {
    await vi.waitFor(() => expect(calls).toHaveLength(4), { timeout: 4000 });
    await c.command('pause');
  } finally {
    release();
  }
  // A request still in flight at exit may legitimately be retried. Only
  // count committed files as the checkpoint, including on slow Windows disks.
  await vi.waitFor(async () => {
    expect(await c.command('status')).toMatchObject({ phase: 'paused', files: 4, pending: 8 });
  }, { timeout: 4000 });
  c.close();
  const next = boot();
  expect(await next.command('sync')).toMatchObject({ phase: 'paused', files: 4, pending: 8 });
  await next.command('resume');
  expect((await until(next, 'idle')).complete).toBe(3);
  expect(calls).toHaveLength(12);
  expect(new Set(calls).size).toBe(12);
});
it('磁盘空间保护与恢复', async () => {
  let space = 0;
  const { boot } = setup(
    [1],
    async () => ok(),
    async () => space,
  );
  const c = boot();
  await c.command('all');
  expect((await until(c, 'space')).files).toBe(0);
  space = 1e9;
  await c.command('resume');
  expect((await until(c, 'idle')).files).toBe(4);
});
it('官方缺图跨启动冷却，手动重试可恢复', async () => {
  let calls = 0,
    missing = true;
  const { boot } = setup([1], async () => {
    calls++;
    return missing ? new Response(null, { status: 404 }) : ok();
  });
  const c = boot();
  await c.command('all');
  expect((await until(c, 'idle')).missing).toBe(4);
  c.close();
  const next = boot();
  await next.command('all');
  expect(calls).toBe(12);
  missing = false;
  await next.command('retry');
  expect((await until(next, 'idle')).complete).toBe(1);
});
it('网络错误后可继续，也可取消', async () => {
  let offline = true;
  const { boot } = setup([1, 2, 3], async () => {
    if (offline) throw Error('offline');
    return ok();
  });
  const c = boot();
  await c.command('all');
  await until(c, 'offline');
  offline = false;
  await c.command('resume');
  expect((await until(c, 'idle')).files).toBe(12);
  await c.command('clear');
  await c.command('all');
  expect((await c.command('cancel')).pending).toBe(0);
  await delay(60);
});

it('首选节点失败后后续请求优先走成功节点', async () => {
  const hosts: string[] = [];
  const { boot } = setup([1], async (url) => {
    const host = new URL(url).hostname;
    hosts.push(host);
    return host.includes('fastly') ? new Response(null, { status: 503 }) : ok();
  });
  const c = boot();
  await c.handle(new Request('steamcover://hero/1'));
  await c.handle(new Request('steamcover://cover/1'));
  expect(hosts).toHaveLength(3);
  expect(hosts[1]).toBe(hosts[2]);
});
it('退出后继续未完成的任务，关闭自动继续时等待手动操作', async () => {
  for (const resume of [true, false]) {
    const { boot } = setup([11, 12], async () => ok());
    const c = boot();
    await c.command('restart', resume);
    await c.command('all');
    c.close();
    const next = boot();
    const s = await next.command('sync');
    if (!resume) {
      expect(s.phase).toBe('paused');
      await next.command('resume');
    }
    expect((await until(next, 'idle')).complete).toBe(2);
  }
});

it('uses hashed paths returned by the store and persists the poster for offline reuse', async () => {
  const hash = 'a'.repeat(40);
  const { artwork } = parseMetadata({
    assets: {
      library_capsule: hash + '/library_600x900_schinese.jpg',
      main_capsule: hash + '/capsule_616x353.jpg',
    },
  });
  const urls: string[] = [];
  const { dir } = setup([1], async () => ok());
  const store = { imageIds: () => [1], setMeta: () => {}, getMeta: () => null, artworkFor: () => artwork };
  const boot = () => {
    const c = new CoverCache(
      dir,
      async (url) => {
        urls.push(url);
        return ok();
      },
      store,
    );
    caches.push(c);
    return c;
  };
  const cache = boot();
  const req = new Request('steamcover://poster/1');
  expect((await cache.handle(req)).ok).toBe(true);
  await cache.handle(new Request('steamcover://capsule/1'));
  expect(urls.map((x) => new URL(x).pathname)).toEqual([
    '/store_item_assets/steam/apps/1/' + hash + '/library_600x900_schinese.jpg',
    '/store_item_assets/steam/apps/1/' + hash + '/capsule_616x353.jpg',
  ]);
  cache.close();
  const next = boot();
  expect((await next.command('sync')).counts).toEqual([1, 0, 0, 1]);
  expect((await next.handle(req)).ok).toBe(true);
  expect(urls).toHaveLength(2);
});
it('rejects untrusted paths and non-portrait JPEG responses', async () => {
  expect(
    parseMetadata({
      assets: {
        library_capsule: 'https://other.test/library_600x900.jpg',
        main_capsule: '../capsule_616x353.jpg',
      },
    }).artwork?.library_600x900,
  ).toBeUndefined();
  const { boot, dir } = setup(
    [1],
    async () =>
      new Response(new Uint8Array([255, 216, 255, 192, 0, 11, 8, 1, 97, 2, 104, 1, 1, 17, 0, 255, 217]), {
        headers: { 'content-type': 'image/jpeg' },
      }),
  );
  expect((await boot().handle(new Request('steamcover://poster/1'))).ok).toBe(false);
  expect(fs.readdirSync(dir)).toEqual([]);
});

it('retries a missing poster immediately when metadata supplies a new path', async () => {
  const { dir } = setup([1], async () => ok());
  let filename = 'library_600x900.jpg';
  const calls: string[] = [];
  const cache = new CoverCache(
    dir,
    async (url) => {
      calls.push(url);
      return url.includes('b'.repeat(40)) ? ok() : new Response(null, { status: 404 });
    },
    {
      imageIds: () => [1],
      getMeta: () => null,
      setMeta: () => {},
      artworkFor: () => ({ library_600x900: filename }),
    },
  );
  caches.push(cache);
  const req = new Request('steamcover://poster/1');
  expect((await cache.handle(req)).status).toBe(404);
  expect((await cache.handle(req)).status).toBe(404);
  expect(calls).toHaveLength(3);
  filename = 'b'.repeat(40) + '/library_600x900.jpg';
  expect((await cache.handle(req)).ok).toBe(true);
  expect(calls).toHaveLength(4);
});

it('扫描时仅清理本软件中断的图片临时文件，保留其他文件和目录', async () => {
  const {boot,dir} = setup([10],async()=>ok());
  const kept = ['notes.jpg.part','0.jpg.part','10.png.part','library_hero-10.jpg.part.bak','11.jpg.part'];
  for (const name of [...kept.slice(0,-1),'10.jpg.part','library_hero-10.jpg.part']) {
    fs.writeFileSync(path.join(dir,name),'partial');
  }
  fs.mkdirSync(path.join(dir,'11.jpg.part'));
  const c = boot();
  await c.command('sync');
  expect(fs.readdirSync(dir).sort()).toEqual(kept.sort());
  expect(await c.stats()).toEqual({files:0,bytes:0});
});

it('已有临时文件是硬链接时不会写入或移除原文件', async () => {
  const {boot,dir} = setup([1],async()=>ok());
  const source = path.join(dir,'source');
  const link = path.join(dir,'1.jpg.part');
  fs.writeFileSync(source,'untouched');
  fs.linkSync(source,link);
  const c = boot();
  await c.command('sync');
  expect((await c.handle(new Request('steamcover://cover/1'))).ok).toBe(true);
  await c.clear();
  for (const file of [source,link]) expect(fs.readFileSync(file,'utf8')).toBe('untouched');
});

it('退出时仍在下载的图片不会在关闭后落盘，重启可以重试', async () => {
  let release!:()=>void;
  const block = new Promise<void>(resolve=>{release=resolve;});
  let calls = 0;
  const {boot,dir} = setup([1],async()=>{
    calls++;
    await block;
    return ok();
  });
  const c = boot();
  const req = new Request('steamcover://hero/1');
  const old = c.handle(req);
  try {
    await vi.waitFor(()=>expect(calls).toBe(1));
    c.close();
  } finally { release(); }
  await old;
  expect(fs.readdirSync(dir)).toEqual([]);
  const next = boot();
  expect((await next.handle(req)).ok).toBe(true);
  expect((await next.stats()).files).toBe(1);
  expect(calls).toBe(2);
});

it('写入后改名失败不会遗留部分文件，也不会删除同名目录', async () => {
  const {boot,dir} = setup([1],async()=>ok());
  fs.mkdirSync(path.join(dir,'1.jpg'));
  const c = boot();
  expect((await c.handle(new Request('steamcover://cover/1'))).ok).toBe(true);
  expect(fs.readdirSync(dir)).toEqual(['1.jpg']);
  expect((await c.stats()).files).toBe(0);
});

it('四路并发在空间边界不会同时使用最后一份磁盘余量', async () => {
  const MiB = 1024 * 1024;
  const {boot,dir} = setup([10],async()=>ok(),async()=>{
    const used = fs.readdirSync(dir).reduce((n,file)=>n+fs.statSync(path.join(dir,file)).size,0);
    await delay(20);
    return 515 * MiB - used;
  });
  const c = boot();
  await c.command('sync');
  const jobs = ['hero','capsule','cover','poster'].map(kind=>c.handle(new Request('steamcover://'+kind+'/10')));
  expect((await Promise.all(jobs)).every(r=>r.ok)).toBe(true);
  expect((await c.stats()).files).toBe(1);
});

it('暂停时不把官方暂缺列入可继续的任务，普通失败仍可立即重试', async () => {
  let release!:()=>void;
  const block = new Promise<void>(resolve=>{release=resolve;});
  let attempts = 0;
  const {boot} = setup([1,2],async url=>{
    attempts++;
    await block;
    if (url.endsWith('/header.jpg')) return new Response(null,{status:404});
    if (url.endsWith('/library_hero.jpg')) return new Response(null,{status:503});
    return ok();
  });
  const c = boot();
  await c.command('all');
  try {
    await vi.waitFor(()=>expect(attempts).toBe(4));
    await c.command('pause');
  } finally { release(); }
  await vi.waitFor(async()=>expect(await c.command('status')).toMatchObject({files:2,missing:1,failed:1}));
  expect((await c.command('status')).pending).toBe(5);
  c.close();
  const next = boot();
  expect(await next.command('sync')).toMatchObject({phase:'paused',pending:5});
  expect((await next.command('resume')).pending).toBe(5);
  await until(next,'idle');
});
