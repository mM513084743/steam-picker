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

it('keeps daily and ordinary draws distinct and never credits a retained card twice', async () => {
  const at = new Date(2026, 11, 31, 23, 55).getTime();
  vi.spyOn(Date, 'now').mockReturnValue(at);
  const normal = { ...batch('ordinary'), at: at / 1000 };
  const daily = { ...batch('daily'), at: at / 1000, almanacDay: '2026-12-31', locks: [20] };
  pickerCommand(app, profile, { op: 'batch', batch: normal, shown: [10, 20] });
  pickerCommand(app, profile, { op: 'batch', batch: daily, shown: [10] });
  pickerCommand(app, profile, { op: 'locks', key: 'daily', ids: [10] });
  pickerCommand(app, profile, { op: 'choose', key: 'daily', id: 10 });
  pickerCommand(app, profile, { op: 'launch', key: 'daily', id: 10 });
  const state = pickerCommand(app, profile, { op: 'load' })!;
  expect(state.history[0]).toMatchObject({ ...daily, locks: [10], chosen: 10, launched: 10 });
  expect(state.history[1]).not.toHaveProperty('almanacDay');
  const report = await readActivityReport(app, profile, daily.almanacDay, 'month');
  expect(report.totals).toMatchObject({ newCards: 3, choices: 1, launchRequests: 1 });
  expect(report.grades).toMatchObject({ UR: 2, R: 1 });
  expect(report.scenes).toEqual([
    { scene: 'any', batches: 1, cards: 2 },
    { scene: 'daily_fortune', batches: 1, cards: 1 },
  ]);
  expect(report.unattributedSceneCards).toBe(0);
});

it('preserves the daily draw day across a delayed save but credits later choices to their own day', async () => {
  const at = new Date(2026, 11, 31, 23, 59, 59).getTime() / 1000;
  vi.spyOn(Date, 'now').mockReturnValue((at + 2) * 1000);
  const draw = { ...batch('midnight'), at, almanacDay: '2026-12-31' };
  pickerCommand(app, profile, { op: 'batch', batch: draw, shown: [10, 20] });
  pickerCommand(app, profile, { op: 'choose', key: draw.key, id: 10 });
  const dec = await readActivityReport(app, profile, draw.almanacDay, 'month');
  expect(dec.luckiest?.day).toBe(draw.almanacDay);
  expect(dec.totals).toMatchObject({ newCards: 2, choices: 0 });
  const jan = await readActivityReport(app, profile, '2027-01-01', 'month');
  expect(jan.totals).toMatchObject({ newCards: 0, choices: 1 });
  const found = pickerCommand(app, profile, { op: 'load', month: '2026-12', date: dec.luckiest!.day })!;
  expect(found.days?.[draw.almanacDay]).toMatchObject({ draws: 1, chosen: 1 });
  expect(found.history).toEqual([{ ...draw, chosen: 10 }]);
  expect(pickerCommand(app, profile, { op: 'load' })!.recent[10]).toMatchObject({ view: at, choose: at + 2 });
});

it('links the original day after a change of time zone without counting one batch per card', async () => {
  const at = new Date(2027, 0, 1, 0, 15).getTime();
  vi.spyOn(Date, 'now').mockReturnValue(at);
  pickerCommand(app, profile, { op: 'batch', batch: { ...batch('travel'), at: at / 1000 }, shown: [10, 20] });
  // Simulate a database written west of the current zone on the previous civil date.
  for (const table of ['picker_new_cards', 'picker_activity']) {
    app.raw().prepare("UPDATE " + table + " SET local_day='2026-12-31' WHERE profile=?").run(profile);
  }
  const report = await readActivityReport(app, profile, '2026-12-31', 'month');
  const dec = pickerCommand(app, profile, { op: 'load', month: '2026-12', date: report.luckiest!.day })!;
  expect(dec.days?.['2026-12-31']?.draws).toBe(1);
  expect(dec.history.map(h => h.key)).toEqual(['travel']);
  expect(pickerCommand(app, profile, { op: 'load', month: '2027-01' })).toMatchObject({ days: {}, history: [] });
});

