import assert from 'node:assert/strict';
import { nextRarity, noGuarantee, emptyStreak, isSrPlus, type Guarantees } from '../../src/core/rarityTrial';

const n = Number(process.argv[2] ?? 1_000_000);
assert(Number.isInteger(n) && n >= 1_000 && n <= 50_000_000);
const seed = 0x1a2b3c4d;
const limits: Guarantees = {srBy:Number(process.argv[3] ?? 10), urBy:Number(process.argv[4] ?? 90)};
const quality = {};
// Independent theoretical expectation for UR: a geometric wait capped at k.
// No other floor can create a UR, so this remains exact with the SR floor.
const meanWait = (p: number, k: number | null) => k === null ? 1 / p : (1 - (1 - p) ** k) / p;

for (const rules of [noGuarantee, limits]) {
  let cursor = seed, state = emptyStreak();
  const random = () => (cursor = (Math.imul(cursor,1664525)+1013904223) >>> 0) / 2 ** 32;
  const counts = { N:0, R:0, SR:0, SSR:0, UR:0 };
  let promotedSr = 0, promotedUr = 0, longestUrDrought = 0, longestSrDrought = 0;
  for (let i = 0; i < n; i++) {
    const result = nextRarity(rules,state,quality,random);
    state = result.state;
    counts[result.rarity]++;
    if (result.natural !== result.rarity) {
      if (result.rarity === 'UR') promotedUr++;
      else promotedSr++;
    }
    longestUrDrought = Math.max(longestUrDrought,state.belowUr);
    longestSrDrought = Math.max(longestSrDrought,state.belowSr);
    assert.equal(isSrPlus(result.rarity), state.belowSr === 0);
  }
  if (rules.urBy !== null) assert(longestUrDrought < rules.urBy);
  if (rules.srBy !== null) assert(longestSrDrought < rules.srBy);
  const theoreticalUrWait = meanWait(0.01,rules.urBy);
  const rate = (count:number) => +(100 * count / n).toFixed(5);
  console.log(JSON.stringify({
    n,seed,rules,counts,percent:Object.fromEntries(Object.entries(counts).map(([k,v])=>[k,rate(v)])),
    promotedSr,promotedUr,longestSrDrought,longestUrDrought,
    observedCardsPerUr:counts.UR ? +(n/counts.UR).toFixed(3) : null,
    theoreticalUrWait:+theoreticalUrWait.toFixed(3),theoreticalUrPercent:+(100/theoreticalUrWait).toFixed(5),
  },null,2));
}
