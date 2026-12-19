import { expect, it } from 'vitest';
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { AppDatabase } from '../src/main/db';
import { ME, makeApp, makeSnapshot } from './helpers';

it('同数量替换也需确认，备份可读取，备份失败保留原库', () => {
  const dir = mkdtempSync(join(tmpdir(), 'picker-test-'));
  let consent = false;
  const db = new AppDatabase(join(dir, 'test.db'), () => consent);
  const snapshot = (...ids: number[]) => makeSnapshot(ME, ids.map(appid => makeApp({ appid })));
  const initial = snapshot(10, 20);
  const replacement = snapshot(10, 30);
  const opts = { source: 'embedded' };
  try {
    const { profileId } = db.importSnapshot(initial, opts);
    expect(db.snapshotChanges(profileId, replacement)).toEqual({ before: 2, removed: 1, added: 1 });
    expect(() => db.importSnapshot(replacement, opts)).toThrow('已取消');
    expect(db.snapshotChanges(profileId, initial).removed).toBe(0);
    consent = true;
    expect(db.importSnapshot(replacement, opts).diff.removed).toBe(1);
    const copy = new AppDatabase(join(dir, 'before-removal-' + profileId + '.db'));
    try {
      expect(copy.snapshotChanges(profileId, initial)).toEqual({ before: 2, removed: 0, added: 0 });
    } finally { copy.close(); }
    mkdirSync(join(dir, 'before-update-' + profileId + '.db'));
    expect(() => db.importSnapshot(snapshot(10, 30, 40), opts)).toThrow('自动备份失败');
    expect(db.snapshotChanges(profileId, replacement)).toEqual({ before: 2, removed: 0, added: 0 });
  } finally {
    db.close();
    rmSync(dir, { recursive: true, force: true });
  }
});
