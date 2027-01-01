/** Exercise the actual v0.6.0 reader and writer on a disposable database. */
import assert from 'node:assert/strict';
import path from 'node:path';

function draw(api, db, profile, key, ids, held = [], almanacDay) {
  const options = { ...api.defaults(), size: ids.length };
  const games = db.getLibrary(profile).games.filter(game => ids.includes(game.appid));
  const at = Date.now() / 1000;
  const { items } = api.rankPool(games, options, {}, {}, at);
  assert.equal(items.length, ids.length);
  for (const item of items) item.rarity = item.id === 12 ? 'UR' : 'SR';
  const batch = { key, at, scene: api.builtins[0], options, items, locks: held, count: items.length };
  if (almanacDay) batch.almanacDay = almanacDay;
  api.pickerCommand(db, profile, { op: 'batch', batch, shown: ids.filter(id => !held.includes(id)) });
}

function history(api, db, profile, date) {
  const filter = date ? { month: date.slice(0, 7), date } : {};
  return api.pickerCommand(db, profile, { op: 'load', ...filter }).history;
}

export async function checkJournalUpgrade(release, current, dir) {
  const file = path.join(dir, 'journal.db');
  const today = '2027-01-01';
  const currentDay = Date.parse('2026-12-31T16:15:00Z');
  const clock = Date.now, zone = process.env.TZ;
  const systemZone = Intl.DateTimeFormat().resolvedOptions().timeZone;
  const offset = new Date(currentDay).getTimezoneOffset();
  let db;
  try {
    process.env.TZ = 'Asia/Hong_Kong';
    Date.now = () => Date.parse('2026-12-31T15:55:00Z');
    db = new release.AppDatabase(file);
    const seed = owner => {
      const apps = [10, 11, 12].map(appid => release.makeApp({ appid, owner_steamids: [owner] }));
      return db.importSnapshot(release.makeSnapshot(owner, apps), { source: 'test' }).profileId;
    };
    const a = seed(release.ME), b = seed(release.OTHER);
    // Identical keys in two profiles must not share dates or activity.
    db.setActiveProfile(b);
    draw(release, db, b, 'shared-key', [10, 11]);
    db.setActiveProfile(a);
    draw(release, db, a, 'old-general', [10, 11]);
    release.pickerCommand(db, a, { op: 'locks', key: 'old-general', ids: [10] });
    const [plain] = history(release, db, a);
    db.close();

    Date.now = () => currentDay;
    assert.equal(new Date(Date.now()).getDate(), 1);
    db = new current.AppDatabase(file);
    assert.equal(plain.almanacDay, undefined);
    assert.deepEqual(history(current, db, a), [plain]);
    draw(current, db, a, 'shared-key', [10, 12], [10], today);
    const [daily] = history(current, db, a, today);
    assert.equal(daily.almanacDay, today);
    db.close();

    // The old client can edit the batch without knowing its new optional marker.
    // Monday in Hong Kong, still Sunday in Los Angeles. Count the later
    // actions in their own week even after reopening in the other time zone.
    Date.now = () => currentDay + 3 * 86400000;
    db = new release.AppDatabase(file);
    assert.deepEqual(history(release, db, a), [daily, plain]);
    const edit = cmd => release.pickerCommand(db, a, { ...cmd, key: daily.key });
    edit({ op: 'locks', ids: [12] });
    edit({ op: 'choose', id: 12 });
    edit({ op: 'launch', id: 12 }); // Record a request only. No Steam client.
    db.close();

    process.env.TZ = 'America/Los_Angeles';
    assert.equal(new Date(currentDay).getDate(), 31);
    db = new current.AppDatabase(file);
    const edited = { ...daily, locks: [12], chosen: 12, launched: 12 };
    assert.deepEqual(history(current, db, a), [edited, plain]);
    assert.deepEqual(history(current, db, a, today), [edited]);
    assert.deepEqual(history(current, db, a, '2026-12-31'), [plain]);
    const report = (profile, day) => current.readActivityReport(db, profile, day, 'year');
    const year = await report(a, today);
    assert.deepEqual(year.totals, {
      newCards: 1, drawnGames: 1, choices: 1, chosenGames: 1, launchRequests: 1, requestedGames: 1,
    });
    assert.deepEqual(year.scenes, [{ scene: 'daily_fortune', batches: 1, cards: 1 }]);
    assert.equal(year.grades.UR, 1);
    assert.equal(year.grades.SR, 0);
    assert.equal(year.luckiest.day, today);
    const drawWeek = await current.readActivityReport(db, a, today, 'week');
    assert.equal(drawWeek.totals.newCards, 3);
    assert.equal(drawWeek.totals.choices, 0);
    assert.equal(drawWeek.totals.launchRequests, 0);
    const next = await current.readActivityReport(db, a, '2027-01-04', 'week');
    assert.equal(next.totals.newCards, 0);
    assert.equal(next.totals.choices, 1);
    assert.equal(next.totals.launchRequests, 1);
    assert.deepEqual((await report(a, '2026-12-31')).scenes, [{ scene: 'any', batches: 1, cards: 2 }]);
    db.setActiveProfile(b);
    assert.equal(history(current, db, b, '2026-12-31')[0].key, daily.key);
    assert.deepEqual(history(current, db, b, today), []);
    assert.equal((await report(b, today)).totals.newCards, 0);
    assert.deepEqual(db.raw().pragma('foreign_key_check'), []);
    assert.equal(db.raw().pragma('integrity_check', { simple: true }), 'ok');
  } finally {
    Date.now = clock;
    // On Windows, deleting TZ alone can leave Node using the last override.
    // Restore the effective zone first, then the original environment.
    process.env.TZ = zone ?? systemZone;
    if (zone === undefined) delete process.env.TZ;
    if (db?.raw().open) db.close();
  }
  assert.equal(process.env.TZ, zone);
  assert.equal(Intl.DateTimeFormat().resolvedOptions().timeZone, systemZone);
  assert.equal(new Date(currentDay).getTimezoneOffset(), offset, 'Time zone leaked into the desktop check');
  console.log('PASS v0.6.0 round trip, daily attribution and edits, held cards, week and year boundaries, time zones and profiles');
  console.log('PASS restored original time zone before desktop checks');
}
