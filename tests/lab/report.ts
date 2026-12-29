import assert from 'node:assert/strict';
import { AppDatabase } from '../../src/main/db';
import { readActivityReport } from '../../src/main/activityReport';
import { ME, makeApp, makeSnapshot } from '../helpers';

async function run() {
  const app = new AppDatabase(':memory:');
  try {
    const size = 10_000;
    const apps = Array.from({ length: size }, (_, i) => makeApp({ appid: 1000 + i }));
    const profile = app.importSnapshot(makeSnapshot(ME, apps), { source: 'lab' }).profileId;
    const insert = app.raw().prepare('INSERT INTO library_daily VALUES(?,?,?)');
    const rows = apps.map((g) => [g.appid, 0, null, 0]);
    app.raw().transaction(() => {
      for (let i = 0; i < 365; i++) {
        rows[i][1] = i;
        const day = new Date(Date.UTC(2026, 0, i + 1)).toISOString().slice(0, 10);
        insert.run(profile, day, JSON.stringify(rows));
      }
    })();
    global.gc!();
    const start = performance.now();
    let last = start,
      maxSliceMs = 0,
      yields = 0;
    function tick() {
      const now = performance.now();
      maxSliceMs = Math.max(maxSliceMs, now - last);
      last = now;
    }
    const timer = setInterval(() => {
      tick();
      yields++;
    }, 1);
    const result = await readActivityReport(app, profile, '2026-12-31', 'year').finally(() =>
      clearInterval(timer),
    );
    tick();
    assert.equal(result.observations.days, 365);
    assert.equal(result.observations.starts.length, 364);
    assert(yields > 0);
    console.log({
      size,
      days: 365,
      observedStarts: result.observations.starts.length,
      totalMs: Math.ceil(last - start),
      maxSliceMs: Math.ceil(maxSliceMs),
      yields,
    });
  } finally {
    app.close();
  }
}
run().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
