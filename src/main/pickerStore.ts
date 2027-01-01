import type Database from 'better-sqlite3';
import type { AppDatabase } from './db';
import {groupCommand} from './groups';
import type { Batch, Command, Personal, PickState, Preferences, Recent } from '../core/batch';
import { allowsAlmanac, batchPoolId, normal, day } from '../core/batch';
import { localDay } from '../core/cardRarity';
import { parseCalendarDay } from '../core/reportPeriod';

export function createPickerTables(db: Database.Database) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS picker_preferences(
      profile INTEGER PRIMARY KEY REFERENCES profiles(id) ON DELETE CASCADE, value TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS game_preferences(
      profile INTEGER REFERENCES profiles(id) ON DELETE CASCADE, appid INTEGER NOT NULL,
      mult REAL NOT NULL, until_sec INTEGER NOT NULL, PRIMARY KEY(profile,appid));
    CREATE TABLE IF NOT EXISTS draw_batches(
      profile INTEGER REFERENCES profiles(id) ON DELETE CASCADE, key TEXT NOT NULL,
      at INTEGER NOT NULL, value TEXT NOT NULL, PRIMARY KEY(profile,key));
    CREATE INDEX IF NOT EXISTS by_picker_time ON draw_batches(profile,at);
    CREATE TABLE IF NOT EXISTS picker_activity(
      profile INTEGER REFERENCES profiles(id) ON DELETE CASCADE, appid INTEGER NOT NULL,
      kind TEXT NOT NULL, at INTEGER NOT NULL, local_day TEXT NOT NULL);
    CREATE INDEX IF NOT EXISTS by_activity_day ON picker_activity(profile,local_day);
    -- Keep the five-column activity table compatible with older v3 writers.
    -- Only new cards have facts. Old batches don't say which slots were held.
    CREATE TABLE IF NOT EXISTS picker_new_cards(
      profile INTEGER NOT NULL, batch_key TEXT NOT NULL, appid INTEGER NOT NULL,
      local_day TEXT NOT NULL, scene TEXT NOT NULL, rarity TEXT CHECK(rarity IN ('N','R','SR','SSR','UR')),
      PRIMARY KEY(profile,batch_key,appid),
      FOREIGN KEY(profile,batch_key) REFERENCES draw_batches(profile,key) ON DELETE CASCADE);
    CREATE INDEX IF NOT EXISTS by_new_card_day ON picker_new_cards(profile,local_day);
    CREATE TABLE IF NOT EXISTS picker_events(
      profile INTEGER REFERENCES profiles(id) ON DELETE CASCADE, appid INTEGER NOT NULL,
      kind TEXT NOT NULL, at INTEGER NOT NULL, PRIMARY KEY(profile,appid,kind));
  `);
}
function encode(x: unknown) {
  const value = JSON.stringify(x);
  if (!value || value.length > 256000) throw Error('抽卡配置过大，请减少自定义内容后重试');
  return value;
}

function validateDailyBatch({ almanacDay, scene, options, at }: Batch) {
  if (almanacDay === undefined) return;
  if (scene.id !== 'any' || !allowsAlmanac(options))
    throw Error('本批抽卡的情景或分组与日课不符，请重新抽卡。');
  try { parseCalendarDay(almanacDay); }
  catch { throw Error('日课日期无效，请重新抽卡。'); }

  const invalidTime = '本批抽卡时间无效，请重新抽卡。';
  if (!Number.isSafeInteger(at)) throw Error(invalidTime);
  let drawnOn: string;
  try { drawnOn = localDay(new Date(at * 1000)); }
  catch { throw Error(invalidTime); }
  if (drawnOn !== almanacDay)
    throw Error('日课日期与本批抽卡记录不符，请检查系统日期和时区后重新打开应用。');
}

export function pickerCommand(app: AppDatabase, profile: number, cmd: Command): PickState | null {
  if (!profile || app.getActiveProfile()?.id !== profile) throw Error('账号已切换，请刷新后再试');
  const db = app.raw(),
    now = Math.floor(Date.now() / 1000);
  const today = localDay(new Date(now * 1000));
  const event = (id: number, kind: string, at = now, onDay = today) => {
    db.prepare('INSERT INTO picker_activity VALUES(?,?,?,?,?)').run(profile,id,kind,at,onDay);
    db.prepare('INSERT OR REPLACE INTO picker_events VALUES(?,?,?,?)').run(profile, id, kind, at);
  };
  function withoutFocus<T extends object>(value: T) {
    const { focus, focusMode, ...rest } = value as T & { focus?: boolean; focusMode?: boolean };
    return rest as T;
  }
  function savePreferences(value: Preferences) {
    const cfg = withoutFocus(value);
    if (
      !Number.isInteger(cfg.size) ||
      cfg.size < 1 ||
      cfg.size > 10 ||
      !Array.isArray(cfg.custom) ||
      !Array.isArray(cfg.filters.tagIds) ||
      !cfg.factors
    )
      throw Error('抽卡配置无效，请重置偏好后重试');
    db.prepare('INSERT OR REPLACE INTO picker_preferences VALUES(?,?)').run(profile, encode(cfg));
  }
  const parseBatch = (row: { value: string }) => {
    const batch = JSON.parse(row.value) as Batch;
    batch.options = withoutFocus(batch.options);
    // A missing or damaged optional marker must not make old history unreadable.
    // Do not recompute a stored day in the reader's time zone.
    if (batch.almanacDay !== undefined) {
      if (batch.scene.id !== 'any' || !allowsAlmanac(batch.options)) delete batch.almanacDay;
      else {
        try { parseCalendarDay(batch.almanacDay); }
        catch { delete batch.almanacDay; }
      }
    }
    return batch;
  };
  return db.transaction(() => {
    switch (cmd.op) {
      case 'pauses': {
        // Minimal mode only needs active opt-outs, never history, groups, or weights.
        const personal: Record<number, Personal> = {};
        const rows = db.prepare('SELECT appid, until_sec FROM game_preferences WHERE profile=? AND until_sec>?')
          .all(profile, now) as { appid: number; until_sec: number }[];
        for (const row of rows) personal[row.appid] = { mult: 1, until: row.until_sec };
        return { prefs: null, personal, recent: {}, history: [] };
      }
      case 'preview':
      case 'load': {
        if (cmd.op === 'load' && cmd.month) {
          const { month, date = '', offset = 0 } = cmd;
          if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month) ||
              (date && (!date.startsWith(month+'-') || !/^\d{4}-\d{2}-\d{2}$/.test(date))) ||
              !Number.isSafeInteger(offset) || offset < 0) throw Error('日期无效');
          if (date) parseCalendarDay(date);
          // Report links use the day saved when cards were drawn. Keep that day after
          // a time-zone change, falling back to local time only for older batches.
          // UTC ±1 day covers all offsets and preserves the indexed month scan.
          const start = new Date(month + '-01T00:00:00Z');
          const end = new Date(start);
          end.setUTCMonth(end.getUTCMonth() + 1);
          const args = [profile, start.getTime()/1000 - day, end.getTime()/1000 + day, month];
          const range = `FROM (
            SELECT rowid AS seq, at, value, coalesce(
              (SELECT local_day FROM picker_new_cards c WHERE c.profile=b.profile AND c.batch_key=b.key LIMIT 1),
              date(at,'unixepoch','localtime')
            ) AS day FROM draw_batches b WHERE profile=? AND at>=? AND at<?
          ) WHERE substr(day,1,7)=?`;
          const days = db.prepare(`SELECT day, count(*) draws,
            count(json_extract(value,'$.chosen')) chosen, count(json_extract(value,'$.launched')) launched
            ${range} GROUP BY day`).all(...args) as {day:string;draws:number;chosen:number;launched:number}[];
          const rows = db.prepare(`SELECT value ${range} AND (?='' OR day=?)
            ORDER BY at DESC,seq DESC LIMIT 51 OFFSET ?`).all(...args,date,date,offset) as {value:string}[];
          return { prefs:null, personal:{}, recent:{}, days:Object.fromEntries(days.map(d => [d.day,d])),
            more: rows.length > 50, history:rows.slice(0,50).map(parseBatch) };
        }
        const pref = db.prepare('SELECT value FROM picker_preferences WHERE profile=?').get(profile) as
          | { value: string }
          | undefined;
        const personal: Record<number, Personal> = {},
          recent: Recent = {};
        for (const row of db.prepare('SELECT * FROM game_preferences WHERE profile=?').all(profile) as {
          appid: number;
          mult: number;
          until_sec: number;
        }[])
          personal[row.appid] = { mult: row.mult, until: row.until_sec };
        for (const row of app.getRecentDraws(profile, now - 365 * day)) {
          const r = (recent[row.appid] ??= {});
          r.view = Math.max(row.drawnAt, r.view ?? 0);
        }
        for (const row of db.prepare('SELECT * FROM picker_events WHERE profile=?').all(profile) as {
          appid: number;
          kind: 'view' | 'choose' | 'launch';
          at: number;
        }[]) {
          const r = (recent[row.appid] ??= {});
          r[row.kind] = Math.max(row.at, r[row.kind] ?? 0);
        }
        const rows = cmd.op === 'preview' ? [] : db
          .prepare('SELECT value FROM draw_batches WHERE profile=? ORDER BY at DESC,rowid DESC LIMIT 200')
          .all(profile) as { value: string }[];
        return {
          groups: cmd.op === 'preview' ? [] : groupCommand(app,profile,{op:'list'}),
          prefs: pref ? withoutFocus(JSON.parse(pref.value) as Preferences) : null,
          personal,
          recent,
          history: rows.map(parseBatch),
        };
      }
      case 'prefs': {
        savePreferences(cmd.value);
        break;
      }
      case 'personal': {
        if (!Array.isArray(cmd.ids) || !cmd.ids.every((x) => Number.isInteger(x) && x > 0))
          throw Error('游戏无效，请刷新后重试');
        for (const id of cmd.ids) {
          const prev = db
            .prepare('SELECT mult,until_sec AS until FROM game_preferences WHERE profile=? AND appid=?')
            .get(profile, id) as Personal | undefined;
          const { mult, until } = { ...(prev ?? normal), ...cmd.value };
          if (!Number.isFinite(mult) || mult < 0.25 || mult > 5 || !Number.isSafeInteger(until) || until < 0)
            throw Error('偏好设置超出范围，请重置后重试');
          if (mult === 1 && until <= now)
            db.prepare('DELETE FROM game_preferences WHERE profile=? AND appid=?').run(profile, id);
          else db.prepare('INSERT OR REPLACE INTO game_preferences VALUES(?,?,?,?)').run(profile, id, mult, until);
          if (cmd.patch) {
            const { blacklisted, completed } = cmd.patch;
            app.setUserState(profile, id, { blacklisted, completed });
          }
        }
        break;
      }
      case 'batch': {
        const b = cmd.batch;
        const cards = new Map(b.items.map(item => [item.id, item]));
        if (!b.items.length || b.items.length > 10 || cards.size !== b.items.length ||
            !Array.isArray(cmd.shown) || new Set(cmd.shown).size !== cmd.shown.length ||
            !cmd.shown.every(id => Number.isSafeInteger(id) && id > 0 && cards.has(id)))
          throw Error('这一批已经失效，请重新抽卡');
        validateDailyBatch(b);
        if (cmd.prefs !== undefined) savePreferences(cmd.prefs);
        // The user can draw just before midnight and the IPC can arrive just after.
        // Use the same instant as the daily quote for the batch and all its views.
        const at = b.almanacDay ? b.at : now;
        const onDay = b.almanacDay ?? today;
        db.prepare('INSERT INTO draw_batches VALUES(?,?,?,?)').run(profile, b.key, at, encode(b));
        const fact = db.prepare('INSERT INTO picker_new_cards VALUES(?,?,?,?,?,?)');
        const source = batchPoolId(b);
        for (const id of cmd.shown) {
          event(id, 'view', at, onDay);
          fact.run(profile, b.key, id, onDay, source, cards.get(id)!.rarity ?? null);
        }
        break;
      }
      case 'started': {
        if (!Number.isInteger(cmd.id) || cmd.id <= 0) throw Error('游戏无效，请刷新后重试');
        event(cmd.id, 'launch');
        break;
      }
      case 'locks':
      case 'launch':
      case 'choose': {
        const row = db
          .prepare('SELECT value FROM draw_batches WHERE profile=? AND key=?')
          .get(profile, cmd.key) as { value: string } | undefined;
        if (!row) throw Error('找不到这一批，请重新抽卡');
        const b = parseBatch(row);
        if (cmd.op === 'locks') {
          if (!Array.isArray(cmd.ids) || cmd.ids.length > b.items.length ||
              !cmd.ids.every(id => b.items.some(item => item.id === id))) throw Error('锁定的游戏已不在这一批，请重新抽卡');
          b.locks = [...new Set(cmd.ids)];
        } else {
          if (!b.items.some((x) => x.id === cmd.id)) throw Error('这款游戏不属于这一批');
          if (cmd.op === 'choose') b.chosen = cmd.id;
          else b.launched = cmd.id;
          event(cmd.id, cmd.op);
        }
        db.prepare('UPDATE draw_batches SET value=? WHERE profile=? AND key=?').run(encode(b), profile, cmd.key);
        break;
      }
      default:
        throw Error('操作无效，请刷新后重试');
    }
    return null;
  })();
}
