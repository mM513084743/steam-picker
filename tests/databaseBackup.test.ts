import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { spawnSync } from 'node:child_process';
import Database from 'better-sqlite3';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { checkedSquad } from '../src/core/party';
import { AppDatabase } from '../src/main/db';
import { verifyDatabaseCopy } from '../src/main/databaseBackup';
import { ME, OTHER, makeApp, makeSnapshot } from './helpers';

let dir: string, source: string, target: string;
let app: AppDatabase;
const opts = { source: 'import' };
const snapshot = (id = ME) => makeSnapshot(id, [makeApp({ appid: 70 })]);

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'picker-backup-'));
  source = path.join(dir, 'live.db');
  target = path.join(dir, 'backup.db');
  app = new AppDatabase(source);
});
afterEach(() => {
  vi.restoreAllMocks();
  if (app.raw().open) app.close();
  fs.rmSync(dir, { recursive: true, force: true });
});

it('exports a standalone WAL-consistent copy, then rehearses recovery away from the live file', async () => {
  const first = app.importSnapshot(snapshot(), opts).profileId;
  app.setManualAlias(first, 70, '备份时的名字');
  const second = app.importSnapshot(snapshot(OTHER), opts).profileId;
  app.setUserState(second, 70, { completed: true });
  expect(fs.statSync(source + '-wal').size).toBeGreaterThan(0);
  await app.backupTo(target);
  expect(fs.readFileSync(target).toString('ascii', 68, 72)).toBe('SPKR');
  expect(app.raw().pragma('application_id', { simple: true })).toBe(0);
  app.setManualAlias(first, 70, '后来修改的名字');
  const restoredFile = path.join(dir, 'isolated.db');
  fs.copyFileSync(target, restoredFile, fs.constants.COPYFILE_EXCL);
  verifyDatabaseCopy(restoredFile, 3);
  verifyDatabaseCopy(restoredFile, 3);
  for (const suffix of ['-wal', '-shm', '-journal']) expect(fs.existsSync(restoredFile + suffix)).toBe(false);
  const restored = new AppDatabase(restoredFile);
  try {
    expect(restored.getLibrary(first).games[0].name).toBe('备份时的名字');
    expect(restored.getLibrary(second).games[0].completed).toBe(true);
    expect(app.getLibrary(first).games[0].name).toBe('后来修改的名字');
  } finally {
    restored.close();
  }
  await app.backupTo(target);
  expect(fs.readdirSync(dir).some((file) => file.startsWith('.tmp-picker'))).toBe(false);
});

it('preserves an explicitly saved local team only in its original profile across backup and reopen',async()=>{
  const first = app.importSnapshot(snapshot(),opts).profileId;
  const other = app.importSnapshot(snapshot(OTHER),opts).profileId;
  const squad = checkedSquad({mode:'any',ownership:'all',members:[{
    label:'本地称呼',active:true,list:{format:'pickdeck-party-1',date:'2027-01-01',
      games:[{appid:70,installed:false,minutes:0},{appid:71}]},
  }]});
  app.raw().prepare('INSERT INTO party_squads(profile_id,payload) VALUES (?,?)').run(first,JSON.stringify(squad));
  await app.backupTo(target);
  app.raw().exec('DELETE FROM party_squads');
  verifyDatabaseCopy(target,3);
  const restored = new AppDatabase(target);
  try {
    const read = restored.raw().prepare('SELECT payload FROM party_squads WHERE profile_id=?');
    expect(read.get(other)).toBeUndefined();
    const row = read.get(first) as {payload:string};
    expect(checkedSquad(JSON.parse(row.payload))).toEqual(squad);
  } finally { restored.close(); }
});

it('restores explicit sharing and opens older copies without inventing missing licenses', async () => {
  const shared = makeApp({ appid: 70, owner_steamids: [], owned_by_me: false, owner_unknown: true, family_shared: true });
  const { profileId } = app.importSnapshot(makeSnapshot(ME, [shared]), opts);
  await app.backupTo(target);
  const oldFile = path.join(dir, 'pre-license.db');
  fs.copyFileSync(target, oldFile);
  const legacy = new Database(oldFile);
  try { legacy.exec('DROP TABLE shared_licenses; DROP TABLE cloud_checks; DROP TABLE party_squads'); } finally { legacy.close(); }
  for (const file of [target, oldFile]) {
    verifyDatabaseCopy(file, 3);
    const restored = new AppDatabase(file);
    try {
      expect(restored.getLibrary(profileId).games[0]).toMatchObject({
        ownedByMe: false, ownerCount: 0, familyOnly: file === target,
      });
      expect(restored.getGameDetail(profileId, 70)?.ownership).toEqual([]);
      expect(restored.getLibrary(profileId).stats.ownerUnknown).toBe(file === target ? 0 : 1);
    } finally { restored.close(); }
  }
});

