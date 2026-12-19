import { describe, expect, it } from 'vitest';
import {
  COOLDOWN_FACTOR,
  computeDrawnWithin7d,
  computeWeight,
  evaluateCandidates,
  isGameLike,
  pickWeighted,
  UNPLAYED_BONUS,
  type WeightBreakdown,
} from '../src/core/picker';
import type { GameTagView, PickerOptions } from '../src/shared/types';
import { familyGame, makeFilters, makeGame } from './helpers';

const NOW = 1_000_000_000;

function tag(tagid: number, rank: number): GameTagView {
  return { tagid, name: `标签${tagid}`, rank, weight: Math.max(1, 21 - rank) };
}

function options(overrides: Partial<PickerOptions> = {}): PickerOptions {
  return { fullyRandom: false, unplayedBonus: false, cooldown: false, ...overrides };
}

describe('isGameLike', () => {
  it('只有 game 或未知类型算游戏', () => {
    expect(isGameLike({ storeType: 'game' })).toBe(true);
    expect(isGameLike({ storeType: null })).toBe(true);
    expect(isGameLike({ storeType: 'dlc' })).toBe(false);
    expect(isGameLike({ storeType: 'music' })).toBe(false);
    expect(isGameLike({ storeType: 'software' })).toBe(false);
  });
});

describe('evaluateCandidates', () => {
  it('基础池排除黑名单、非游戏与不可用家庭共享；自有排除仍可玩', () => {
    const games = [
      makeGame({ appid: 1 }),
      makeGame({ appid: 2, blacklisted: true }),
      familyGame({ appid: 3, playable: false }),
      makeGame({ appid: 4, storeType: 'music' }),
      makeGame({ appid: 5, excludeReason: 3, sharingExcluded: true, playable: true }),
      familyGame({ appid: 6, playable: true }),
      familyGame({ appid: 7, playable: false, storeType: 'dlc' }),
    ];
    const ev = evaluateCandidates(games, makeFilters(), NOW);
    expect(ev.candidates.map((g) => g.appid)).toEqual([1, 5, 6]);
    expect(ev.basePool).toBe(3);
    // 3 是游戏且被共享排除；7 是 DLC，不计入
    expect(ev.familyExcludedFromPool).toBe(1);
  });

  it('已完成默认排除，includeCompleted 时放行', () => {
    const games = [makeGame({ appid: 1, completed: true })];
    expect(evaluateCandidates(games, makeFilters(), NOW).candidates).toEqual([]);
    expect(
      evaluateCandidates(games, makeFilters({ includeCompleted: true }), NOW).candidates.map((g) => g.appid),
    ).toEqual([1]);
    // basePool 不区分完成状态
    expect(evaluateCandidates(games, makeFilters(), NOW).basePool).toBe(1);
  });

  it('来源与安装状态筛选', () => {
    const games = [
      makeGame({ appid: 1, installed: true }),
      familyGame({ appid: 2, installed: false }),
      makeGame({ appid: 3, installed: false }),
    ];
    expect(evaluateCandidates(games, makeFilters({ source: 'owned' }), NOW).candidates.map((g) => g.appid)).toEqual([1, 3]);
    expect(evaluateCandidates(games, makeFilters({ source: 'family' }), NOW).candidates.map((g) => g.appid)).toEqual([2]);
    expect(evaluateCandidates(games, makeFilters({ install: 'installed' }), NOW).candidates.map((g) => g.appid)).toEqual([1]);
    expect(evaluateCandidates(games, makeFilters({ install: 'uninstalled' }), NOW).candidates.map((g) => g.appid)).toEqual([2, 3]);
  });

  it('AND / OR / NOT 标签筛选', () => {
    const games = [
      makeGame({ appid: 1, tags: [tag(1, 1), tag(2, 2)] }),
      makeGame({ appid: 2, tags: [tag(1, 1), tag(3, 3)] }),
      makeGame({ appid: 3, tags: [tag(9, 1)] }),
      makeGame({ appid: 4, tags: [] }),
    ];
    const and = evaluateCandidates(games, makeFilters({ mode: 'and', tagIds: [1, 2] }), NOW);
    expect(and.candidates.map((g) => g.appid)).toEqual([1]);

    const or = evaluateCandidates(games, makeFilters({ mode: 'or', tagIds: [2, 3] }), NOW);
    expect(or.candidates.map((g) => g.appid)).toEqual([1, 2]);

    const not = evaluateCandidates(games, makeFilters({ excludeTagIds: [9] }), NOW);
    expect(not.candidates.map((g) => g.appid)).toEqual([1, 2, 4]);

    const andWithNot = evaluateCandidates(games, makeFilters({ mode: 'and', tagIds: [1], excludeTagIds: [2] }), NOW);
    expect(andWithNot.candidates.map((g) => g.appid)).toEqual([2]);

    const noTags = evaluateCandidates(games, makeFilters(), NOW);
    expect(noTags.candidates).toHaveLength(4);
  });

  it('游玩状态：not30d 按最近游玩时间，unplayed/lt2h 依赖已知时长', () => {
    const games = [
      makeGame({ appid: 1, lastPlayed: NOW - 31 * 86400, playtimeMinutes: 0 }),
      makeGame({ appid: 2, lastPlayed: NOW - 10 * 86400, playtimeMinutes: 30 }),
      makeGame({ appid: 3, lastPlayed: null, playtimeMinutes: 119 }),
      makeGame({ appid: 4, lastPlayed: null, playtimeMinutes: 120 }),
      familyGame({ appid: 5 }),
    ];
    const not30d = evaluateCandidates(games, makeFilters({ play: 'not30d' }), NOW);
    expect(not30d.candidates.map((g) => g.appid)).toEqual([1, 3, 4, 5]);

    const unplayed = evaluateCandidates(games, makeFilters({ play: 'unplayed' }), NOW);
    expect(unplayed.candidates.map((g) => g.appid)).toEqual([1]);
    expect(unplayed.unknownPlaytimeExcluded).toBe(1);

    const lt2h = evaluateCandidates(games, makeFilters({ play: 'lt2h' }), NOW);
    expect(lt2h.candidates.map((g) => g.appid)).toEqual([1, 2, 3]);
    expect(lt2h.unknownPlaytimeExcluded).toBe(1);
  });
});

