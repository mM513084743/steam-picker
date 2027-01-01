import assert from 'node:assert/strict';
import { defaults, rankPool, sample } from '../../src/core/batch';
import { searchRank } from '../../src/core/librarySearch';
import { evaluateCandidates } from '../../src/core/picker';
import { AppDatabase } from '../../src/main/db';
import { ME, makeApp, makeGame, makeSnapshot } from '../helpers';

const size = Number(process.argv[2] ?? 10_000);
const rounds = Number(process.argv[3] ?? 30);
assert(Number.isInteger(size) && size >= 100 && size <= 50_000);
assert(Number.isInteger(rounds) && rounds >= 5 && rounds <= 1_000);
const now = 1_800_000_000;
const p = defaults();
const games = Array.from({length: size}, (_, i) => makeGame({
  appid: 1000 + i,
  name: i % 97 === 0 ? '黑暗之魂 ' + i : '游戏 ' + i,
  nameOriginal: i % 97 === 0 ? 'Dark Souls ' + i : 'Game ' + i,
  playtimeMinutes: i % 2 === 0 ? 0 : i,
  installed: i % 3 === 0,
  tags: Array.from({length: 12}, (_, j) => ({
    tagid: (i + j) % 120, rank: j + 1, weight: 1,
    name: j === 0 && i % 2 === 0 ? '休闲' : '类型' + (i + j) % 120,
  })),
}));
const pool = rankPool(games, p, {}, {}, now).items;
assert.equal(pool.length, size);
let seed = 4242;
const rng = () => (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 2 ** 32;
const measure = (name: string, f: () => number, count = rounds) => {
  const timings: number[] = [];
  for (let n = -3; n < count; n++) {
    const t = performance.now();
    const result = f();
    assert(result > 0);
    if (n >= 0) timings.push(performance.now() - t);
  }
  timings.sort((a,b) => a-b);
  const ms = (q: number) => +timings[Math.ceil(count * q) - 1].toFixed(2);
  console.log({name, runs: count, medianMs: ms(0.5), p95Ms: ms(0.95)});
};
console.log({node:process.version, platform:process.platform, size, rounds, seed});
const db = new AppDatabase(':memory:');
try {
  const t = performance.now();
  const profile = db.importSnapshot(makeSnapshot(ME,games.map(g => makeApp({appid:g.appid}))),{source:'lab'}).profileId;
  console.log({importMs: +(performance.now() - t).toFixed(2)});
  measure('library (SQLite, no store metadata)', () => db.getLibrary(profile).games.length, Math.min(rounds, 10));
  db.applyStoreItems(profile, games.map(g => ({
    appid:g.appid, name:g.name, type:'game', visible:1, tagids:g.tags.map(tag=>tag.tagid),
    metadata:{positive:87,reviews:1000,developers:['Synthetic']},
  })),now);
  measure('library (SQLite, 12 tags + metadata)', () => {
    const library = db.getLibrary(profile);
    assert.equal(library.games.at(-1)?.tags.length,12);
    return library.games.length;
  }, Math.min(rounds, 10));
} finally { db.close(); }

const tasks: [string, () => number][] = [
  ['search', () => games.reduce((sum, g) => sum + searchRank(g, '黑魂'), 0)],
  ['filter', () => evaluateCandidates(games, p.filters, now).candidates.length],
  ['rank', () => rankPool(games, p, {}, {}, now).items.length],
  ['draw 5', () => sample(pool, 5, [], new Set(), rng).items.length],
  ['draw 10', () => sample(pool, 10, [], new Set(), rng).items.length],
];
for (const [name, task] of tasks) measure(name,task);
const retained: number[] = [];
for (let step = 0; step <= 5; step++) {
  if (step) for (let n = 0; n < Math.ceil(rounds / 5); n++) {
    for (const [,task] of tasks) assert(task() > 0);
  }
  global.gc!();
  retained.push(Math.round(process.memoryUsage().heapUsed / 1024));
}
console.log({postGcHeapKiB:retained, retainedKiB:retained.at(-1)! - retained[0]});
