/** 抽选核心：候选过滤与温和权重随机。纯函数，可注入时间与随机数。 */
import type { GameView, PickerFilters, PickerOptions } from '../shared/types';

export const COOLDOWN_DAYS = 7;
export const UNPLAYED_BONUS = 1.5;
export const COOLDOWN_FACTOR = 0.2;
export const LT2H_MINUTES = 120;

export interface PickerEvaluation {
  /** 通过全部筛选（含黑名单/完成/非游戏/不可用排除）的候选 */
  candidates: GameView[];
  /** 只去掉黑名单、不可用、非游戏后的基础池（含已完成） */
  basePool: number;
  /** 删除黑名单后，因家庭共享被排除而不可抽的数量 */
  familyExcludedFromPool: number;
  /** 满足其它条件、但因时长未知被“未玩过 / 少于2小时”筛掉的候选数 */
  unknownPlaytimeExcluded: number;
}

export function isGameLike(game: Pick<GameView, 'storeType'>): boolean {
  return !game.storeType || game.storeType === 'game';
}

export function isInBasePool(game: GameView): boolean {
  return !game.blacklisted && game.playable && isGameLike(game);
}

function matchesTags(game: GameView, filters: PickerFilters): boolean {
  if (!filters.excludeTagIds.length && !filters.tagIds.length) return true;
  const tagSet = new Set(game.tags.map((t) => t.tagid));
  if (filters.excludeTagIds.some((id) => tagSet.has(id))) return false;
  if (filters.tagIds.length === 0) return true;
  if (filters.mode === 'and') return filters.tagIds.every((id) => tagSet.has(id));
  return filters.tagIds.some((id) => tagSet.has(id));
}

function matchesSource(game: GameView, filters: PickerFilters): boolean {
  if (filters.source === 'owned') return game.ownedByMe;
  if (filters.source === 'family') return !game.ownedByMe;
  return true;
}

function matchesInstall(game: GameView, filters: PickerFilters): boolean {
  if (filters.install === 'installed') return game.installed;
  if (filters.install === 'uninstalled') return !game.installed;
  return true;
}

type PlayCheck = { ok: boolean; unknown: boolean };

function matchesPlay(game: GameView, filters: PickerFilters, nowSec: number): PlayCheck {
  if (filters.play === 'all') return { ok: true, unknown: false };
  if (filters.play === 'not30d') {
    const cutoff = nowSec - 30 * 86400;
    return { ok: !game.lastPlayed || game.lastPlayed < cutoff, unknown: false };
  }
  const known = game.playtimeSource !== 'unknown' && game.playtimeMinutes !== null;
  if (!known) return { ok: false, unknown: true };
  if (filters.play === 'unplayed') return { ok: game.playtimeMinutes === 0, unknown: false };
  if (filters.play === 'lt2h') return { ok: (game.playtimeMinutes ?? 0) < LT2H_MINUTES, unknown: false };
  return { ok: true, unknown: false };
}

export function evaluateCandidates(games: GameView[], filters: PickerFilters, nowSec: number): PickerEvaluation {
  const candidates: GameView[] = [];
  let basePool = 0;
  let familyExcludedFromPool = 0;
  let unknownPlaytimeExcluded = 0;

  for (const game of games) {
    if (game.blacklisted) continue;
    if (game.familyOnly && !game.playable) {
      if (isGameLike(game)) familyExcludedFromPool++;
      continue;
    }
    if (!isInBasePool(game)) continue;
    basePool++;

    if (game.completed && !filters.includeCompleted) continue;
    if (!matchesSource(game, filters)) continue;
    if (!matchesInstall(game, filters)) continue;
    if (!matchesTags(game, filters)) continue;
    const play = matchesPlay(game, filters, nowSec);
    if (!play.ok) {
      if (play.unknown) unknownPlaytimeExcluded++;
      continue;
    }
    candidates.push(game);
  }

  return { candidates, basePool, familyExcludedFromPool, unknownPlaytimeExcluded };
}

export interface WeightBreakdown {
  weight: number;
  tagScore: number;
  unplayedBonus: number;
  cooldownFactor: number;
}

