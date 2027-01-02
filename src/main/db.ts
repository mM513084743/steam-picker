import { cloudInfo, storeCloud } from '../core/cloud';
import { mergeMetadata } from '../shared/ratings';
import { localDay } from '../core/cardRarity';
/** SQLite 数据层（better-sqlite3）。所有写入均同步并包裹在事务中。 */
import { createGroupTable, migrateInventoryGroups } from './groups';
import Database from 'better-sqlite3';
import { exportDatabase, snapshotBeforeChange } from './databaseBackup';
import { createPickerTables } from './pickerStore';
import fs from 'node:fs';
import path from 'node:path';
import { computeDrawnWithin7d, evaluateCandidates, pickWeighted } from '../core/picker';
import { groupCandidates, type NameCandidateGroup, type NameProbeResult } from '../core/nameCandidates';
import { hasCjk, maskSteamId, previewCounts, SnapshotUpdateCancelled } from '../core/snapshot';
import type { ManifestEntry, InstallScanResult } from './installScanner';
import type {
  AliasImportResult,
  AliasRow,
  DrawHistoryItem,
  DrawResult,
  ExportAliasRow,
  FamilySnapshot,
  GameDetail,
  GameTagView,
  GameView,
  InstallSummary,
  LibraryResponse,
  LibraryStats,
  NameAcceptResult,
  NameCandidateStatus,
  NameCandidateView,
  NameDecision,
  NameGapGame,
  NameQueueResponse,
  NameQueueSummary,
  NameSourceId,
  PickerFilters,
  PickerOptions,
  PickerPreview,
  PlaytimeSource,
  Profile,
  ProfileSummary,
  SnapshotDiff,
  UserStatePatch,
} from '../shared/types';

export const FAMILY_TRUST_SETTING = 'familyPlaytimeTrusted';
/**
 * v2：新增 P2-4 中文名候选队列（alias_candidates）与抓取缓存（name_probe_cache）。
 * 迁移全部使用 CREATE TABLE/INDEX IF NOT EXISTS，对既有 v1 库幂等、不触碰任何既有数据。
 */
const SCHEMA_VERSION = 3;

export interface SyncLogRow {
  id: number;
  profile_id: number | null;
  kind: string;
  started_at: number;
  finished_at: number | null;
  ok: number | null;
  summary_json: string | null;
}

export interface ImportSnapshotResult {
  profileId: number;
  created: boolean;
  diff: SnapshotDiff;
  profile: Profile;
}

export interface StoreItemUpdate {
  metadata?: import('../shared/types').StoreMetadata;
  appid: number;
  name: string;
  tagids: number[];
  type: string | null;
  visible: number | null;
}

export interface PickerProfileData {
  profile: Profile;
  games: GameView[];
  stats: LibraryStats;
}

function nowSec(): number {
  return Math.floor(Date.now() / 1000);
}

function sourceRank(source: string): number {
  if (source === 'manual') return 3;
  if (source === 'import') return 2;
  if (source === 'community') return 1;
  return 0;
}

// Only the number of placeholders varies. All IDs stay bound parameters.
function gameQuery(profileId: number, ids?: readonly number[]) {
  const filter = ids ? 'appid IN (' + ids.map(() => '?').join(',') + ')' : '';
  return {
    args: [profileId, ...(ids ?? [])],
    where: filter && ' AND ' + filter,
    gameWhere: filter && ' AND g.' + filter,
    installWhere: filter && ' WHERE ' + filter,
  };
}

export class AppDatabase {
  private db: Database.Database;
  readonly filePath: string;

  constructor(
    filePath: string,
    private readonly confirmRemoval?: (changes: { before: number; added: number; removed: number }, steamid: string) => boolean,
  ) {
    this.filePath = filePath;
    if (filePath !== ':memory:') {
      const dir = path.dirname(filePath);
      fs.mkdirSync(dir, { recursive: true });
    }
    this.db = new Database(filePath);
    try {
      const version = this.db.pragma('user_version', { simple: true }) as number;
      if (version > SCHEMA_VERSION) throw Error('数据库来自较新的版本，请升级软件后再打开');
      this.db.pragma('journal_mode = WAL');
      this.db.pragma('foreign_keys = ON');
      this.db.pragma('synchronous = NORMAL');
      this.migrate(version);
      createPickerTables(this.db); // Additive tables for existing v3 profiles.
      createGroupTable(this.db);
      // An explicit API family license is evidence of sharing, not an owner ID.
      // Older profiles have no such evidence. Never manufacture an owner row.
      this.db.exec(`CREATE TABLE IF NOT EXISTS shared_licenses (
        profile_id INTEGER NOT NULL, appid INTEGER NOT NULL,
        PRIMARY KEY (profile_id, appid),
        FOREIGN KEY (profile_id, appid) REFERENCES games(profile_id, appid) ON DELETE CASCADE)`);
      this.db.exec(`CREATE TABLE IF NOT EXISTS library_daily (
        profile_id INTEGER NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
        day TEXT NOT NULL, snapshot TEXT NOT NULL, PRIMARY KEY (profile_id,day))`);
      // Optional, rebuildable cache also needed by existing schema-v3 installations.
      this.db.exec('CREATE TABLE IF NOT EXISTS game_insights(appid INTEGER,kind TEXT,payload TEXT,updated INTEGER,PRIMARY KEY(appid,kind))');
      this.db.exec(`CREATE TABLE IF NOT EXISTS party_squads (
        profile_id INTEGER PRIMARY KEY REFERENCES profiles(id) ON DELETE CASCADE, payload TEXT NOT NULL)`);
      this.db.exec(`CREATE TABLE IF NOT EXISTS cloud_checks (
        profile_id INTEGER NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
        appid INTEGER NOT NULL, value TEXT NOT NULL CHECK(value IN ('yes','no')),
        checked_at INTEGER NOT NULL, PRIMARY KEY(profile_id,appid))`);
      this.db.exec('CREATE TABLE IF NOT EXISTS store_metadata (appid INTEGER PRIMARY KEY, payload TEXT NOT NULL, updated INTEGER NOT NULL)');
      // Older builds could save a failed scan alongside stale manifests. Do not
      // include those installs in the compatibility snapshots created below.
      if (this.getInstallSummary(null)?.ok === false) this.clearInstallState();
      migrateInventoryGroups(this);
    }
    catch (error) { this.db.close(); throw error; }
  }

  close(): void {
    this.invalidateProfile();
    this.profileListeners.clear();
    try {
      this.db.pragma('wal_checkpoint(TRUNCATE)');
    } catch {
      /* ignore */
    }
    this.db.close();
  }

  /** 测试与备份辅助 */
  raw(): Database.Database {
    return this.db;
  }

  private migrate(version: number): void {
    if (version >= SCHEMA_VERSION) return;
    if (version>0 && this.filePath!==':memory:'){
      const backup=this.filePath+'.before-v040-'+Date.now()+'.db';
      snapshotBeforeChange(this.db, backup);
    }
    this.db.transaction(()=>this.applySchema())();
  }

