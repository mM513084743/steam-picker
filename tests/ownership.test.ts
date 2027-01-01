import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { defaults, rankPool } from '../src/core/batch';
import { matchesRule } from '../src/core/groups';
import { overviewOf } from '../src/core/libraryOverview';
import { evaluateCandidates } from '../src/core/picker';
import { previewCounts, validateAndNormalizeSnapshot } from '../src/core/snapshot';
import { AppDatabase } from '../src/main/db';
import { ownershipLabel } from '../src/renderer/lib/format';
import { makeApp, makeFilters, makeSnapshot, ME, OTHER } from './helpers';

const unknown = (appid: number) =>
  makeApp({ appid, owner_steamids: [], owned_by_me: false, owner_unknown: true });
const licensed = { ...unknown(4), family_shared: true };
const sample = makeSnapshot(ME, [
  makeApp({ appid: 1 }), makeApp({ appid: 2, owner_steamids: [OTHER], owned_by_me: false }),
  unknown(3), licensed, { ...unknown(5), exclude_reason: 1 },
]);

describe('归属、共享许可和游戏来源', () => {
  let db: AppDatabase;
  beforeEach(() => { db = new AppDatabase(':memory:'); });
  afterEach(() => db.close());

  it('预览、游戏库、统计、动态分组和抽选对未知游戏采用同一口径', () => {
    expect(previewCounts(sample.apps, ME)).toEqual({
      total: 5, owned: 1, familyOnly: 2, familyPlayable: 2, ownerUnknown: 2, sharingExcluded: 0,
    });
    const { profileId, diff } = db.importSnapshot(sample, { source: 'import' });
    expect(diff.familyPlayableAfter).toBe(2);
    const { games, stats } = db.getLibrary(profileId);
    expect(stats).toMatchObject({ total: 5, owned: 1, familyOnly: 2, ownerUnknown: 2, excludedFamilyOnly: 0 });
    expect(games.map(ownershipLabel)).toEqual(['自己拥有', '家庭共享', '归属未知', '家庭共享', '归属未知']);
    expect(games.filter(g => matchesRule(g, 'family')).map(g => g.appid)).toEqual([2, 4]);
    const { matches } = overviewOf(games, undefined, 100);
    expect(matches.get('family')).toEqual(new Set([2, 4]));
    expect(matches.get('ownerUnknown')).toEqual(new Set([3, 5]));
    expect(matches.get('unavailable')?.size).toBe(0);
    for (const source of ['all', 'family', 'owned'] as const) {
      const result = evaluateCandidates(games, makeFilters({ source }), 100);
      expect(result.candidates.map(g => g.appid)).toEqual({ all: [1, 2, 3, 4], family: [2, 4], owned: [1] }[source]);
      expect(result.familyExcludedFromPool).toBe(0);
    }
    const prefs = defaults();
    const rank = (family: number) =>
      rankPool(games, { ...prefs, factors: { ...prefs.factors, family } }, {}, {}, 100).items;
    expect(rank(3).find(i => i.id === 3)).toEqual(rank(0.1).find(i => i.id === 3));
    expect(rank(3).find(i => i.id === 2)?.parts).toContainEqual(['家庭共享', 3]);
    expect(rank(3).find(i => i.id === 4)?.parts).toContainEqual(['家庭共享', 3]);
  });

  it('无拥有者记录时不套用家庭时长，旧档案亦不因此被判为没玩过', () => {
    const { profileId } = db.importSnapshot(sample, { source: 'import', playtimeTrusted: true });
    const game = () => db.getLibrary(profileId).games.find(g => g.appid === 3)!;
    expect(game()).toMatchObject({ playtimeSource: 'unknown', playtimeMinutes: null });
    db.setPlaytimeTrusted(profileId, false);
    db.setPlaytimeTrusted(profileId, true);
    expect(game()).toMatchObject({ playtimeSource: 'unknown', playtimeMinutes: null });
    db.raw().prepare("UPDATE games SET playtime_source='family',playtime_minutes=0 WHERE appid=3").run();
    expect(evaluateCandidates([game()], makeFilters({ play: 'unplayed' }), 100).candidates).toEqual([]);
    expect(evaluateCandidates([game()], makeFilters({ source: 'family' }), 100).candidates).toEqual([]);
  });

  it('中文名补全不引用旧档中没有拥有者的家庭时长，保留个人 API 分钟', () => {
    const { profileId } = db.importSnapshot(sample, { source: 'import', playtimeTrusted: true });
    // A v0.5.9 profile could store raw family minutes even without an owner.
    db.raw().prepare("UPDATE games SET playtime_source='family',playtime_minutes=121 WHERE appid IN (2,3,4)").run();
    db.importSnapshot(makeSnapshot(OTHER, [makeApp({ appid: 3, owner_steamids: [OTHER] })]), { source: 'import' });
    const minutes = (id: number) => db.listNameGapGames(profileId).find(g => g.appid === id)?.playtimeMinutes;
    expect([minutes(2), minutes(3), minutes(4)]).toEqual([121, null, null]);
    db.applyOwnedApiSync(profileId, {
      standard: [], extras: [{ appid: 3, playtime_forever: 90 }, { appid: 4, playtime_forever: 0 }],
      trustDecision: 'inconclusive', syncedAt: 100,
    });
    expect([minutes(3), minutes(4)]).toEqual([90, 0]);
  });

  it('明确共享许可可导出再导入，不虚构账号，不影响其他档案，后续快照可以撤销', () => {
    const { profileId } = db.importSnapshot(sample, { source: 'import' });
    const first = db.exportSnapshot(profileId)!;
    expect(first.summary).toMatchObject({ family_only: 2, owner_unknown: 2 });
    expect(first.apps.find(g => g.appid === 4)).toMatchObject(licensed);
    expect(db.getGameDetail(profileId, 4)?.ownership).toEqual([]);
    const copy = validateAndNormalizeSnapshot(first);
    if (!copy.ok) throw Error(copy.errors.join());
    const other = db.importSnapshot(makeSnapshot(OTHER, [unknown(4)]), { source: 'import' }).profileId;
    expect(db.getLibrary(other).stats.ownerUnknown).toBe(1);
    expect(db.importSnapshot(copy.snapshot, { source: 'import' }).diff.ownersChanged).toBe(0);
    const without = makeSnapshot(ME, [unknown(4)]);
    expect(db.importSnapshot(without, { source: 'import' }).diff.ownersChanged).toBe(1);
    expect(db.getLibrary(profileId).stats.ownerUnknown).toBe(1);
    db.importSnapshot(sample, { source: 'import' });
    db.deleteProfile(profileId);
    expect(db.raw().prepare('SELECT count(*) FROM shared_licenses').pluck().get()).toBe(0);
    expect(db.getLibrary(other).stats.ownerUnknown).toBe(1);
  });

  it('仅同账号的本地导出快照可带回精确分钟，零分钟有效，不覆盖目标库已有的 API 时长', () => {
    const { profileId } = db.importSnapshot(sample, { source:'import' });
    const apply = (target: AppDatabase, id: number, minutes: number) => target.applyOwnedApiSync(id, {
      standard:[], extras:[{appid:3, playtime_forever:0}, {appid:4, playtime_forever:minutes}],
      trustDecision:'inconclusive', syncedAt:100,
    });
    apply(db, profileId, 90);
    const copy = validateAndNormalizeSnapshot(JSON.parse(JSON.stringify(db.exportSnapshot(profileId))));
    if (!copy.ok) throw Error(copy.errors.join());
    const stored = copy.snapshot;
    expect(stored.apps.find(g => g.appid === 4)).toMatchObject({ api_playtime_minutes:90, rt_playtime_raw:0 });
    const fresh = new AppDatabase(':memory:');
    try {
      const id = fresh.importSnapshot(stored, {source:'import'}).profileId;
      const read = (appid: number) => fresh.getLibrary(id).games.find(g => g.appid === appid);
      expect(fresh.getProfile(id)?.lastSyncSource).toBe('db_export');
      expect(read(3)).toMatchObject({playtimeSource:'api', playtimeMinutes:0, familyOnly:false});
      expect(read(4)).toMatchObject({playtimeSource:'api', playtimeMinutes:90, familyOnly:true});
      apply(fresh, id, 120);
      fresh.importSnapshot(stored, {source:'import'});
      expect(read(4)?.playtimeMinutes).toBe(120);
      const other = fresh.importSnapshot({...stored, steamid:OTHER}, {source:'import'}).profileId;
      expect(fresh.getLibrary(other).games.find(g => g.appid === 4)?.playtimeMinutes).toBeNull();
    } finally { fresh.close(); }
  });

  it('普通文件、无效分钟和已标为未知的记录均不能生成 API 时长', () => {
    const apps = [
      { ...unknown(10), api_playtime_minutes: -1 }, { ...unknown(11), api_playtime_minutes: 2.5 },
      { ...unknown(12), api_playtime_minutes: '90' }, { ...unknown(13), api_playtime_minutes: 90, playtime_unknown: true },
    ];
    const raw = { ...sample, apps, summary:{transport_used:'db-export', api_playtime_steamid:ME} };
    const checked = validateAndNormalizeSnapshot(raw);
    if (!checked.ok) throw Error(checked.errors.join());
    expect(checked.snapshot.apps.every(g => g.api_playtime_minutes === undefined)).toBe(true);
    const id = db.importSnapshot(makeSnapshot(ME, [{ ...licensed, api_playtime_minutes:90 }]), {source:'import'}).profileId;
    expect(db.getLibrary(id).games[0]).toMatchObject({playtimeMinutes:null, playtimeSource:'unknown'});
  });

  it('共享证据和同步时长在同一事务内写入，任一失败时都不更新', () => {
    const { profileId } = db.importSnapshot(makeSnapshot(ME, [unknown(1), unknown(2)]), { source:'import' });
    db.raw().exec(`CREATE TRIGGER reject_second BEFORE INSERT ON shared_licenses WHEN NEW.appid = 2
      BEGIN SELECT RAISE(ABORT, 'test license failure'); END;`);
    expect(() => db.applyOwnedApiSync(profileId, {
      standard:[], extras:[1, 2].map(appid => ({ appid, playtime_forever:42, family_shared:true })),
      trustDecision:'inconclusive', syncedAt:100,
    })).toThrow('test license failure');
    const { stats, games } = db.getLibrary(profileId);
    expect(stats.ownerUnknown).toBe(2);
    expect(games.every(g => g.playtimeMinutes === null)).toBe(true);
  });

  it('重复行合并后以实际拥有者优先，错误的布尔标记不算共享', () => {
    const result = validateAndNormalizeSnapshot({
      ...sample, apps: [unknown(4), licensed, makeApp({ appid: 4 }), { ...unknown(3), family_shared: 'false' }],
    });
    if (!result.ok) throw Error(result.errors.join());
    expect(previewCounts(result.snapshot.apps, ME)).toMatchObject({ owned: 1, familyOnly: 0, ownerUnknown: 1 });
    expect(result.snapshot.apps[0].family_shared).toBeUndefined();
  });
});