/**
 * 权重：
 *  - 完全随机：1
 *  - 标签匹配分：AND 或无标签 = 1；OR = 0.5 + 0.5 × 归一化命中分（按游戏内标签排名 1/rank 衰减）
 *  - 未玩过加成：时长已知且为 0 时 ×1.5
 *  - 冷却：7 天内抽中过 ×0.2
 */
export function computeWeight(
  game: GameView,
  filters: PickerFilters,
  options: PickerOptions,
  drawnWithin7d: Set<number>,
): WeightBreakdown {
  if (options.fullyRandom) {
    return { weight: 1, tagScore: 1, unplayedBonus: 1, cooldownFactor: 1 };
  }
  let tagScore = 1;
  if (filters.mode === 'or' && filters.tagIds.length > 0) {
    const rankByTag = new Map(game.tags.map((t) => [t.tagid, t.rank]));
    let raw = 0;
    for (const id of filters.tagIds) {
      const rank = rankByTag.get(id);
      if (rank && rank > 0) raw += 1 / rank;
    }
    const normalized = Math.min(1, raw / filters.tagIds.length);
    tagScore = 0.5 + 0.5 * normalized;
  }
  const unplayedBonus =
    options.unplayedBonus &&
    game.playtimeSource !== 'unknown' &&
    game.playtimeMinutes !== null &&
    game.playtimeMinutes === 0
      ? UNPLAYED_BONUS
      : 1;
  const cooldownFactor = options.cooldown && drawnWithin7d.has(game.appid) ? COOLDOWN_FACTOR : 1;
  return {
    weight: tagScore * unplayedBonus * cooldownFactor,
    tagScore,
    unplayedBonus,
    cooldownFactor,
  };
}

export function computeDrawnWithin7d(
  history: { appid: number; drawnAt: number }[],
  nowSec: number,
): Set<number> {
  const cutoff = nowSec - COOLDOWN_DAYS * 86400;
  const set = new Set<number>();
  for (const row of history) {
    if (row.drawnAt >= cutoff) set.add(row.appid);
  }
  return set;
}

export type DrawPick =
  | { ok: true; game: GameView; weight: number; totalWeight: number; candidateCount: number }
  | { ok: false; reason: 'no_candidates' | 'only_one'; candidateCount: number };

/**
 * 从候选中抽选。excludeAppid 用于“重抽不重复上一款”：
 *  - 候选为 0 → no_candidates
 *  - 候选仅 1 且正是上一款 → only_one
 */
export function pickWeighted(
  candidates: GameView[],
  filters: PickerFilters,
  options: PickerOptions,
  drawnWithin7d: Set<number>,
  rng: () => number = Math.random,
): DrawPick {
  if (candidates.length === 0) {
    return { ok: false, reason: 'no_candidates', candidateCount: 0 };
  }
  let pool = candidates;
  if (options.excludeAppid !== null && options.excludeAppid !== undefined && candidates.length > 1) {
    const filtered = candidates.filter((g) => g.appid !== options.excludeAppid);
    if (filtered.length > 0) pool = filtered;
  }
  if (pool.length === 1 && options.excludeAppid === pool[0].appid) {
    return { ok: false, reason: 'only_one', candidateCount: candidates.length };
  }

  const weighted = pool.map((game) => ({ game, weight: computeWeight(game, filters, options, drawnWithin7d).weight }));
  const totalWeight = weighted.reduce((sum, w) => sum + w.weight, 0);
  let chosen = weighted[weighted.length - 1];
  if (totalWeight > 0) {
    const r = Math.min(Math.max(rng(), 0), 0.999999999999);
    let target = r * totalWeight;
    for (const entry of weighted) {
      target -= entry.weight;
      if (target < 0) {
        chosen = entry;
        break;
      }
    }
  } else {
    const idx = Math.min(weighted.length - 1, Math.floor(Math.min(Math.max(rng(), 0), 0.999999999999) * weighted.length));
    chosen = weighted[idx];
  }
  return {
    ok: true,
    game: chosen.game,
    weight: chosen.weight,
    totalWeight,
    candidateCount: pool.length,
  };
}
