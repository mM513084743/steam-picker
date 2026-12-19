import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { FetchLike } from '../src/core/familyGateway';
import { AppDatabase } from '../src/main/db';
import { syncStoreData } from '../src/main/storeSync';
import { ME, makeApp, makeSnapshot } from './helpers';

function jsonResponse(body: unknown): Response {
  return new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } });
}

function tagList(tags: { tagid: number; name: string }[]) {
  return jsonResponse({ response: { tags, version_hash: 'test-hash' } });
}

describe('syncStoreData', () => {
  let db: AppDatabase;
  let profileId: number;

  beforeEach(() => {
    db = new AppDatabase(':memory:');
    const imported = db.importSnapshot(
      makeSnapshot(ME, [
        makeApp({ appid: 100, name: 'Game A' }),
        makeApp({ appid: 200, name: 'Region Locked' }),
        makeApp({ appid: 300, name: 'Game C' }),
      ]),
      { source: 'import' },
    );
    profileId = imported.profileId;
  });

  afterEach(() => {
    db.close();
  });

  it('商店明确返回不可用（success=15, appid=0）的应用单独归类，不计入网络失败，也不阻断同步', async () => {
    const requestedBatches: number[][] = [];
    const fetchImpl: FetchLike = async (input) => {
      const url = new URL(input);
      if (url.pathname.includes('GetTagList')) {
        const lang = url.searchParams.get('language');
        return tagList([{ tagid: 1, name: lang === 'schinese' ? '动作' : 'Action' }]);
      }
      if (url.pathname.includes('GetItems')) {
        const payload = JSON.parse(url.searchParams.get('input_json') ?? '{}') as { ids: { appid: number }[] };
        const ids = payload.ids.map((x) => x.appid);
        requestedBatches.push(ids);
        return jsonResponse({
          response: {
            store_items: ids.map((id) =>
              id === 200
                ? { item_type: 0, id, success: 15, appid: 0, visible: false, name: '' }
                : { item_type: 0, id, appid: id, success: 1, visible: true, name: `中文名${id}`, type: 0, tagids: [1] },
            ),
          },
        });
      }
      return new Response('not found', { status: 404 });
    };

    const first = await syncStoreData({
      db,
      profileId,
      fetchImpl,
      countryCode: 'US',
      force: true,
      sleep: async () => {},
    });
    expect(first.ok).toBe(true);
    expect(first.succeeded).toBe(2);
    expect(first.failed).toBe(0);
    expect(first.failedAppids).toEqual([]);
    expect(first.unavailable).toBe(1);
    expect(first.unavailableAppids).toEqual([200]);
    expect(first.partial).toBe(false);
    expect(first.message).toContain('已同步 2 个');
    expect(first.message).toContain('1 个在当前商店地区不可用');
    expect(first.message).not.toContain('网络失败');

    const lib = db.getLibrary(profileId);
    expect(lib.stats.tagsSynced).toBe(2);
    expect(lib.stats.tagsMissing).toBe(1);
    const gameA = lib.games.find((g) => g.appid === 100)!;
    expect(gameA.nameSchinese).toBe('中文名100');
    expect(gameA.tags.map((t) => t.tagid)).toEqual([1]);
    expect(lib.games.find((g) => g.appid === 200)!.nameSchinese).toBeNull();

    // 增量同步只请求未同步的 200；它仍被归类为“地区不可用”，不是“所有批次均失败”
    requestedBatches.length = 0;
    const retry = await syncStoreData({
      db,
      profileId,
      fetchImpl,
      countryCode: 'US',
      force: false,
      sleep: async () => {},
    });
    expect(requestedBatches).toEqual([[200]]);
    expect(retry.ok).toBe(true);
    expect(retry.processed).toBe(1);
    expect(retry.succeeded).toBe(0);
    expect(retry.failed).toBe(0);
    expect(retry.unavailable).toBe(1);
    expect(retry.unavailableAppids).toEqual([200]);
    expect(retry.error).toBeUndefined();
    expect(retry.message).toContain('当前商店地区不可用');
  });

  it('网络失败时全部批次失败，计入 failed 并返回可读错误', async () => {
    const fetchImpl: FetchLike = async (input) => {
      const url = new URL(input);
      if (url.pathname.includes('GetTagList')) return tagList([{ tagid: 1, name: '动作' }]);
      throw new Error('fetch failed');
    };
    const summary = await syncStoreData({
      db,
      profileId,
      fetchImpl,
      countryCode: 'US',
      force: true,
      sleep: async () => {},
    });
    expect(summary.ok).toBe(false);
    expect(summary.succeeded).toBe(0);
    expect(summary.failed).toBe(3);
    expect(summary.failedAppids.sort((a, b) => a - b)).toEqual([100, 200, 300]);
    expect(summary.unavailable).toBe(0);
    expect(summary.error).toContain('网络失败');
    expect(db.getLibrary(profileId).stats.tagsSynced).toBe(0);
  });
});
