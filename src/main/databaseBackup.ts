import Database from 'better-sqlite3';
import fs from 'node:fs';
import path from 'node:path';

const sidecars = ['-wal', '-shm', '-journal'];

// A SQLite file can be readable but still have broken indexes or dangling
// references. Check the *copy* so a bad export never replaces a good backup.
export function verifyDatabaseCopy(file: string, version: number) {
  const stat = fs.lstatSync(file);
  if (!stat.isFile() || !stat.size || sidecars.some(s => fs.existsSync(file + s))) {
    throw Error('需要独立的数据库备份文件');
  }
  const copy = new Database(file, { readonly: true, fileMustExist: true });
  try {
    if (copy.pragma('user_version', { simple: true }) !== version ||
        copy.pragma('integrity_check(1)', { simple: true }) !== 'ok' ||
        copy.prepare('PRAGMA foreign_key_check').get()) {
      throw Error('数据库备份未通过完整性检查');
    }
    // All supported schemas have these columns. Reject unrelated SQLite files.
    copy.prepare('SELECT id, steamid FROM profiles LIMIT 0').all();
    copy.prepare('SELECT profile_id, appid FROM games LIMIT 0').all();
  } finally {
    copy.close();
  }
}

function checkTarget(db: Database.Database, target: string) {
  const current = fs.lstatSync(target, { throwIfNoEntry: false });
  if (current && (!current.isFile() || current.nlink !== 1)) throw Error('备份目标必须是独立文件');
  if (sidecars.some(s => fs.existsSync(target + s))) throw Error('目标数据库可能正在使用');
  if (current?.size) {
    // A save dialog can point at any document. Do not replace unrelated files.
    const fd = fs.openSync(target, 'r');
    try {
      const header = Buffer.alloc(16);
      fs.readSync(fd, header, 0, header.length, 0);
      if (header.toString('ascii') !== 'SQLite format 3\0') throw Error('目标文件已有其他内容');
    } finally { fs.closeSync(fd); }
  }
  if (db.memory) return;
  const live = fs.realpathSync(db.name);
  const resolved = path.join(fs.realpathSync(path.dirname(target)), path.basename(target));
  const key = (file: string) => process.platform === 'win32' ? file.toLowerCase() : file;
  if (['', ...sidecars].some(s => key(live + s) === key(resolved))) {
    throw Error('请勿覆盖正在使用的数据库或日志');
  }
}

// Keep the staging directory on the target volume. An interrupted or failed
// backup leaves the previous destination untouched, including on Windows.
function stage(db: Database.Database, target: string) {
  const parent = path.dirname(target);
  fs.mkdirSync(parent, { recursive: true });
  checkTarget(db, target);
  const version = db.pragma('user_version', { simple: true }) as number;
  const dir = fs.mkdtempSync(path.join(parent, '.tmp-picker-backup-'));
  const file = path.join(dir, 'copy.db');
  return {
    file,
    publish() {
      verifyDatabaseCopy(file, version);
      const fd = fs.openSync(file, 'r+');
      try { fs.fsyncSync(fd); } finally { fs.closeSync(fd); }
      checkTarget(db, target);
      fs.renameSync(file, target);
    },
    dispose() { fs.rmSync(dir, { recursive: true, force: true }); },
  };
}

export function snapshotBeforeChange(db: Database.Database, target: string) {
  const temp = stage(db, target);
  try {
    db.prepare('VACUUM INTO ?').run(temp.file);
    temp.publish();
  } finally { temp.dispose(); }
}

export async function exportDatabase(db: Database.Database, target: string) {
  const temp = stage(db, target);
  try {
    await db.backup(temp.file);
    temp.publish();
  } finally { temp.dispose(); }
}
