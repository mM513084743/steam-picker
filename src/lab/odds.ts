import {
  emptyStreak,
  nextRarity,
  noGuarantee,
  type Guarantees,
  type Streak,
  type Quality,
} from '../core/rarityTrial';
import type { Rarity } from '../core/cardRarity';
import { seeded } from './discovery';

export const presets = [
  { key: 'none', label: '当前规则', rules: noGuarantee },
  { key: 'short', label: '90 抽保底', rules: { srBy: 10, urBy: 90 } },
  { key: 'long', label: '180 抽保底', rules: { srBy: 10, urBy: 180 } },
] as const;
export const ratingTrials: { label: string; quality: Quality }[] = [
  { label: '不加评分修正 · 基础 1%', quality: {} },
  { label: '最低修正 · 基础 0.9%', quality: { positive: 60, reviews: 1000 } },
  { label: '最高修正 · 基础 1.1%', quality: { positive: 100, reviews: 1000 } },
];
export const trialSize = 5_000_000;
export const grades: Rarity[] = ['N', 'R', 'SR', 'SSR', 'UR'];
export function odds(
  rules: Guarantees,
  count: number,
  seed: number,
  quality: Quality = {},
  initial: Streak = emptyStreak(),
) {
  if (!Number.isInteger(count) || count < 1 || count > trialSize) throw Error('请试抽 1 至 500 万张');
  const rng = seeded(seed);
  let state = initial,
    longest = initial.belowUr,
    extra = 0,
    srUps = 0;
  const totals = { N: 0, R: 0, SR: 0, SSR: 0, UR: 0 };
  const last: { grade: Rarity; promoted: boolean }[] = [];
  for (let i = 0; i < count; i++) {
    const { state: next, rarity, natural } = nextRarity(rules, state, quality, rng);
    totals[rarity]++;
    state = next;
    longest = Math.max(longest, state.belowUr);
    const promoted = rarity !== natural;
    if (promoted) {
      if (rarity === 'UR') extra++;
      else srUps++;
    }
    if (i >= count - 10) last.push({ grade: rarity, promoted });
  }
  return { state, seed: rng.cursor(), totals, last, longest, extra, srUps, count };
}