  private applySchema(){
    createPickerTables(this.db);
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS profiles (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        steamid TEXT NOT NULL UNIQUE,
        family_groupid TEXT NOT NULL DEFAULT '',
        family_name TEXT NOT NULL DEFAULT '',
        is_active INTEGER NOT NULL DEFAULT 0,
        playtime_trusted INTEGER NOT NULL DEFAULT 0,
        family_exported_at TEXT,
        last_synced_at INTEGER,
        last_sync_source TEXT,
        created_at INTEGER NOT NULL
      );

      CREATE TABLE IF NOT EXISTS games (
        profile_id INTEGER NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
        appid INTEGER NOT NULL,
        name_original TEXT NOT NULL DEFAULT '',
        name_schinese TEXT,
        name_family TEXT,
        app_type INTEGER NOT NULL DEFAULT 0,
        store_type TEXT,
        store_visible INTEGER,
        exclude_reason INTEGER NOT NULL DEFAULT 0,
        rt_time_acquired INTEGER NOT NULL DEFAULT 0,
        rt_last_played INTEGER NOT NULL DEFAULT 0,
        rt_playtime_raw INTEGER NOT NULL DEFAULT 0,
        playtime_minutes INTEGER,
        playtime_source TEXT NOT NULL DEFAULT 'unknown',
        tags_synced_at INTEGER,
        store_synced_at INTEGER,
        first_seen_at INTEGER NOT NULL,
        last_synced_at INTEGER NOT NULL,
        PRIMARY KEY (profile_id, appid)
      );

      CREATE TABLE IF NOT EXISTS ownership (
        profile_id INTEGER NOT NULL,
        appid INTEGER NOT NULL,
        owner_steamid TEXT NOT NULL,
        is_me INTEGER NOT NULL DEFAULT 0,
        PRIMARY KEY (profile_id, appid, owner_steamid),
        FOREIGN KEY (profile_id, appid) REFERENCES games(profile_id, appid) ON DELETE CASCADE
      );

      CREATE TABLE IF NOT EXISTS install_state (
        appid INTEGER PRIMARY KEY,
        state_flags INTEGER,
        fully_installed INTEGER NOT NULL DEFAULT 0,
        library_path TEXT,
        install_dir TEXT,
        install_path TEXT,
        name TEXT,
        size_on_disk INTEGER,
        last_updated INTEGER,
        scanned_at INTEGER NOT NULL
      );

      CREATE TABLE IF NOT EXISTS tags (
        tagid INTEGER PRIMARY KEY,
        name_schinese TEXT NOT NULL DEFAULT '',
        name_fallback TEXT NOT NULL DEFAULT ''
      );

      CREATE TABLE IF NOT EXISTS game_tags (
        appid INTEGER NOT NULL,
        tagid INTEGER NOT NULL,
        rank INTEGER NOT NULL,
        weight INTEGER NOT NULL,
        PRIMARY KEY (appid, tagid)
      );

      CREATE TABLE IF NOT EXISTS aliases (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        profile_id INTEGER NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
        appid INTEGER NOT NULL,
        name_zh TEXT NOT NULL,
        source TEXT NOT NULL DEFAULT 'manual',
        confirmed INTEGER NOT NULL DEFAULT 1,
        is_display INTEGER NOT NULL DEFAULT 0,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL,
        UNIQUE (profile_id, appid, name_zh)
      );

      CREATE TABLE IF NOT EXISTS user_state (
        profile_id INTEGER NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
        appid INTEGER NOT NULL,
        blacklisted INTEGER NOT NULL DEFAULT 0,
        completed INTEGER NOT NULL DEFAULT 0,
        custom_tags TEXT NOT NULL DEFAULT '',
        note TEXT NOT NULL DEFAULT '',
        updated_at INTEGER NOT NULL,
        PRIMARY KEY (profile_id, appid)
      );

      CREATE TABLE IF NOT EXISTS draw_history (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        profile_id INTEGER NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
        appid INTEGER NOT NULL,
        drawn_at INTEGER NOT NULL,
        filters_json TEXT NOT NULL,
        accepted INTEGER NOT NULL DEFAULT 1
      );

      CREATE TABLE IF NOT EXISTS sync_log (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        profile_id INTEGER,
        kind TEXT NOT NULL,
        started_at INTEGER NOT NULL,
        finished_at INTEGER,
        ok INTEGER,
        summary_json TEXT
      );

      CREATE TABLE IF NOT EXISTS meta (
        key TEXT PRIMARY KEY,
        value TEXT NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_games_name ON games(profile_id, name_schinese);
      CREATE INDEX IF NOT EXISTS idx_ownership_app ON ownership(profile_id, appid);
      CREATE INDEX IF NOT EXISTS idx_aliases_lookup ON aliases(profile_id, appid, is_display);
      CREATE INDEX IF NOT EXISTS idx_game_tags_app ON game_tags(appid);
      CREATE INDEX IF NOT EXISTS idx_draw_history_profile ON draw_history(profile_id, drawn_at);

      -- P2-4：社区译名候选。永远只进候选，用户确认后才写入 aliases。
      CREATE TABLE IF NOT EXISTS alias_candidates (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        profile_id INTEGER NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
        appid INTEGER NOT NULL,
        name_zh TEXT NOT NULL,
        normalized TEXT NOT NULL,
        source TEXT NOT NULL,
        weight INTEGER NOT NULL DEFAULT 0,
        consensus INTEGER NOT NULL DEFAULT 0,
        is_suggested INTEGER NOT NULL DEFAULT 0,
        status TEXT NOT NULL DEFAULT 'pending',
        probed_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL,
        UNIQUE (profile_id, appid, normalized, source)
      );

      CREATE INDEX IF NOT EXISTS idx_alias_candidates_queue ON alias_candidates(profile_id, status, appid);

      -- P2-4：抓取结果缓存（按 AppID 全局共享，避免重复请求公开接口）。
      CREATE TABLE IF NOT EXISTS name_probe_cache (
        appid INTEGER NOT NULL,
        source TEXT NOT NULL,
        outcome TEXT NOT NULL,
        name_zh TEXT,
        detail TEXT,
        probed_at INTEGER NOT NULL,
        PRIMARY KEY (appid, source)
      );
    `);
    this.db.pragma(`user_version = ${SCHEMA_VERSION}`);
  }

  // ---------------------------------------------------------------- meta

  getMeta(key: string): string | null {
    const row = this.db.prepare('SELECT value FROM meta WHERE key = ?').get(key) as { value: string } | undefined;
    return row ? row.value : null;
  }

  setMeta(key: string, value: string): void {
    this.db
      .prepare('INSERT INTO meta (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value')
      .run(key, value);
  }

  deleteMeta(key: string): void {
    this.db.prepare('DELETE FROM meta WHERE key = ?').run(key);
  }

  // ------------------------------------------------------------ profiles

  private rowToProfile(row: Record<string, unknown>): Profile {
    return {
      id: Number(row.id),
      steamid: String(row.steamid),
      familyGroupId: String(row.family_groupid ?? ''),
      familyName: String(row.family_name ?? ''),
      isActive: Number(row.is_active) === 1,
      playtimeTrusted: Number(row.playtime_trusted) === 1,
      familyExportedAt: row.family_exported_at ? String(row.family_exported_at) : null,
      lastSyncedAt: row.last_synced_at === null || row.last_synced_at === undefined ? null : Number(row.last_synced_at),
      lastSyncSource: row.last_sync_source ? String(row.last_sync_source) : null,
      createdAt: Number(row.created_at),
    };
  }

  artworkFor(appid: number): import('../shared/types').StoreMetadata['artwork'] {
    const row = this.db.prepare('SELECT payload FROM store_metadata WHERE appid=?').get(appid) as {payload:string}|undefined;
    try { return row && JSON.parse(row.payload).artwork; } catch { return undefined; }
  }
  imageIds(): number[] {
    return this.db.prepare('SELECT DISTINCT appid FROM games WHERE appid <> 480 ORDER BY appid').all().map(row => Number((row as {appid:number}).appid));
  }

  listProfiles(): ProfileSummary[] {
    const rows = this.db
      .prepare(
        `SELECT p.*,
          (SELECT COUNT(*) FROM games g WHERE g.appid <> 480 AND g.profile_id = p.id) AS game_count,
          (SELECT COUNT(*) FROM games g WHERE g.appid <> 480 AND g.profile_id = p.id AND (g.exclude_reason = 0 OR EXISTS (
              SELECT 1 FROM ownership o WHERE o.profile_id = g.profile_id AND o.appid = g.appid AND o.is_me = 1
          ))) AS playable_count
         FROM profiles p ORDER BY p.last_synced_at DESC, p.id DESC`,
      )
      .all() as Record<string, unknown>[];
    return rows.map((row) => ({
      ...this.rowToProfile(row),
      gameCount: Number(row.game_count ?? 0),
      playableCount: Number(row.playable_count ?? 0),
    }));
  }

  getProfile(id: number): Profile | null {
    const row = this.db.prepare('SELECT * FROM profiles WHERE id = ?').get(id) as Record<string, unknown> | undefined;
    return row ? this.rowToProfile(row) : null;
  }

  getProfileBySteamid(steamid: string): Profile | null {
    const row = this.db.prepare('SELECT * FROM profiles WHERE steamid = ?').get(steamid) as Record<string, unknown> | undefined;
    return row ? this.rowToProfile(row) : null;
  }

  getActiveProfile(): Profile | null {
    const row = this.db.prepare('SELECT * FROM profiles WHERE is_active = 1 ORDER BY id LIMIT 1').get() as
      | Record<string, unknown>
      | undefined;
    return row ? this.rowToProfile(row) : null;
  }

  // 长请求开始时记录版本，切出再切回同一档案也会让旧结果失效。
  private readonly profileListeners = new Set<()=>void>();
  onProfileInvalidated(listener:()=>void) {
    this.profileListeners.add(listener);
    return ()=>this.profileListeners.delete(listener);
  }
  // Invalidate external grants synchronously, including a switch back to the
  // same profile. A failed transaction may revoke but never restore a grant.
  private invalidateProfile() {
    this.profileVersion++;
    for (const listener of this.profileListeners) listener();
  }
  private profileVersion = 0;
  get profileRevision(): number { return this.profileVersion; }

  private activateProfileInTx(profileId: number): void {
    this.invalidateProfile();
    this.db.prepare('UPDATE profiles SET is_active = CASE WHEN id = ? THEN 1 ELSE 0 END').run(profileId);
  }

  setActiveProfile(profileId: number): Profile {
    const tx = this.db.transaction(() => {
      const profile = this.getProfile(profileId);
      if (!profile) throw new Error('账号档案不存在');
      this.activateProfileInTx(profileId);
    });
    tx();
    return this.getProfile(profileId)!;
  }

  deleteProfile(profileId: number): { activeProfileId: number | null } {
    const tx = this.db.transaction(() => {
      const profile = this.getProfile(profileId);
      if (!profile) throw new Error('账号档案不存在');
      this.invalidateProfile();
      this.db.prepare('DELETE FROM profiles WHERE id = ?').run(profileId);
      if (profile.isActive) {
        const next = this.db
          .prepare('SELECT id FROM profiles ORDER BY last_synced_at DESC, id DESC LIMIT 1')
          .get() as { id: number } | undefined;
        if (next) this.activateProfileInTx(next.id);
      }
      const active = this.getActiveProfile();
      return { activeProfileId: active ? active.id : null };
    });
    return tx();
  }

  private sharedLicenses(profileId: number, ids?: readonly number[]): Set<number> {
    const { args, where } = gameQuery(profileId, ids);
    const rows = this.db.prepare('SELECT appid FROM shared_licenses WHERE profile_id = ?' + where).pluck().all(...args);
    return new Set(rows as number[]);
  }

  private recomputeFamilyPlaytimeInTx(profileId: number, trusted: boolean): void {
    const flag = trusted ? 1 : 0;
    this.db
      .prepare(
        `UPDATE games SET
           playtime_minutes = CASE WHEN playtime_source = 'api' THEN playtime_minutes WHEN ? = 1 THEN rt_playtime_raw ELSE NULL END,
           playtime_source = CASE WHEN playtime_source = 'api' THEN 'api' WHEN ? = 1 THEN 'family' ELSE 'unknown' END
         WHERE profile_id = ? AND EXISTS (
           SELECT 1 FROM ownership o WHERE o.profile_id = games.profile_id AND o.appid = games.appid
         ) AND NOT EXISTS (
           SELECT 1 FROM ownership o WHERE o.profile_id = games.profile_id AND o.appid = games.appid AND o.is_me = 1
         )`,
      )
      .run(flag, flag, profileId);
  }

  setPlaytimeTrusted(profileId: number, trusted: boolean): void {
    const tx = this.db.transaction(() => {
      this.db.prepare('UPDATE profiles SET playtime_trusted = ? WHERE id = ?').run(trusted ? 1 : 0, profileId);
      this.recomputeFamilyPlaytimeInTx(profileId, trusted);
    });
    tx();
  }

  // ------------------------------------------------------ snapshot import

  snapshotChanges(profileId: number, snapshot: FamilySnapshot) {
    const old = this.db.prepare('SELECT appid FROM games WHERE profile_id = ?').all(profileId) as { appid: number }[];
    const remaining = new Set(snapshot.apps.map(app => app.appid));
    let removed = 0;
    for (const row of old) if (!remaining.delete(row.appid)) removed++;
    return { before: old.length, added: remaining.size, removed };
  }

  private protectSnapshot(snapshot: FamilySnapshot): void {
    const profile = this.getProfileBySteamid(snapshot.steamid);
    if (!profile) return;
    const changes = this.snapshotChanges(profile.id, snapshot);
    if (changes.removed && (this.confirmRemoval || this.filePath !== ':memory:') &&
        !this.confirmRemoval?.(changes, snapshot.steamid)) {
      throw new SnapshotUpdateCancelled();
    }
    if (this.filePath === ':memory:') return;
    // 同步生成包含 WAL 中已提交数据的独立副本，成功后才替换上一份。
    const kind = changes.removed ? 'before-removal' : 'before-update';
    const target = path.join(path.dirname(this.filePath), kind + '-' + profile.id + '.db');
    try {
      snapshotBeforeChange(this.db, target);
    } catch (error) {
      throw new Error('自动备份失败，未更新游戏库。' + String(error));
    }
  }

  importSnapshot(snapshot: FamilySnapshot, opts: { source: string; playtimeTrusted?: boolean }): ImportSnapshotResult {
    this.protectSnapshot(snapshot);
    // An exported database snapshot may include earlier API or local merges.
    // It is not an independent observation of the Steam family clock.
    const fromDatabase = snapshot.export_kind === 'steam-picker-family-v1' && snapshot.summary?.transport_used === 'db-export';
    const restoreApi = fromDatabase && snapshot.summary?.api_playtime_steamid === snapshot.steamid;
    const source = fromDatabase && opts.source === 'import' ? 'db_export' : opts.source;
    const tx = this.db.transaction((): ImportSnapshotResult => {
      const now = nowSec();
      const steamid = snapshot.steamid;
      let created = false;
      let profile = this.getProfileBySteamid(steamid);
      if (!profile) {
        created = true;
        const res = this.db
          .prepare(
            `INSERT INTO profiles (steamid, family_groupid, family_name, is_active, playtime_trusted, family_exported_at, last_synced_at, last_sync_source, created_at)
             VALUES (?, ?, ?, 0, ?, ?, ?, ?, ?)`,
          )
          .run(
            steamid,
            snapshot.family_groupid ?? '',
            snapshot.family_name ?? '',
            opts.playtimeTrusted ? 1 : 0,
            snapshot.generated_at,
            now,
            source,
            now,
          );
        profile = this.getProfile(Number(res.lastInsertRowid))!;
      }

      const oldExportedAt = profile.familyExportedAt;
      const oldGamesRows = this.db
        .prepare('SELECT appid, exclude_reason, playtime_source, playtime_minutes, name_family FROM games WHERE profile_id = ?')
        .all(profile.id) as { appid: number; exclude_reason: number; playtime_source: string; playtime_minutes: number | null; name_family: string | null }[];
      const oldGames = new Map(oldGamesRows.map((r) => [Number(r.appid), r]));
      const oldOwnerRows = this.db
        .prepare('SELECT appid, owner_steamid FROM ownership WHERE profile_id = ?')
        .all(profile.id) as { appid: number; owner_steamid: string }[];
      const oldOwners = new Map<number, Set<string>>();
      for (const row of oldOwnerRows) {
        const set = oldOwners.get(row.appid) ?? new Set<string>();
        set.add(row.owner_steamid);
        oldOwners.set(row.appid, set);
      }
      const previousLicenses = this.sharedLicenses(profile.id);
      const before = previewCounts(
        oldGamesRows.map((g) => ({
          appid: g.appid,
          name: '',
          sort_as: '',
          owner_steamids: [...(oldOwners.get(g.appid) ?? [])],
          family_shared: previousLicenses.has(g.appid),
          owned_by_me: (oldOwners.get(g.appid) ?? new Set()).has(steamid),
          exclude_reason: g.exclude_reason,
          rt_time_acquired: 0,
          rt_last_played: 0,
          rt_playtime_raw: 0,
          app_type: 0,
        })),
        steamid,
      );

      const trusted = opts.playtimeTrusted === true ? true : profile.playtimeTrusted;
      if (opts.playtimeTrusted === true && !profile.playtimeTrusted) {
        this.db.prepare('UPDATE profiles SET playtime_trusted = 1 WHERE id = ?').run(profile.id);
      }
      this.db
        .prepare(
          `UPDATE profiles SET family_groupid = ?, family_name = ?, family_exported_at = ?, last_synced_at = ?, last_sync_source = ? WHERE id = ?`,
        )
        .run(
          snapshot.family_groupid || profile.familyGroupId,
          snapshot.family_name || profile.familyName,
          snapshot.generated_at,
          now,
          source,
          profile.id,
        );

      const upsertGame = this.db.prepare(
        `INSERT INTO games (profile_id, appid, name_original, name_family, exclude_reason, rt_time_acquired, rt_last_played, rt_playtime_raw, app_type, playtime_minutes, playtime_source, first_seen_at, last_synced_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(profile_id, appid) DO UPDATE SET
           name_family = excluded.name_family,
           exclude_reason = excluded.exclude_reason,
           rt_time_acquired = excluded.rt_time_acquired,
           rt_last_played = excluded.rt_last_played,
           rt_playtime_raw = excluded.rt_playtime_raw,
           app_type = excluded.app_type,
           playtime_minutes = excluded.playtime_minutes,
           playtime_source = excluded.playtime_source,
           last_synced_at = excluded.last_synced_at`,
      );
      const deleteOwnership = this.db.prepare('DELETE FROM ownership WHERE profile_id = ? AND appid = ?');
      const insertOwnership = this.db.prepare(
        'INSERT OR IGNORE INTO ownership (profile_id, appid, owner_steamid, is_me) VALUES (?, ?, ?, ?)',
      );

      let added = 0;
      let ownersChanged = 0;
      let excludedChanged = 0;
      const present = new Set<number>();
      this.db.prepare('DELETE FROM shared_licenses WHERE profile_id = ?').run(profile.id);
      const insertLicense = this.db.prepare('INSERT INTO shared_licenses (profile_id, appid) VALUES (?, ?)');

      for (const app of snapshot.apps) {
        present.add(app.appid);
        const old = oldGames.get(app.appid);
        const newOwners = new Set(app.owner_steamids);
        const isMine = newOwners.has(steamid);
        const sharedLicense = !newOwners.size && app.family_shared === true;
        if (!old) {
          added++;
        } else {
          const prevOwners = oldOwners.get(app.appid) ?? new Set<string>();
          const sameOwners =
            prevOwners.size === newOwners.size && [...newOwners].every((o) => prevOwners.has(o));
          if (!sameOwners || previousLicenses.has(app.appid) !== sharedLicense) ownersChanged++;
          if (Number(old.exclude_reason) !== app.exclude_reason) excludedChanged++;
        }

        let playtimeMinutes: number | null;
        let playtimeSource: PlaytimeSource;
        if (old?.playtime_source === 'api' && old.playtime_minutes !== null) {
          playtimeMinutes = old.playtime_minutes;
          playtimeSource = 'api';
        } else if (restoreApi && !app.playtime_unknown && app.api_playtime_minutes !== undefined &&
          Number.isSafeInteger(app.api_playtime_minutes) && app.api_playtime_minutes >= 0) {
          playtimeMinutes = app.api_playtime_minutes;
          playtimeSource = 'api';
        } else if (!app.playtime_unknown && (isMine || (trusted && newOwners.size > 0))) {
          playtimeMinutes = app.rt_playtime_raw;
          playtimeSource = 'family';
        } else {
          playtimeMinutes = null;
          playtimeSource = 'unknown';
        }

        if (old) {
          this.db
            .prepare(
              `UPDATE games SET name_family = ?, exclude_reason = ?, rt_time_acquired = ?, rt_last_played = ?, rt_playtime_raw = ?, app_type = ?, playtime_minutes = ?, playtime_source = ?, last_synced_at = ? WHERE profile_id = ? AND appid = ?`,
            )
            .run(
              app.name,
              app.exclude_reason,
              app.rt_time_acquired,
              app.rt_last_played,
              app.rt_playtime_raw,
              app.app_type,
              playtimeMinutes,
              playtimeSource,
              now,
              profile.id,
              app.appid,
            );
        } else {
          upsertGame.run(
            profile.id,
            app.appid,
            app.name,
            app.name,
            app.exclude_reason,
            app.rt_time_acquired,
            app.rt_last_played,
            app.rt_playtime_raw,
            app.app_type,
            playtimeMinutes,
            playtimeSource,
            now,
            now,
          );
        }
        if (sharedLicense) insertLicense.run(profile.id, app.appid);
        deleteOwnership.run(profile.id, app.appid);
        for (const owner of newOwners) {
          insertOwnership.run(profile.id, app.appid, owner, owner === steamid ? 1 : 0);
        }
      }

      let removed = 0;
      const deleteGame = this.db.prepare('DELETE FROM games WHERE profile_id = ? AND appid = ?');
      for (const oldAppId of oldGames.keys()) {
        if (!present.has(oldAppId)) {
          deleteGame.run(profile.id, oldAppId);
          removed++;
        }
      }

      this.activateProfileInTx(profile.id);

      const after = previewCounts(snapshot.apps, steamid);
      const diff: SnapshotDiff = {
        added,
        removed,
        ownersChanged,
        excludedChanged,
        totalBefore: before.total,
        totalAfter: after.total,
        ownedBefore: before.owned,
        ownedAfter: after.owned,
        familyPlayableAfter: after.familyPlayable,
        exportedAtChanged: (oldExportedAt ?? null) !== (snapshot.generated_at ?? null),
      };

      this.db
        .prepare('INSERT INTO sync_log (profile_id, kind, started_at, finished_at, ok, summary_json) VALUES (?, ?, ?, ?, 1, ?)')
        .run(profile.id, source, now, now, JSON.stringify(diff));

      return { profileId: profile.id, created, diff, profile: this.getProfile(profile.id)! };
    });
    return tx();
  }

  // ------------------------------------------------------- tag / store data

  upsertTagDictionary(
    zhTags: { tagid: number; name: string }[],
    enTags: { tagid: number; name: string }[],
  ): { count: number; fallbackCount: number } {
    const tx = this.db.transaction(() => {
      const enMap = new Map(enTags.map((t) => [Number(t.tagid), String(t.name ?? '')]));
      const zhMap = new Map(zhTags.map((t) => [Number(t.tagid), String(t.name ?? '')]));
      const upsert = this.db.prepare(
        `INSERT INTO tags (tagid, name_schinese, name_fallback) VALUES (?, ?, ?)
         ON CONFLICT(tagid) DO UPDATE SET
           name_schinese = CASE WHEN excluded.name_schinese <> '' THEN excluded.name_schinese ELSE tags.name_schinese END,
           name_fallback = CASE WHEN excluded.name_fallback <> '' THEN excluded.name_fallback ELSE tags.name_fallback END`,
      );
      let fallbackCount = 0;
      for (const [tagid, name] of zhMap) {
        const en = enMap.get(tagid) ?? '';
        if (en) fallbackCount++;
        upsert.run(tagid, name, en);
      }
      for (const [tagid, en] of enMap) {
        if (!zhMap.has(tagid)) upsert.run(tagid, en, en);
      }
      return { count: new Set([...zhMap.keys(), ...enMap.keys()]).size, fallbackCount };
    });
    return tx();
  }

  applyStoreItems(profileId: number, items: StoreItemUpdate[], syncedAt: number): { updated: number; unknownTagIds: number[] } {
    const tx = this.db.transaction(() => {
      const belongs = this.db.prepare('SELECT 1 AS x FROM games WHERE profile_id = ? AND appid = ?');
      const updateGame = this.db.prepare(
        `UPDATE games SET
           name_schinese = CASE WHEN ? <> '' THEN ? ELSE name_schinese END,
           store_type = ?, store_visible = ?, tags_synced_at = ?, store_synced_at = ?
         WHERE profile_id = ? AND appid = ?`,
      );
      const delTags = this.db.prepare('DELETE FROM game_tags WHERE appid = ?');
      const insTag = this.db.prepare('INSERT OR IGNORE INTO game_tags (appid, tagid, rank, weight) VALUES (?, ?, ?, ?)');
      const knownTag = this.db.prepare('SELECT 1 AS x FROM tags WHERE tagid = ?');
      const unknown = new Set<number>();
      let updated = 0;

      for (const item of items) {
        const appid = Number(item.appid);
        if (!Number.isInteger(appid) || appid <= 0) continue;
        if (!belongs.get(profileId, appid)) continue;
        const name = (item.name ?? '').trim().slice(0, 300);
        if (item.metadata) this.db.prepare('INSERT OR REPLACE INTO store_metadata VALUES (?, ?, ?)').run(appid, JSON.stringify({developers:[],publishers:[],artwork:{},...item.metadata}), syncedAt);
        else this.db.prepare("INSERT OR IGNORE INTO store_metadata VALUES (?, '{\"developers\":[],\"publishers\":[],\"artwork\":{}}', ?)").run(appid,syncedAt);
        if (storeCloud(item.metadata))
          this.db.prepare('DELETE FROM cloud_checks WHERE appid=?').run(appid);
        updateGame.run(name, name, item.type, item.visible, syncedAt, syncedAt, profileId, appid);
        updated++;
        delTags.run(appid);
        const seen = new Set<number>();
        let rank = 0;
        for (const rawTagId of item.tagids ?? []) {
          const tagid = Number(rawTagId);
          if (!Number.isInteger(tagid) || tagid < 0 || seen.has(tagid)) continue;
          seen.add(tagid);
          rank++;
          const weight = Math.max(1, 21 - rank);
          insTag.run(appid, tagid, rank, weight);
          if (!knownTag.get(tagid)) unknown.add(tagid);
        }
      }
      return { updated, unknownTagIds: [...unknown] };
    });
    return tx();
  }

  applyOwnedApiSync(
    profileId: number,
    input: {
      standard: { appid: number; playtime_forever: number }[];
      extras: { appid: number; playtime_forever: number; family_shared?: boolean }[];
      trustDecision: 'verify' | 'reject' | 'inconclusive';
      syncedAt: number;
    },
  ): { updatedOwn: number; updatedShared: number; playtimeTrusted: boolean } {
    const tx = this.db.transaction(() => {
      const updateOwn = this.db.prepare(
        `UPDATE games SET playtime_minutes = ?, playtime_source = 'api'
         WHERE profile_id = ? AND appid = ? AND EXISTS (
           SELECT 1 FROM ownership o WHERE o.profile_id = games.profile_id AND o.appid = games.appid AND o.is_me = 1
         )`,
      );
      const updateExtra = this.db.prepare(
        `UPDATE games SET playtime_minutes = ?, playtime_source = 'api' WHERE profile_id = ? AND appid = ?`,
      );
      let updatedOwn = 0;
      for (const g of input.standard) {
        const r = updateOwn.run(Math.max(0, Math.trunc(Number(g.playtime_forever) || 0)), profileId, Number(g.appid));
        updatedOwn += r.changes;
      }
      // Time-only sync may confirm sharing for an existing ownerless row. It
      // must not add games, invent an owner, or override known ownership.
      const confirmShared = this.db.prepare(
        `INSERT OR IGNORE INTO shared_licenses (profile_id, appid)
         SELECT profile_id, appid FROM games g WHERE profile_id = ? AND appid = ?
           AND NOT EXISTS (SELECT 1 FROM ownership o WHERE o.profile_id = g.profile_id AND o.appid = g.appid)`,
      );
      let updatedShared = 0;
      for (const g of input.extras) {
        const r = updateExtra.run(Math.max(0, Math.trunc(Number(g.playtime_forever) || 0)), profileId, Number(g.appid));
        if (r.changes && g.family_shared === true) confirmShared.run(profileId, g.appid);
        updatedShared += r.changes;
      }
      if (input.trustDecision === 'verify') {
        this.db.prepare('UPDATE profiles SET playtime_trusted = 1 WHERE id = ?').run(profileId);
        this.recomputeFamilyPlaytimeInTx(profileId, true);
      } else if (input.trustDecision === 'reject') {
        this.db.prepare('UPDATE profiles SET playtime_trusted = 0 WHERE id = ?').run(profileId);
        this.recomputeFamilyPlaytimeInTx(profileId, false);
      }
      const profile = this.getProfile(profileId)!;
      return { updatedOwn, updatedShared, playtimeTrusted: profile.playtimeTrusted };
    });
    return tx();
  }

  // ------------------------------------------------------------- install

  storeInstallScan({ entries, summary }: InstallScanResult) {
    this.db.transaction(() => {
      if (summary.ok) this.replaceInstallState(entries, summary.scannedAt);
      else this.clearInstallState();
      this.saveInstallSummary(summary);
    })();
  }

  replaceInstallState(entries: ManifestEntry[], scannedAt: number): void {
    const tx = this.db.transaction(() => {
      this.db.prepare('DELETE FROM install_state').run();
      const ins = this.db.prepare(
        `INSERT INTO install_state (appid, state_flags, fully_installed, library_path, install_dir, install_path, name, size_on_disk, last_updated, scanned_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      );
      for (const e of entries) {
        ins.run(
          e.appid,
          e.stateFlags,
          e.fullyInstalled ? 1 : 0,
          e.libraryPath,
          e.installDir,
          e.installPath,
          e.name,
          e.sizeOnDisk,
          e.lastUpdated,
          scannedAt,
        );
      }
    });
    tx();
  }

