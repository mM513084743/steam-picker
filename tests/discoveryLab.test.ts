import { describe, expect, it } from 'vitest';
import { eligible, explore, sessionPool, followThrough } from '../src/lab/discovery';
import { catalog, noon, sessions, votes } from './lab/catalog';
import { makeGame } from './helpers';
const games = catalog();
describe('matched recommendation experiments', () => {
  it('compares the very same candidates, preserves exploration and ignores retracted feedback', () => {
    const list = [
      ...games,
      ...games,
      makeGame({ appid: 480 }),
      makeGame({ appid: 1, storeType: 'dlc' }),
      makeGame({ appid: 2, playable: false }),
    ];
    expect(eligible(list)).toHaveLength(22);
    const initial = structuredClone(list);
    const trial = explore(list, votes, noon / 1000, 2026, 3, 1000);
    for (const r of trial) {
      expect(r.exposed).toBe(22);
      expect(r.pool).toBe(22);
      expect(r.cards).toBe(3000);
      expect(new Set(r.first.map((g) => g.id)).size).toBe(3);
    }
    expect(trial[2].liked).toBeGreaterThan(trial[1].liked);
    expect(trial[0].unplayed).toBeLessThan(trial[1].unplayed);
    const none = explore(
      list,
      [...votes, ...votes.map((v) => ({ ...v, vote: 0 as const }))],
      noon / 1000,
      123,
    );
    expect(none[1]).toEqual({ ...none[2], key: 'balanced' });
    expect(list).toEqual(initial);
  });
  it('uses only volunteered session lengths, excludes unknowns only for a finite budget and copes with empty pools', () => {
    const plans = sessions(games);
    const all = sessionPool(games, plans, null);
    const quick = sessionPool(games, plans, 30);
    expect(quick.games.length).toBeLessThan(all.games.length);
    expect(quick.unknown).toBeGreaterThan(0);
    expect(quick.games.every((g) => plans.get(g.appid)!.minutes! <= 30)).toBe(true);
    expect(() => sessionPool(games, plans, 0)).toThrow();
    expect(explore([], votes, noon / 1000, 1)[0].cards).toBe(0);
    expect(() => explore(games, [], 0, 1, 11)).toThrow();
  });
  it('distinguishes ambiguous play signals, fresh launches, no evidence and pending windows', () => {
    const pick = (at: number, appid = 1) => ({ at, appid });
    const point = (at: number, lastPlayed: number | null, minutes: number | null, appid = 1) => ({
      at,
      lastPlayed,
      minutes,
      appid,
    });
    const observed = followThrough(
      [pick(100), pick(200), pick(100, 2), pick(90000), pick(700, 3)],
      [point(600, 500, 4), point(105, 105, null, 2), point(300000, 299999, 7), point(10000, null, 30, 3)],
      100000,
    );
    expect(observed.map((r) => r.status)).toEqual(['overlap', 'overlap', 'observed', 'pending', 'unknown']);
    expect(followThrough([pick(100)], [point(110, null, 22), point(100, null, 5)], 200)[0].status).toBe(
      'observed',
    );
    expect(followThrough([pick(100)], [point(80, null, 0), point(110, null, 10)], 100000)[0].status).toBe(
      'unknown',
    );
    expect(followThrough([pick(100)], [point(200, 201, 3), point(86501, 86501, 20)], 90000)[0].status).toBe(
      'unknown',
    );
    expect(() => followThrough([pick(500)], [], 499)).toThrow();
  });
});

it('uses whole observation intervals and keeps duplicate selections ambiguous at exact boundary times', () => {
  const pick = (at: number) => ({ at, appid: 3 });
  const stamp = (lastPlayed: number) => ({ at: 300000, appid: 3, lastPlayed, minutes: null });
  const found = followThrough(
    [pick(100000), pick(0), pick(100000), pick(1)],
    [stamp(100001), stamp(1), stamp(86401)],
    300000,
  );
  expect(found.map((row) => row.status)).toEqual(['overlap', 'observed', 'overlap', 'observed']);
  const point = (at: number, minutes: number) => ({ at, appid: 3, minutes, lastPlayed: null });
  const result = followThrough(
    [pick(0), pick(1)],
    [point(0, 10), point(86400, 20), point(86401, 30)],
    100000,
  );
  expect(result.map((row) => row.status)).toEqual(['overlap', 'observed']);
});

it('handles a dense history of ten thousand overlapping choices while preserving input order', () => {
  const choices = Array.from({ length: 10000 }, (_, i) => ({ appid: 901, at: i * 3600 })).reverse();
  const observations = choices.map((c) => ({
    appid: c.appid,
    at: c.at + 55,
    lastPlayed: c.at + 10,
    minutes: c.at / 3600 + 1,
  }));
  const output = followThrough(choices, observations, 36000000);
  expect(output.filter((x) => x.status === 'overlap')).toHaveLength(9999);
  expect(output.at(-1)).toEqual({ appid: 901, at: 0, status: 'observed' });
});
