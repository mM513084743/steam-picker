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

  it('重复行合并后以实际拥有者优先，错误的布尔标记不算共享', () => {
    const result = validateAndNormalizeSnapshot({
      ...sample, apps: [unknown(4), licensed, makeApp({ appid: 4 }), { ...unknown(3), family_shared: 'false' }],
    });
    if (!result.ok) throw Error(result.errors.join());
    expect(previewCounts(result.snapshot.apps, ME)).toMatchObject({ owned: 1, familyOnly: 0, ownerUnknown: 1 });
    expect(result.snapshot.apps[0].family_shared).toBeUndefined();
  });
});