it.each(['shared_licenses', 'cloud_checks', 'party_squads'])('rejects a malformed optional %s before replacing an existing file', async (table) => {
  await app.backupTo(target);
  const malformed = new Database(target);
  try {
    malformed.exec(`DROP TABLE ${table}; CREATE TABLE ${table}(appid INTEGER PRIMARY KEY)`);
  } finally { malformed.close(); }
  const before = fs.readFileSync(target);
  expect(() => verifyDatabaseCopy(target, 3)).toThrow('数据库结构不匹配');
  await expect(app.backupTo(target)).rejects.toThrow('其他内容');
  expect(fs.readFileSync(target)).toEqual(before);
});

it('rejects unrelated, truncated and future-version files', async () => {
  const unrelated = new Database(target);
  unrelated.pragma('user_version=3');
  unrelated.close();
  expect(() => verifyDatabaseCopy(target, 3)).toThrow();
  const other = fs.readFileSync(target);
  await expect(app.backupTo(target)).rejects.toThrow('其他内容');
  expect(fs.readFileSync(target).equals(other)).toBe(true);
  fs.unlinkSync(target);
  await app.backupTo(target);
  fs.truncateSync(target, 108);
  expect(() => verifyDatabaseCopy(target, 3)).toThrow();
  const future = path.join(dir, 'future.db');
  const db = new Database(future);
  db.pragma('user_version=42');
  db.close();
  const before = fs.readFileSync(future);
  expect(() => new AppDatabase(future)).toThrow('较新');
  expect(fs.readFileSync(future)).toEqual(before);
});

it('refuses to replace a destination created during the export', async () => {
  app.importSnapshot(snapshot(), opts);
  const pending = app.backupTo(target);
  fs.writeFileSync(target, '');
  await expect(pending).rejects.toThrow('目标文件已变化');
  expect(fs.statSync(target).size).toBe(0);
  expect(fs.readdirSync(dir).some((file) => file.startsWith('.tmp-picker'))).toBe(false);
});

it('can renew an old self-contained WAL backup without leaving sidecars', async () => {
  app.importSnapshot(snapshot(), opts);
  await app.raw().backup(target);
  expect(fs.readFileSync(target)[18]).toBe(2);
  await app.backupTo(target);
  verifyDatabaseCopy(target, 3);
  expect(fs.readFileSync(target)[18]).toBe(1);
  expect(app.raw().pragma('journal_mode', { simple: true })).toBe('wal');
  expect(fs.readdirSync(dir).filter((f) => f.startsWith('backup.'))).toEqual(['backup.db']);
});

it('keeps a newer picker database intact even if the destination has the right tables', async () => {
  await app.backupTo(target);
  const newer = new Database(target);
  newer.pragma('user_version=42');
  newer.close();
  const before = fs.readFileSync(target);
  await expect(app.backupTo(target)).rejects.toThrow('较新版本');
  expect(fs.readFileSync(target).equals(before)).toBe(true);
  expect(fs.readdirSync(dir).some((file) => file.startsWith('.tmp-picker'))).toBe(false);
});

it('protects the running database, its sidecars, links and busy destinations', async () => {
  app.importSnapshot(snapshot(), opts);
  for (const file of [source, source + '-wal', source + '-shm', source + '-journal']) {
    await expect(app.backupTo(file)).rejects.toThrow();
  }
  fs.writeFileSync(target, 'other document');
  await expect(app.backupTo(target)).rejects.toThrow('已有其他内容');
  expect(fs.readFileSync(target, 'utf8')).toBe('other document');
  fs.unlinkSync(target);
  fs.linkSync(source, target);
  await expect(app.backupTo(target)).rejects.toThrow();
  fs.unlinkSync(target);
  await app.backupTo(target);
  const before = fs.readFileSync(target);
  fs.writeFileSync(target + '-wal', 'busy');
  await expect(app.backupTo(target)).rejects.toThrow('正在使用');
  expect(fs.readFileSync(target).equals(before)).toBe(true);
  expect(app.getProfileBySteamid(ME)).toBeTruthy();
});

