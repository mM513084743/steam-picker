/** Offline v0.5.9 upgrade with optional v0.6.0 journal and v0.6.1 toolbox checks. Synthetic data only. */
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { build } from 'esbuild';
import { desktopTarget } from './picker-target.mjs';

// A trailing backslash escapes the closing quote of a Windows Electron argument.
const root = path.resolve(fileURLToPath(new URL('../', import.meta.url)));
const previous = '648c25ee38d6840e0731db2826af8725bbf56083';
const beforeJournal = '1f790f2934dce2ede855c038627f8b2e88f625bf';
const beforeTools = '194c9805f200da9aa6cd99091709cd5303fbc424';
const require = createRequire(import.meta.url);
const oldSource = (revision, file) => execFileSync('git', ['show', revision + ':' + file], {
  cwd: root, encoding: 'utf8', windowsHide: true,
});

// Pin the old implementation, including its transitive imports. No checkout,
// edited working tree, network fetch or pre-existing database is needed.
async function compile(directory, revision) {
  const outfile = path.join(directory, (revision ?? 'current') + '.cjs');
  const exports = [
    'export { validateAndNormalizeSnapshot } from "./src/core/snapshot"',
    'export { AppDatabase } from "./src/main/db"',
    'export { pickerCommand } from "./src/main/pickerStore"',
    'export { groupCommand } from "./src/main/groups"',
    'export { emptyGroup } from "./src/core/groups"',
    'export { builtins, defaults, rankPool } from "./src/core/batch"',
    'export { ME, OTHER, makeApp, makeSnapshot } from "./tests/helpers"',
    ...(revision ? [] : [
      'export { readActivityReport } from "./src/main/activityReport"',
      'export { SettingsService } from "./src/main/settings"',
      'export { verifyDatabaseCopy } from "./src/main/databaseBackup"',
      'export { checkedSquad } from "./src/core/party"',
    ]),
  ];
  await build({
    stdin: { contents: exports.join('\n'), resolveDir: root },
    bundle: true, outfile, platform: 'node', format: 'cjs', packages: 'external',
    plugins: revision ? [{
      name: 'release-' + revision,
      setup(api) {
        api.onResolve({ filter: /^\./ }, ({ path: spec, resolveDir }) => {
          const file = path.resolve(resolveDir, spec);
          return { path: file.endsWith('.ts') ? file : file + '.ts', namespace: 'release' };
        });
        api.onLoad({ filter: /.*/, namespace: 'release' }, ({ path: file }) => ({
          contents: oldSource(revision, path.relative(root, file).split(path.sep).join('/')),
          loader: 'ts', resolveDir: path.dirname(file),
        }));
      },
    }] : [],
  });
  const api = require(outfile);
  // v0.5.9 took a raw SQLite connection. Later versions take AppDatabase.
  if (revision !== previous) return api;
  return { ...api, groupCommand: (app, profile, cmd) => api.groupCommand(app.raw(), profile, cmd) };
}

const state = (version, db, profile) => version.pickerCommand(db, profile, { op: 'load' });
const now = Math.floor(Date.now() / 1000);
const unsafeProxy = 'http://invalid:legacy-marker@proxy.invalid:9999';

