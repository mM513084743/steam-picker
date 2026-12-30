import { builtins, currentScene, rankPool, sample, type Item, type PickState, type Preferences } from '../../core/batch';
import type { GameView } from '../../shared/types';
import type { Rarity } from '../../core/cardRarity';
import type { Group } from '../../core/groups';
import { sceneCopies, type SceneCopy } from './sceneCopy';

type Artwork = {
  light: string;
  ink: string;
  glow: string;
  seal: string;
  material: 'scroll' | 'speed' | 'brief' | 'air' | 'ticket';
};

// Light lettering, printing ink and atmospheric colour are independent of the shell theme.
export const poolArt = {
  any:               { light: '#ffdf9f', ink: '#593609', glow: '#da9b41', seal: '归藏', material: 'scroll' },
  stock:             { light: '#ffceab', ink: '#671f17', glow: '#e25c42', seal: '逾期未玩', material: 'ticket' },
  relax:             { light: '#b8f7d3', ink: '#10472e', glow: '#58cda1', seal: '悠然', material: 'air' },
  story:             { light: '#a6e6dc', ink: '#10413e', glow: '#44b2a5', seal: '入戏', material: 'scroll' },
  fast:              { light: '#e1efff', ink: '#172951', glow: '#3a7dff', seal: '高能', material: 'speed' },
  brain:             { light: '#a6dcff', ink: '#173b62', glow: '#4c9df0', seal: 'SEC·06', material: 'brief' },
  daily_fortune:     { light: '#ffb69b', ink: '#741811', glow: '#df4224', seal: '大吉', material: 'scroll' },
  custom_collection: { light: '#ffe2a6', ink: '#573014', glow: '#b36946', seal: '亲选', material: 'scroll' },
  explore:           { light: '#9eeaff', ink: '#0c414f', glow: '#3ebfdc', seal: '', material: 'air' },
  build:             { light: '#c7e4ff', ink: '#14385c', glow: '#438fee', seal: '', material: 'brief' },
  round:             { light: '#ffbaed', ink: '#621345', glow: '#be409e', seal: '∞', material: 'speed' },
  rediscover:        { light: '#ffd497', ink: '#5c2e09', glow: '#dc8236', seal: '', material: 'ticket' },
  coop:              { light: '#ffe69d', ink: '#582313', glow: '#ff7942', seal: 'CO-OP', material: 'speed' },
  ready:             { light: '#9ef6c3', ink: '#0e442a', glow: '#3ace83', seal: 'READY', material: 'brief' },
  hard:              { light: '#ffab99', ink: '#690f12', glow: '#ce3625', seal: '', material: 'speed' },
} as const satisfies Record<string, Artwork>;

export type PoolId = keyof typeof poolArt;
export type Pool = { id: PoolId; copy: SceneCopy };
export type DrawMode = 'immersive' | 'quick';

export const drawTiers = [
  { size: 1, label: '单抽', detail: '¥0 余额' },
  { size: 3, label: '三连', detail: '三选一' },
  { size: 5, label: '五连', detail: '五选一' },
  { size: 10, label: '十连', detail: '¥0 · 库内抽取' },
] as const;

// Baseline intervals of rollRarity. Boundary tests exercise the actual sampler.
export const rarityRates = { UR: 1, SSR: 4, SR: 13, R: 32, N: 50 } as const satisfies Record<Rarity, number>;

const standardPools = sceneCopies.flatMap((copy): Pool[] => {
  const id = copy.batchId ?? copy.id;
  if (!Object.hasOwn(poolArt, id) || !builtins.some(scene => scene.id === id)) return [];
  return [{ id: id as PoolId, copy }];
});
const collection: Pool = { id: 'custom_collection', copy: sceneCopies.find(c => c.id === 'custom_collection')! };

export function poolList(groups?: Group[]): readonly Pool[] {
  return groups?.length ? [...standardPools, collection] : standardPools;
}