  clearInstallState(): void {
    this.db.prepare('DELETE FROM install_state').run();
  }

  saveInstallSummary(summary: InstallSummary): void {
    this.setMeta('lastInstallSummary', JSON.stringify(summary));
  }

  getInstallSummary(profileId: number | null): InstallSummary | null {
    const raw = this.getMeta('lastInstallSummary');
    if (!raw) return null;
    try {
      const summary = JSON.parse(raw) as InstallSummary;
      if (profileId && summary.ok) {
        const row = this.db
          .prepare(
            'SELECT COUNT(*) AS c FROM install_state i JOIN games g ON g.appid = i.appid AND g.profile_id = ?',
          )
          .get(profileId) as { c: number };
        summary.matchedProfileGames = Number(row.c);
        summary.manifestOnlyCount = Math.max(0, summary.manifestCount - summary.matchedProfileGames);
      } else {
        summary.matchedProfileGames = 0;
        summary.manifestOnlyCount = summary.manifestCount;
      }
      return summary;
    } catch {
      return null;
    }
  }

  // -------------------------------------------------------------- library

  // One observation per local calendar day. Library reads for detail and search stay read-only.
  recordLibraryDay(lib: LibraryResponse, at = new Date()) {
    // Use the same civil date as picker events. Historical zone offsets can
    // include seconds, which getTimezoneOffset() would round off at midnight.
    const date = localDay(at);
    const start = new Date(date + 'T00:00:00Z');
    start.setUTCDate(start.getUTCDate() - 365);
    const cutoff = start.toISOString().split('T')[0];
    const id = lib.profile.id;
    const snapshot = JSON.stringify(lib.games.map(g => [
      g.appid, g.playtimeSource === 'unknown' ? null : g.playtimeMinutes, g.lastPlayed, Number(g.completed),
    ]));
    this.db.transaction(() => {
      this.db.prepare(`INSERT INTO library_daily(profile_id,day,snapshot) VALUES (?,?,?)
        ON CONFLICT(profile_id,day) DO UPDATE SET snapshot=excluded.snapshot
        WHERE library_daily.snapshot <> excluded.snapshot`).run(id, date, snapshot);
      this.db.prepare('DELETE FROM library_daily WHERE day < ?').run(cutoff);
    })();
  }

