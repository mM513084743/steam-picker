import { expect, it, afterEach, vi } from 'vitest';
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
const ok = () => new Response(new Uint8Array([255, 216, 255, 217]), { headers: { 'content-type': 'image/jpeg' } });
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
it('三种图片共享四个下载槽，新增和移除后只处理差量', async () => {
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
  expect(calls).toBe(12);
  ids.splice(0, 1, 5);
  await c.command('sync');
  expect((await until(c, 'idle')).unused).toBe(3);
  expect((await c.command('clean')).files).toBe(12);
  expect(calls).toBe(15);
  c.close();
  const s = await boot().command('sync');
  expect(s.prompt).toBe(false);
  expect(s.complete).toBe(4);
});
it('暂停和退出保留剩余任务，重启不重新下载已有图片', async () => {
  let calls = 0;
  const { boot } = setup([10, 11, 12], async () => {
    calls++;
    await delay(15);
    return ok();
  });
  const c = boot();
  await c.command('all');
  await vi.waitFor(() => expect(calls).toBeGreaterThan(0), { interval: 2 });
  await c.command('pause');
  await delay(100);
  c.close();
  const next = boot();
  expect((await next.command('sync')).phase).toBe('paused');
  await next.command('resume');
  expect((await until(next, 'idle')).complete).toBe(3);
  expect(calls).toBe(9);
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
  expect((await until(c, 'idle')).files).toBe(3);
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
  expect((await until(c, 'idle')).missing).toBe(3);
  c.close();
  const next = boot();
  await next.command('all');
  expect(calls).toBe(9);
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
  expect((await until(c, 'idle')).files).toBe(9);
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
