import Database from 'better-sqlite3';
import { removeUnsafeProxy } from './proxy.ts';
import fs from 'node:fs';
import path from 'node:path';

const sidecars = ['-wal', '-shm', '-journal'];

// 'SPKR' in the SQLite application_id field. Only stamp the staged copy.
// Legacy v1-v3 backups have no id, so also check real tables, their primary
// keys in order and picker-specific fields present before the first migration.
const backupId = 0x53504b52;
const pickerSchema = [
  ['profiles', ['id'], ['steamid', 'family_groupid', 'playtime_trusted']],
  ['games', ['profile_id', 'appid'], ['name_schinese', 'rt_playtime_raw', 'playtime_source']],
  ['ownership', ['profile_id', 'appid', 'owner_steamid'], ['is_me']],
  ['shared_licenses', ['profile_id', 'appid'], []],
  ['party_squads', ['profile_id'], ['payload']],
  ['cloud_checks', ['profile_id', 'appid'], ['value', 'checked_at']],
  ['aliases', ['id'], ['profile_id', 'appid', 'name_zh', 'is_display']],
  ['user_state', ['profile_id', 'appid'], ['blacklisted', 'custom_tags']],
  ['draw_history', ['id'], ['profile_id', 'appid', 'drawn_at', 'filters_json']],
] as const;

function requirePickerTables(db: Database.Database) {
  const id = db.pragma('application_id', { simple: true });
  const version = db.pragma('user_version', { simple: true }) as number;
  if ((id !== 0 && id !== backupId) || version < 1) throw Error('数据库标识或版本不匹配');
  const table = db.prepare(
    "SELECT 1 FROM sqlite_schema WHERE name=? AND type='table' AND sql LIKE 'CREATE TABLE %'",
  );
  const columns = db.prepare('SELECT name, pk FROM pragma_table_info(?)');
  for (const [name, primary, required] of pickerSchema) {
    // Older v3 copies lack some additive tables. If present, it must be a real
    // table keyed by profile and app, not a view or a partial replacement.
    if ((name === 'shared_licenses' || name === 'cloud_checks' || name === 'party_squads') && !db.prepare('SELECT 1 FROM sqlite_schema WHERE name=? COLLATE NOCASE').get(name)) continue;
    if (!table.get(name)) throw Error('数据库表不匹配');
    const rows = columns.all(name) as { name: string; pk: number }[];
    const keys = rows.filter((c) => c.pk).sort((a, b) => a.pk - b.pk);
    if (
      keys.length !== primary.length ||
      primary.some((key, i) => keys[i].name !== key) ||
      required.some((field) => !rows.some((c) => c.name === field))
    )
      throw Error('数据库结构不匹配');
  }
}

// A SQLite file can be readable but still have broken indexes or dangling
// references. Check the *copy* so a bad export never replaces a good backup.
export function verifyDatabaseCopy(file: string, version: number) {
  const stat = fs.lstatSync(file);
  if (!stat.isFile() || !stat.size || sidecars.some((s) => fs.existsSync(file + s))) {
    throw Error('需要独立的数据库备份文件');
  }
  const copy = new Database(file, { readonly: true, fileMustExist: true });
  try {
    if (
      copy.pragma('user_version', { simple: true }) !== version ||
      copy.pragma('integrity_check(1)', { simple: true }) !== 'ok' ||
      copy.prepare('PRAGMA foreign_key_check').get()
    ) {
      throw Error('数据库备份未通过完整性检查');
    }
    requirePickerTables(copy);
  } finally {
    copy.close();
  }
}

function checkTarget(db: Database.Database, target: string) {
  const current = fs.lstatSync(target, { bigint: true, throwIfNoEntry: false });
  if (current && (!current.isFile() || current.nlink !== 1n)) throw Error('备份目标必须是独立文件');
  if (sidecars.some((s) => fs.existsSync(target + s))) throw Error('目标数据库可能正在使用');
  const identity = current
    ? [current.dev, current.ino, current.size, current.mtimeNs, current.ctimeNs].join('/')
    : null;
  if (db.memory) return identity;
  const live = fs.realpathSync(db.name);
  const resolved = path.join(fs.realpathSync(path.dirname(target)), path.basename(target));
  const key = (file: string) => (process.platform === 'win32' ? file.toLowerCase() : file);
  if (['', ...sidecars].some((s) => key(live + s) === key(resolved))) {
    throw Error('请勿覆盖正在使用的数据库或日志');
  }
  return identity;
}

