import assert from 'node:assert/strict';
import { builtins } from '../../src/core/batch';
import { gameAlmanac } from '../../src/core/gameAlmanac';
import { reportPeriod } from '../../src/core/reportPeriod';

// Optional exhaustive calendar sweep. This checks invariants, not historical
// accuracy of the lunar conversion. The independent 2026 dates live in Vitest.
const scenes = new Set(builtins.map((s) => s.id));
let days = 0,
  terms = 0,
  springs = 0;
for (let year = 1901; year <= 2100; year++) {
  const solarTerms = new Set<string>(),
    officers = new Set<string>();
  let newYears = 0;
  for (let time = Date.UTC(year, 0, 1); time < Date.UTC(year + 1, 0, 1); time += 86400000) {
    const day = new Date(time).toISOString().slice(0, 10);
    const entry = gameAlmanac(day);
    days++;
    if (entry.solarTerm) {
      assert(!solarTerms.has(entry.solarTerm), day);
      solarTerms.add(entry.solarTerm);
      terms++;
    }
    if (entry.lunarMonth === '正' && entry.lunarDay === '初一' && !entry.leapMonth) newYears++;
    officers.add(entry.officer);
    assert(entry.recommended.length > 0 && entry.recommended.length <= (entry.officer === '闭' ? 1 : 2), day);
    assert.equal(entry.clashScene, entry.taboo.scene, day);
    const advice = [...entry.recommended, entry.taboo];
    assert.equal(new Set(advice.map((item) => item.scene)).size, advice.length, day);
    for (const item of advice) assert(scenes.has(item.scene) && [...item.label].length === 4, day);
    for (const unit of ['week', 'month', 'year'] as const) {
      const { start, endExclusive } = reportPeriod(day, unit);
      assert(start <= day && day < endExclusive, day + ' ' + unit);
    }
  }
  assert.equal(solarTerms.size, 24, String(year));
  assert.equal(officers.size, 12, String(year));
  assert.equal(newYears, 1, String(year));
  springs += newYears;
}
assert.equal(days, 73049);
console.log({ days, terms, springs });
