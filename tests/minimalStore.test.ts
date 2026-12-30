import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { AppDatabase } from '../src/main/db';
import { pickerCommand } from '../src/main/pickerStore';
import { makeApp, makeSnapshot, ME, OTHER } from './helpers';

describe('极简模式 · 当前档案', () => {
  let db: AppDatabase;
  let profile: number;
  beforeEach(() => {
    db = new AppDatabase(':memory:');
    profile = db.importSnapshot(makeSnapshot(ME, [
      makeApp({ appid: 10 }), makeApp({ appid: 11, exclude_reason: 3 }),
      makeApp({ appid: 12, owned_by_me: false, exclude_reason: 3, owner_steamids: [OTHER] }),
      makeApp({ appid: 13, owned_by_me: false, owner_steamids: [OTHER] }),
    ]), { source: 'import' }).profileId;
  });
  afterEach(() => db.close());

  it('仅读取当前未过期的暂停，不读取损坏的完整偏好或其他账号数据', () => {
    const until = Math.floor(Date.now() / 1000) + 300;
    pickerCommand(db, profile, { op: 'personal', ids: [10], value: { mult: 4, until } });
    pickerCommand(db, profile, { op: 'personal', ids: [11], value: { mult: 2, until: 100 } });
    db.raw().prepare('INSERT INTO picker_preferences VALUES(?,?)').run(profile, '{');
    expect(pickerCommand(db, profile, { op: 'pauses' })).toEqual({
      prefs: null, personal: { 10: { until, mult: 1 } }, recent: {}, history: [],
    });
    const second = db.importSnapshot(makeSnapshot(OTHER, [makeApp({ appid: 10 })]), { source: 'import' }).profileId;
    expect(() => pickerCommand(db, profile, { op: 'pauses' })).toThrow('账号已切换');
    expect(pickerCommand(db, second, { op: 'pauses' })?.personal).toEqual({});
  });
  it('复核可玩权限，不会用旧的安装按钮启动游戏，排除仍可手动操作', () => {
    db.setUserState(profile, 10, { blacklisted: true });
    expect(db.canLaunchFromLibrary(profile, 10, 'install')).toBe(true);
    expect(db.canLaunchFromLibrary(profile, 10, 'run')).toBe(false);
    expect(db.canLaunchFromLibrary(profile, 11, 'install')).toBe(true);
    expect(db.canLaunchFromLibrary(profile, 12, 'install')).toBe(false);
    expect(db.canLaunchFromLibrary(profile, 13, 'install')).toBe(true);
    db.raw().prepare('INSERT INTO install_state(appid, fully_installed, scanned_at) VALUES(?,1,1)').run(10);
    expect(db.canLaunchFromLibrary(profile, 10, 'install')).toBe(false);
    expect(db.canLaunchFromLibrary(profile, 10, 'run')).toBe(true);
    db.raw().prepare("UPDATE games SET store_type='dlc' WHERE appid=10").run();
    expect(db.canLaunchFromLibrary(profile, 10, 'run')).toBe(false);
  });
  it('拒绝已经移出库存或来自旧账号的操作', () => {
    expect(db.canLaunchFromLibrary(profile, 9999, 'install')).toBe(false);
    expect(db.canLaunchFromLibrary(profile, 480, 'install')).toBe(false);
    db.importSnapshot(makeSnapshot(OTHER, [makeApp({ appid: 10 })]), { source: 'import' });
    expect(db.canLaunchFromLibrary(profile, 10, 'install')).toBe(false);
  });
});
