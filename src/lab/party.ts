import type { GameView } from '../shared/types';
import { isGameLike, isInBasePool } from '../core/picker';
import { timeBucket } from '../core/libraryOverview';
import { parseCalendarDay } from '../core/reportPeriod';

export const modes = { coop: '在线合作', pvp: '在线对战', local: '本地多人', remote: '远程同乐' };
export type Mode = keyof typeof modes;
export type Seats = Partial<Record<Mode, number | null>>; // null means supported, capacity unknown
export type SharedGame = { appid: number; installed?: boolean; minutes?: number; recent?: number };
export type Share = { format: 'pickdeck-party-1'; date: string; games: SharedGame[] };
export type Companion = { label: string } & (
  { status: 'visible'; list: Share } | { status: 'private' | 'failed' }
);
export const maxShareBytes = 4 * 1024 * 1024;
const validId = (id: unknown): id is number =>
  typeof id === 'number' && Number.isInteger(id) && id > 0 && id <= 4294967295 && id !== 480;
function only(obj: unknown, keys: string[]): obj is Record<string, unknown> {
  return (
    !!obj && typeof obj === 'object' && !Array.isArray(obj) && Object.keys(obj).every((k) => keys.includes(k))
  );
}
const minutesOK = (n: unknown, max: number) =>
  typeof n === 'number' && Number.isInteger(n) && n >= 0 && n <= max;

// A share is a positive list, never evidence that the sender lacks a game.
// Do not attach user names, Steam IDs, personal notes or raw file paths.
export function parseShare(text: string): Share {
  if (
    typeof text !== 'string' ||
    text.length > maxShareBytes ||
    new TextEncoder().encode(text).length > maxShareBytes
  )
    throw Error('清单超过 4 MB');
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch {
    throw Error('无法读取联机清单');
  }
  if (
    !only(data, ['format', 'date', 'games']) ||
    data.format !== 'pickdeck-party-1' ||
    typeof data.date !== 'string' ||
    !Array.isArray(data.games) ||
    data.games.length > 50000
  )
    throw Error('清单版本、字段或数量不符合要求');
  parseCalendarDay(data.date);
  const seen = new Set<number>();
  const games: SharedGame[] = [];
  for (const row of data.games) {
    if (!only(row, ['appid', 'installed', 'minutes', 'recent']) || !validId(row.appid) || seen.has(row.appid))
      throw Error('游戏编号无效、重复或含有额外字段');
    if (
      ('installed' in row && typeof row.installed !== 'boolean') ||
      ('minutes' in row && !minutesOK(row.minutes, 4294967295)) ||
      ('recent' in row &&
        (!minutesOK(row.recent, 14 * 24 * 60) ||
          (typeof row.minutes === 'number' && Number(row.recent) > row.minutes)))
    )
      throw Error('游戏状态或时长无效');
    seen.add(row.appid);
    games.push(row as SharedGame);
  }
  return { format: 'pickdeck-party-1', date: data.date, games };
}

export function shareSelected(
  games: readonly GameView[],
  selected: readonly number[],
  date: string,
  fields: { installed?: boolean; minutes?: boolean } = {},
) {
  const own = new Map(
    games.filter((g) => validId(g.appid) && isGameLike(g) && g.ownedByMe).map((g) => [g.appid, g]),
  );
  const rows = selected.map((appid) => {
    const game = own.get(appid);
    if (!game) throw Error('只能分享勾选的自有游戏');
    const row: SharedGame = { appid };
    if (fields.installed === true) row.installed = game.fullyInstalled;
    if (fields.minutes === true && timeBucket(game) !== 'unknown') row.minutes = game.playtimeMinutes!;
    return row;
  });
  return parseShare(JSON.stringify({ format: 'pickdeck-party-1', date, games: rows }));
}