  // Revalidate a visible action without rebuilding a large library. Manual launch is
  // independent of recommendation preferences (completed, paused, or blacklisted).
  canLaunchFromLibrary(profileId: number, appid: number, mode: 'run' | 'install'): boolean {
    if (profileId !== this.getActiveProfile()?.id || appid === 480) return false;
    return !!this.db.prepare(`
      SELECT 1 FROM games g LEFT JOIN install_state i ON i.appid = g.appid
      WHERE g.profile_id = ? AND g.appid = ?
        AND COALESCE(g.store_type, '') IN ('', 'game')
        AND (COALESCE(g.exclude_reason, 0) = 0 OR EXISTS (
          SELECT 1 FROM ownership o WHERE o.profile_id = g.profile_id AND o.appid = g.appid AND o.is_me = 1
        ))
        AND COALESCE(i.fully_installed, 0) = ?
    `).get(profileId, appid, mode === 'run' ? 1 : 0);
  }

  private cloudFacts(profileId: number, ids?: readonly number[]) {
    const { args, where, gameWhere } = gameQuery(profileId, ids);
    const checks = new Map<number, GameView['cloudCheck']>();
    for (const row of this.db.prepare('SELECT appid,value,checked_at FROM cloud_checks WHERE profile_id=?'+where)
      .all(...args) as {appid:number;value:string;checked_at:number}[]) {
      if (row.value === 'yes' || row.value === 'no') checks.set(row.appid, { value: row.value, checkedAt: row.checked_at });
    }
    const metadata = new Map<number, GameView['metadata']>();
    for (const row of this.db.prepare('SELECT m.* FROM store_metadata m JOIN games g ON m.appid=g.appid WHERE g.profile_id=? AND length(m.payload)>2'+gameWhere).all(...args) as {appid:number;payload:string;updated:number}[]) {
      try { metadata.set(row.appid, {...JSON.parse(row.payload),updated:row.updated}); } catch { /* Ignore damaged optional cache. */ }
    }
    for (const row of this.db.prepare(
      "SELECT i.appid,i.payload,i.updated FROM game_insights i JOIN games g ON i.appid=g.appid WHERE g.profile_id=? AND i.kind='total'"+gameWhere
    ).all(...args) as {appid:number;payload:string;updated:number}[]) {
      try {
        metadata.set(row.appid, mergeMetadata(metadata.get(row.appid), {...JSON.parse(row.payload),updated:row.updated}));
      } catch { /* Ignore damaged optional cache. */ }
    }
    return { checks, metadata };
  }

  // Revalidate one game's save authorization after the modal and after
  // compression without materializing every tag and cover in a large library.
  saveSupport(profileId: number, appid: number) {
    const game = this.db.prepare('SELECT store_type FROM games WHERE profile_id=? AND appid=?')
      .get(profileId,appid) as {store_type:string|null}|undefined;
    if (!game || appid === 480 || (game.store_type && game.store_type !== 'game')) return null;
    const {checks,metadata} = this.cloudFacts(profileId, [appid]);
    return cloudInfo({metadata:metadata.get(appid),cloudCheck:checks.get(appid)}).support;
  }

  getLibrary(profileId: number): LibraryResponse {
    const profile = this.getProfile(profileId);
    if (!profile) throw new Error('账号档案不存在');
    const { games, unknownTagRefs } = this.readGames(profileId);
    const stats = this.computeStats(games, profile, unknownTagRefs);
    return { profile, games, stats, install: this.getInstallSummary(profileId) };
  }

  // Details and save operations need the same ownership, title and cloud rules as the library.
  // An empty selection must not turn into a request for the whole profile.
  getGamesById(profileId: number, ids: readonly number[]): GameView[] {
    if (!ids.length) return [];
    if (!this.getProfile(profileId)) throw new Error('账号档案不存在');
    return this.readGames(profileId, ids).games;
  }

