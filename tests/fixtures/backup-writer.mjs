// A separate OS process can race both manual exports and automatic snapshots.
// Run the actual publisher with a different source, never the test's live DB.
import Database from 'better-sqlite3';
import { exportDatabase, snapshotBeforeChange } from '../../src/main/databaseBackup.ts';

const [, , source, target, mode] = process.argv;
const db = new Database(source, { fileMustExist: true });
try {
  if (mode === 'automatic') snapshotBeforeChange(db, target);
  else await exportDatabase(db, target);
  process.stdout.write('published');
} catch (error) {
  if (!String(error).includes('正在备份')) throw error;
  process.stdout.write('conflict');
} finally {
  db.close();
}