function seed(old, db, account, count, label) {
  const apps = Array.from({ length: count }, (_, i) => {
    const owners = i === 1 ? [old.OTHER] : i === 2 ? [] : [account];
    return old.makeApp({ appid: 10000 + i, owner_steamids: owners, owned_by_me: owners.includes(account),
      ...(owners.length ? {} : { owner_unknown: true }),
      rt_playtime_raw: i === 2 ? 121 : 0 });
  });
  const snapshot = old.validateAndNormalizeSnapshot(old.makeSnapshot(account, apps));
  assert.ok(snapshot.ok, snapshot.errors?.[0]);
  const data = snapshot.snapshot;
  const { profileId: id } = db.importSnapshot(data, { source: 'import', playtimeTrusted: true });
  db.applyOwnedApiSync(id, {
    standard: [{ appid: 10000, playtime_forever: 0 }, { appid: 10003, playtime_forever: 90 }],
    extras: [], trustDecision: 'inconclusive', syncedAt: now,
  });
  assert.ok(db.setManualAlias(id, 10000, label).ok);
  db.setUserState(id, 10003, { note: label, completed: true, customTags: '留存' });
  db.setUserState(id, 10004, { blacklisted: true });
  const groups = [
    { ...old.emptyGroup(), name: '旧分组', members: [10000, 10003] },
    { ...old.emptyGroup(), name: '旧标签组', mode: 'auto', tags: [99] },
  ];
  for (const group of groups) old.groupCommand(db, id, { op: 'save', group });
  const prefs = { ...old.defaults(), size: 5, pack: 'forest', lowPerf: true, sound: false };
  const command = cmd => old.pickerCommand(db, id, cmd);
  command({ op: 'prefs', value: prefs });
  command({ op: 'personal', ids: [10005], value: { mult: 2, until: now + 86400 } });
  const candidates = db.getLibrary(id).games.filter(g => [10000, 10001, 10006].includes(g.appid));
  const { items } = old.rankPool(candidates, prefs, {}, {}, now);
  assert.equal(items.length, 3);
  // Older builds store their own wall clock in the SQL row as well as the time
  // supplied by the renderer in the payload. Seed both in the previous month.
  const lastDay = new Date(now * 1000);
  lastDay.setDate(0);
  lastDay.setHours(12, 0, 0, 0);
  const batch = { key: 'legacy', at: lastDay.getTime() / 1000, scene: old.builtins[0], options: prefs, items, locks: [], count: 3 };
  const clock = Date.now;
  try {
    Date.now = () => lastDay.getTime();
    command({ op: 'batch', batch, shown: items.map(i => i.id) });
    command({ op: 'locks', key: batch.key, ids: [10000] });
    command({ op: 'choose', key: batch.key, id: 10001 });
    command({ op: 'launch', key: batch.key, id: 10001 });
  } finally {
    Date.now = clock;
  }
  return { id, label, data, original: state(old, db, id) };
}

const scalar = (db, name) => db.raw().pragma(name, { simple: true });
function checkProfile(current, db, { id, label, data, original }) {
  db.setActiveProfile(id);
  const { groups, history, personal, prefs } = state(current, db, id);
  assert.deepEqual({ groups, history, personal, prefs }, {
    groups: original.groups, history: original.history, personal: original.personal, prefs: original.prefs,
  });
  const games = db.getLibrary(id).games;
  assert.equal(games.length, data.apps.length);
  const game = appid => games.find(g => g.appid === appid);
  assert.equal(game(10000).displayAlias?.nameZh, label);
  assert.equal(game(10000).playtimeMinutes, 0);
  assert.equal(game(10001).familyOnly, data.steamid !== current.OTHER);
  assert.equal(game(10002).familyOnly, false);
  assert.equal(game(10002).playtimeMinutes, null);
  assert.equal(game(10003).playtimeMinutes, 90);
  assert.equal(game(10003).note, label);
  assert.equal(game(10003).completed, true);
  assert.equal(game(10003).customTags, '留存');
  assert.equal(game(10004).blacklisted, true);
  assert.equal(db.listNameGapGames(id).find(g => g.appid === 10002)?.playtimeMinutes, null,
    'Unknown ownership must not show old family minutes in the name queue');
  assert.equal(scalar(db, 'integrity_check'), 'ok');
  assert.deepEqual(db.raw().pragma('foreign_key_check'), []);
}

