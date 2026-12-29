import assert from 'node:assert/strict';
import { partyReport, shareSelected, type Companion, type Seats } from '../../src/lab/party';
import { estimate, pricePlan } from '../../src/lab/value';
import { explore } from '../../src/lab/discovery';
import { catalog, noon, sampleFeed, day, votes } from './catalog';

const n = Number(process.argv[2] ?? 10000),
  trials = Number(process.argv[3] ?? 200);
assert(Number.isInteger(n) && n > 0 && n <= 25000);
const games = catalog(n);
const own = games.filter((g) => g.ownedByMe);
const seats = new Map<number, Seats>(games.map((g) => [g.appid, { coop: g.appid % 2 ? 4 : 2 }]));
const team: Companion[] = Array.from({ length: 3 }, (_, i) => ({
  label: 'Member ' + i,
  status: 'visible',
  list: shareSelected(
    games,
    own.filter((g) => g.appid % (4 + i) !== 0).map((g) => g.appid),
    day,
    { installed: true, minutes: true },
  ),
}));
const feed = sampleFeed('CN', games);
const clocks: Record<string, number> = {};
function measure<T>(label: string, fn: () => T) {
  const start = performance.now();
  const value = fn();
  clocks[label] = Math.round((performance.now() - start) * 10) / 10;
  return value;
}
const party = measure('party', () => partyReport(games, team, seats, day));
const plan = pricePlan(games, feed);
const values = measure('prices', () => estimate(games, feed, 'CN', noon));
const picks = measure('recommendations', () => explore(games, votes, noon / 1000, 20261230, 3, trials));
const all = party.rows.filter((g) => g.all);
assert(all.every((r) => r.owned && !r.oneShort));
assert.equal(values.owned.games, own.length);
assert.equal(new Set(picks.map((p) => p.pool)).size, 1);
console.log(
  JSON.stringify({
    n,
    trials,
    ms: clocks,
    all: all.length,
    coop: all.filter((r) => r.match.some((m) => m.canTry)).length,
    quotes: values.owned.current.count,
    missing: values.owned.current.missing,
    lookupBatches: plan.lookup.length,
    priceBatches: plan.prices.length,
    networkRequests: 0,
    picks: picks.map(({ first, ...stats }) => stats),
  }),
);