export function partyReport(
  library: readonly GameView[],
  friends: readonly Companion[],
  seats: ReadonlyMap<number, Seats>,
  asOf: string,
) {
  parseCalendarDay(asOf);
  if (!friends.length || friends.length > 15 || new Set(friends.map((c) => c.label)).size !== friends.length)
    throw Error('请选择 1 至 15 位不同的小队成员');
  const inputSize = friends.reduce((n, f) => n + (f.status === 'visible' ? f.list.games.length : 0), 0);
  if (inputSize > 100000) throw Error('小队清单合计超过十万项，请缩小分享范围');
  const visible = friends.flatMap((c) =>
    c.status === 'visible'
      ? [{ label: c.label, date: c.list.date, games: new Map(c.list.games.map((g) => [g.appid, g])) }]
      : [],
  );
  const unavailable = friends.filter((c) => c.status !== 'visible').map((c) => c.label);
  const lookups = new Map(library.filter((g) => validId(g.appid) && isGameLike(g)).map((g) => [g.appid, g]));
  const ids = new Set([...lookups.keys(), ...visible.flatMap((f) => Array.from(f.games.keys()))]);
  const rows = Array.from(ids, (appid) => {
    const me = lookups.get(appid);
    const yes = visible.flatMap((f) => (f.games.has(appid) ? [f.games.get(appid)!] : []));
    const missing = visible.filter((f) => !f.games.has(appid)).map((f) => f.label);
    if (!me?.ownedByMe) missing.unshift('我');
    // Recent minutes belong to a 14-day window with a specific ending date.
    // Older or future lists still provide positive ownership and lifetime facts.
    const recent = visible.flatMap((f) => {
      const value = f.date === asOf ? f.games.get(appid)?.recent : undefined;
      return value === undefined ? [] : [value];
    });
    const lifetime = yes.flatMap((g) => (g.minutes === undefined ? [] : [g.minutes]));
    const total = (arr: number[]) => (arr.length ? arr.reduce((n, v) => n + v, 0) : null);
    const players = recent.filter((v) => v > 0).length;
    const supported = seats.get(appid) ?? {};
    const candidate = !!me && isInBasePool(me) && !me.completed;
    const all = missing.length === 0 && unavailable.length === 0;
    const fresh = all && !!me && timeBucket(me) === 'zero' && yes.every((g) => g.minutes === 0);
    const match = (Object.keys(modes) as Mode[]).flatMap((mode) => {
      const capacity = supported[mode];
      if (
        capacity === undefined ||
        (capacity !== null && (!Number.isInteger(capacity) || capacity < friends.length + 1))
      )
        return [];
      const host = mode === 'local' || mode === 'remote';
      return [{ mode, capacity, host, canTry: candidate && (host ? !!me.ownedByMe : all) }];
    });
    return {
      appid,
      name: me?.name ?? 'AppID ' + appid,
      listed: yes.length,
      recentSamples: recent.length,
      lifetimeSamples: lifetime.length,
      players: recent.length ? players : null,
      recent: total(recent),
      minutes: total(lifetime),
      missing,
      all,
      oneShort: missing.length === 1 && !unavailable.length,
      fresh,
      match,
      owned: !!me?.ownedByMe,
      shared: !!me?.familyOnly,
      hiddenGem: candidate && !!me?.ownedByMe && timeBucket(me) === 'zero' && players >= 2,
      installedTogether: all && !!me?.fullyInstalled && yes.every((g) => g.installed === true),
    };
  });
  const rank = (key: 'listed' | 'players' | 'minutes' | 'recent') =>
    rows.filter((r) => r.listed && r[key] !== null).sort((a, b) => b[key]! - a[key]! || a.appid - b.appid);
  return {
    rows,
    unavailable,
    visible: visible.length,
    dates: visible.map((f) => f.date),
    recentAsOf: asOf,
    otherPeriods: visible.filter((f) => f.date !== asOf).map((f) => f.label),
    popular: rank('listed'),
    active: rank('players'),
    recent: rank('recent'),
    lifetime: rank('minutes'),
    gems: rank('players').filter((r) => r.hiddenGem),
  };
}
