import { describe, expect, it } from 'vitest';
import { ownedAppIds, profileNumber, readBrowserLibrary } from '../src/core/browserLibrary';
import { validateAndNormalizeSnapshot } from '../src/core/snapshot';
import { browserLibrary } from '../src/main/browserLibrary';
import { AppDatabase } from '../src/main/db';
import { makeApp, makeSnapshot, OTHER } from './helpers';

const id = '76561197960265729';

describe('浏览器导入个人库存', () => {
  it('只读取 rgOwnedApps，去重并排除 Spacewar', () => {
    const file = { rgOwnedApps: [413150, 480, 413150], rgWishlist: [11], rgOwnedPackages: [12], rgIgnoredApps: [13] };
    expect(readBrowserLibrary('\uFEFF' + JSON.stringify(file))).toEqual([413150]);
    expect(profileNumber(' https://steamcommunity.com/profiles/' + id + '/ ')).toBe(id);
    expect(profileNumber('https://example.org/profiles/' + id)).toBe('');
    expect(profileNumber('76561197960265728')).toBe('');
  });
  it('非法或空数据都不能写库', () => {
    const db = new AppDatabase(':memory:');
    try {
      for (const data of [undefined, null, [], [480], [true], [-1], [1,'2'], [1.5], [3e10], Array(20001).fill(1)]) {
        expect(() => ownedAppIds(data)).toThrow();
        expect(() => browserLibrary(db, id, data, {})).toThrow();
      }
      expect(() => readBrowserLibrary('<html>login</html>')).toThrow();
      expect(() => readBrowserLibrary('{"rgWishlist":[1]}')).toThrow();
      expect(db.getActiveProfile()).toBeNull();
    } finally { db.close(); }
  });
  it('预览不落库，只有明确确认后才写入，未知时长可通过备份恢复', () => {
    const db = new AppDatabase(':memory:');
    try {
      const preview = browserLibrary(db, id, [10]);
      expect(db.getActiveProfile()).toBeNull();
      expect(() => browserLibrary(db, '76561197960265730', [10], preview)).toThrow();
      browserLibrary(db, id, [10], preview);
      const profile = db.getActiveProfile()!;
      expect(db.getLibrary(profile.id).games[0]).toMatchObject({ownedByMe:true, playtimeMinutes:null, playtimeSource:'unknown'});
      expect(() => browserLibrary(db, id, [10], preview)).toThrow();
      const backup = validateAndNormalizeSnapshot(db.exportSnapshot(profile.id));
      expect(backup.ok && backup.snapshot.apps[0].playtime_unknown).toBe(true);
    } finally { db.close(); }
  });
  it('浏览器确认归属未知或仅有共享许可的旧游戏时，补记自有授权且不虚构其他拥有者', () => {
    const db = new AppDatabase(':memory:');
    try {
      const apps = [1, 2, 3].map(appid => makeApp({
        appid, owner_steamids: [], owned_by_me: false, owner_unknown: true, family_shared: appid !== 1,
      }));
      const { profileId } = db.importSnapshot(makeSnapshot(id, apps), { source:'import' });
      const preview = browserLibrary(db, id, [1, 2]);
      expect(preview).toMatchObject({ added:0, alsoOwned:2, before:3, total:3 });
      expect(db.getLibrary(profileId).stats.ownerUnknown).toBe(1);
      browserLibrary(db, id, [1, 2], preview);
      const after = db.getLibrary(profileId).games;
      for (const appid of [1, 2]) {
        expect(after.find(g => g.appid === appid)).toMatchObject({ ownedByMe:true, familyOnly:false, both:false, ownerCount:1 });
      }
      expect(after.find(g => g.appid === 3)).toMatchObject({ familyOnly:true, ownerCount:0 });
    } finally { db.close(); }
  });
  it('只增加自有授权，保留未列出的游戏、其他所有者、家庭组与 API 时长', () => {
    const db = new AppDatabase(':memory:');
    try {
      const {profileId} = db.importSnapshot(makeSnapshot(id, [
        makeApp({appid:1, owner_steamids:[OTHER], owned_by_me:false}),
        makeApp({appid:2, owner_steamids:[OTHER], owned_by_me:false}),
        makeApp({appid:3, owner_steamids:[id], name:'原始名称'}),
      ]), {source:'import'});
      db.applyOwnedApiSync(profileId, {standard:[{appid:3, playtime_forever:83}], extras:[], trustDecision:'inconclusive',syncedAt:1});
      const preview = browserLibrary(db, id, [1, 3, 4]);
      expect(preview).toMatchObject({added:1, alsoOwned:1, before:3, total:4});
      browserLibrary(db,id,[1,3,4],preview);
      const lib = db.getLibrary(profileId);
      expect(lib.profile.familyGroupId).toBe('900001');
      expect(lib.games.find(g => g.appid===1)).toMatchObject({both:true, ownerCount:2});
      expect(lib.games.find(g => g.appid===2)?.familyOnly).toBe(true);
      expect(lib.games.find(g => g.appid===3)).toMatchObject({name:'原始名称', playtimeMinutes:83, playtimeSource:'api'});
      expect(lib.games.find(g => g.appid===4)?.playtimeMinutes).toBeNull();
    } finally { db.close(); }
  });
});