async function upgrade(old, current, dir, count) {
  const live = path.join(dir, 'data', 'steam-picker.db');
  const backup = path.join(dir, 'previous.db');
  const fresh = path.join(dir, 'export.db');
  let a, b;
  const legacy = new old.AppDatabase(live);
  try {
    a = seed(old, legacy, old.ME, count, '甲的译名');
    b = seed(old, legacy, old.OTHER, 10, '乙的译名');
    legacy.setActiveProfile(a.id);
    for (const [k, v] of Object.entries({
      storeCountry: 'HK', syncHiddenGames: '0', apiKeyEncrypted: 'synthetic-legacy-value',
      proxyMode: 'custom', proxyUrl: unsafeProxy,
    })) legacy.setMeta(k, v);
    assert.equal(scalar(legacy, 'user_version'), 3);
    await legacy.backupTo(backup);
    console.log('PASS v0.5.9 created two synthetic profiles and a native backup', count, '+ 10');
  } finally { legacy.close(); }

  const oldBytes = fs.readFileSync(backup);
  const db = new current.AppDatabase(live);
  try {
    const settings = new current.SettingsService(db);
    assert.equal(db.getActiveProfile().id, a.id);
    assert.equal(settings.getStoreCountry(), 'HK');
    assert.equal(settings.getSyncHiddenGames(), false);
    assert.equal(settings.getSettings().apiKeyState, 'legacy');
    assert.equal(settings.resolveApiKey(old.ME), null);
    assert.equal(settings.getProxyUrl(), '');
    await assert.rejects(settings.configureProxy(() => assert.fail('unsafe proxy applied'), 'custom', '', true),
      /联网请求已暂停/);
    assert.ok(settings.networkIssue);
    assert.throws(() => state(current, db, b.id), /账号已切换/);
    checkProfile(current, db, b);
    assert.equal(settings.resolveApiKey(old.OTHER), null);
    checkProfile(current, db, a);
    assert.equal(scalar(db, 'user_version'), 3);
    console.log('PASS v3 upgrade, groups, profile separation, history, aliases, playtime and settings');

    // A cancelled import and an occupied backup location must leave both
    // profiles untouched, including the active profile's personal data.
    const removal = { ...a.data, apps: a.data.apps.slice(0, -1) };
    assert.throws(() => db.importSnapshot(removal, { source: 'import' }), /已取消/);
    const before = path.join(path.dirname(live), 'before-update-' + a.id + '.db');
    fs.writeFileSync(before, 'not a backup', { flag: 'wx' });
    assert.throws(() => db.importSnapshot(a.data, { source: 'import' }), /自动备份失败/);
    assert.equal(fs.readFileSync(before, 'utf8'), 'not a backup');
    checkProfile(current, db, a);
    fs.unlinkSync(before);
    await db.backupTo(fresh);
    current.verifyDatabaseCopy(fresh, 3);
    assert.ok(!fs.readFileSync(fresh).includes('legacy-marker'));
    assert.ok(db.setManualAlias(a.id, 10000, '导出后的改动').ok);
    db.importSnapshot(a.data, { source: 'import' });
    current.verifyDatabaseCopy(before, 3);
    assert.equal(db.getLibrary(a.id).games.find(g => g.appid === 10000).displayAlias.nameZh, '导出后的改动');
    assert.deepEqual(fs.readFileSync(backup), oldBytes);
    console.log('PASS cancelled removal, blocked backup, retry and sanitised export');
  } finally { db.close(); }

  for (const [i, file] of [backup, fresh].entries()) {
    const restored = path.join(dir, 'restore-' + i + '.db');
    fs.copyFileSync(file, restored);
    const copy = new current.AppDatabase(restored);
    try {
      new current.SettingsService(copy);
      assert.equal(copy.getActiveProfile().id, a.id);
      checkProfile(current, copy, b);
      checkProfile(current, copy, a);
    } finally { copy.close(); }
  }
  assert.deepEqual(fs.readFileSync(backup), oldBytes);
  console.log('PASS isolated restores from old and current backups, original export unchanged');
  checkRollback(old, current, dir, fresh, a);
}

