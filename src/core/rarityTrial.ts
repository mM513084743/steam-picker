import type { Item } from './batch';
import { rollRarity, type Rarity } from './cardRarity';

// Experiments only. The renderer still uses rollRarity without guarantees.
// Counters are consecutive *new cards* below each floor, never batches.
export interface Guarantees {
  srBy: number | null;
  urBy: number | null;
}
export interface Streak {
  belowSr: number;
  belowUr: number;
}
export const noGuarantee: Readonly<Guarantees> = { srBy: null, urBy: null };
export const emptyStreak = (): Streak => ({ belowSr: 0, belowUr: 0 });
export type Quality = { positive?: number; reviews?: number };

export function isSrPlus(rarity: Rarity) {
  return rarity !== 'N' && rarity !== 'R';
}

function validate(rules: Guarantees, state: Streak) {
  for (const bound of [rules.srBy, rules.urBy]) {
    if (bound !== null && (!Number.isSafeInteger(bound) || bound < 1)) throw Error('无效的保底间隔');
  }
  if (!Number.isSafeInteger(state.belowSr) || state.belowSr < 0 ||
      !Number.isSafeInteger(state.belowUr) || state.belowUr < state.belowSr ||
      state.belowUr >= Number.MAX_SAFE_INTEGER) throw Error('无效的连续抽卡计数');
}

export function nextRarity(
  rules: Guarantees, state: Streak, quality: Quality, random: () => number,
) {
  validate(rules, state);
  const u = random();
  if (!Number.isFinite(u) || u < 0 || u >= 1) throw Error('抽卡随机数超出范围');
  const natural = rollRarity(quality.positive, quality.reviews, () => u);
  // One roll per card even on a guarantee. A floor never demotes a better result.
  let rarity = natural;
  if (rules.urBy !== null && state.belowUr + 1 >= rules.urBy) rarity = 'UR';
  else if (rules.srBy !== null && state.belowSr + 1 >= rules.srBy && !isSrPlus(natural)) rarity = 'SR';
  return {
    rarity, natural,
    state: {
      belowSr: isSrPlus(rarity) ? 0 : state.belowSr + 1,
      belowUr: rarity === 'UR' ? 0 : state.belowUr + 1,
    },
  };
}

// Called after game sampling. An unchanged card (including an old ungraded
// history entry) consumes no roll. Ordering is always the displayed slot order.
export function gradeNewCards(
  items: readonly Item[], shown: readonly number[], initial: Streak, rules: Guarantees,
  quality: (id: number) => Quality, random: () => number,
) {
  validate(rules, initial);
  const ids = new Set(items.map(item => item.id));
  const fresh = new Set(shown);
  if (items.length > 10 || ids.size !== items.length || fresh.size !== shown.length ||
      shown.some(id => !ids.has(id))) throw Error('本批新增卡牌无效');
  let state = initial;
  const graded = items.map(item => {
    if (!fresh.has(item.id)) return item;
    const result = nextRarity(rules, state, quality(item.id), random);
    state = result.state;
    return {...item, rarity: result.rarity};
  });
  return { items: graded, state };
}