// A save dialog can also select another application's SQLite database.
// Old exports may be in WAL mode. Probe those inside the private directory:
// even a read-only SQLite connection can create -wal and -shm next to them.
function checkExisting(target: string, dir: string, version: number) {
  const fd = fs.openSync(target, 'r');
  const header = Buffer.alloc(20);
  try {
    fs.readSync(fd, header, 0, header.length, 0);
    if (!header.subarray(0, 16).equals(Buffer.from('SQLite format 3\0'))) throw Error('目标文件已有其他内容');
  } finally {
    fs.closeSync(fd);
  }
  let file = target;
  if (header[18] === 2 || header[19] === 2) {
    file = path.join(dir, 'previous.db');
    fs.copyFileSync(target, file, fs.constants.COPYFILE_FICLONE);
  }
  try {
    const old = new Database(file, { readonly: true, fileMustExist: true });
    try {
      requirePickerTables(old);
      if (Number(old.pragma('user_version', { simple: true })) > version) throw Error('newer backup');
    } finally {
      old.close();
    }
  } catch {
    throw Error('目标文件已有其他内容或来自较新版本，请另选文件名');
  }
}

// Serialize the final compare-and-replace for both manual and automatic
// writers. An atomic mkdir also works on volumes without hard-link support.
// Never steal a lock or remove a directory we did not create.
function publishCopy(db: Database.Database, file: string, target: string, original: string | null) {
  const lock = target + '.picker-lock';
  try {
    fs.mkdirSync(lock, { mode: 0o700 });
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'EEXIST')
      throw Error('其他进程正在备份，或上次备份意外中断。请稍后重试或另选文件名');
    throw error;
  }
  try {
    if (checkTarget(db, target) !== original) throw Error('备份期间目标文件已变化，请重新确认');
    fs.renameSync(file, target);
  } finally {
    fs.rmdirSync(lock);
  }
}

// Keep the staging directory on the target volume. An interrupted or failed
// backup leaves the previous destination untouched, including on Windows.
function stage(db: Database.Database, target: string) {
  const parent = path.dirname(target);
  fs.mkdirSync(parent, { recursive: true });
  const original = checkTarget(db, target);
  const version = db.pragma('user_version', { simple: true }) as number;
  const dir = fs.mkdtempSync(path.join(parent, '.tmp-picker-backup-'));
  const file = path.join(dir, 'copy.db');
  const dispose = () => fs.rmSync(dir, { recursive: true, force: true });
  try {
    if (original !== null) checkExisting(target, dir, version);
  } catch (error) {
    dispose();
    throw error;
  }
  return {
    file,
    publish() {
      // Online backup can preserve WAL mode. Finalize only the private copy,
      // then reopen it read-only for the same checks as a restored backup.
      const copy = new Database(file, { fileMustExist: true });
      try {
        if (copy.pragma('journal_mode = DELETE', { simple: true }) !== 'delete')
          throw Error('无法生成独立备份');
        requirePickerTables(copy);
        removeUnsafeProxy(copy);
        copy.pragma('application_id = ' + backupId);
      } finally {
        copy.close();
      }
      verifyDatabaseCopy(file, version);
      const fd = fs.openSync(file, 'r+');
      try {
        fs.fsyncSync(fd);
      } finally {
        fs.closeSync(fd);
      }
      publishCopy(db, file, target, original);
    },
    dispose,
  };
}

export function snapshotBeforeChange(db: Database.Database, target: string) {
  const temp = stage(db, target);
  try {
    db.prepare('VACUUM INTO ?').run(temp.file);
    temp.publish();
  } finally {
    temp.dispose();
  }
}

export async function exportDatabase(db: Database.Database, target: string) {
  const temp = stage(db, target);
  try {
    await db.backup(temp.file);
    temp.publish();
  } finally {
    temp.dispose();
  }
}
