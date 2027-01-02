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

  it('按编号读取与全库逐项一致，空选、重复编号和其他档案不会扩大范围', () => {
    db.upsertTagDictionary([{tagid: 4, name: '建造'}], [{tagid: 9, name: 'Puzzle'}]);
    db.applyStoreItems(profileId, [
      {appid: 360, name: '商店名', type: 'game', visible: 1, tagids: [9, 4, 17], metadata: {features: ['单人']}},
      {appid: 220, name: '另一款', type: 'game', visible: 1, tagids: [4]},
    ], 123);
    db.setManualAlias(profileId, 360, '我的译名');
    db.setUserState(profileId, 360, {completed: true, note: '备注', customTags: '试试'});
    db.setCloudCheck(profileId, 360, 'no');
    db.raw().prepare('INSERT INTO install_state(appid,fully_installed,size_on_disk,scanned_at) VALUES(360,1,1234,123)').run();
    const other = db.importSnapshot(makeSnapshot(OTHER, [
      makeApp({appid: 360, owner_steamids: [], owned_by_me: false, owner_unknown: true}),
      makeApp({appid: 99, owner_steamids: [OTHER]}),
    ]), {source: 'import'}).profileId;
    db.raw().prepare('INSERT INTO shared_licenses VALUES(?,360)').run(other);
    db.setManualAlias(other, 360, '另一档案');
    db.setCloudCheck(other, 360, 'yes');

    const all = db.getLibrary(profileId);
    const expected = all.games.find(game => game.appid === 360)!;
    expect(expected).toMatchObject({name: '我的译名', installed: true, cloudCheck: {value: 'no'}, note: '备注'});
    expect(expected.tags.map(t => t.name)).toEqual(['Puzzle', '建造', '#17']);
    expect(all.stats.unknownTagRefs).toBe(1);
    expect(db.listTagsWithCounts(profileId)).toEqual([
      {tagid: 4, name: '建造', fallback: '建造', count: 2, avgRank: 1.5},
      {tagid: 9, name: 'Puzzle', fallback: 'Puzzle', count: 1, avgRank: 1},
    ]);
    expect(db.listTagsWithCounts(other).map(t => t.count)).toEqual([1, 1]);
    expect(db.getGamesById(profileId, [])).toEqual([]);
    expect(db.getGamesById(profileId, [99, 480, 360, 360])).toEqual([expected]);
    expect(db.getGamesById(profileId, [360, 220])).toEqual(all.games);
    expect(db.getGameDetail(profileId, 99)).toBeNull();
    expect(db.getGameDetail(profileId, 360)?.game).toEqual(expected);
    const shared = db.getGameDetail(other, 360)?.game;
    expect(shared).toEqual(db.getLibrary(other).games.find(game => game.appid === 360));
    expect(shared).toMatchObject({name: '另一档案', familyOnly: true, cloudCheck: {value: 'yes'}, note: ''});
    expect(db.getGamesById(other, [220])).toEqual([]);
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