it('attributes single-group draws to the collection without reclassifying other scoped draws', async () => {
  const at = new Date(2027, 0, 1, 12).getTime();
  vi.spyOn(Date, 'now').mockReturnValue(at);
  for (const include of [[1], [1, 2]]) {
    const draw = batch('scope-' + include.length);
    draw.options.scope = { include, exclude: [], all: false };
    pickerCommand(app, profile, { op: 'batch', batch: draw, shown: [10, 20] });
  }
  const report = await readActivityReport(app, profile, '2027-01-01', 'week');
  expect(report.scenes).toEqual([
    { scene: 'any', batches: 1, cards: 2 },
    { scene: 'custom_collection', batches: 1, cards: 2 },
  ]);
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
  expect(jan.unattributedSceneCards).toBe(0);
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
  app
    .raw()
    .prepare('INSERT INTO draw_batches VALUES(?,?,?,?)')
    .run(profile, 'original', 1, JSON.stringify(batch('original')));
  app.raw().prepare("INSERT INTO picker_activity VALUES(?,10,'view',1,'2026-02-01')").run(profile);
  const old = await readActivityReport(app, profile, '2026-02-05', 'month');
  expect(old).toMatchObject({
    totals: { newCards: 1 },
    scenes: [],
    unattributedSceneCards: 1,
    grades: { unknown: 1 },
  });
  vi.spyOn(Date, 'now').mockReturnValue(new Date(2026, 1, 3, 12).getTime());
  const legacy = batch('old');
  delete legacy.items[0].rarity;
  pickerCommand(app, profile, { op: 'batch', batch: legacy, shown: [10] });
  const result = await readActivityReport(app, profile, '2026-02-05', 'month');
  expect(result.grades).toEqual({ N: 0, R: 0, SR: 0, SSR: 0, UR: 0, unknown: 2 });
  expect(result.scenes).toEqual([{ scene: 'any', batches: 1, cards: 1 }]);
  expect(result.unattributedSceneCards).toBe(1);
  expect(result.scenes.reduce((sum, scene) => sum + scene.cards, result.unattributedSceneCards)).toBe(
    result.totals.newCards,
  );
  const b = seed(OTHER);
  await expect(readActivityReport(app, profile, '2026-02-05', 'month')).rejects.toThrow('账号');
  expect(await readActivityReport(app, b, '2026-02-05', 'month')).toMatchObject({
    totals: { newCards: 0 },
    scenes: [],
    unattributedSceneCards: 0,
  });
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
    baseline: 'available',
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

it.each(['broken', '{}', 'null'])(
  'separates an invalid baseline (%s) from in-period skips',
  async (value) => {
    const snapshot = app.raw().prepare('INSERT INTO library_daily VALUES(?,?,?)');
    const report = () => readActivityReport(app, profile, '2027-01-15', 'month');
    expect((await report()).observations).toMatchObject({ baseline: 'missing', days: 0, skipped: 0 });
    snapshot.run(profile, '2026-12-01', '[[10,0]]');
    snapshot.run(profile, '2026-12-28', value);
    expect((await report()).observations).toEqual({
      baseline: 'invalid',
      days: 0,
      skipped: 0,
      first: null,
      last: null,
      starts: [],
    });
    snapshot.run(profile, '2027-01-01', value);
    snapshot.run(profile, '2027-01-02', '[[10,1],[20,0]]');
    snapshot.run(profile, '2027-01-31', '[[20,15]]');
    snapshot.run(profile, '2027-02-01', value);
    expect((await report()).observations).toEqual({
      baseline: 'invalid',
      days: 2,
      skipped: 1,
      first: '2027-01-02',
      last: '2027-01-31',
      starts: [{ appid: 20, day: '2027-01-31' }],
    });
  },
);

it.each([
  ['1000-01-01', 'week', '0999-12-30', '1000-01-06', '1000-01-05'],
  ['9999-12-31', 'week', '9999-12-27', '+010000-01-03', '9999-12-31'],
  ['9999-12-01', 'month', '9999-12-01', '+010000-01-01', '9999-12-31'],
  ['9999-01-01', 'year', '9999-01-01', '+010000-01-01', '9999-12-31'],
] as const)(
  'reports %s by %s without truncating years or sorting extended ISO keys as text',
  async (day, unit, start, endExclusive, last) => {
    expect(reportPeriod(day, unit)).toEqual({ unit, start, endExclusive });
    const put = app.raw().prepare("INSERT INTO picker_activity VALUES(?,10,'view',1,?)");
    const observe = app.raw().prepare('INSERT INTO library_daily VALUES(?,?,?)');
    for (const date of [
      '0999-12-29',
      '1000-01-01',
      '1000-01-05',
      '1000-01-06',
      '9998-12-31',
      '9999-01-01',
      '9999-12-01',
      '9999-12-27',
      '9999-12-31',
    ]) {
      put.run(profile, date);
      observe.run(profile, date, '[]');
    }
    const report = await readActivityReport(app, profile, day, unit);
    const expected = unit === 'week' ? 2 : unit === 'month' ? 3 : 4;
    expect(report.observations).toMatchObject({ days: expected, last, skipped: 0 });
    expect(report.totals.newCards).toBe(expected);
    expect(report.unattributedSceneCards).toBe(expected);
    expect(Date.parse(start)).toBeLessThanOrEqual(Date.parse(day));
    expect(Date.parse(day)).toBeLessThan(Date.parse(endExclusive));
  },
);

it('keeps a grade even when the scene identifier is blank', async () => {
  vi.spyOn(Date, 'now').mockReturnValue(new Date(2027, 0, 9, 12).getTime());
  pickerCommand(app, profile, { op: 'batch', batch: batch('blank'), shown: [10] });
  app.raw().prepare("UPDATE picker_new_cards SET scene='  ' WHERE profile=?").run(profile);
  const report = await readActivityReport(app, profile, '2027-01-09', 'week');
  expect(report).toMatchObject({
    scenes: [],
    unattributedSceneCards: 1,
    grades: { UR: 1, unknown: 0 },
  });
});

it('writes and reads the first four-digit report week through the real picker and daily snapshot paths', async () => {
  const clock = vi.spyOn(Date, 'now');
  const library = app.getLibrary(profile);
  const days = [
    ['0999-12-29', new Date(999, 11, 29, 12)],
    ['0999-12-30', new Date(999, 11, 30, 0, 0, 0)],
    ['0999-12-31', new Date(999, 11, 31, 23, 59, 59)],
    ['1000-01-01', new Date(1000, 0, 1, 12)],
    ['1000-01-06', new Date(1000, 0, 6, 12)],
  ] as const;
  for (const [key, when] of days) {
    clock.mockReturnValue(when.getTime());
    pickerCommand(app, profile, { op: 'batch', batch: batch(key), shown: [10] });
    app.recordLibraryDay(library, when);
  }
  const expected = days.map(([key]) => key);
  for (const table of ['picker_activity', 'picker_new_cards'])
    expect(
      app
        .raw()
        .prepare('SELECT local_day FROM ' + table + ' ORDER BY local_day')
        .pluck()
        .all(),
    ).toEqual(expected);
  expect(app.raw().prepare('SELECT day FROM library_daily ORDER BY day').pluck().all()).toEqual(expected);
  app.raw().prepare("INSERT INTO picker_activity VALUES(?,20,'view',1,'0999-12-31')").run(profile);
  const report = await readActivityReport(app, profile, '1000-01-01', 'week');
  expect(report).toMatchObject({
    totals: { newCards: 4 },
    scenes: [{ scene: 'any', cards: 3, batches: 3 }],
    unattributedSceneCards: 1,
    grades: { UR: 3, unknown: 1 },
    observations: { first: '0999-12-30', last: '1000-01-01', days: 3, baseline: 'available' },
  });
});

it('stores the last day of 9999 and never files a five-digit year under the year 1000', async () => {
  const end = new Date(9999, 11, 31, 23, 59, 59);
  const clock = vi.spyOn(Date, 'now').mockReturnValue(end.getTime());
  const draw = (key: string) => pickerCommand(app, profile, { op: 'batch', batch: batch(key), shown: [10] });
  draw('last');
  const library = app.getLibrary(profile);
  app.recordLibraryDay(library, end);
  const outside = new Date(10000, 0, 1, 0);
  clock.mockReturnValue(outside.getTime());
  expect(() => draw('outside')).toThrow('日期');
  expect(() => app.recordLibraryDay(library, outside)).toThrow('日期');
  expect(await readActivityReport(app, profile, '9999-12-31', 'week')).toMatchObject({
    totals: { newCards: 1 },
    observations: { days: 1, last: '9999-12-31' },
  });
  expect((await readActivityReport(app, profile, '1000-01-01', 'year')).totals.newCards).toBe(0);
});
