import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { builtins, defaults, type Batch } from '../src/core/batch';
import { reportPeriod } from '../src/core/reportPeriod';
import { AppDatabase } from '../src/main/db';
import { readActivityReport } from '../src/main/activityReport';
import { pickerCommand } from '../src/main/pickerStore';
import { ME, OTHER, makeApp, makeSnapshot } from './helpers';

let app: AppDatabase, profile: number;
const seed = (owner: string) =>
  app.importSnapshot(
    makeSnapshot(
      owner,
      [10, 20, 30, 40].map((appid) => makeApp({ appid })),
    ),
    { source: 'test' },
  ).profileId;
const batch = (key: string): Batch => ({
  key,
  at: 1,
  scene: builtins[0],
  options: defaults(),
  count: 2,
  locks: [],
  items: [
    { id: 10, name: 'a', parts: [], weight: 1, reasons: [], rarity: 'UR' },
    { id: 20, name: 'b', parts: [], weight: 1, reasons: [], rarity: 'R' },
  ],
});

beforeEach(() => {
  app = new AppDatabase(':memory:');
  profile = seed(ME);
});
afterEach(() => {
  vi.restoreAllMocks();
  app.close();
});

it('uses Monday weeks, leap days, and exclusive calendar boundaries', () => {
  expect(reportPeriod('2027-01-03', 'week')).toMatchObject({
    start: '2026-12-28',
    endExclusive: '2027-01-04',
  });
  expect(reportPeriod('2024-02-29', 'month')).toMatchObject({
    start: '2024-02-01',
    endExclusive: '2024-03-01',
  });
  expect(reportPeriod('2024-02-29', 'year')).toMatchObject({
    start: '2024-01-01',
    endExclusive: '2025-01-01',
  });
  for (const day of ['2025-02-29', '2026-13-01', '2025-02-30', '2026-12-01T00:00', '2026-2-02']) {
    expect(() => reportPeriod(day, 'month')).toThrow();
  }
  expect(() => pickerCommand(app, profile, { op: 'load', date: '2026-02-31', month: '2026-02' })).toThrow();
  expect(() => reportPeriod('2026-01-01', 'all' as never)).toThrow();
});

it('counts events on their actual day, attributes only fresh cards and ignores pagination and replay', async () => {
  const clock = vi.spyOn(Date, 'now').mockReturnValue(new Date(2026, 11, 31, 23, 59).getTime());
  pickerCommand(app, profile, { op: 'batch', batch: batch('dec'), shown: [10, 20] });
  clock.mockReturnValue(new Date(2027, 0, 1, 0, 1).getTime());
  pickerCommand(app, profile, { op: 'choose', id: 10, key: 'dec' });
  for (let i = 0; i < 2; i++) pickerCommand(app, profile, { op: 'launch', id: 10, key: 'dec' });
  pickerCommand(app, profile, { op: 'started', id: 30 });
  pickerCommand(app, profile, { op: 'locks', ids: [10], key: 'dec' });
  const next = { ...batch('jan'), scene: builtins[2], locks: [10] };
  pickerCommand(app, profile, { op: 'batch', batch: next, shown: [20] });
  for (let i = 0; i < 201; i++)
    pickerCommand(app, profile, { op: 'batch', batch: batch(String(i)), shown: [20] });
  pickerCommand(app, profile, { op: 'load', month: '2026-12' });
  const dec = await readActivityReport(app, profile, '2026-12-31', 'month');
  expect(dec.totals).toEqual({
    newCards: 2,
    drawnGames: 2,
    choices: 0,
    chosenGames: 0,
    launchRequests: 0,
    requestedGames: 0,
  });
  expect(dec.luckiest).toMatchObject({ day: '2026-12-31', UR: 1 });
  const jan = await readActivityReport(app, profile, '2027-01-01', 'year');
  expect(jan.totals).toEqual({
    newCards: 202,
    drawnGames: 1,
    choices: 1,
    chosenGames: 1,
    launchRequests: 3,
    requestedGames: 2,
  });
  expect(jan.grades).toMatchObject({ UR: 0, R: 202, unknown: 0 });
  expect(jan.luckiest).toBeNull();
  expect(jan.scenes).toEqual([
    { scene: 'any', batches: 201, cards: 201 },
    { scene: 'story', batches: 1, cards: 1 },
  ]);
  expect(jan.oftenPassed).toEqual([{ appid: 20, views: 202, choices: 0, launchRequests: 0 }]);
  expect((await readActivityReport(app, profile, '2027-01-02', 'week')).totals.newCards).toBe(204);
  expect(await readActivityReport(app, profile, '2027-01-01', 'year')).toEqual(jan);
});

