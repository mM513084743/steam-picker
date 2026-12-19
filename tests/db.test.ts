import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { AppDatabase } from '../src/main/db';
import { ME, OTHER, makeApp, makeSnapshot } from './helpers';

describe('AppDatabase 别名与档案', () => {
  let db: AppDatabase;
  let profileId: number;

  beforeEach(() => {
    db = new AppDatabase(':memory:');
    const res = db.importSnapshot(
      makeSnapshot(ME, [
        makeApp({ appid: 360, name: 'Half-Life Deathmatch: Source' }),
        makeApp({ appid: 220, name: 'Half-Life 2' }),
      ]),
      { source: 'import' },
    );
    profileId = res.profileId;
  });

  afterEach(() => {
    db.close();
  });

  it('清空手动别名：删除手动行，回退到导入别名，再删除导入别名回退到官方/家庭名', () => {
    expect(db.setManualAlias(profileId, 360, '手动名').ok).toBe(true);
    const imported = db.importAliases(profileId, [
      { appid: 360, nameZh: '导入名', source: 'import', confirmed: true },
    ]);
    expect(imported.imported).toBe(1);
    expect(imported.keptManual).toBe(1);
    expect(db.getLibrary(profileId).games.find((g) => g.appid === 360)!.name).toBe('手动名');

    expect(db.setManualAlias(profileId, 360, '   ').ok).toBe(true);
    let game = db.getLibrary(profileId).games.find((g) => g.appid === 360)!;
    expect(game.name).toBe('导入名');
    expect(game.displayAlias?.source).toBe('import');
    expect(db.getGameDetail(profileId, 360)!.aliases.some((a) => a.source === 'manual')).toBe(false);

    const importRow = db.getGameDetail(profileId, 360)!.aliases.find((a) => a.nameZh === '导入名')!;
    expect(db.deleteAlias(profileId, importRow.id).ok).toBe(true);
    game = db.getLibrary(profileId).games.find((g) => g.appid === 360)!;
    expect(game.name).toBe('Half-Life Deathmatch: Source');
    expect(game.displayAlias).toBeNull();
    expect(db.getGameDetail(profileId, 360)!.aliases).toHaveLength(0);
  });

  it('清空手动别名且没有其它别名：回退到官方/家庭名', () => {
    db.setManualAlias(profileId, 220, '半衰期2');
    expect(db.getLibrary(profileId).games.find((g) => g.appid === 220)!.name).toBe('半衰期2');
    db.setManualAlias(profileId, 220, '');
    expect(db.getLibrary(profileId).games.find((g) => g.appid === 220)!.name).toBe('Half-Life 2');
    expect(db.getGameDetail(profileId, 220)!.aliases).toHaveLength(0);
  });

  it('不同 SteamID 的档案互不混合，导入会切换当前档案', () => {
    db.setManualAlias(profileId, 220, '档案一别名');
    db.setUserState(profileId, 220, { blacklisted: true });

    const res2 = db.importSnapshot(
      makeSnapshot(OTHER, [makeApp({ appid: 220, owner_steamids: [ME], rt_playtime_raw: 500 })]),
      { source: 'import' },
    );
    expect(res2.created).toBe(true);
    expect(db.getActiveProfile()?.steamid).toBe(OTHER);

    const lib2 = db.getLibrary(res2.profileId);
    const g2 = lib2.games.find((g) => g.appid === 220)!;
    expect(g2.ownedByMe).toBe(false);
    expect(g2.familyOnly).toBe(true);
    expect(g2.playtimeSource).toBe('unknown');
    expect(g2.playtimeMinutes).toBeNull();
    expect(g2.blacklisted).toBe(false);
    expect(g2.name).not.toBe('档案一别名');
    expect(db.getDrawHistory(res2.profileId)).toHaveLength(0);

    db.setActiveProfile(profileId);
    const lib1 = db.getLibrary(profileId);
    const g1 = lib1.games.find((g) => g.appid === 220)!;
    expect(g1.name).toBe('档案一别名');
    expect(g1.blacklisted).toBe(true);

    const del = db.deleteProfile(res2.profileId);
    expect(del.activeProfileId).toBe(profileId);
    expect(db.listProfiles()).toHaveLength(1);
  });

  it('同一 SteamID 重复导入更新同一档案而不新建', () => {
    const again = db.importSnapshot(
      makeSnapshot(ME, [makeApp({ appid: 220, name: 'Half-Life 2' })]),
      { source: 'import' },
    );
    expect(again.created).toBe(false);
    expect(again.profileId).toBe(profileId);
    expect(db.listProfiles()).toHaveLength(1);
    expect(db.getLibrary(profileId).games.map((g) => g.appid)).toEqual([220]);
  });
});