// A collection is a real single-group scope, never a synthetic backend scenario.
// This also reconstructs the right artwork when restoring a batch from history.
export function activePool(p: Preferences, groups?: Group[]) {
  const scene = currentScene(p);
  const { scope } = p;
  if (scene.id === 'any' && scope?.include.length === 1 && !scope.exclude.length &&
    groups?.some(group => group.id === scope.include[0])) return collection;
  return standardPools.find(pool => pool.id === scene.id);
}

export function adjacentPool(pools: readonly Pool[], current: Pool | undefined, direction: -1 | 1) {
  const index = pools.findIndex(pool => pool.id === current?.id);
  if (index < 0) return direction === 1 ? pools[0] : pools[pools.length - 1];
  return pools[(index + direction + pools.length) % pools.length];
}

export function selectPool(p: Preferences, id: PoolId, groups?: Group[], groupId?: number): Preferences {
  if (id === 'custom_collection') {
    const group = groups?.find(g => g.id === (groupId ?? p.scope?.include[0])) ?? groups?.[0];
    if (!group) return p;
    return { ...p, scene: 'any', scope: { include: [group.id], exclude: [], all: false } };
  }
  if (!standardPools.some(pool => pool.id === id)) return p;
  const next = { ...p, scene: id };
  // The first marker always selects the whole-library scene, including after
  // layering a themed scene over a group selected from the group page.
  if (activePool(p, groups) === collection || activePool(next, groups) === collection) next.scope = undefined;
  return next;
}

// Switching the number of cards or their presentation never resets locks or the round.
export function drawRules(cfg: Preferences) {
  const { lowPerf, sound, motion, pack, revealSpeed, foilMode, backdrop, custom, plans, badge, size, ...other } = cfg;
  return JSON.stringify([other, currentScene(cfg)]);
}

// Preview and submit must agree on which old cards the new rules still allow.
export function rankDrawDraft(
  games: GameView[], initial: Preferences, draft: Preferences,
  store: Pick<PickState, 'personal' | 'recent' | 'groups'>, now: number, lockedIds: number[],
) {
  const recheck = lockedIds.length > 0 && drawRules(initial) !== drawRules(draft);
  let recent = store.recent;
  if (recheck && initial.cooling === 'exclude' && draft.cooling === 'exclude' &&
      initial.trigger === 'view' && draft.trigger === 'view' && initial.days === draft.days) {
    // A carried card triggered its own view cooldown. It is not a fresh draw.
    recent = { ...recent };
    for (const id of lockedIds) delete recent[id];
  }
  const pool = rankPool(games, draft, store.personal, recent, now, store.groups);
  const locks = recheck ? lockedIds.filter(id => pool.items.some(item => item.id === id)) : lockedIds;
  const canAdd = pool.items.some(item => !locks.includes(item.id));
  return { ...pool, locks, canAdd };
}

// On a restart the sampler keeps locked cards in place, outside the new draw.
export function nextDrawPool(items: Item[], remaining: Item[], locks: number[]) {
  if (remaining.length) return remaining;
  return locks.length ? items.filter(item => !locks.includes(item.id)) : items;
}

// rankPool returns candidates in library order. Never sort that sampling array in place.
export function leadingGames(items: readonly Item[]) {
  const top: Item[] = [];
  for (const item of items) {
    if (top.length === 9 && item.weight <= top[8].weight) continue;
    const at = top.findIndex(other => item.weight > other.weight);
    top.splice(at === -1 ? top.length : at, 0, item);
    if (top.length > 9) top.pop();
  }
  return top;
}

export function sampleWithLocks(
  pool: Item[], size: number, cards: Item[], lockedIds: number[], random = Math.random,
  games?: ReadonlyMap<number, GameView>,
) {
  const keep = new Set(lockedIds);
  if (keep.size >= size) return null;
  // sample respects the original slots. Relocate only locks beyond the new last slot,
  // leaving every still-valid locked position and its original foil intact.
  const previous = cards.slice(0, size);
  let free = 0;
  for (const card of cards.slice(size)) {
    if (!keep.has(card.id)) continue;
    while (keep.has(previous[free].id)) free++;
    previous[free++] = card;
  }
  return sample(pool, size, previous, keep, random, games);
}