  private readGames(profileId: number, ids?: readonly number[]) {
    const { args, where, gameWhere, installWhere } = gameQuery(profileId, ids);
    const gameRows = this.db
      .prepare('SELECT * FROM games WHERE profile_id = ?' + where + ' ORDER BY appid')
      .all(...args) as Record<string, unknown>[];

    const ownerRows = this.db
      .prepare('SELECT appid, owner_steamid, is_me FROM ownership WHERE profile_id = ?' + where)
      .all(...args) as { appid: number; owner_steamid: string; is_me: number }[];
    const ownersByApp = new Map<number, { ownerSteamid: string; isMe: boolean }[]>();
    for (const row of ownerRows) {
      const list = ownersByApp.get(Number(row.appid)) ?? [];
      list.push({ ownerSteamid: row.owner_steamid, isMe: Number(row.is_me) === 1 });
      ownersByApp.set(Number(row.appid), list);
    }

    const installRows = this.db
      .prepare('SELECT appid, fully_installed, state_flags, library_path, install_dir, size_on_disk FROM install_state' + installWhere)
      .all(...(ids ?? [])) as { appid: number; fully_installed: number; state_flags: number | null; library_path: string | null; install_dir: string | null; size_on_disk: number | null }[];
    const installByApp = new Map(installRows.map((r) => [Number(r.appid), r]));

    const stateRows = this.db
      .prepare('SELECT appid, blacklisted, completed, custom_tags, note FROM user_state WHERE profile_id = ?' + where)
      .all(...args) as { appid: number; blacklisted: number; completed: number; custom_tags: string; note: string }[];
    const stateByApp = new Map(stateRows.map((r) => [Number(r.appid), r]));

    const aliasRows = this.db
      .prepare('SELECT id, appid, name_zh, source FROM aliases WHERE profile_id = ? AND is_display = 1' + where)
      .all(...args) as { id: number; appid: number; name_zh: string; source: string }[];
    const displayAliasByApp = new Map(aliasRows.map((r) => [Number(r.appid), r]));

    const tagRows = this.db
      .prepare(
        `SELECT gt.appid, gt.tagid, gt.rank, gt.weight, t.name_schinese, t.name_fallback, t.tagid AS known_tagid
         FROM games g JOIN game_tags gt ON gt.appid = g.appid
         LEFT JOIN tags t ON t.tagid = gt.tagid
         WHERE g.profile_id = ?${gameWhere}
         ORDER BY gt.appid, gt.rank`,
      )
      .iterate(...args) as Iterable<{
      appid: number;
      tagid: number;
      rank: number;
      weight: number;
      name_schinese: string | null;
      name_fallback: string | null;
      known_tagid: number | null;
    }>;
    const tagsByApp = new Map<number, GameTagView[]>();
    let unknownTagRefs = 0;
    for (const row of tagRows) {
      const appid = Number(row.appid);
      const known = row.known_tagid !== null && row.known_tagid !== undefined;
      let name = '';
      if (known) name = (row.name_schinese ?? '').trim() || (row.name_fallback ?? '').trim() || `#${row.tagid}`;
      else {
        name = `#${row.tagid}`;
        unknownTagRefs++;
      }
      const list = tagsByApp.get(appid) ?? [];
      list.push({ tagid: Number(row.tagid), name, rank: Number(row.rank), weight: Number(row.weight) });
      tagsByApp.set(appid, list);
    }

    const { checks, metadata } = this.cloudFacts(profileId, ids);
    const games: GameView[] = [];
    const shared = this.sharedLicenses(profileId, ids);
    for (const row of gameRows) {
      const appid = Number(row.appid);
      if (appid === 480) continue;
      const owners = ownersByApp.get(appid) ?? [];
      const ownedByMe = owners.some((o) => o.isMe);
      const ownerCount = owners.length;
      const excludeReason = Number(row.exclude_reason ?? 0);
      const alias = displayAliasByApp.get(appid) ?? null;
      const nameSchinese = row.name_schinese === null || row.name_schinese === undefined ? null : String(row.name_schinese);
      const nameFamily = row.name_family === null || row.name_family === undefined ? null : String(row.name_family);
      const nameOriginal = String(row.name_original ?? '');
      const displayName =
        (alias?.name_zh ?? '').trim() || (nameSchinese ?? '').trim() || (nameFamily ?? '').trim() || nameOriginal || `App ${appid}`;
      const install = installByApp.get(appid);
      const state = stateByApp.get(appid);
      const tags = tagsByApp.get(appid) ?? [];
      const familyOnly = !ownedByMe && (ownerCount > 0 || shared.has(appid));
      // A legacy build could apply the family clock to an ownerless record.
      const unknownTime = !ownerCount && row.playtime_source !== 'api';
      games.push({
        metadata: metadata.get(appid),
        cloudCheck: checks.get(appid),
        appid,
        name: displayName,
        nameOriginal,
        nameSchinese,
        nameFamily,
        displayAlias: alias ? { id: Number(alias.id), nameZh: alias.name_zh, source: alias.source } : null,
        ownedByMe,
        ownerCount,
        familyOnly,
        both: ownedByMe && ownerCount > 1,
        excludeReason,
        playable: ownedByMe || excludeReason === 0,
        sharingExcluded: excludeReason !== 0,
        appType: Number(row.app_type ?? 0),
        storeType: row.store_type === null || row.store_type === undefined ? null : String(row.store_type),
        storeVisible: row.store_visible === null || row.store_visible === undefined ? null : Number(row.store_visible),
        installed: install ? Number(install.fully_installed) === 1 : false,
        fullyInstalled: install ? Number(install.fully_installed) === 1 : false,
        stateFlags: install && install.state_flags !== null ? Number(install.state_flags) : null,
        libraryPath: install?.library_path ?? null,
        installDir: install?.install_dir ?? null,
        sizeOnDisk: install?.fully_installed && install.size_on_disk && install.size_on_disk > 0
          && Number.isSafeInteger(install.size_on_disk) ? install.size_on_disk : null,
        playtimeMinutes: unknownTime || row.playtime_minutes == null ? null : Number(row.playtime_minutes),
        playtimeSource: unknownTime ? 'unknown' : String(row.playtime_source ?? 'unknown') as PlaytimeSource,
        rtPlaytimeRaw: Number(row.rt_playtime_raw ?? 0),
        lastPlayed: Number(row.rt_last_played ?? 0) > 0 ? Number(row.rt_last_played) : null,
        rtTimeAcquired: Number(row.rt_time_acquired ?? 0) > 0 ? Number(row.rt_time_acquired) : null,
        tags,
        tagsSyncedAt: row.tags_synced_at === null || row.tags_synced_at === undefined ? null : Number(row.tags_synced_at),
        storeSyncedAt: row.store_synced_at === null || row.store_synced_at === undefined ? null : Number(row.store_synced_at),
        blacklisted: state ? Number(state.blacklisted) === 1 : false,
        completed: state ? Number(state.completed) === 1 : false,
        customTags: state ? String(state.custom_tags ?? '') : '',
        note: state ? String(state.note ?? '') : '',
        hasChineseName: hasCjk(displayName),
        steamNameHasCjk: hasCjk(nameSchinese),
        familyNameHasCjk: hasCjk(nameFamily),
      });
    }

    return { games, unknownTagRefs };
  }

  private computeStats(games: GameView[], profile: Profile, unknownTagRefs: number): LibraryStats {
    const s: LibraryStats = {
      total: games.length,
      owned: 0,
      familyOnly: 0,
      ownerUnknown: 0,
      both: 0,
      playable: 0,
      familyPlayable: 0,
      excludedOwned: 0,
      excludedFamilyOnly: 0,
      installed: 0,
      installedPlayable: 0,
      notInstalledPlayable: 0,
      zhName: 0,
      zhNameSteam: 0,
      zhNameAliasOnly: 0,
      missingZhName: 0,
      tagsSynced: 0,
      tagsMissing: 0,
      gamesWithTags: 0,
      gamesWithoutTags: 0,
      unknownTagRefs,
      nonGame: 0,
      storeSynced: 0,
      familyPlaytimeTrusted: profile.playtimeTrusted,
      familyPlaytimeUnknown: 0,
    };
    for (const g of games) {
      if (g.ownedByMe) s.owned++;
      else if (g.familyOnly) s.familyOnly++;
      else s.ownerUnknown++;
      if (g.both) s.both++;
      if (g.playable) s.playable++;
      if (g.familyOnly && g.playable) s.familyPlayable++;
      if (g.ownedByMe && g.excludeReason !== 0) s.excludedOwned++;
      if (g.familyOnly && g.excludeReason !== 0) s.excludedFamilyOnly++;
      if (g.installed) s.installed++;
      if (g.playable && g.installed) s.installedPlayable++;
      if (g.playable && !g.installed) s.notInstalledPlayable++;
      if (g.hasChineseName) s.zhName++;
      if (g.steamNameHasCjk) s.zhNameSteam++;
      if (g.hasChineseName && !g.steamNameHasCjk) s.zhNameAliasOnly++;
      if (g.tagsSyncedAt !== null) s.tagsSynced++;
      if (g.tags.length > 0) s.gamesWithTags++;
      if (g.storeSyncedAt !== null) s.storeSynced++;
      if (g.storeType && g.storeType !== 'game') s.nonGame++;
      if (g.familyOnly && g.playtimeSource === 'unknown') s.familyPlaytimeUnknown++;
    }
    s.missingZhName = s.total - s.zhName;
    s.tagsMissing = s.total - s.tagsSynced;
    s.gamesWithoutTags = s.total - s.gamesWithTags;
    return s;
  }

  setCloudCheck(profile: unknown, appid: unknown, value: unknown): void {
    if (typeof profile !== 'number' || !profile || this.getActiveProfile()?.id !== profile) throw Error('账号已切换，请刷新后再试');
    if (typeof appid !== 'number' || !Number.isSafeInteger(appid) || appid < 1 || appid > 0xffffffff ||
        appid === 480 || (value !== 'yes' && value !== 'no' && value !== 'unknown'))
      throw Error('云存档确认参数无效');
    const [game] = this.getGamesById(profile, [appid]);
    if (!game || (game.storeType && game.storeType !== 'game')) throw Error('游戏不在当前游戏库');
    if (value === 'unknown') {
      this.db.prepare('DELETE FROM cloud_checks WHERE profile_id=? AND appid=?').run(profile, appid);
      return;
    }
    if (storeCloud(game.metadata)) throw Error('商店已标注支持云存档，请刷新游戏库');
    this.db.prepare('INSERT OR REPLACE INTO cloud_checks VALUES (?, ?, ?, unixepoch())').run(profile, appid, value);
  }

  getGameDetail(profileId: number, appid: number): GameDetail | null {
    const [game] = this.getGamesById(profileId, [appid]);
    if (!game) return null;
    const ownership = (
      this.db
        .prepare('SELECT owner_steamid, is_me FROM ownership WHERE profile_id = ? AND appid = ? ORDER BY is_me DESC, owner_steamid')
        .all(profileId, appid) as { owner_steamid: string; is_me: number }[]
    ).map((r) => ({ ownerSteamid: r.owner_steamid, isMe: Number(r.is_me) === 1 }));
    return { game, aliases: this.listAliases(profileId, appid), ownership };
  }

  // ------------------------------------------------------------- aliases

  listAliases(profileId: number, appid: number): AliasRow[] {
    const rows = this.db
      .prepare(
        `SELECT id, appid, name_zh, source, confirmed, is_display, updated_at FROM aliases
         WHERE profile_id = ? AND appid = ?
         ORDER BY is_display DESC, CASE source WHEN 'manual' THEN 3 WHEN 'import' THEN 2 WHEN 'community' THEN 1 ELSE 0 END DESC, updated_at DESC, id DESC`,
      )
      .all(profileId, appid) as Record<string, unknown>[];
    return rows.map((r) => ({
      id: Number(r.id),
      appid: Number(r.appid),
      nameZh: String(r.name_zh),
      source: String(r.source),
      confirmed: Number(r.confirmed) === 1,
      isDisplay: Number(r.is_display) === 1,
      updatedAt: Number(r.updated_at),
    }));
  }

  private promoteDisplayAliasInTx(profileId: number, appid: number): void {
    this.db.prepare('UPDATE aliases SET is_display = 0 WHERE profile_id = ? AND appid = ?').run(profileId, appid);
    const rows = this.db
      .prepare("SELECT id, source FROM aliases WHERE profile_id = ? AND appid = ? AND confirmed = 1 AND (source IN ('manual', 'import') OR (source = 'community' AND confirmed = 1))")
      .all(profileId, appid) as { id: number; source: string }[];
    if (rows.length === 0) return;
    rows.sort((a, b) => sourceRank(b.source) - sourceRank(a.source) || b.id - a.id);
    this.db.prepare('UPDATE aliases SET is_display = 1 WHERE id = ?').run(rows[0].id);
  }

