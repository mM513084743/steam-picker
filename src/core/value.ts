import { isGameLike } from './picker';
import { timeBucket } from './libraryOverview';
import type { GameView } from '../shared/types';

export const regions = { CN: 'CNY', HK: 'HKD', US: 'USD', DE: 'EUR' } as const;
export type Region = keyof typeof regions;
export type Money = { amount: number; amountInt: number; currency: string };
export type Deal = { price: Money; expiry: string | null; voucher?: string | null; timestamp?: string };
export type StoreLow = {price:Money; at:number};
export type PriceV3 = {
  id:string; historyLow:{all:Money|null}; deals:Deal[];
  // Presence (including null) selects Steam only. Never fill gaps with a
  // different store's minimum from the all-store prices endpoint.
  steamLow?:StoreLow|null; ambiguous?:true;
};
export type Feed = {
  country: Region;
  collectedMs: number;
  lookup: Record<string, string | null>; // POST /lookup/id/shop/61/v1
  prices: PriceV3[]; // POST /games/prices/v3
};
const idPattern = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;
export const gameId = (id: unknown) => (typeof id === 'string' && idPattern.test(id) ? id.toLowerCase() : null);
export const money = (m: Money | null | undefined, currency: string) => {
  if (
    !m ||
    m.currency !== currency ||
    !Number.isSafeInteger(m.amountInt) ||
    m.amountInt < 0 ||
    !Number.isFinite(m.amount) ||
    m.amount < 0 ||
    Math.abs(m.amount * 100 - m.amountInt) > 0.0001
  )
    return null;
  return m.amountInt;
};
// Only inventory valuation can opt into a broader definition. Zero is the
// original rule; compare the raw minutes, never a rounded display string.
export function validValueHours(value: unknown): value is number {
  return typeof value === 'number' && value >= 0 && value <= 1_000_000 && Number(value.toFixed(2)) === value;
}

export function unplayedForValue(game: GameView, belowHours: number) {
  const bucket = timeBucket(game);
  return bucket === 'zero' || (bucket !== 'unknown' && game.playtimeMinutes !== null &&
    game.playtimeMinutes / 60 < belowHours);
}

export const valueHoursLabel = (hours: number) => hours === 0 ? '仅 0 分钟' : '低于 ' + hours + ' 小时';

export const owned = (library: readonly GameView[]) =>
  Array.from(
    new Map(
      library
        .filter(
          (g) =>
            g.ownedByMe &&
            isGameLike(g) &&
            Number.isInteger(g.appid) &&
            g.appid > 0 &&
            g.appid <= 0xffffffff &&
            g.appid !== 480,
        )
        .map((g) => [g.appid, g]),
    ).values(),
  );

function chunks(input: string[]) {
  const out: string[][] = [];
  for (let i = 0; i < input.length; i += 200) out.push(input.slice(i, i + 200));
  return out;
}
// Pure request plan. No HTTP, credentials or real library access.
export function pricePlan(library: readonly GameView[], feed: Feed) {
  if (!Object.hasOwn(regions, feed.country)) throw Error('未支持的地区');
  const shopIds = owned(library).map((g) => 'app/' + g.appid);
  const gameIds = shopIds.map((k) => gameId(feed.lookup[k])).filter((id): id is string => id !== null);
  return {
    lookup: chunks(shopIds).map((body) => ({ path: '/lookup/id/shop/61/v1', body })),
    prices: chunks([...new Set(gameIds)]).map((body) => ({
      path: '/games/prices/v3?country=' + feed.country + '&vouchers=false',
      body,
    })),
  };
}

export function estimate(library: readonly GameView[], feed: Feed, region: Region, nowMs: number, belowHours = 0) {
  if (!validValueHours(belowHours)) throw Error('估值时长上限无效');
  if (!Object.hasOwn(regions, region) || feed.country !== region) throw Error('地区不同，不能合并估值');
  const currency = regions[region];
  const age = nowMs - feed.collectedMs;
  if (
    !Number.isSafeInteger(nowMs) ||
    !Number.isSafeInteger(feed.collectedMs) ||
    feed.collectedMs < 0 ||
    age < 0
  )
    throw Error('报价时间无效');
  const day = 86400000;
  let nextReview = age <= day ? feed.collectedMs + day + 1 :
    age <= 30 * day ? feed.collectedMs + 30 * day + 1 : null;
  const prices = new Map<string, PriceV3 | null>();
  for (const row of feed.prices) {
    const id = gameId(row?.id);
    if (!id) continue;
    prices.set(id, prices.has(id) || row.ambiguous ? null : row);
  }
  const games = owned(library);
  const counts = new Map<string, number>();
  for (const g of games) {
    const id = gameId(feed.lookup['app/' + g.appid]);
    if (id) counts.set(id, (counts.get(id) ?? 0) + 1);
  }
  const rows = games.map((g) => {
    const id = gameId(feed.lookup['app/' + g.appid]);
    const ambiguous = !!id && ((counts.get(id) ?? 0) > 1 || prices.get(id) === null);
    const quote = id && !ambiguous ? prices.get(id) : null;
    let current: number | null = null;
    if (age <= day && Array.isArray(quote?.deals)) {
      for (const deal of quote.deals) {
        if (
          !deal ||
          deal.voucher ||
          (deal.expiry !== null && !(Date.parse(deal.expiry) > nowMs)) ||
          (deal.timestamp !== undefined && !(Date.parse(deal.timestamp) <= nowMs))
        )
          continue;
        if (deal.expiry && nextReview !== null) nextReview = Math.min(nextReview, Date.parse(deal.expiry));
        const n = money(deal.price, currency);
        if (n !== null && (current === null || n < current)) current = n;
      }
    }
    const value = quote?.steamLow === undefined ? quote?.historyLow?.all : quote.steamLow?.price;
    const low = age <= 30 * day ? money(value, currency) : null;
    const lowAt = low !== null ? quote?.steamLow?.at : undefined;
    return { appid: g.appid, name: g.name, unplayed: unplayedForValue(g, belowHours), current, low, ambiguous, ...(lowAt!==undefined ? {lowAt} : {}) };
  });
  const sum = (subset: typeof rows, key: 'current' | 'low') => {
    const valid = subset.flatMap((g) => (g[key] === null ? [] : [g[key]]));
    const minor = valid.reduce((n, amount) => n + amount, 0);
    if (!Number.isSafeInteger(minor)) throw Error('合计超出可用范围');
    return { count: valid.length, missing: subset.length - valid.length, minor: valid.length ? minor : null };
  };
  const summarise = (list: typeof rows) => ({
    games: list.length,
    current: sum(list, 'current'),
    low: sum(list, 'low'),
  });
  return {
    region,
    currency,
    asOf: feed.collectedMs,
    nextReview,
    stale: age > day,
    rows,
    owned: summarise(rows),
    untouched: summarise(rows.filter((g) => g.unplayed)),
  };
}
