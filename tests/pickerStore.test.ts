import { afterEach, describe, it, expect } from 'vitest';
import Database from 'better-sqlite3';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { AppDatabase } from '../src/main/db';
import { pickerCommand } from '../src/main/pickerStore';
import { builtins, defaults, rankPool, type Batch } from '../src/core/batch';
import { ME, OTHER, makeApp, makeSnapshot, makeGame } from './helpers';
let db: AppDatabase | undefined;
const seed = (a: AppDatabase, id = ME) =>
  a.importSnapshot(makeSnapshot(id, [makeApp({ appid: 10 })]), { source: 'import' }).profileId;
afterEach(() => {
  db?.close();
  db = undefined;
});
describe('抽选数据', () => {
  it('隔离不同账号，拒绝过期窗口的请求，删除档案同时清理偏好', () => {
    db = new AppDatabase(':memory:');
    const a = seed(db);
    pickerCommand(db, a, { op: 'prefs', value: defaults() });
    pickerCommand(db, a, {
      op: 'personal',
      ids: [10],
      value: { mult: 2, until: 1000 },
      patch: { blacklisted: true },
    });
    const b = seed(db, OTHER);
    expect(() => pickerCommand(db!, a, { op: 'load' })).toThrow('账号已切换');
    expect(pickerCommand(db, b, { op: 'load' })).toEqual({ groups:[],prefs: null, history: [], personal: {}, recent: {} });
    db.setActiveProfile(a);
    expect(pickerCommand(db, a, { op: 'load' })?.personal[10].mult).toBe(2);
    expect(db.getLibrary(a).games[0].blacklisted).toBe(true);
    db.deleteProfile(a);
    expect(db.raw().prepare('SELECT * FROM game_preferences').all()).toEqual([]);
  });
  it('旧版专注配置可忽略，保留主题和角标', () => {
    db = new AppDatabase(':memory:');
    const id = seed(db);
    const prefs = { ...defaults(), pack: 'rhine', badge: 'index' };
    db.raw().prepare('INSERT INTO picker_preferences VALUES(?,?)')
      .run(id, JSON.stringify({ ...prefs, focus: true, focusMode: true }));
    expect(pickerCommand(db, id, { op: 'load' })?.prefs).toEqual(prefs);
  });
  it('保存并抽在最后一张写入失败时回滚偏好、历史和展示事件，重试只记录一批', () => {
    db = new AppDatabase(':memory:');
    const profile = seed(db);
    const sql = db.raw();
    const initial = { ...defaults(), equal: true };
    const prefs = { ...defaults(), size: 2 };
    pickerCommand(db, profile, { op: 'prefs', value: initial });
    const load = () => pickerCommand(db!, profile, { op: 'load' })!;
    const original = load();
    const items = rankPool([makeGame({ appid: 10 }), makeGame({ appid: 20 })], prefs, {}, {}, 10).items;
    const batch: Batch = { key: 'draft', at: 10, scene: builtins[0], options: prefs, items, locks: [], count: 2 };
    const save = (config = prefs) => pickerCommand(db!, profile, {
      op: 'batch', batch, shown: [10, 20], prefs: config,
    });
    const counts = () => ['draw_batches', 'picker_activity', 'picker_events', 'picker_new_cards'].map(table =>
      sql.prepare('SELECT COUNT(*) FROM ' + table).pluck().get());

    expect(() => save({ ...prefs, size: 0 })).toThrow('抽卡配置无效');
    expect(load()).toEqual(original);
    sql.exec(`CREATE TEMP TRIGGER fail_last_card BEFORE INSERT ON picker_new_cards
      WHEN NEW.appid = 20 BEGIN SELECT RAISE(ABORT, 'simulated write failure'); END`);
    expect(() => save()).toThrow('simulated write failure');
    expect(load()).toEqual(original);
    expect(counts()).toEqual([0, 0, 0, 0]);

    sql.exec('DROP TRIGGER fail_last_card');
    save();
    expect(load().prefs).toEqual(prefs);
    expect(load().history.map(h => h.key)).toEqual(['draft']);
    expect(counts()).toEqual([1, 2, 2, 2]);
    expect(() => save(initial)).toThrow();
    expect(load().prefs).toEqual(prefs);
    expect(counts()).toEqual([1, 2, 2, 2]);
  });

  it('历史与冷却区分展示、选择和发起启动', () => {
    db = new AppDatabase(':memory:');
    const a = seed(db),
      p = defaults();
    const load = () => pickerCommand(db!, a, { op: 'load' })!;
    const batch: Batch = {
      key: 'a',
      at: 10,
      items: rankPool([makeGame({ appid: 10 })], p, {}, {}, 10).items,
      count: 1,
      scene: builtins[0],
      locks: [],
      options: p,
    };
    pickerCommand(db, a, { op: 'batch', batch, shown: [10] });
    pickerCommand(db, a, { op: 'locks', key: 'a', ids: [10] });
    expect(() => pickerCommand(db!, a, { op: 'locks', key: 'a', ids: [11] })).toThrow();
    expect(load().history[0].locks).toEqual([10]);
    expect(Object.keys(load().recent[10])).toEqual(['view']);
    expect(() => pickerCommand(db!, a, { op: 'choose', id: 11, key: 'a' })).toThrow();
    pickerCommand(db, a, { op: 'choose', id: 10, key: 'a' });
    pickerCommand(db, a, { op: 'launch', id: 10, key: 'a' });
    expect(load().history[0]).toMatchObject({ chosen: 10, launched: 10 });
    expect(load().recent[10].launch).toBeGreaterThan(0);
    expect(db.getDrawHistory(a)).toHaveLength(0);
  });
  it('无效状态写入整批回滚', () => {
    db = new AppDatabase(':memory:');
    const a = seed(db);
    expect(() =>
      pickerCommand(db!, a, { op: 'personal', ids: [10, 11], value: { mult: 2 }, patch: { completed: true } }),
    ).toThrow();
    expect(db.getLibrary(a).games[0].completed).toBe(false);
    expect(pickerCommand(db, a, { op: 'load' })?.personal).toEqual({});
  });
});
function migration(test: (file: string, id: number) => void) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'picker-schema-'));
  const file = path.join(dir, 'app.db');
  try {
    const d = new AppDatabase(file);
    const id = seed(d);
    d.setManualAlias(id, 10, '自定义名');
    d.drawGame(id, defaults().filters, { fullyRandom: true, cooldown: false, unplayedBonus: false });
    d.setUserState(id, 10, { completed: true, blacklisted: true });
    d.raw().exec(
      'DROP TABLE picker_preferences; DROP TABLE draw_batches; DROP TABLE game_preferences; DROP TABLE picker_events; PRAGMA user_version=2;',
    );
    d.close();
    test(file, id);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}
