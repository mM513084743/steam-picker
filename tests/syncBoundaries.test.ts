import { afterEach, expect, it, vi } from 'vitest';
import type { FetchLike } from '../src/core/familyGateway';
import { AppDatabase } from '../src/main/db';
import { syncOwnedGames } from '../src/main/ownedSync';
import { fetchTagList } from '../src/main/storeApi';
import { makeApp, makeSnapshot, ME, OTHER } from './helpers';

const shared = (appid: number, raw: number) =>
  makeApp({ appid, rt_playtime_raw: raw, owner_steamids: [OTHER], owned_by_me: false });

function direct(db: AppDatabase, profileId: number, extra: number, minutes: number) {
  const fetchImpl: FetchLike = async url => {
    const games = [{ appid: 11, playtime_forever: 60 }];
    if (url.includes('include_family_licenses')) games.push({ appid: extra, playtime_forever: minutes });
    return Response.json({ response: { games } });
  };
  return syncOwnedGames({ db, profileId, steamid: ME, apiKey: 'a'.repeat(32), fetchImpl, allowDirectBuild: true });
}

it.each([3, 5000])('D1 · %i 款库直连新增的共享游戏无法替自己背书，重试也不改变其他时长', async size => {
  const db = new AppDatabase(':memory:');
  try {
    const { profileId } = db.importSnapshot(makeSnapshot(ME, [
      makeApp({ appid: 11 }), ...Array.from({ length: size - 1 }, (_, i) => shared(i + 1000, i % 2 ? 0 : 480)),
    ]), { source: 'embedded' });
    for (const addedGames of [1, 0]) {
      expect(await direct(db, profileId, 100, 12)).toMatchObject({
        ok: true, addedGames, extraPlaytimeChecked: 0, trustVerified: false, playtimeTrusted: false,
      });
      const games = db.getLibrary(profileId).games;
      expect(games.filter(g => g.playtimeMinutes === null)).toHaveLength(size - 1);
      expect(games.find(g => g.appid === 100)?.playtimeMinutes).toBe(12);
    }
  } finally { db.close(); }
}, 15000);

it.each([[120, true], [10, false]] as const)('D1 · 独立的家庭库样本仍可校验，保留原始时长，API 返回 %i 分钟', async (minutes, trusted) => {
  const db = new AppDatabase(':memory:');
  try {
    const { profileId } = db.importSnapshot(makeSnapshot(ME, [
      makeApp({ appid: 11 }), shared(100, 100), shared(101, 420),
    ]), { source: 'import', playtimeTrusted: !trusted });
    expect(await direct(db, profileId, 100, minutes)).toMatchObject({
      ok: true, extraPlaytimeChecked: 1, playtimeTrusted: trusted, trustVerified: trusted,
    });
    expect(db.getRawPlaytimeMap(profileId).get(100)?.rtRaw).toBe(100);
    expect(db.getLibrary(profileId).games.find(g => g.appid === 101)?.playtimeMinutes).toBe(trusted ? 420 : null);
    // 后续直连仍可更新单款 API 时长，不再使用直连生成的档案作为独立数据源。
    expect(await direct(db, profileId, 100, 120)).toMatchObject({ extraPlaytimeChecked: 0, playtimeTrusted: trusted });
  } finally { db.close(); }
});

it('重新导入本地导出的档案不把合并过的时长当成独立家庭样本', async () => {
  const db = new AppDatabase(':memory:');
  try {
    const { profileId } = db.importSnapshot(makeSnapshot(ME, [makeApp({appid:11}), shared(100, 100)]), {source:'import'});
    db.importSnapshot(db.exportSnapshot(profileId)!, {source:'import'});
    expect(await direct(db, profileId, 100, 120)).toMatchObject({
      extraPlaytimeChecked:0, trustVerified:false, playtimeTrusted:false,
    });
    expect(db.getRawPlaytimeMap(profileId).get(100)?.rtRaw).toBe(100);
  } finally { db.close(); }
});

afterEach(() => { vi.useRealTimers(); });

it.each(['headers', 'body'])('D3 · 等待 %s 时也能中断不响应 AbortSignal 的请求，按上限重试', async stage => {
  vi.useFakeTimers();
  const signals: AbortSignal[] = [];
  const stuck: FetchLike = async (_url, init) => {
    signals.push(init!.signal!);
    const pending = new Promise<never>(() => {});
    if (stage === 'headers') return pending;
    return Object.assign(new Response(), { text: () => pending });
  };
  const task = fetchTagList(stuck, 'english', { timeoutMs: 35, retries: 1, retryDelayMs: 5 });
  const assertion = expect(task).rejects.toThrow(/超时/);
  await vi.advanceTimersByTimeAsync(80);
  await assertion;
  expect(signals.map(signal => signal.aborted)).toEqual([true, true]);
  expect(vi.getTimerCount()).toBe(0);
  const result = await fetchTagList(async () => Response.json({ response: { tags: [{tagid: 1, name: 'Test'}] } }), 'english');
  expect(result.tags).toHaveLength(1);
  expect(vi.getTimerCount()).toBe(0);
});