it('does not replace a known good copy or import a snapshot when reference checks fail', async () => {
  const { profileId } = app.importSnapshot(snapshot(), opts);
  app.importSnapshot(snapshot(), opts);
  const auto = path.join(dir, 'before-update-' + profileId + '.db');
  const before = fs.readFileSync(auto);
  const db = app.raw();
  db.pragma('foreign_keys=OFF');
  db.exec("INSERT INTO picker_events VALUES(9999,70,'view',1)");
  db.pragma('foreign_keys=ON');
  expect(() =>
    app.importSnapshot(makeSnapshot(ME, [makeApp({ appid: 70 }), makeApp({ appid: 71 })]), opts),
  ).toThrow('完整性');
  await expect(app.backupTo(auto)).rejects.toThrow('完整性');
  expect(fs.readFileSync(auto).equals(before)).toBe(true);
  expect(fs.readdirSync(dir).some((file) => file.startsWith('.tmp-picker'))).toBe(false);
  expect(app.getLibrary(profileId).games).toHaveLength(1);
});

it('does not claim a different application with the same basic profile and game columns', async () => {
  const other = new Database(target);
  other.exec(`
    CREATE TABLE profiles(id INTEGER PRIMARY KEY, steamid TEXT);
    CREATE TABLE games(profile_id INTEGER, appid INTEGER, PRIMARY KEY(profile_id, appid));
    CREATE TABLE journal(label TEXT);
    INSERT INTO journal VALUES('independent data');
    PRAGMA user_version=1;
  `);
  other.close();
  const before = fs.readFileSync(target);
  await expect(app.backupTo(target)).rejects.toThrow('其他内容');
  expect(fs.readFileSync(target).equals(before)).toBe(true);
  expect(() => verifyDatabaseCopy(target, 1)).toThrow();
});

it.each([1, 2, 3])(
  'recognises an unmarked picker v%i backup without newer optional tables',
  async (version) => {
    // Build a pre-upgrade snapshot from the schema common to these versions.
    await app.raw().backup(target);
    const old = new Database(target);
    old.exec('DROP TABLE picker_new_cards; DROP TABLE picker_activity; DROP TABLE library_daily;');
    if (version < 3)
      old.exec(
        'DROP TABLE draw_batches; DROP TABLE picker_events; DROP TABLE picker_preferences; DROP TABLE game_preferences;',
      );
    if (version < 2) old.exec('DROP TABLE name_probe_cache; DROP TABLE alias_candidates;');
    old.pragma('application_id=0');
    old.pragma('user_version=' + version);
    old.close();
    app.importSnapshot(snapshot(), opts);
    await app.backupTo(target);
    verifyDatabaseCopy(target, 3);
    const read = new Database(target, { readonly: true });
    try {
      expect(read.prepare('SELECT steamid FROM profiles').pluck().get()).toBe(ME);
    } finally {
      read.close();
    }
  },
);

it.each([
  'PRAGMA application_id=12345',
  'PRAGMA user_version=0',
  'PRAGMA user_version=-1',
  'ALTER TABLE games RENAME TO original_games; CREATE VIEW games AS SELECT * FROM original_games',
  'ALTER TABLE games RENAME TO original_games; CREATE TABLE games AS SELECT * FROM original_games',
])('rejects a destination with an incompatible SQLite identity or schema (%s)', async (sql) => {
  await app.backupTo(target);
  const other = new Database(target);
  other.exec(sql);
  other.close();
  const before = fs.readFileSync(target);
  await expect(app.backupTo(target)).rejects.toThrow('其他内容');
  expect(fs.readFileSync(target).equals(before)).toBe(true);
});

