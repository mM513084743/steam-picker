import { afterEach, beforeEach, expect, it } from 'vitest';
import Database from 'better-sqlite3';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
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