it('v2 → v3 自动备份、旧数据保留、重复打开不会再次迁移', () => {
  migration((file, id) => {
    for (let n = 0; n < 2; n++) {
      const d = new AppDatabase(file);
      try {
        expect(d.getLibrary(id).games[0]).toMatchObject({ name: '自定义名', completed: true, blacklisted: true });
        expect(d.getDrawHistory(id)).toHaveLength(1);
        expect(pickerCommand(d, id, { op: 'load' })?.recent[10].choose).toBeUndefined();
        expect(d.raw().pragma('user_version', { simple: true })).toBe(3);
      } finally {
        d.close();
      }
    }
    const copies = fs.readdirSync(path.dirname(file)).filter((s) => s.includes('before-v040'));
    expect(copies).toHaveLength(1);
    const copy = new Database(path.join(path.dirname(file), copies[0]), { readonly: true });
    try {
      expect(copy.pragma('user_version', { simple: true })).toBe(2);
      expect(copy.pragma('integrity_check', { simple: true })).toBe('ok');
    } finally {
      copy.close();
    }
  });
});
it('升级中途出现表冲突，事务回滚并保留 v2', () => {
  migration((file) => {
    const d = new Database(file);
    d.exec('CREATE TABLE draw_batches (legacy INTEGER)');
    d.close();
    expect(() => new AppDatabase(file)).toThrow();
    const check = new Database(file);
    try {
      expect(check.pragma('user_version', { simple: true })).toBe(2);
      expect(
        check.prepare("SELECT name FROM sqlite_master WHERE name='picker_preferences'").get(),
      ).toBeUndefined();
    } finally {
      check.close();
    }
  });
});

