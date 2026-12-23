import { it, expect, vi } from 'vitest';
import Database from 'better-sqlite3';
import { createInsights, parseDetails, recentSummary } from '../src/main/insights';
import { parseMetadata } from '../src/main/storeApi';
import { rankPool, defaults } from '../src/core/batch';
import { AppDatabase } from '../src/main/db';
import { mergeMetadata } from '../src/shared/ratings';
import { ME, makeSnapshot, makeApp, makeGame } from './helpers';
it('requires explicit recent window, validates percentages and counts', () => {
  expect(recentSummary('98% of the 7,202 user reviews in the last 30 days are positive')).toEqual({
    recent: 98,
    count: 7202,
  });
  for (const x of [
    '90% of 30 reviews',
    '102% of the 10 user reviews in the last 30 days are positive',
    '0% of the 0 user reviews in the last 30 days are positive',
  ])
    expect(() => recentSummary(x)).toThrow();
});
it('keeps language totals separate from global totals', () => {
  const m = parseMetadata({
    reviews: {
      summary_filtered: { review_count: 400, percent_positive: 80 },
      summary_language_specific: { review_count: 23, percent_positive: 65 },
    },
  });
  expect(m).toMatchObject({ positive: 80, reviews: 400, zhPositive: 65, zhCount: 23 });
});
it('rejects wrong IDs, invalid scores and unexpected image origins', () => {
  const data = {
    steam_appid: 22,
    metacritic: { score: 101 },
    screenshots: [
      { path_thumbnail: 'https://foo.invalid/apps/22/image.jpg' },
      { path_thumbnail: 'https://shared.akamai.steamstatic.com/apps/22/test.jpg' },
    ],
  };
  expect(() => parseDetails({ 21: { success: true, data } }, 21)).toThrow();
  const v = parseDetails({ 22: { success: true, data } }, 22);
  expect(v.mc).toBeUndefined();
  expect(v.screenshots).toHaveLength(1);
});
it('deduplicates, checks library ownership, refreshes independently and preserves stale data', async () => {
  const db = new Database(':memory:');
  try {
    db.exec('create table games(profile_id integer,appid integer);insert into games values(1,22)');
    const request = vi.fn(async () => ({ mc: 89 }));
    const get = createInsights(db, request);
    await expect(get(2, 22, 'mc', true)).rejects.toThrow();
    await expect(get(1, 22, 'unknown', true)).rejects.toThrow();
    expect((await get(1, 22, 'mc', false)).stale).toBe(true);
    expect(request).not.toHaveBeenCalled();
    await Promise.all([get(1, 22, 'mc', true), get(1, 22, 'mc', true)]);
    expect((await get(1, 22, 'mc', true)).mc).toBe(89);
    expect(request).toHaveBeenCalledTimes(1);
    db.exec('update game_insights set updated=1');
    request.mockRejectedValue(new Error('offline'));
    expect(await get(1, 22, 'mc', true)).toMatchObject({ mc: 89, stale: true });
    expect((await get(1, 22, 'recent', true)).recent).toBeUndefined();
  } finally {
    db.close();
  }
});
it('ratings are neutral by default, optional weighting respects equal draw', () => {
  const games = [makeGame({ appid: 1 }), makeGame({ appid: 2, metadata: { positive: 95, reviews: 100 } })];
  const pool = (p: Partial<ReturnType<typeof defaults>>) =>
    rankPool(games, { ...defaults(), ...p }, {}, {}, 1).items;
  expect(pool({})[0].weight).toBe(pool({})[1].weight);
  expect(pool({ scoreBonus: true })[1].weight).toBeGreaterThan(pool({})[1].weight);
  expect(pool({ scoreBonus: true, equal: true })[1].weight).toBe(1);
  expect(pool({ minScore: 90 }).map((x) => x.id)).toEqual([2]);
});

it('keeps inventory ratings together even when filling a missing description', () => {
  const base = {positive: 81, reviews: 400, updated: 123};
  const live = {updated: 456000, metadata: {description:'intro', positive:96, reviews:200, zhPositive:99, zhCount:80}};
  expect(mergeMetadata(base, live)).toEqual({...base, description:'intro'});
  const first = mergeMetadata(undefined, live);
  expect(first?.updated).toBe(456);
  const next = mergeMetadata(first, {updated:457000, metadata:{positive:90}});
  expect(next?.zhPositive).toBeUndefined();
  expect(next?.reviews).toBeUndefined();
  expect(mergeMetadata(next, live)).toBe(next);
});
it('uses cached total insights for eligibility and score bonus after reload', async () => {
  const db = new AppDatabase(':memory:');
  try {
    const id = db.importSnapshot(makeSnapshot(ME,[makeApp({appid:22})]),{source:'import'}).profileId;
    const load = createInsights(db.raw(),async()=>({metadata:{positive:96,reviews:1234}}));
    await load(id,22,'total',true);
    const games = db.getLibrary(id).games;
    const rank = (scoreBonus:boolean) => rankPool(games,{...defaults(),equal:false,minScore:90,scoreBonus},{},{},1800000000).items;
    expect(rank(true)).toHaveLength(1);
    expect(rank(true)[0]!.weight).toBeGreaterThan(rank(false)[0]!.weight);
  } finally { db.close(); }
});