it.each(['new', 'existing'])(
  'only one process can publish the same %s destination, including at the final rename',
  async (kind) => {
    app.importSnapshot(snapshot(), opts);
    if (kind === 'existing') await app.backupTo(target);
    const other = path.join(dir, 'another.db');
    const second = new AppDatabase(other);
    second.importSnapshot(snapshot(OTHER), opts);
    second.close();
    const rename = fs.renameSync;
    let result: string | undefined;
    // Pause only the first writer, after its final identity check. The second
    // process runs normally to completion without relying on timing or sleeps.
    vi.spyOn(fs, 'renameSync').mockImplementationOnce((from, to) => {
      expect(to).toBe(target);
      const child = spawnSync(
        process.execPath,
        [
          path.resolve('tests/fixtures/backup-writer.mjs'),
          other,
          target,
          kind === 'new' ? 'automatic' : 'manual',
        ],
        { encoding: 'utf8', windowsHide: true, timeout: 10000 },
      );
      expect(child.error).toBeUndefined();
      expect(child.status, child.stderr).toBe(0);
      result = child.stdout;
      rename(from, to);
    });
    await app.backupTo(target);
    expect(result).toBe('conflict');
    verifyDatabaseCopy(target, 3);
    const read = new Database(target, { readonly: true });
    try {
      expect(read.prepare('SELECT steamid FROM profiles').pluck().all()).toEqual([ME]);
    } finally {
      read.close();
    }
    expect(fs.readdirSync(dir).filter((f) => f.startsWith('backup.') || f.startsWith('.tmp-picker'))).toEqual(
      ['backup.db'],
    );
    await app.backupTo(target);
  },
  15000,
);

it('releases the publish guard after a failed rename without changing the old copy', async () => {
  await app.backupTo(target);
  const before = fs.readFileSync(target);
  app.importSnapshot(snapshot(), opts);
  vi.spyOn(fs, 'renameSync').mockImplementationOnce(() => {
    throw Error('rename denied');
  });
  await expect(app.backupTo(target)).rejects.toThrow('rename denied');
  expect(fs.readFileSync(target).equals(before)).toBe(true);
  await app.backupTo(target);
  verifyDatabaseCopy(target, 3);
  expect(fs.readFileSync(target).equals(before)).toBe(false);
});

it('leaves an existing guard and the previous automatic snapshot intact on a conflict', () => {
  const { profileId } = app.importSnapshot(snapshot(), opts);
  app.importSnapshot(snapshot(), opts);
  const auto = path.join(dir, 'before-update-' + profileId + '.db');
  const previous = fs.readFileSync(auto);
  const guard = auto + '.picker-lock';
  fs.mkdirSync(guard);
  expect(() =>
    app.importSnapshot(makeSnapshot(ME, [makeApp({ appid: 70 }), makeApp({ appid: 71 })]), opts),
  ).toThrow('正在备份');
  expect(fs.statSync(guard).isDirectory()).toBe(true);
  expect(fs.readFileSync(auto).equals(previous)).toBe(true);
  expect(app.getLibrary(profileId).games).toHaveLength(1);
  expect(fs.readdirSync(dir).some((file) => file.startsWith('.tmp-picker'))).toBe(false);
});

it('rechecks an existing target after another writer has already released its guard', async () => {
  await app.backupTo(target);
  const pending = app.backupTo(target);
  const replacement = path.join(dir, 'replacement.db');
  fs.writeFileSync(replacement, 'someone else finished first');
  fs.renameSync(replacement, target);
  await expect(pending).rejects.toThrow('目标文件已变化');
  expect(fs.readFileSync(target, 'utf8')).toBe('someone else finished first');
  expect(fs.existsSync(target + '.picker-lock')).toBe(false);
});

it('S4 · 旧库迁移和手动导出生成的独立文件不再携带旧版代理用户信息', async () => {
  const marker = 'http://synthetic:sample-pass@127.0.0.1:3128';
  app.setMeta('proxyMode','custom');
  app.setMeta('proxyUrl',marker);
  await app.backupTo(target);
  expect(fs.readFileSync(target).includes(Buffer.from(marker))).toBe(false);
  expect(app.getMeta('proxyUrl')).toBe(marker);
  const { snapshotBeforeChange } = await import('../src/main/databaseBackup');
  snapshotBeforeChange(app.raw(), target);
  expect(fs.readFileSync(target).includes(Buffer.from(marker))).toBe(false);
  expect(app.getMeta('proxyUrl')).toBe(marker);
});
