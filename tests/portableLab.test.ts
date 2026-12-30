import { it, expect } from 'vitest';
import Database from 'better-sqlite3';
import path from 'node:path';
import { AppDatabase } from '../src/main/db';
import { groupCommand } from '../src/main/groups';
import { emptyGroup } from '../src/core/groups';
import { SaveSandbox } from '../src/lab/saves/sandbox';
import { portableSnapshot, rehearseTransfer } from '../src/lab/saves/portable';
import { ME, OTHER, makeSnapshot, makeApp } from './helpers';

it('rebuilds a profile snapshot with numeric memberships, no text fields and no deleted pages from the source', () => {
  const db = new AppDatabase(':memory:');
  const target = new SaveSandbox();
  try {
    const other = db.importSnapshot(makeSnapshot(OTHER, [makeApp({ appid: 999 })]), {
      source: 'lab',
    }).profileId;
    const me = db.importSnapshot(makeSnapshot(ME, [makeApp({ appid: 101 }), makeApp({ appid: 102 })]), {
      source: 'lab',
    }).profileId;
    db.setUserState(me, 101, { completed: true, note: 'private-note', customTags: 'personal-tags' });
    db.setManualAlias(me, 101, '绝密译名');
    groupCommand(db, me, {
      op: 'save',
      group: { ...emptyGroup(), name: 'private-group', members: [101, 102] },
    });
    db.raw().prepare('INSERT INTO game_preferences VALUES (?,?,?,?)').run(me, 102, 1.5, 500);
    db.raw()
      .prepare('INSERT INTO picker_activity VALUES (?,?,?,?,?)')
      .run(me, 101, 'choose', 300, '2026-12-25');
    db.raw()
      .prepare('INSERT INTO picker_activity VALUES (?,?,?,?,?)')
      .run(other, 101, 'launch', 300, '2026-12-25');
    db.raw()
      .prepare('INSERT INTO install_state (appid,install_path,scanned_at) VALUES (?,?,?)')
      .run(101, 'D:/private-path/Steam', 0);
    db.raw()
      .prepare('INSERT INTO picker_preferences VALUES (?,?)')
      .run(me, '{"apiKey":"private-credential"}');
    expect(() => portableSnapshot(db, other)).toThrow('档案');
    const { bytes } = portableSnapshot(db, me);
    for (const text of [ME, OTHER, 'private-', 'personal-tags', '绝密译名'])
      expect(bytes.includes(Buffer.from(text))).toBe(false);
    db.setUserState(me, 101, { completed: false });
    const copy = new Database(bytes);
    try {
      expect(copy.prepare('SELECT * FROM library ORDER BY appid').all()).toEqual([
        { appid: 101, completed: 1, excluded: 0, weight: 1 },
        { appid: 102, completed: 0, excluded: 0, weight: 1.5 },
      ]);
      expect(copy.prepare('SELECT * FROM membership').all()).toEqual([
        { shelf: 1, appid: 101 },
        { shelf: 1, appid: 102 },
      ]);
      expect(copy.prepare('SELECT * FROM counts').all()).toEqual([{ appid: 101, kind: 'choose', total: 1 }]);
    } finally {
      copy.close();
    }
    expect(rehearseTransfer(db, me, target)).toMatchObject({
      games: 2,
      completed: 0,
      groups: 1,
      events: 1,
      status: 'local-copy',
    });
    expect(target.list('portable')).toHaveLength(1);
  } finally {
    db.close();
    target.dispose();
  }
});

it('refuses any file-backed source, including an otherwise valid database', () => {
  const sandbox = new SaveSandbox();
  const db = new AppDatabase(path.join(sandbox.root, 'sample.db'));
  try {
    expect(() => portableSnapshot(db, 1)).toThrow('内存');
  } finally {
    db.close();
    sandbox.dispose();
  }
});