// Work only on an additional copy. The legacy editor sees a manual snapshot
// of inventory rules, and must not silently discard unrelated newer fields.
function checkRollback(old, current, dir, source, seed) {
  const { id, data } = seed;
  const file = path.join(dir, 'rollback.db');
  fs.copyFileSync(source, file, fs.constants.COPYFILE_EXCL);
  const db = new current.AppDatabase(file, changes => changes.removed === 1);
  try {
    current.groupCommand(db, id, {
      op: 'save', group: { ...current.emptyGroup(), name: '新版动态组', mode: 'auto', libraryRules: ['completed'] },
    });
    db.importSnapshot({ ...data, apps: data.apps.slice(0, -1) }, { source: 'import' });
    assert.equal(db.countGames(id), data.apps.length - 1);
  } finally { db.close(); }

  const before = path.join(dir, 'before-removal-' + id + '.db');
  current.verifyDatabaseCopy(before, 3);
  const copy = path.join(dir, 'return.db');
  fs.copyFileSync(before, copy, fs.constants.COPYFILE_EXCL);
  const rollback = new old.AppDatabase(copy);
  try {
    assert.equal(rollback.countGames(id), data.apps.length);
    const group = state(old, rollback, id).groups.find(g => g.name === '新版动态组');
    assert.equal(group.mode, 'manual');
    assert.deepEqual(group.members, [10003]);
    rollback.setUserState(id, 10006, { note: '旧版写入' });
  } finally { rollback.close(); }

  const reopened = new current.AppDatabase(copy);
  try {
    const { groups, history } = state(current, reopened, id);
    assert.deepEqual(groups.find(g => g.name === '新版动态组').libraryRules, ['completed']);
    assert.deepEqual(history, seed.original.history);
    assert.equal(reopened.getLibrary(id).games.find(g => g.appid === 10006).note, '旧版写入');
    assert.deepEqual(reopened.raw().pragma('foreign_key_check'), []);
    assert.equal(scalar(reopened, 'integrity_check'), 'ok');
  } finally { reopened.close(); }
  console.log('PASS pre-removal recovery and v0.5.9 round trip of dynamic group and legacy edits');
}

// Run the last public reader only on disposable databases. The original v0.6.1
// backup must remain usable independently of any writes by the new version.
async function checkToolboxUpgrade(release, current, dir) {
  const before = path.join(dir, 'v061.db');
  const after = path.join(dir, 'with-tools.db');
  const copy = path.join(dir, 'reopened.db');
  const source = new release.AppDatabase(path.join(dir, 'seed-v061.db'));
  let a, b;
  try {
    a = seed(release, source, release.ME, 10, '甲的译名');
    b = seed(release, source, release.OTHER, 10, '乙的译名');
    assert.equal(source.raw().prepare(
      "SELECT count(*) FROM sqlite_schema WHERE name IN ('cloud_checks', 'party_squads')"
    ).pluck().get(), 0);
    await source.backupTo(before);
  } finally { source.close(); }

  current.verifyDatabaseCopy(before, 3);
  const original = fs.readFileSync(before);
  fs.copyFileSync(before, copy, fs.constants.COPYFILE_EXCL);
  const squad = current.checkedSquad({ mode:'any', ownership:'all', members:[{
    label:'合成队友', active:true, list:{ format:'pickdeck-party-1', date:'2027-01-01', games:[{ appid:10000 }] },
  }] });
  const team = (db, id) => db.raw().prepare('SELECT payload FROM party_squads WHERE profile_id=?').pluck().get(id);
  const mark = (db, id) => db.getGameDetail(id, 10000).game.cloudCheck?.value;
  const db = new current.AppDatabase(copy);
  try {
    for (const profile of [a, b]) {
      checkProfile(current, db, profile);
      assert.equal(team(db, profile.id), undefined);
      assert.equal(mark(db, profile.id), undefined);
      db.setCloudCheck(profile.id, 10000, profile === a ? 'yes' : 'no');
    }
    db.setActiveProfile(a.id);
    db.raw().prepare('INSERT INTO party_squads(profile_id,payload) VALUES (?,?)').run(a.id, JSON.stringify(squad));
    await db.backupTo(after);
  } finally { db.close(); }

  current.verifyDatabaseCopy(after, 3);
  function checkTools(restored) {
    for (const profile of [a, b]) checkProfile(current, restored, profile);
    assert.equal(mark(restored, a.id), 'yes');
    assert.equal(mark(restored, b.id), 'no');
    assert.deepEqual(current.checkedSquad(JSON.parse(team(restored, a.id))), squad);
    assert.equal(team(restored, b.id), undefined);
  }
  const restored = new current.AppDatabase(after);
  try { checkTools(restored); } finally { restored.close(); }
  const legacy = new release.AppDatabase(after);
  try {
    checkProfile(release, legacy, a);
    legacy.setUserState(a.id, 10007, { note:'旧版编辑' });
  } finally { legacy.close(); }
  const reopened = new current.AppDatabase(after);
  try {
    checkTools(reopened);
    assert.equal(reopened.getGameDetail(a.id, 10007).game.note, '旧版编辑');
    assert.notEqual(reopened.getGameDetail(b.id, 10007).game.note, '旧版编辑');
    assert.equal(scalar(reopened, 'user_version'), 3);
  } finally { reopened.close(); }
  assert.ok(original.equals(fs.readFileSync(before)), 'Original v0.6.1 backup changed');
  console.log('PASS v0.6.1 backup, cloud marks, one saved team, profile isolation and older writer round trip');
}

