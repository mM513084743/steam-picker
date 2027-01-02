import { describe, it, expect } from 'vitest';
import { timeBucket } from '../src/core/libraryOverview';
import { estimate, pricePlan, unplayedForValue, validValueHours } from '../src/lab/value';
import { makeGame, familyGame } from './helpers';
import { catalog, noon, sampleFeed } from './lab/catalog';
const day = 86400000;
describe('offline price workbook', () => {
  it('groups both request phases in hundreds with no credentials or shared libraries', () => {
    const games = Array.from({ length: 417 }, (_, i) => makeGame({ appid: i + 1000 }));
    const list = [
      ...games,
      games[0],
      familyGame({ appid: 901 }),
      makeGame({ appid: 480 }),
      makeGame({ appid: 4111, storeType: 'dlc' }),
    ];
    const feed = sampleFeed('US', games);
    const plan = pricePlan(list, feed);
    expect(plan.lookup.map((c) => c.body.length)).toEqual([200, 200, 17]);
    expect(plan.prices.every((c) => c.body.length <= 200 && c.path.includes('country=US'))).toBe(true);
    expect(plan.prices.flatMap((c) => c.body)).toHaveLength(feed.prices.length);
    expect(JSON.stringify(plan)).not.toMatch(/key|steamid|app\/901|app\/480/i);
    expect(estimate(list, feed, 'US', noon).owned.games).toBe(417);
  });
  it('distinguishes no known price from a free offer, uses integer minor units and excludes unknown playtimes', () => {
    const games = catalog(8);
    const feed = sampleFeed('CN', games);
    const result = estimate(games, feed, 'CN', noon);
    expect(result.rows[0]).toMatchObject({ current: 1200, low: null });
    expect(result.rows[5].current).toBe(0);
    expect(result.owned.current).toEqual({ count: 5, missing: 2, minor: 1200 + 1345 + 1490 + 8160 });
    expect(result.untouched.games).toBe(4);
    expect(result.untouched.current.minor).toBe(1200 + 1345 + 8160);
    expect(estimate(games, { ...feed, prices: [] }, 'CN', noon).owned.current.minor).toBeNull();
    expect(estimate([games[5]], feed, 'CN', noon).owned.current.minor).toBe(0);
  });
  it('keeps the adjustable cutoff exclusive and local to inventory valuation', () => {
    const games = [0,149,150,151,null,0,-1,NaN].map((playtimeMinutes,i) =>
      makeGame({appid:100+i,playtimeMinutes,playtimeSource:i === 5 ? 'unknown' : 'api'}));
    games.push(familyGame({appid:108,playtimeMinutes:0,playtimeSource:'family'}));
    const feed = sampleFeed('CN', games);
    const original = estimate(games, feed, 'CN', noon);
    const range = estimate(games, feed, 'CN', noon, 2.5);
    expect(original.untouched.games).toBe(1);
    expect(range.rows.filter(g=>g.unplayed).map(g=>g.appid)).toEqual([100,101]);
    expect(range.untouched.games).toBe(2);
    expect(range.untouched.current).toEqual({minor:2545,count:2,missing:0});
    expect(range.owned).toEqual(original.owned);
    expect(games.map(timeBucket)).toEqual(['zero','short','short','short','unknown','unknown','unknown','unknown','zero']);
    expect(estimate(games, feed, 'CN', noon)).toEqual(original);
  });
  it('supports fractional hours without display rounding or a floating point boundary drift', () => {
    const matches = (n:number,h:number) => unplayedForValue(makeGame({appid:100,playtimeMinutes:n}),h);
    expect(matches(249,4.15)).toBe(false);
    expect(matches(248,4.15)).toBe(true);
    expect(matches(1,0.02)).toBe(true);
    expect(matches(1,0.01)).toBe(false);
    expect(matches(150,2.51)).toBe(true);
    for (const h of [0,0.01,0.25,2.5,4.15,1_000_000]) expect(validValueHours(h)).toBe(true);
    for (const h of [NaN,-1,Infinity,0.001,1_000_001,'2.5',null,false,{}]) expect(validValueHours(h)).toBe(false);
    expect(()=>estimate([],sampleFeed('CN',[]),'CN',noon,NaN)).toThrow('时长');
  });
  it('excludes other currencies, invalid precision, V3 voucher deals, expired offers and conflicting mappings', () => {
    const games = catalog(2);
    const feed = sampleFeed('CN', games);
    const first = feed.prices[0],
      base = first.deals[0];
    const price = { amount: 0.29, amountInt: 29, currency: 'CNY' };
    first.deals = [
      { ...base, price: { ...price, currency: 'USD' } },
      { ...base, price: { ...price, amount: 2 } },
      { ...base, price, voucher: 'X' },
      { ...base, price, expiry: new Date(noon).toISOString() },
      { ...base, price, timestamp: new Date(noon + 100).toISOString() },
    ];
    expect(estimate(games, feed, 'CN', noon).rows[0].current).toBeNull();
    first.deals.push({ ...base, price }, base);
    expect(estimate(games, feed, 'CN', noon).rows[0].current).toBe(29);
    expect(estimate(games, { ...feed, prices: [...feed.prices, first] }, 'CN', noon).rows[0]).toMatchObject({
      ambiguous: true,
      current: null,
    });
    feed.lookup['app/903'] = first.id;
    expect(estimate(games, feed, 'CN', noon).owned.current.count).toBe(0);
  });
  it('normalizes game IDs before matching, detecting collisions or planning lookups', () => {
    const games = catalog(2);
    const feed = sampleFeed('CN', games);
    const id = 'a0cd02f1-dead-4511-8234-0f11d022af73';
    feed.lookup['app/901'] = id.toUpperCase();
    feed.prices[0].id = id;
    expect(estimate(games, feed, 'CN', noon).rows[0].current).toBe(1200);
    feed.prices.push({ ...feed.prices[0], id: id.toUpperCase() });
    expect(estimate(games, feed, 'CN', noon).rows[0]).toMatchObject({ ambiguous: true, current: null });
    feed.prices.pop();
    feed.lookup['app/903'] = id;
    expect(estimate(games, feed, 'CN', noon).owned.current.count).toBe(0);
    expect(pricePlan(games, feed).prices[0].body).toEqual([id]);
  });
  it('handles region-specific expiry and stale low-water marks independently', () => {
    const games = catalog(3);
    const feed = sampleFeed('HK', games);
    expect(() => estimate(games, feed, 'CN', noon)).toThrow('地区');
    expect(() => estimate(games, feed, 'HK', noon - day)).toThrow('时间');
    const stale = estimate(games, feed, 'HK', noon + day);
    expect(stale.owned.current.count).toBe(0);
    expect(stale.owned.low.count).toBe(2);
    expect(estimate(games, feed, 'HK', noon + 30 * day).owned.low.count).toBe(0);
    expect(pricePlan([], feed)).toEqual({ prices: [], lookup: [] });
  });
});
