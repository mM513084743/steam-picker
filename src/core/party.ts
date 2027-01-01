import type { GameView } from '../shared/types';
import { isGameLike, isInBasePool } from './picker';
import { timeBucket } from './libraryOverview';
import { parseCalendarDay } from './reportPeriod';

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

// Laboratory reports may contain a recent-playtime field. The desktop
// neither needs it nor promises to keep it when saving an offline team.
export function desktopShare(text:string):Share {
  const list = parseShare(text);
  return {...list,games:list.games.map(({appid,installed,minutes})=>({
    appid,...(installed===undefined ? {} : {installed}),...(minutes===undefined ? {} : {minutes}),
  }))};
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
  includeRanks = true,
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
    !includeRanks ? [] : rows.filter((r) => r.listed && r[key] !== null).sort((a, b) => b[key]! - a[key]! || a.appid - b.appid);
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

export type Member = { label: string; list: Share; active: boolean };
export const ownerships = {
  all:'全员列出', oneShort:'差一人', fresh:'全员没玩过', installedTogether:'全员已安装', host:'由我主持',
};
export type Ownership = keyof typeof ownerships;
export type PartyFilter = { ownership:Ownership; mode:'any'|Mode };
export type Squad = PartyFilter & { members: Member[] };
export const emptySquad = ():Squad => ({members:[],ownership:'all',mode:'any'});

export function memberName(value:unknown) {
  if (typeof value !== 'string' || !value.trim() || value.trim()==='我' || value.trim().length>24 ||
      /[\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/.test(value))
    throw Error('给好友取个 1 至 24 字的本地称呼，不能使用“我”');
  return value.trim();
}

// Validate even a saved squad on read. Never allow arbitrary snapshot fields,
// account identifiers or file paths in the per-game data.
export function checkedSquad(data:unknown):Squad {
  if (!only(data,['members','mode','ownership']) || !Array.isArray(data.members) ||
      data.members.length>15 || typeof data.mode !== 'string' || typeof data.ownership !== 'string' ||
      !(data.mode === 'any' || Object.hasOwn(modes,data.mode)) || !Object.hasOwn(ownerships,data.ownership) ||
      (data.ownership === 'host' && !['local','remote','any'].includes(data.mode)))
    throw Error('小队格式无效或人数超过 15 人');
  const names = new Set<string>();
  let count = 0;
  const members = data.members.map(m=>{
    if (!only(m,['label','list','active']) || typeof m.active !== 'boolean' || !m.list)
      throw Error('小队成员格式无效');
    const label = memberName(m.label);
    if (names.has(label)) throw Error('小队中已有这位好友，请换个称呼或更新原清单');
    names.add(label);
    const list = desktopShare(JSON.stringify(m.list));
    count += list.games.length;
    if (!list.games.length || count>100_000) throw Error('每份清单至少要有一款游戏，小队合计最多 10 万项');
    return {label,active:m.active,list};
  });
  return {members,mode:data.mode as Squad['mode'],ownership:data.ownership as Ownership};
}

export function storeSeats(games: readonly GameView[]) {
  const result = new Map<number,Seats>();
  for (const game of games) {
    const features = game.metadata?.features;
    if (!Array.isArray(features)) continue;
    const supported:Seats = {};
    if (features.includes('在线合作')) supported.coop = null;
    if (features.includes('在线对战')) supported.pvp = null;
    if (features.some(f=>['本地多人','本地合作','本地对战'].includes(f))) supported.local = null;
    if (features.includes('远程同乐')) supported.remote = null;
    if (Object.keys(supported).length) result.set(game.appid,supported);
  }
  return result;
}

export function squadMatches(games: readonly GameView[], members: Member[], today:string) {
  const active = members.filter(m=>m.active);
  if (!active.length) return [];
  const friends: Companion[] = active.map(({label,list})=>({label,list,status:'visible'}));
  const report = partyReport(games,friends,storeSeats(games),today,false);
  return report.rows.filter(r=>r.owned || r.listed);
}
export type PartyRow = ReturnType<typeof squadMatches>[number];

// Absence from a partial list does not prove non-ownership. "One short"
// remains a review list. Only an explicit host view can bypass intersection.
export function filteredParty(rows:PartyRow[],filter:PartyFilter,scanned:boolean) {
  const {ownership,mode} = filter;
  return rows.filter(row=>{
    const supported = row.match.filter(m=>mode==='any' || m.mode===mode);
    if (ownership==='host') return row.owned && supported.some(m=>m.host);
    if (ownership==='installedTogether' && !scanned) return false;
    return row[ownership] && (mode==='any' || supported.length>0);
  });
}
export function partyCandidates(games:GameView[],rows:PartyRow[],filter:PartyFilter) {
  if (filter.ownership==='oneShort') return [];
  const local = new Map(games.map(g=>[g.appid,g]));
  return rows.flatMap(row=>{
    const g = local.get(row.appid);
    const host = filter.ownership === 'host';
    if (!g?.ownedByMe || (!host && !row.all)) return [];
    if (host && !row.match.some(m=>m.host && (filter.mode==='any' || filter.mode===m.mode))) return [];
    return [g];
  });
}