it('日课日期校验与整批写入同进同退，重开数据库后按档案恢复，兼容无标记和损坏标记', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'picker-almanac-'));
  const file = path.join(dir, 'test.db');
  const prefs = defaults();
  const at = new Date(2028, 1, 29, 23, 59).getTime() / 1000;
  const items = rankPool([makeGame({ appid: 10 })], prefs, {}, {}, at).items;
  const batch: Batch = { key: 'same', at, scene: builtins[0], options: prefs, items, locks: [], count: 1 };
  const daily = { ...batch, almanacDay: '2028-02-29' };
  try {
    const first = new AppDatabase(file);
    const a = seed(first);
    let b: number;
    try {
      const write = (batch: Batch) => pickerCommand(first, a, { op: 'batch', batch, shown: [10], prefs });
      expect(() => write({ ...daily, almanacDay: '2028-03-01' })).toThrow('请检查系统日期和时区后重新打开应用');
      expect(() => write({ ...daily, almanacDay: '2028-02-30' })).toThrow('日课日期无效，请重新抽卡');
      for (const invalidAt of [at + 0.5, Number.MAX_SAFE_INTEGER, Number.NaN]) {
        expect(() => write({ ...daily, at: invalidAt })).toThrow('抽卡时间无效，请重新抽卡');
      }
      for (const invalid of [
        { ...daily, scene: builtins[2] },
        { ...daily, options: { ...prefs, scene: 'story' } },
        { ...daily, options: { ...prefs, scope: { include: [1], exclude: [], all: false } } },
      ]) expect(() => write(invalid)).toThrow('情景或分组与日课不符，请重新抽卡');
      expect(pickerCommand(first, a, { op: 'load' })).toMatchObject({ prefs: null, history: [], recent: {} });
      for (const table of ['picker_activity', 'picker_new_cards']) {
        expect(first.raw().prepare('SELECT COUNT(*) FROM ' + table).pluck().get()).toBe(0);
      }
      write(daily);
      b = seed(first, OTHER);
      pickerCommand(first, b, { op: 'batch', batch, shown: [10] });
      const insert = first.raw().prepare('INSERT INTO draw_batches VALUES(?,?,?,?)');
      for (const [key, almanacDay] of [['invalid', '2027-02-29'], ['legacy', undefined]]) {
        insert.run(b, key, at, JSON.stringify({ ...batch, key, almanacDay }));
      }
    } finally { first.close(); }
    const second = new AppDatabase(file);
    try {
      const ordinary = pickerCommand(second, b, { op: 'load' })!.history;
      expect(ordinary).toHaveLength(3);
      for (const entry of ordinary) expect(entry).not.toHaveProperty('almanacDay');
      second.setActiveProfile(a);
      expect(pickerCommand(second, a, { op: 'load' })!.history).toEqual([daily]);
    } finally { second.close(); }
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

it('按本地日期查看超过 200 批的历史，保留卡面和独立事件', () => {
  db = new AppDatabase(':memory:');
  const profile = seed(db);
  const at = new Date(2024,1,29,23,59).getTime()/1000;
  const p = defaults();
  const items = rankPool([makeGame({appid:10})],p,{}, {},at).items;
  items[0].rarity = 'UR';
  const insert = db.raw().prepare('INSERT INTO draw_batches VALUES(?,?,?,?)');
  for(let i=0;i<202;i++) insert.run(profile,String(i),at,JSON.stringify({
    key:String(i),at,items,options:p,scene:builtins[0],locks:[],count:1,almanacDay:i===0?'2024-02-29':undefined
  }));
  pickerCommand(db,profile,{op:'choose',key:'0',id:10});
  pickerCommand(db,profile,{op:'launch',key:'0',id:10});
  const query = {op:'load',month:'2024-02',date:'2024-02-29'} as const;
  const result = pickerCommand(db,profile,query)!;
  expect(result.days?.[query.date]).toMatchObject({draws:202,chosen:1,launched:1});
  expect(result.more).toBe(true);
  const last = pickerCommand(db,profile,{...query,offset:200})!;
  expect(last.history).toHaveLength(2);
  expect(last.history[1].items[0].rarity).toBe('UR');
  expect(last.history[1].almanacDay).toBe('2024-02-29');
  expect(last.history[0]).not.toHaveProperty('almanacDay');
  expect(pickerCommand(db,profile,{op:'load',month:'2024-03'})?.history).toHaveLength(0);
  expect(db.raw().prepare('SELECT kind FROM picker_activity ORDER BY rowid').all()).toEqual([{kind:'choose'},{kind:'launch'}]);
});

it('已有 v3 档案首次打开补建活动表，重复启动事件不互相覆盖', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'picker-v3-'));
  const file = path.join(dir, 'test.db');
  const old = new AppDatabase(file);
  const profile = seed(old);
  old.raw().exec('DROP TABLE picker_activity');
  old.close();
  const current = new AppDatabase(file);
  try {
    for (let i=0;i<2;i++) pickerCommand(current,profile,{op:'started',id:10});
    expect(current.raw().prepare('SELECT appid FROM picker_activity').all()).toHaveLength(2);
  } finally {
    current.close();
    fs.rmSync(dir,{recursive:true,force:true});
  }
});