it('isolates profiles and never guesses the grade of an old view', async () => {
  app.raw().prepare("INSERT INTO picker_activity VALUES(?,10,'view',1,'2026-02-01')").run(profile);
  vi.spyOn(Date, 'now').mockReturnValue(new Date(2026, 1, 3, 12).getTime());
  const legacy = batch('old');
  delete legacy.items[0].rarity;
  pickerCommand(app, profile, { op: 'batch', batch: legacy, shown: [10] });
  const result = await readActivityReport(app, profile, '2026-02-05', 'month');
  expect(result.grades).toEqual({ N: 0, R: 0, SR: 0, SSR: 0, UR: 0, unknown: 2 });
  const b = seed(OTHER);
  await expect(readActivityReport(app, profile, '2026-02-05', 'month')).rejects.toThrow('账号');
  expect((await readActivityReport(app, b, '2026-02-05', 'month')).totals.newCards).toBe(0);
  app.deleteProfile(profile);
  expect(app.raw().prepare('SELECT * FROM picker_new_cards').all()).toEqual([]);
  expect(app.raw().prepare('SELECT * FROM picker_activity').all()).toEqual([]);
});

it('counts only observed zero-to-positive changes and discloses damaged or missing daily coverage', async () => {
  const insert = app.raw().prepare('INSERT INTO library_daily VALUES(?,?,?)');
  insert.run(profile, '2026-12-22', '[[10,0],[20,null],[30,100],[40,0]]');
  insert.run(profile, '2027-01-01', '[[10,null],[20,10],[30,0],[40,0]]');
  insert.run(profile, '2027-01-02', 'broken');
  insert.run(profile, '2027-01-03', '[[10,15],[20,500],[30,100],[40,null]]');
  insert.run(profile, '2027-02-01', '[[40,1]]');
  const report = await readActivityReport(app, profile, '2027-01-08', 'month');
  expect(report.observations).toEqual({
    days: 2,
    first: '2027-01-01',
    last: '2027-01-03',
    skipped: 1,
    starts: [{ appid: 10, day: '2027-01-03' }],
  });
});

it('rejects duplicate new IDs and rolls a broken fact back with its history and events', () => {
  expect(() => pickerCommand(app, profile, { op: 'batch', batch: batch('dup'), shown: [10, 10] })).toThrow();
  const bad = batch('bad');
  bad.items[1].rarity = 'XP' as never;
  expect(() => pickerCommand(app, profile, { op: 'batch', batch: bad, shown: [10, 20] })).toThrow();
  for (const table of ['draw_batches', 'picker_new_cards', 'picker_activity', 'picker_events']) {
    expect(
      app
        .raw()
        .prepare('SELECT count(*) FROM ' + table)
        .pluck()
        .get(),
    ).toBe(0);
  }
});

it('cancels a long report if the user changes profile while snapshots are being read', async () => {
  const b = seed(OTHER);
  app.setActiveProfile(profile);
  app.raw().prepare('INSERT INTO library_daily VALUES(?,?,?)').run(profile, '2026-01-01', '[]');
  const timer = vi.spyOn(performance, 'now').mockReturnValueOnce(0).mockReturnValueOnce(20);
  const report = readActivityReport(app, profile, '2026-01-01', 'year');
  app.setActiveProfile(b);
  timer.mockRestore();
  await expect(report).rejects.toThrow('账号');
});
