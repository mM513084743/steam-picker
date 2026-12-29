import { defaults, rankPool, sample } from '../core/batch';
import { timeBucket } from '../core/libraryOverview';
import type { GameView } from '../shared/types';
import { isInBasePool } from '../core/picker';

export const approaches = { random: '完全随机', balanced: '当前推荐', taste: '按偏好试试' };
export type Approach = keyof typeof approaches;
export type Vote = { appid: number; vote: -1 | 0 | 1 };
export type Session = { minutes?: number; stage?: 'playing' | 'finished' | 'paused' | 'endless' };
export function seeded(seed: number) {
  if (!Number.isSafeInteger(seed)) throw Error('无效种子');
  let state = seed >>> 0;
  const next = () => (state = (Math.imul(state, 1664525) + 1013904223) >>> 0) / 2 ** 32;
  return Object.assign(next, { cursor: () => state });
}
export function eligible(library: readonly GameView[]) {
  return [
    ...new Map(
      library
        .filter(
          (g) =>
            Number.isInteger(g.appid) &&
            g.appid > 0 &&
            g.appid <= 0xffffffff &&
            g.appid !== 480 &&
            isInBasePool(g) &&
            !g.completed,
        )
        .map((g) => [g.appid, g]),
    ).values(),
  ];
}
export function sessionPool(
  games: readonly GameView[],
  sessions: ReadonlyMap<number, Session>,
  budget: number | null,
) {
  if (budget !== null && (!Number.isInteger(budget) || budget < 1 || budget > 1440))
    throw Error('单局时间应为 1 至 1440 分钟');
  const candidates = eligible(games).filter((g) => sessions.get(g.appid)?.stage !== 'finished');
  const known = (g: GameView) => {
    const v = sessions.get(g.appid)?.minutes;
    return v !== undefined && Number.isInteger(v) && v > 0 && v <= 1440 ? v : null;
  };
  const unknown = candidates.filter((g) => known(g) === null).length;
  return {
    games: budget === null ? candidates : candidates.filter((g) => (known(g) ?? Infinity) <= budget),
    unknown,
  };
}

// Explicit last vote per game. Ignore implicit "no" signals such as a miss,
// missing tags, a short session or a locked slot. No write to user preferences.
export function explore(
  games: readonly GameView[],
  votes: readonly Vote[],
  now: number,
  seed: number,
  size = 3,
  trials = 200,
) {
  if (
    !Number.isInteger(size) ||
    size < 1 ||
    size > 10 ||
    !Number.isInteger(trials) ||
    trials < 1 ||
    trials > 10000
  )
    throw Error('样本数量无效');
  const same = eligible(games);
  if (same.length * trials * size > 16000000) throw Error('请减少试抽次数');
  const byId = new Map(same.map((g) => [g.appid, g]));
  const current = new Map(votes.map((v) => [v.appid, v.vote]));
  const scores = new Map<number, number>();
  for (const [id, v] of current) {
    if (v !== 1 && v !== -1) continue;
    const tags = byId.get(id)?.tags.slice(0, 4) ?? [];
    for (const tid of new Set(tags.map((t) => t.tagid))) scores.set(tid, (scores.get(tid) ?? 0) + v);
  }
  const settings = defaults();
  const base = rankPool(same, settings, {}, {}, now).items;
  const pools = {
    random: rankPool(same, { ...settings, equal: true }, {}, {}, now).items,
    balanced: base,
    taste: base.map((item) => {
      const tags = byId
        .get(item.id)!
        .tags.slice(0, 4)
        .map((t) => ({ name: t.name, score: scores.get(t.tagid) ?? 0 }));
      const affinity = tags.reduce((sum, t) => sum + t.score, 0);
      const mult = Math.max(0.5, Math.min(2, 1 + affinity * 0.25));
      if (mult === 1) return item;
      const explain = tags.find((t) => t.score * affinity > 0)!;
      return {
        ...item,
        weight: item.weight * mult,
        reasons: [explain.name + (mult > 1 ? ' · 你喜欢这类' : ' · 降低出现频率'), ...item.reasons],
      };
    }),
  };
  const favored = new Set(
    same.filter((g) => g.tags.slice(0, 4).some((t) => (scores.get(t.tagid) ?? 0) > 0)).map((g) => g.appid),
  );
  return (Object.keys(approaches) as Approach[]).map((key) => {
    const random = seeded(seed);
    const pool = pools[key];
    const first = sample(pool, size, [], new Set(), random).items;
    const exposure = new Set<number>();
    let cards = 0,
      unplayed = 0,
      liked = 0;
    for (let i = 0; i < trials; i++) {
      const items = i === 0 ? first : sample(pool, size, [], new Set(), random).items;
      for (const { id } of items) {
        exposure.add(id);
        cards++;
        if (timeBucket(byId.get(id)!) === 'zero') unplayed++;
        if (favored.has(id)) liked++;
      }
    }
    return {
      key,
      first,
      cards,
      pool: pool.length,
      exposed: exposure.size,
      unplayed,
      liked,
      preferred: favored.size,
    };
  });
}