const { values: { desktop, journal, toolbox } } = parseArgs({
  options: { desktop: { type: 'boolean' }, journal: { type: 'boolean' }, toolbox: { type: 'boolean' } },
});
if (!desktop && process.env.PICKER_UPGRADE_EXE !== undefined)
  throw Error('指定 PICKER_UPGRADE_EXE 时请加 --desktop，以验证该程序。');
const target = desktop ? desktopTarget(process.env.PICKER_UPGRADE_EXE) : undefined;

// Keep bundled modules under the checkout for native dependency resolution.
const workspace = fs.mkdtempSync(path.join(root, '.tmp-upgrade-'));
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'picker-upgrade-'));
const failures = [];
try {
  const prior = JSON.parse(oldSource(previous, 'package.json'));
  assert.equal(prior.version, '0.5.9');
  const pkg = require('../package.json');
  assert.equal(pkg.build.appId, prior.build.appId);
  assert.equal(pkg.productName, prior.productName);
  const old = await compile(workspace, previous);
  const current = await compile(workspace);
  await upgrade(old, current, dir, 10000);
  if (journal) {
    assert.equal(JSON.parse(oldSource(beforeJournal, 'package.json')).version, '0.6.0');
    const { checkJournalUpgrade } = await import('./upgrade-journal.mjs');
    await checkJournalUpgrade(await compile(workspace, beforeJournal), current, dir);
  }
  if (toolbox) {
    assert.equal(JSON.parse(oldSource(beforeTools, 'package.json')).version, '0.6.1');
    await checkToolboxUpgrade(await compile(workspace, beforeTools), current, dir);
  }
  if (target) {
    const { checkDesktopUpgrade } = await import('./upgrade-desktop.mjs');
    await checkDesktopUpgrade(root, dir, target);
  }
} catch (error) {
  failures.push(error);
} finally {
  // On Windows, Electron files may stay locked briefly after the last window.
  // Preserve the original error and always attempt both independent cleanups.
  for (const temp of [workspace, dir]) {
    try {
      await fs.promises.rm(temp, { recursive: true, force: true, maxRetries: 8, retryDelay: 200 });
    } catch (error) {
      failures.push(error);
    }
  }
}
if (failures.length === 1) throw failures[0];
if (failures.length) throw new AggregateError(failures, 'Upgrade test and temporary file cleanup errors');
