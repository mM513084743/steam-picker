import Database from 'better-sqlite3';
import fs from 'node:fs';
import path from 'node:path';

const sidecars = ['-wal', '-shm', '-journal'];

function requirePickerTables(db: Database.Database) {
  // Common to every supported schema, including snapshots made before migration.
  db.prepare('SELECT id, steamid FROM profiles LIMIT 0').all();
  db.prepare('SELECT profile_id, appid FROM games LIMIT 0').all();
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
  const current = fs.lstatSync(target, { throwIfNoEntry: false });
  if (current && (!current.isFile() || current.nlink !== 1)) throw Error('备份目标必须是独立文件');
  if (sidecars.some((s) => fs.existsSync(target + s))) throw Error('目标数据库可能正在使用');
  const identity = current
    ? [current.dev, current.ino, current.size, current.mtimeMs, current.ctimeMs].join('/')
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
    if (!fs.fstatSync(fd).size) return;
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
      verifyDatabaseCopy(file, version);
      const fd = fs.openSync(file, 'r+');
      try {
        fs.fsyncSync(fd);
      } finally {
        fs.closeSync(fd);
      }
      if (checkTarget(db, target) !== original) throw Error('备份期间目标文件已变化，请重新确认');
      fs.renameSync(file, target);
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
    // SQLite's online backup preserves WAL mode. Keep the live connection as-is,
    // but make the standalone copy safe to verify repeatedly on read-only media.
    const copy = new Database(temp.file, { fileMustExist: true });
    try {
      if (copy.pragma('journal_mode = DELETE', { simple: true }) !== 'delete')
        throw Error('无法生成独立备份');
    } finally {
      copy.close();
    }
    temp.publish();
  } finally {
    temp.dispose();
  }
}