describe('computeWeight', () => {
  const orFilters = makeFilters({ mode: 'or', tagIds: [1, 2] });

  it('完全随机时恒为 1', () => {
    const game = makeGame({ appid: 1, tags: [tag(1, 1)], playtimeMinutes: 0 });
    const w = computeWeight(game, orFilters, options({ fullyRandom: true, unplayedBonus: true, cooldown: true }), new Set([1]));
    expect(w).toEqual({ weight: 1, tagScore: 1, unplayedBonus: 1, cooldownFactor: 1 });
  });

  it('OR 模式按命中标签排名衰减：0.5 + 0.5 × 归一化分数', () => {
    const game = makeGame({ appid: 1, tags: [tag(1, 1), tag(2, 2)] });
    const w = computeWeight(game, orFilters, options(), new Set());
    // raw = 1/1 + 1/2 = 1.5；normalized = 1.5 / 2 = 0.75
    expect(w.tagScore).toBeCloseTo(0.875, 10);
    expect(w.weight).toBeCloseTo(0.875, 10);
  });

  it('AND 或无标签时标签分为 1', () => {
    const game = makeGame({ appid: 1, tags: [tag(1, 1)] });
    expect(computeWeight(game, makeFilters({ mode: 'and', tagIds: [1] }), options(), new Set()).tagScore).toBe(1);
    expect(computeWeight(game, makeFilters({ mode: 'or', tagIds: [] }), options(), new Set()).tagScore).toBe(1);
    // OR 模式下没有任何命中标签时取下限 0.5（正常流程里这类游戏不会进入候选）
    expect(computeWeight(makeGame({ appid: 2, tags: [] }), orFilters, options(), new Set()).tagScore).toBe(0.5);
  });

  it('未玩过加成只在时长已知且为 0 时生效', () => {
    const unplayed = makeGame({ appid: 1, playtimeMinutes: 0, playtimeSource: 'family' });
    const played = makeGame({ appid: 2, playtimeMinutes: 5, playtimeSource: 'family' });
    const unknown = familyGame({ appid: 3 });
    expect(computeWeight(unplayed, makeFilters(), options({ unplayedBonus: true }), new Set()).unplayedBonus).toBe(
      UNPLAYED_BONUS,
    );
    expect(computeWeight(played, makeFilters(), options({ unplayedBonus: true }), new Set()).unplayedBonus).toBe(1);
    expect(computeWeight(unknown, makeFilters(), options({ unplayedBonus: true }), new Set()).unplayedBonus).toBe(1);
    expect(computeWeight(unplayed, makeFilters(), options({ unplayedBonus: false }), new Set()).unplayedBonus).toBe(1);
  });

  it('7 天内抽中过的游戏冷却系数为 0.2，可关闭', () => {
    const game = makeGame({ appid: 1 });
    expect(computeWeight(game, makeFilters(), options({ cooldown: true }), new Set([1])).cooldownFactor).toBe(
      COOLDOWN_FACTOR,
    );
    expect(computeWeight(game, makeFilters(), options({ cooldown: true }), new Set([2])).cooldownFactor).toBe(1);
    expect(computeWeight(game, makeFilters(), options({ cooldown: false }), new Set([1])).cooldownFactor).toBe(1);
  });

  it('组合权重为三项乘积', () => {
    const game = makeGame({ appid: 1, tags: [tag(1, 1)], playtimeMinutes: 0 });
    const w: WeightBreakdown = computeWeight(
      game,
      makeFilters({ mode: 'or', tagIds: [1, 2] }),
      options({ unplayedBonus: true, cooldown: true }),
      new Set([1]),
    );
    expect(w.tagScore).toBeCloseTo(0.75, 10); // raw 1 / 2 → 0.5 + 0.25
    expect(w.unplayedBonus).toBe(1.5);
    expect(w.cooldownFactor).toBe(0.2);
    expect(w.weight).toBeCloseTo(0.75 * 1.5 * 0.2, 10);
  });
});