  setManualAlias(profileId: number, appid: number, nameZh: string): { ok: boolean; error?: string; nameZh?: string } {
    const trimmed = nameZh.trim().replace(/\s+/g, ' ');
    if (trimmed.length > 80) return { ok: false, error: '别名过长（最多 80 个字符）' };
    const tx = this.db.transaction(() => {
      const exists = this.db.prepare('SELECT 1 AS x FROM games WHERE profile_id = ? AND appid = ?').get(profileId, appid);
      if (!exists) return { ok: false as const, error: '游戏不在当前账号档案中' };
      const now = nowSec();
      if (!trimmed) {
        // 保存空内容 = 删除该游戏的全部手动别名，再回退到其它已确认别名或官方名称。
        this.db.prepare("DELETE FROM aliases WHERE profile_id = ? AND appid = ? AND source = 'manual'").run(profileId, appid);
        this.promoteDisplayAliasInTx(profileId, appid);
        return { ok: true as const, nameZh: '' };
      }
      const existing = this.db
        .prepare('SELECT id FROM aliases WHERE profile_id = ? AND appid = ? AND name_zh = ?')
        .get(profileId, appid, trimmed) as { id: number } | undefined;
      let aliasId: number;
      if (existing) {
        this.db
          .prepare("UPDATE aliases SET source = 'manual', confirmed = 1, updated_at = ? WHERE id = ?")
          .run(now, existing.id);
        aliasId = existing.id;
      } else {
        const res = this.db
          .prepare(
            "INSERT INTO aliases (profile_id, appid, name_zh, source, confirmed, is_display, created_at, updated_at) VALUES (?, ?, ?, 'manual', 1, 0, ?, ?)",
          )
          .run(profileId, appid, trimmed, now, now);
        aliasId = Number(res.lastInsertRowid);
      }
      this.db.prepare('UPDATE aliases SET is_display = 0 WHERE profile_id = ? AND appid = ?').run(profileId, appid);
      this.db.prepare('UPDATE aliases SET is_display = 1 WHERE id = ?').run(aliasId);
      return { ok: true as const, nameZh: trimmed };
    });
    return tx();
  }

  deleteAlias(profileId: number, aliasId: number): { ok: boolean } {
    const tx = this.db.transaction(() => {
      const row = this.db
        .prepare('SELECT id, appid, is_display FROM aliases WHERE id = ? AND profile_id = ?')
        .get(aliasId, profileId) as { id: number; appid: number; is_display: number } | undefined;
      if (!row) return { ok: false };
      this.db.prepare('DELETE FROM aliases WHERE id = ?').run(aliasId);
      if (Number(row.is_display) === 1) this.promoteDisplayAliasInTx(profileId, Number(row.appid));
      return { ok: true };
    });
    return tx();
  }

  importAliases(
    profileId: number,
    rows: { appid: number; nameZh: string; source?: 'import' | 'community'; confirmed?: boolean }[],
  ): AliasImportResult {
    const tx = this.db.transaction((): AliasImportResult => {
      const now = nowSec();
      const existsGame = this.db.prepare('SELECT 1 AS x FROM games WHERE profile_id = ? AND appid = ?');
      const findAlias = this.db.prepare('SELECT id, source FROM aliases WHERE profile_id = ? AND appid = ? AND name_zh = ?');
      const insAlias = this.db.prepare(
        'INSERT INTO aliases (profile_id, appid, name_zh, source, confirmed, is_display, created_at, updated_at) VALUES (?, ?, ?, ?, ?, 0, ?, ?)',
      );
      const updAlias = this.db.prepare(
        "UPDATE aliases SET source = CASE WHEN source = 'manual' THEN 'manual' ELSE ? END, confirmed = ?, updated_at = ? WHERE id = ?",
      );
      const displayRow = this.db.prepare('SELECT id, source FROM aliases WHERE profile_id = ? AND appid = ? AND is_display = 1');
      const clearDisplay = this.db.prepare('UPDATE aliases SET is_display = 0 WHERE profile_id = ? AND appid = ?');
      const setDisplay = this.db.prepare('UPDATE aliases SET is_display = 1 WHERE id = ?');

      let imported = 0;
      let updated = 0;
      let skipped = 0;
      let keptManual = 0;
      const seenApp = new Set<number>();
      /** 手动别名当前是显示名的 AppID：导入绝不覆盖。 */
      const manualLocked = new Set<number>();
      /** 每个 AppID 最后一条「已确认」导入行，作为新的显示别名。 */
      const lastConfirmedByApp = new Map<number, number>();
      for (const row of rows) {
        const appid = Number(row.appid);
        const nameZh = String(row.nameZh ?? '').trim().replace(/\s+/g, ' ');
        if (!Number.isInteger(appid) || appid <= 0 || !nameZh || nameZh.length > 80) {
          skipped++;
          continue;
        }
        if (!existsGame.get(profileId, appid)) {
          skipped++;
          continue;
        }
        const source = row.source === 'community' ? 'community' : 'import';
        const confirmed = row.confirmed === false ? 0 : 1;
        const existing = findAlias.get(profileId, appid, nameZh) as { id: number; source: string } | undefined;
        let aliasId: number;
        if (existing) {
          updAlias.run(source, confirmed, now, existing.id);
          aliasId = existing.id;
          updated++;
        } else {
          const res = insAlias.run(profileId, appid, nameZh, source, confirmed, now, now);
          aliasId = Number(res.lastInsertRowid);
          imported++;
        }
        if (!seenApp.has(appid)) {
          seenApp.add(appid);
          const disp = displayRow.get(profileId, appid) as { id: number; source: string } | undefined;
          if (disp && disp.source === 'manual' && Number(disp.id) !== aliasId) {
            keptManual++;
            manualLocked.add(appid);
          }
        }
        if (confirmed === 1) lastConfirmedByApp.set(appid, aliasId);
      }

      // 显示别名统一在循环结束后重算：
      //   - 手动别名锁定时保持不变；
      //   - 否则取最后一条已确认的导入行；
      //   - 本轮全是未确认行时回退到其它已确认别名，而不是把显示名清空（修复旧行为）。
      for (const appid of seenApp) {
        if (manualLocked.has(appid)) continue;
        const lastConfirmed = lastConfirmedByApp.get(appid);
        if (lastConfirmed !== undefined) {
          clearDisplay.run(profileId, appid);
          setDisplay.run(lastConfirmed);
        } else {
          this.promoteDisplayAliasInTx(profileId, appid);
        }
      }
      return { ok: true, errors: [], imported, updated, skipped, keptManual, totalRows: rows.length };
    });
    return tx();
  }

  exportAliases(profileId: number): ExportAliasRow[] {
    const rows = this.db
      .prepare(
        `SELECT a.appid, a.name_zh, a.source, a.confirmed, a.is_display,
                COALESCE(NULLIF(g.name_schinese, ''), NULLIF(g.name_family, ''), g.name_original) AS name_original
         FROM aliases a LEFT JOIN games g ON g.profile_id = a.profile_id AND g.appid = a.appid
         WHERE a.profile_id = ?
         ORDER BY a.appid, CASE a.source WHEN 'manual' THEN 0 WHEN 'import' THEN 1 ELSE 2 END, a.id`,
      )
      .all(profileId) as Record<string, unknown>[];
    return rows.map((r) => ({
      appid: Number(r.appid),
      name_zh: String(r.name_zh),
      source: String(r.source),
      confirmed: Number(r.confirmed),
      is_display: Number(r.is_display),
      name_original: String(r.name_original ?? ''),
    }));
  }

  // ------------------------------------------------- P2-4 中文名候选队列

  /** 抓取结果缓存（按 AppID 全局共享）。用于跳过已抓过的 AppID，避免重复请求公开接口。 */
  getNameProbeCache(appids: number[]): Map<number, NameProbeResult[]> {
    const map = new Map<number, NameProbeResult[]>();
    if (appids.length === 0) return map;
    const stmt = this.db.prepare('SELECT appid, source, outcome, name_zh, detail FROM name_probe_cache WHERE appid = ?');
    for (const appid of appids) {
      const rows = stmt.all(appid) as { appid: number; source: string; outcome: string; name_zh: string | null; detail: string | null }[];
      if (rows.length === 0) continue;
      map.set(
        appid,
        rows.map((r) => ({
          source: r.source as NameSourceId,
          outcome: r.outcome as NameProbeResult['outcome'],
          nameZh: r.name_zh ?? undefined,
          detail: r.detail ?? undefined,
        })),
      );
    }
    return map;
  }

  /**
   * 保存一次抓取结果：写入缓存 + 重建该 AppID 的 pending 候选。
   * 已 accepted / ignored 的候选行保持原状（重新抓取不会撤销用户决定）。
   */
  saveNameProbe(profileId: number, appid: number, results: NameProbeResult[]): NameCandidateGroup {
    const group = groupCandidates(appid, results);
    const now = nowSec();
    const tx = this.db.transaction(() => {
      const game = this.db.prepare('SELECT 1 AS x FROM games WHERE profile_id = ? AND appid = ?').get(profileId, appid);
      if (!game) return;
      const upCache = this.db.prepare(
        `INSERT INTO name_probe_cache (appid, source, outcome, name_zh, detail, probed_at)
         VALUES (?, ?, ?, ?, ?, ?)
         ON CONFLICT(appid, source) DO UPDATE SET
           outcome = excluded.outcome,
           name_zh = excluded.name_zh,
           detail = excluded.detail,
           probed_at = excluded.probed_at`,
      );
      for (const r of results) {
        upCache.run(appid, r.source, r.outcome, r.nameZh ?? null, r.detail ?? null, now);
      }
      this.db
        .prepare("DELETE FROM alias_candidates WHERE profile_id = ? AND appid = ? AND status = 'pending'")
        .run(profileId, appid);
      const upCandidate = this.db.prepare(
        `INSERT INTO alias_candidates
           (profile_id, appid, name_zh, normalized, source, weight, consensus, is_suggested, status, probed_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'pending', ?, ?)
         ON CONFLICT(profile_id, appid, normalized, source) DO UPDATE SET
           name_zh = excluded.name_zh,
           weight = excluded.weight,
           consensus = excluded.consensus,
           is_suggested = excluded.is_suggested,
           probed_at = excluded.probed_at,
           updated_at = excluded.updated_at`,
      );
      for (const row of group.candidates) {
        for (const source of row.sources) {
          upCandidate.run(
            profileId,
            appid,
            row.nameZh,
            row.normalized,
            source,
            group.candidates.length > 0 ? Math.round(row.weightSum / row.sources.length) : 0,
            row.consensus ? 1 : 0,
            row.isSuggestedDisplay ? 1 : 0,
            now,
            now,
          );
        }
      }
    });
    tx();
    return group;
  }

