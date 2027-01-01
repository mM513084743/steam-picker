import Database from 'better-sqlite3';
import type { AppDatabase } from '../../main/db';
import { readProfileGroups } from '../../main/groups';
import { groupFilter } from '../../core/groups';
import { sha } from './archive';
import { SaveSandbox } from './sandbox';
import { randomUUID } from 'node:crypto';

// Deliberately build a new database. Copying a live DB and deleting columns
// could leave personal text in free pages, WAL, FTS or indexes.
export function portableSnapshot(app: AppDatabase, profile: number) {
  if (app.filePath !== ':memory:' || !app.raw().memory) throw Error('实验仅接受内存样本库');
  const snapshot = new Database(':memory:');
  try {
    snapshot.exec(`
      PRAGMA user_version = 1;
      CREATE TABLE library(appid INTEGER PRIMARY KEY CHECK(appid BETWEEN 1 AND 4294967295),
        completed INTEGER NOT NULL CHECK(completed IN(0,1)), excluded INTEGER NOT NULL CHECK(excluded IN(0,1)),
        weight REAL NOT NULL CHECK(weight BETWEEN 0.25 AND 5));
      CREATE TABLE membership(shelf INTEGER NOT NULL, appid INTEGER REFERENCES library(appid),
        PRIMARY KEY(shelf,appid)) WITHOUT ROWID;
      CREATE TABLE counts(appid INTEGER NOT NULL REFERENCES library(appid), kind TEXT CHECK(kind IN ('view','choose','launch')),
        total INTEGER NOT NULL, PRIMARY KEY(appid,kind)) WITHOUT ROWID;
    `);
    const saveGame = snapshot.prepare('INSERT INTO library VALUES (?,?,?,?)');
    const saveMember = snapshot.prepare('INSERT INTO membership VALUES (?,?)');
    const saveCounts = snapshot.prepare('INSERT INTO counts VALUES (?,?,?)');
    const db = app.raw();
    db.transaction(() => {
      if (app.getActiveProfile()?.id !== profile) throw Error('当前档案已变更');
      const games = app.getLibrary(profile).games;
      const ids = new Set(games.map((g) => g.appid));
      const weights = new Map(
        (
          db.prepare('SELECT appid,mult FROM game_preferences WHERE profile=?').all(profile) as {
            appid: number;
            mult: number;
          }[]
        ).map((row) => [row.appid, row.mult]),
      );
      for (const game of games) {
        saveGame.run(
          game.appid,
          Number(game.completed),
          Number(game.blacklisted),
          weights.get(game.appid) ?? 1,
        );
      }
      // Snapshot memberships only. Custom group names, rules and Steam sync IDs are private.
      for (const [index, group] of readProfileGroups(app, profile).groups.entries()) {
        for (const game of games.filter(groupFilter(group))) saveMember.run(index + 1, game.appid);
      }
      const counts = db.prepare(`SELECT appid,kind,count(*) AS n FROM picker_activity
        WHERE profile=? AND kind IN ('view','choose','launch') GROUP BY appid,kind`);
      for (const { appid, kind, n } of counts.iterate(profile) as Iterable<{
        appid: number;
        kind: string;
        n: number;
      }>) {
        if (ids.has(appid)) saveCounts.run(appid, kind, n);
      }
    })();
    const bytes = snapshot.serialize();
    return { bytes, digest: sha(bytes) };
  } finally {
    snapshot.close();
  }
}

// Export and reopen exactly the bytes from this experiment. No arbitrary DB
// or path can be supplied by a client. A digest checks transport, not origin.
export function rehearseTransfer(app: AppDatabase, profile: number, target: SaveSandbox) {
  const { bytes, digest } = portableSnapshot(app, profile);
  const key = 'portable/' + randomUUID() + '.db';
  target.write(key, bytes);
  const local = target.read(key);
  if (!local || sha(local) !== digest) throw Error('副本校验失败');
  const restored = new Database(local, { readonly: true });
  try {
    if (
      restored.pragma('integrity_check', { simple: true }) !== 'ok' ||
      restored.prepare('PRAGMA foreign_key_check').get()
    )
      throw Error('副本不完整');
    const total = (sql: string) => restored.prepare(sql).pluck().get() as number;
    return {
      bytes: local.length,
      games: total('SELECT count(*) FROM library'),
      completed: total('SELECT count(*) FROM library WHERE completed=1'),
      groups: total('SELECT count(DISTINCT shelf) FROM membership'),
      events: total('SELECT coalesce(sum(total),0) FROM counts'),
      status: 'local-copy' as const,
    };
  } finally {
    restored.close();
  }
}