describe('computeDrawnWithin7d', () => {
  it('只收集 7 天内（含边界）的抽选记录', () => {
    const cutoff = NOW - 7 * 86400;
    const set = computeDrawnWithin7d(
      [
        { appid: 1, drawnAt: cutoff },
        { appid: 2, drawnAt: cutoff - 1 },
        { appid: 3, drawnAt: NOW },
        { appid: 1, drawnAt: NOW - 86400 },
      ],
      NOW,
    );
    expect([...set].sort()).toEqual([1, 3]);
  });
});

describe('pickWeighted', () => {
  it('没有候选时返回 no_candidates', () => {
    expect(pickWeighted([], makeFilters(), options(), new Set())).toEqual({
      ok: false,
      reason: 'no_candidates',
      candidateCount: 0,
    });
  });

  it('唯一候选且正是上一款时返回 only_one', () => {
    const only = makeGame({ appid: 1 });
    const result = pickWeighted([only], makeFilters(), options({ excludeAppid: 1 }), new Set());
    expect(result).toEqual({ ok: false, reason: 'only_one', candidateCount: 1 });
  });

  it('重抽时排除上一款', () => {
    const games = [makeGame({ appid: 1 }), makeGame({ appid: 2 })];
    const result = pickWeighted(games, makeFilters(), options({ excludeAppid: 1 }), new Set(), () => 0);
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.game.appid).toBe(2);
      expect(result.candidateCount).toBe(1);
    }
  });

  it('按权重落点选择，并夹紧越界随机数', () => {
    const games = [makeGame({ appid: 1 }), makeGame({ appid: 2 })];
    // appid 1 处于冷却 → 权重 0.2；appid 2 权重 1，总权重 1.2
    const cooled = new Set([1]);
    const first = pickWeighted(games, makeFilters(), options({ cooldown: true }), cooled, () => 0);
    expect(first.ok && first.game.appid).toBe(1);
    const second = pickWeighted(games, makeFilters(), options({ cooldown: true }), cooled, () => 0.5);
    expect(second.ok && second.game.appid).toBe(2);
    const clamped = pickWeighted(games, makeFilters(), options(), new Set(), () => 2);
    expect(clamped.ok && clamped.game.appid).toBe(2);
    expect(clamped.ok && clamped.totalWeight).toBe(2);
  });
});