  /** 缺少中文显示名的游戏列表（供补名队列与抓取任务使用）。 */
  listNameGapGames(profileId: number): NameGapGame[] {
    const rows = this.db
      .prepare(
        `SELECT g.appid, g.name_original, g.name_schinese, g.name_family,
                -- v0.5.9 could store family minutes without an owner. Match getLibrary
                -- even when another profile owns the same game.
                CASE WHEN g.playtime_source = 'api' OR (
                  g.playtime_source = 'family' AND EXISTS (
                    SELECT 1 FROM ownership o WHERE o.profile_id = g.profile_id AND o.appid = g.appid
                  )
                ) THEN g.playtime_minutes END AS playtime_minutes,
                a.name_zh AS alias_name,
                i.fully_installed AS fully_installed,
                c.cnt AS candidate_count,
                c.pending_cnt AS pending_count,
                c.probed_at AS cand_probed_at,
                p.probed_at AS cache_probed_at
         FROM games g
         LEFT JOIN aliases a ON a.profile_id = g.profile_id AND a.appid = g.appid AND a.is_display = 1
         LEFT JOIN install_state i ON i.appid = g.appid
         LEFT JOIN (
           SELECT appid,
                  COUNT(*) AS cnt,
                  SUM(CASE WHEN status = 'pending' THEN 1 ELSE 0 END) AS pending_cnt,
                  MAX(probed_at) AS probed_at
           FROM alias_candidates WHERE profile_id = ? GROUP BY appid
         ) c ON c.appid = g.appid
         LEFT JOIN (
           SELECT appid, MAX(probed_at) AS probed_at FROM name_probe_cache GROUP BY appid
         ) p ON p.appid = g.appid
         WHERE g.profile_id = ?
         ORDER BY g.appid`,
      )
      .all(profileId, profileId) as Record<string, unknown>[];

    const decisionRows = this.db
      .prepare('SELECT appid, normalized, consensus FROM alias_candidates WHERE profile_id = ?')
      .all(profileId) as { appid: number; normalized: string; consensus: number }[];
    const byApp = new Map<number, { names: Set<string>; consensus: boolean }>();
    for (const r of decisionRows) {
      const entry = byApp.get(Number(r.appid)) ?? { names: new Set<string>(), consensus: false };
      entry.names.add(r.normalized);
      if (Number(r.consensus) === 1) entry.consensus = true;
      byApp.set(Number(r.appid), entry);
    }

    const out: NameGapGame[] = [];
    for (const row of rows) {
      const appid = Number(row.appid);
      if (appid === 480) continue;
      const aliasName = row.alias_name === null || row.alias_name === undefined ? '' : String(row.alias_name).trim();
      const nameSchinese = row.name_schinese === null || row.name_schinese === undefined ? null : String(row.name_schinese);
      const nameFamily = row.name_family === null || row.name_family === undefined ? null : String(row.name_family);
      const nameOriginal = String(row.name_original ?? '');
      const currentName = aliasName || (nameSchinese ?? '').trim() || (nameFamily ?? '').trim() || nameOriginal || `App ${appid}`;
      if (hasCjk(currentName)) continue;

      const info = byApp.get(appid);
      const probedAt = row.cache_probed_at === null || row.cache_probed_at === undefined ? null : Number(row.cache_probed_at);
      let decision: NameDecision;
      if (!info || info.names.size === 0) decision = probedAt === null ? 'unprobed' : 'unresolved';
      else if (info.names.size === 1) decision = info.consensus ? 'consensus' : 'single';
      else decision = info.consensus ? 'consensus' : 'conflict';

      out.push({
        appid,
        currentName,
        nameOriginal,
        nameSchinese,
        nameFamily,
        installed: row.fully_installed === null || row.fully_installed === undefined ? false : Number(row.fully_installed) === 1,
        playtimeMinutes: row.playtime_minutes === null || row.playtime_minutes === undefined ? null : Number(row.playtime_minutes),
        candidateCount: row.candidate_count === null || row.candidate_count === undefined ? 0 : Number(row.candidate_count),
        pendingCount: row.pending_count === null || row.pending_count === undefined ? 0 : Number(row.pending_count),
        decision,
        probedAt,
      });
    }
    return out;
  }

  /** 队列页所需的全部数据：缺口列表 + 候选 + 汇总。 */
  getNameQueue(profileId: number): NameQueueResponse {
    const games = this.listNameGapGames(profileId);
    const candidateRows = this.db
      .prepare(
        `SELECT id, appid, name_zh, normalized, source, weight, consensus, is_suggested, status, probed_at, updated_at
         FROM alias_candidates WHERE profile_id = ?
         ORDER BY appid, is_suggested DESC, weight DESC, id`,
      )
      .all(profileId) as Record<string, unknown>[];
    const candidates: NameCandidateView[] = candidateRows.map((r) => ({
      id: Number(r.id),
      appid: Number(r.appid),
      nameZh: String(r.name_zh),
      normalized: String(r.normalized),
      source: String(r.source) as NameSourceId,
      weight: Number(r.weight),
      consensus: Number(r.consensus) === 1,
      isSuggested: Number(r.is_suggested) === 1,
      status: String(r.status) as NameCandidateStatus,
      probedAt: Number(r.probed_at),
      updatedAt: Number(r.updated_at),
    }));

    const gapAppids = new Set(games.map((g) => g.appid));
    const summary: NameQueueSummary = {
      gapTotal: games.length,
      probed: games.filter((g) => g.probedAt !== null).length,
      pendingApps: games.filter((g) => g.pendingCount > 0).length,
      consensusApps: games.filter((g) => g.decision === 'consensus').length,
      conflictApps: games.filter((g) => g.decision === 'conflict').length,
      unresolvedApps: games.filter((g) => g.decision === 'unresolved').length,
      acceptedTotal: candidates.filter((c) => c.status === 'accepted').length,
    };
    // 已补名的游戏不再是缺口，其候选仍保留在 candidates 里供审计。
    void gapAppids;
    return { summary, games, candidates };
  }

  /**
   * 确认采用候选：写入 aliases（source = community, confirmed = 1）。
   * 硬约束：永不覆盖手动别名；官方简中名已含中文时不改显示名。
   */
  acceptNameCandidates(profileId: number, candidateIds: number[]): NameAcceptResult {
    const ids = [...new Set(candidateIds.map((n) => Number(n)).filter((n) => Number.isInteger(n) && n > 0))];
    if (ids.length === 0) return { ok: false, accepted: 0, skipped: 0, error: '没有可采用的候选' };

    const tx = this.db.transaction((): NameAcceptResult => {
      const now = nowSec();
      let accepted = 0;
      let skipped = 0;
      const getCandidate = this.db.prepare(
        'SELECT id, appid, name_zh, source, is_suggested, weight FROM alias_candidates WHERE id = ? AND profile_id = ?',
      );
      const getGame = this.db.prepare('SELECT name_schinese FROM games WHERE profile_id = ? AND appid = ?');
      const findAlias = this.db.prepare('SELECT id, source FROM aliases WHERE profile_id = ? AND appid = ? AND name_zh = ?');
      const insAlias = this.db.prepare(
        "INSERT INTO aliases (profile_id, appid, name_zh, source, confirmed, is_display, created_at, updated_at) VALUES (?, ?, ?, 'community', 1, 0, ?, ?)",
      );
      const updAlias = this.db.prepare(
        "UPDATE aliases SET source = CASE WHEN source = 'manual' THEN 'manual' ELSE 'community' END, confirmed = 1, updated_at = ? WHERE id = ?",
      );
      const displayRow = this.db.prepare('SELECT id, source FROM aliases WHERE profile_id = ? AND appid = ? AND is_display = 1');
      const clearDisplay = this.db.prepare('UPDATE aliases SET is_display = 0 WHERE profile_id = ? AND appid = ?');
      const setDisplay = this.db.prepare('UPDATE aliases SET is_display = 1 WHERE id = ?');
      const markCandidate = this.db.prepare("UPDATE alias_candidates SET status = 'accepted', updated_at = ? WHERE id = ?");

      const list = ids
        .map((id) => getCandidate.get(id, profileId) as { id: number; appid: number; name_zh: string; source: string; is_suggested: number; weight: number } | undefined)
        .filter((r): r is NonNullable<typeof r> => !!r)
        .sort((a, b) => Number(b.is_suggested) - Number(a.is_suggested) || Number(b.weight) - Number(a.weight) || a.id - b.id);

      const displayDecided = new Set<number>();
      for (const cand of list) {
        const appid = Number(cand.appid);
        const nameZh = String(cand.name_zh).trim();
        const game = getGame.get(profileId, appid) as { name_schinese: string | null } | undefined;
        if (!game || !nameZh) {
          skipped++;
          continue;
        }
        const existing = findAlias.get(profileId, appid, nameZh) as { id: number; source: string } | undefined;
        let aliasId: number;
        if (existing) {
          updAlias.run(now, existing.id);
          aliasId = existing.id;
        } else {
          aliasId = Number(insAlias.run(profileId, appid, nameZh, now, now).lastInsertRowid);
        }
        markCandidate.run(now, cand.id);
        accepted++;

        if (displayDecided.has(appid)) continue;
        const disp = displayRow.get(profileId, appid) as { id: number; source: string } | undefined;
        // 手动别名优先：绝不覆盖。
        if (disp && disp.source === 'manual') {
          displayDecided.add(appid);
          continue;
        }
        // 官方简中名已含中文：只记录别名，不改显示名。
        if (hasCjk(game.name_schinese)) {
          displayDecided.add(appid);
          continue;
        }
        clearDisplay.run(profileId, appid);
        setDisplay.run(aliasId);
        displayDecided.add(appid);
      }
      return { ok: true, accepted, skipped };
    });
    return tx();
  }

  /** 忽略 / 恢复候选（ignored ↔ pending），不影响任何别名。 */
  setNameCandidateStatus(profileId: number, candidateIds: number[], status: NameCandidateStatus): NameAcceptResult {
    if (status !== 'pending' && status !== 'ignored') return { ok: false, accepted: 0, skipped: 0, error: '不支持的状态' };
    const ids = [...new Set(candidateIds.map((n) => Number(n)).filter((n) => Number.isInteger(n) && n > 0))];
    if (ids.length === 0) return { ok: false, accepted: 0, skipped: 0, error: '没有可操作的候选' };
    const now = nowSec();
    const stmt = this.db.prepare('UPDATE alias_candidates SET status = ?, updated_at = ? WHERE id = ? AND profile_id = ?');
    let changed = 0;
    const tx = this.db.transaction(() => {
      for (const id of ids) {
        const res = stmt.run(status, now, id, profileId);
        changed += res.changes;
      }
    });
    tx();
    return { ok: true, accepted: changed, skipped: ids.length - changed };
  }

  /** 清空候选队列（仅清 pending / ignored，不动 aliases 与已采用记录）。 */
  clearNameCandidates(profileId: number): { ok: boolean; removed: number } {
    const res = this.db
      .prepare("DELETE FROM alias_candidates WHERE profile_id = ? AND status <> 'accepted'")
      .run(profileId);
    return { ok: true, removed: res.changes };
  }

  // ---------------------------------------------------------- user state

  setUserState(profileId: number, appid: number, patch: UserStatePatch): void {
    const tx = this.db.transaction(() => {
      const exists = this.db.prepare('SELECT 1 AS x FROM games WHERE profile_id = ? AND appid = ?').get(profileId, appid);
      if (!exists) throw new Error('游戏不在当前账号档案中');
      const now = nowSec();
      this.db
        .prepare('INSERT OR IGNORE INTO user_state (profile_id, appid, blacklisted, completed, custom_tags, note, updated_at) VALUES (?, ?, 0, 0, \'\', \'\', ?)')
        .run(profileId, appid, now);
      const cur = this.db
        .prepare('SELECT blacklisted, completed, custom_tags, note FROM user_state WHERE profile_id = ? AND appid = ?')
        .get(profileId, appid) as { blacklisted: number; completed: number; custom_tags: string; note: string };
      const blacklisted = patch.blacklisted === undefined ? cur.blacklisted : patch.blacklisted ? 1 : 0;
      const completed = patch.completed === undefined ? cur.completed : patch.completed ? 1 : 0;
      const customTags = patch.customTags === undefined ? cur.custom_tags : patch.customTags.trim().slice(0, 200);
      const note = patch.note === undefined ? cur.note : patch.note.trim().slice(0, 500);
      this.db
        .prepare('UPDATE user_state SET blacklisted = ?, completed = ?, custom_tags = ?, note = ?, updated_at = ? WHERE profile_id = ? AND appid = ?')
        .run(blacklisted, completed, customTags, note, now, profileId, appid);
    });
    tx();
  }

  // -------------------------------------------------------------- picker

  listTagsWithCounts(profileId: number): { tagid: number; name: string; fallback: string; count: number; avgRank: number }[] {
    const rows = this.db
      .prepare(
        `SELECT t.tagid, t.name_schinese, t.name_fallback, counts.cnt, counts.avg_rank
         FROM tags t JOIN (
           SELECT gt.tagid, COUNT(*) AS cnt, AVG(gt.rank) AS avg_rank
           FROM games g JOIN game_tags gt ON gt.appid = g.appid
           WHERE g.profile_id = ?
           GROUP BY gt.tagid
         ) counts ON counts.tagid = t.tagid
         ORDER BY counts.cnt DESC, t.name_schinese ASC`,
      )
      .all(profileId) as { tagid: number; name_schinese: string; name_fallback: string; cnt: number; avg_rank: number }[];
    return rows.map((r) => ({
      tagid: Number(r.tagid),
      name: r.name_schinese || r.name_fallback || `#${r.tagid}`,
      fallback: r.name_fallback || r.name_schinese || `#${r.tagid}`,
      count: Number(r.cnt),
      avgRank: Number(r.avg_rank ?? 0),
    }));
  }