export type Observation = { appid: number; at: number; lastPlayed: number | null; minutes: number | null };
export type Choice = { appid: number; at: number };
// Seconds since epoch. One signal can belong to *more than one* selection.
// Only accept an increase bracketed inside the observation window or a known
// last-play timestamp. Never attribute session duration or causality.
export function followThrough(choices: Choice[], points: Observation[], asOf: number) {
  const end = (c: Choice) => c.at + 86400;
  const finite = (n: number | null): n is number => n !== null && Number.isSafeInteger(n) && n >= 0;
  if (!finite(asOf) || choices.some((c) => !finite(c.at) || c.at > asOf)) throw Error('选定时间无效');
  type Interval = [start: number, end: number];
  type Series = { picks: number[]; samples: Observation[]; times: Interval[]; gains: Interval[] };
  const games = new Map<number, Series>();
  choices.forEach((c, i) => {
    let group = games.get(c.appid);
    if (!group) {
      group = { picks: [], samples: [], times: [], gains: [] };
      games.set(c.appid, group);
    }
    group.picks.push(i);
  });
  for (const row of points) {
    if (finite(row.at) && row.at <= asOf) games.get(row.appid)?.samples.push(row);
  }
  // Each stream is ordered by both start and end. Only the first interval
  // starting on or after the lower bound can be the earliest complete one.
  function within(rows: Interval[], from: number, to: number) {
    let lo = 0,
      hi = rows.length;
    while (lo < hi) {
      const mid = Math.floor((lo + hi) / 2);
      if (rows[mid][0] < from) lo = mid + 1;
      else hi = mid;
    }
    return lo < rows.length && rows[lo][1] <= to;
  }
  const status: ('observed' | 'overlap' | 'pending' | 'unknown')[] = Array(choices.length);
  for (const { picks, samples, times, gains } of games.values()) {
    picks.sort((a, b) => choices[a].at - choices[b].at);
    samples.sort((a, b) => a.at - b.at);
    let before: Observation | undefined;
    for (const p of samples) {
      if (finite(p.lastPlayed) && p.lastPlayed <= p.at) times.push([p.lastPlayed - 1, p.lastPlayed]);
      if (!finite(p.minutes)) continue;
      if (before && finite(before.minutes) && p.at > before.at && p.minutes > before.minutes)
        gains.push([before.at, p.at]);
      before = p;
    }
    times.sort((a, b) => a[0] - b[0]);
    const has = (from: number, to: number) =>
      from < to && (within(times, from, to) || within(gains, from, to));
    picks.forEach((index, i) => {
      const choice = choices[index],
        until = end(choice);
      // All windows have the same span. The previous window ends latest
      // among earlier picks; the next one starts first among later picks.
      // A unique signal must fit in the interval left between those two.
      const from = i ? Math.max(choice.at, end(choices[picks[i - 1]])) : choice.at;
      const to = i + 1 < picks.length ? Math.min(until, choices[picks[i + 1]].at) : until;
      status[index] = has(from, to)
        ? 'observed'
        : has(choice.at, until)
          ? 'overlap'
          : asOf < until
            ? 'pending'
            : 'unknown';
    });
  }
  return choices.map((c, i) => ({ ...c, status: status[i] }) as const);
}