  getPresetTagMap(): Map<string, number> {
    const rows = this.db.prepare('SELECT tagid, name_schinese FROM tags').all() as { tagid: number; name_schinese: string }[];
    const map = new Map<string, number>();
    for (const r of rows) {
      if (r.name_schinese) map.set(r.name_schinese, Number(r.tagid));
    }
    return map;
  }

  getRecentDraws(profileId: number, sinceSec: number): { appid: number; drawnAt: number }[] {
    const rows = this.db
      .prepare('SELECT appid, drawn_at FROM draw_history WHERE profile_id = ? AND drawn_at >= ?')
      .all(profileId, sinceSec) as { appid: number; drawn_at: number }[];
    return rows.map((r) => ({ appid: Number(r.appid), drawnAt: Number(r.drawn_at) }));
  }

  previewPicker(profileId: number, filters: PickerFilters, now: number = nowSec()): PickerPreview {
    const lib = this.getLibrary(profileId);
    const evaluation = evaluateCandidates(lib.games, filters, now);
    const recent = this.getRecentDraws(profileId, now - 7 * 86400);
    const drawnSet = computeDrawnWithin7d(recent, now);
    return {
      count: evaluation.candidates.length,
      basePool: evaluation.basePool,
      unknownPlaytimeExcluded: evaluation.unknownPlaytimeExcluded,
      familyExcludedFromPool: evaluation.familyExcludedFromPool,
      recentDrawn: evaluation.candidates.filter((g) => drawnSet.has(g.appid)).length,
    };
  }

  drawGame(
    profileId: number,
    filters: PickerFilters,
    options: PickerOptions,
    rng: () => number = Math.random,
    now: number = nowSec(),
  ): DrawResult {
    if (!this.getProfile(profileId)) return { ok: false, reason: 'profile_missing', candidateCount: 0 };
    const lib = this.getLibrary(profileId);
    const evaluation = evaluateCandidates(lib.games, filters, now);
    const drawnSet = computeDrawnWithin7d(this.getRecentDraws(profileId, now - 7 * 86400), now);
    const pick = pickWeighted(evaluation.candidates, filters, options, drawnSet, rng);
    if (!pick.ok) {
      return { ok: false, reason: pick.reason, candidateCount: pick.candidateCount };
    }
    const meta = {
      mode: filters.mode,
      tagIds: filters.tagIds,
      excludeTagIds: filters.excludeTagIds,
      source: filters.source,
      install: filters.install,
      play: filters.play,
      includeCompleted: filters.includeCompleted,
      fullyRandom: options.fullyRandom,
      unplayedBonus: options.unplayedBonus,
      cooldown: options.cooldown,
      weight: pick.weight,
    };
    const res = this.db
      .prepare('INSERT INTO draw_history (profile_id, appid, drawn_at, filters_json, accepted) VALUES (?, ?, ?, ?, 1)')
      .run(profileId, pick.game.appid, now, JSON.stringify(meta));
    return {
      ok: true,
      game: pick.game,
      candidateCount: pick.candidateCount,
      weight: pick.weight,
      totalWeight: pick.totalWeight,
      drawnAt: now,
      historyId: Number(res.lastInsertRowid),
    };
  }

  getDrawHistory(profileId: number, limit = 30): DrawHistoryItem[] {
    const rows = this.db
      .prepare('SELECT id, appid, drawn_at, filters_json FROM draw_history WHERE profile_id = ? ORDER BY drawn_at DESC, id DESC LIMIT ?')
      .all(profileId, limit) as { id: number; appid: number; drawn_at: number; filters_json: string }[];
    const ids = [...new Set(rows.map(row => row.appid))];
    const names = new Map(this.getGamesById(profileId, ids).map(g => [g.appid, g.name]));
    return rows.map((r) => {
      let meta: Record<string, unknown> = {};
      try {
        meta = JSON.parse(r.filters_json) as Record<string, unknown>;
      } catch {
        meta = {};
      }
      return {
        id: Number(r.id),
        appid: Number(r.appid),
        name: names.get(Number(r.appid)) ?? `App ${r.appid}`,
        drawnAt: Number(r.drawn_at),
        weight: Number(meta.weight ?? 1),
        fullyRandom: Boolean(meta.fullyRandom),
      };
    });
  }

  // ------------------------------------------------------------ misc/API

  getTagDictionaryInfo(): { count: number; versionHash: string | null; updatedAt: number | null } {
    const row = this.db.prepare('SELECT COUNT(*) AS c FROM tags').get() as { c: number };
    const updated = this.getMeta('tagDictionaryUpdatedAt');
    return {
      count: Number(row.c),
      versionHash: this.getMeta('tagDictionaryZhHash'),
      updatedAt: updated ? Number(updated) : null,
    };
  }

  countGames(profileId: number): number {
    const row = this.db.prepare('SELECT COUNT(*) AS c FROM games WHERE appid <> 480 AND profile_id = ?').get(profileId) as { c: number };
    return Number(row.c);
  }

  getGameAppIds(profileId: number): number[] {
    const rows = this.db.prepare('SELECT appid FROM games WHERE profile_id = ?').all(profileId) as { appid: number }[];
    return rows.map((r) => Number(r.appid));
  }

  /** 把当前档案导出为与探针兼容的家庭库快照（用于备份/迁移）。 */
  exportSnapshot(profileId: number): FamilySnapshot | null {
    const profile = this.getProfile(profileId);
    if (!profile) return null;
    const rows = this.db.prepare('SELECT * FROM games WHERE profile_id = ? ORDER BY appid').all(profileId) as Record<string, unknown>[];
    const ownerRows = this.db
      .prepare('SELECT appid, owner_steamid FROM ownership WHERE profile_id = ? ORDER BY appid, is_me DESC, owner_steamid')
      .all(profileId) as { appid: number; owner_steamid: string }[];
    const owners = new Map<number, string[]>();
    for (const row of ownerRows) {
      const list = owners.get(Number(row.appid)) ?? [];
      list.push(row.owner_steamid);
      owners.set(Number(row.appid), list);
    }
    const shared = this.sharedLicenses(profileId);
    const apps = rows.map((row) => {
      const appid = Number(row.appid);
      const ownerSteamIds = owners.get(appid) ?? [];
      return {
        appid,
        name: String(row.name_family ?? row.name_original ?? ''),
        sort_as: '',
        owner_steamids: ownerSteamIds,
        ...(ownerSteamIds.length ? {} : { owner_unknown: true }),
        ...(!ownerSteamIds.length && shared.has(appid) ? { family_shared: true } : {}),
        ...(row.playtime_source === 'unknown' && ownerSteamIds.includes(profile.steamid) ? { playtime_unknown: true } : {}),
        ...(row.playtime_source === 'api' && row.playtime_minutes != null ? { api_playtime_minutes: Number(row.playtime_minutes) } : {}),
        owned_by_me: ownerSteamIds.includes(profile.steamid),
        exclude_reason: Number(row.exclude_reason ?? 0),
        rt_time_acquired: Number(row.rt_time_acquired ?? 0),
        rt_last_played: Number(row.rt_last_played ?? 0),
        rt_playtime_raw: Number(row.rt_playtime_raw ?? 0),
        app_type: Number(row.app_type ?? 0),
      };
    });
    const counts = previewCounts(apps, profile.steamid);
    return {
      export_kind: 'steam-picker-family-v1',
      generated_at: new Date().toISOString(),
      steamid: profile.steamid,
      family_groupid: profile.familyGroupId,
      family_name: profile.familyName,
      members: [],
      summary: {
        total_apps: counts.total,
        owned_by_me: counts.owned,
        family_only: counts.familyOnly,
        owner_unknown: counts.ownerUnknown,
        playable_family_only: counts.familyPlayable,
        excluded_or_unavailable: counts.sharingExcluded,
        member_count: 0,
        id_encoding_used: null,
        transport_used: 'db-export',
        ...(apps.some(app => app.api_playtime_minutes !== undefined) ? { api_playtime_steamid: profile.steamid } : {}),
      },
      apps,
    };
  }

  async backupTo(destination: string): Promise<void> {
    await exportDatabase(this.db, destination);
  }

  getPendingTagAppIds(profileId: number, force: boolean): number[] {
    const sql = force
      ? 'SELECT appid FROM games WHERE profile_id = ? AND appid <> 480 ORDER BY appid'
      : `SELECT appid FROM games WHERE profile_id = ? AND appid <> 480 AND (tags_synced_at IS NULL OR store_synced_at IS NULL OR store_synced_at < unixepoch() - 604800 OR NOT EXISTS (SELECT 1 FROM store_metadata m WHERE m.appid=games.appid AND json_valid(m.payload) AND json_type(m.payload, '$.developers') IS NOT NULL AND json_type(m.payload, '$.artwork') IS NOT NULL)) ORDER BY appid`;
    const rows = this.db.prepare(sql).all(profileId) as { appid: number }[];
    return rows.map((r) => Number(r.appid));
  }

  getRawPlaytimeMap(profileId: number): Map<number, { rtRaw: number; ownedByMe: boolean; hasOwner: boolean; excludeReason: number }> {
    const rows = this.db
      .prepare(
        `SELECT g.appid, g.rt_playtime_raw, g.exclude_reason,
           EXISTS (SELECT 1 FROM ownership o WHERE o.profile_id = g.profile_id AND o.appid = g.appid) AS has_owner,
           EXISTS (SELECT 1 FROM ownership o WHERE o.profile_id = g.profile_id AND o.appid = g.appid AND o.is_me = 1) AS is_me
         FROM games g WHERE g.profile_id = ?`,
      )
      .all(profileId) as { appid: number; rt_playtime_raw: number; exclude_reason: number; is_me: number; has_owner: number }[];
    return new Map(
      rows.map((r) => [Number(r.appid), { rtRaw: Number(r.rt_playtime_raw), hasOwner: !!r.has_owner, ownedByMe: Number(r.is_me) === 1, excludeReason: Number(r.exclude_reason) }]),
    );
  }

  addSyncLog(profileId: number | null, kind: string, startedAt: number, finishedAt: number, ok: boolean, summary: unknown): void {
    this.db
      .prepare('INSERT INTO sync_log (profile_id, kind, started_at, finished_at, ok, summary_json) VALUES (?, ?, ?, ?, ?, ?)')
      .run(profileId, kind, startedAt, finishedAt, ok ? 1 : 0, JSON.stringify(summary ?? {}));
  }

  listSyncLogs(profileId: number | null, limit = 20): SyncLogRow[] {
    const rows = profileId
      ? (this.db.prepare('SELECT * FROM sync_log WHERE profile_id = ? ORDER BY id DESC LIMIT ?').all(profileId, limit) as SyncLogRow[])
      : (this.db.prepare('SELECT * FROM sync_log ORDER BY id DESC LIMIT ?').all(limit) as SyncLogRow[]);
    return rows;
  }

  /** 供设置/测试使用：返回脱敏档案列表 */
  profileLabel(profile: Profile): string {
    return `${maskSteamId(profile.steamid)}${profile.familyGroupId ? ` · Steam 家庭 ${profile.familyGroupId}` : ''}`;
  }
}
