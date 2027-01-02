import { batchPoolId, builtins, currentScene, singleGroupScope, type Batch, type Item, type Preferences } from '../../core/batch';
import type { Rarity } from '../../core/cardRarity';
import { groupFilter, type Group } from '../../core/groups';
import type { GameView } from '../../shared/types';
import { sceneCopies, type SceneCopy } from './sceneCopy';

type Artwork = {
  label: string;
  mood: string;
  accent: string;
  ink: string;
  tag: string;
  material: 'literary' | 'kinetic' | 'tactical' | 'airy' | 'stamp';
  prefix: string;
};

// Keep the original light colours for the atmosphere. Tags carry white text on solid ink.
export const poolArt = {
  any: {
    label: 'ALL COLLECTED', material: 'literary', prefix: '',
    mood: '#c98a2c', accent: '#f59e0b', ink: '#92400e', tag: '#925b0e',
  },
  stock: {
    label: 'BACKLOG OVERDUE', material: 'stamp', prefix: '',
    mood: '#c2410c', accent: '#f97316', ink: '#9a3412', tag: '#c2410c',
  },
  relax: {
    label: 'COZY BREEZE', material: 'airy', prefix: '✦',
    mood: '#16a34a', accent: '#4ade80', ink: '#166534', tag: '#13753d',
  },
  story: {
    label: 'INK & CHRONICLE', material: 'literary', prefix: '',
    mood: '#0f766e', accent: '#2dd4bf', ink: '#115e59', tag: '#0f766e',
  },
  fast: {
    label: 'HIGH VOLTAGE', material: 'kinetic', prefix: '',
    mood: '#dc2626', accent: '#fb7185', ink: '#991b1b', tag: '#dc2626',
  },
  brain: {
    label: 'TACTICAL GRID', material: 'tactical', prefix: '//',
    mood: '#2563eb', accent: '#60a5fa', ink: '#1e40af', tag: '#2563eb',
  },
  daily_fortune: {
    label: 'DAILY ALMANAC', material: 'literary', prefix: '',
    mood: '#d92d20', accent: '#f59e0b', ink: '#b42318', tag: '#d92d20',
  },
  custom_collection: {
    label: 'PRIVATE VAULT', material: 'literary', prefix: '',
    mood: '#9f1239', accent: '#fb7185', ink: '#881337', tag: '#9f1239',
  },
  explore: {
    label: 'UNCHARTED MAP', material: 'airy', prefix: '✦',
    mood: '#0284c7', accent: '#38bdf8', ink: '#075985', tag: '#036a9d',
  },
  build: {
    label: 'BLUEPRINT SPEC', material: 'tactical', prefix: '//',
    mood: '#d97706', accent: '#fbbf24', ink: '#92400e', tag: '#a14d04',
  },
  round: {
    label: 'MIDNIGHT LOOP', material: 'kinetic', prefix: '',
    mood: '#9333ea', accent: '#e879f9', ink: '#6b21a8', tag: '#9333ea',
  },
  rediscover: {
    label: 'ARCHIVE FILM', material: 'literary', prefix: '',
    mood: '#b45309', accent: '#fcd34d', ink: '#78350f', tag: '#b45309',
  },
  coop: {
    label: 'SQUAD PARTY', material: 'airy', prefix: '●',
    mood: '#ea580c', accent: '#fdba74', ink: '#9a3412', tag: '#b43d09',
  },
  ready: {
    label: 'LAUNCH READY', material: 'tactical', prefix: '>',
    mood: '#059669', accent: '#34d399', ink: '#065f46', tag: '#047657',
  },
  hard: {
    label: 'SOUL EMBER', material: 'literary', prefix: '',
    mood: '#b91c1c', accent: '#f97316', ink: '#7f1d1d', tag: '#b91c1c',
  },
} as const satisfies Record<string, Artwork>;

export type PoolId = keyof typeof poolArt;
export type Pool = { id: PoolId; copy: SceneCopy };
export type DrawMode = 'normal' | 'quick';
export type DrawPresentation = DrawMode | 'immersive';

export function savedDrawMode(value: string | null): DrawMode {
  return value === 'quick' ? 'quick' : 'normal';
}

export const drawTiers = [
  { size: 1, label: '单抽', detail: '¥0 · 库内抽取' },
  { size: 3, label: '三连', detail: '¥0 · 三选一' },
  { size: 10, label: '十连', detail: '¥0 · 库内抽取' },
  { size: 5, label: '五连', detail: '¥0 · 五选一' },
] as const;

// Baseline intervals of rollRarity. Boundary tests exercise the actual sampler.
export const rarityRates = { UR: 1, SSR: 4, SR: 13, R: 32, N: 50 } as const satisfies Record<Rarity, number>;

const standardPools = sceneCopies.flatMap((copy): Pool[] => {
  const id = copy.batchId ?? copy.id;
  if (!Object.hasOwn(poolArt, id) || !builtins.some(scene => scene.id === id)) return [];
  return [{ id: id as PoolId, copy }];
});
const collection: Pool = { id: 'custom_collection', copy: sceneCopies.find(c => c.id === 'custom_collection')! };
const daily: Pool = { id: 'daily_fortune', copy: sceneCopies.find(c => c.id === 'daily_fortune')! };
const publicPools = [daily, ...standardPools];

export function batchSceneName(batch: Batch) {
  const id = batchPoolId(batch);
  return id === daily.id ? daily.copy.name : id === collection.id ? collection.copy.name : batch.scene.name;
}

export function recommendedPool(scene: string) {
  return standardPools.find(pool => pool.id === scene);
}

// Resolve membership in the incoming library range, before applying the current
// scene or temporary filters. Automatic groups may have no stored member IDs.
export function poolDirectory(games: GameView[], groups: Group[] = []) {
  const ids = new Set(games.map(g => g.appid));
  const collections = groups.filter(group =>
    group.mode === 'manual' && !group.steam
      ? group.members.some(id => ids.has(id))
      : games.some(groupFilter(group)),
  );
  return { collections, pools: collections.length ? [...publicPools, collection] : publicPools };
}

// A saved single-group scope still restricts the draw after its last member
// leaves. The directory controls what can be selected, not what was restored.
export function activePool(p: Preferences, almanacActive = false) {
  const scene = currentScene(p);
  if (scene.id === 'any' && singleGroupScope(p.scope)) return collection;
  if (almanacActive && p.scene === 'any') return daily;
  return recommendedPool(scene.id);
}

export function adjacentPool(pools: readonly Pool[], current: Pool | undefined, direction: -1 | 1) {
  const index = pools.findIndex(pool => pool.id === current?.id);
  if (index < 0) return direction === 1 ? pools[0] : pools[pools.length - 1];
  return pools[(index + direction + pools.length) % pools.length];
}

export function selectPool(p: Preferences, id: PoolId, groups?: Group[], groupId?: number): Preferences {
  if (id === 'custom_collection') {
    const group = groups?.find(g => g.id === (groupId ?? p.scope?.include[0])) ??
      (groupId === undefined ? groups?.[0] : undefined);
    if (!group) return p;
    return { ...p, scene: 'any', scope: { include: [group.id], exclude: [], all: false } };
  }
  // Both posters use exactly the same sampler. A visual switch alone must
  // not write preferences, reset the round or change the candidate array.
  const scene = id === daily.id ? 'any' : id;
  if (!recommendedPool(scene) || (p.scene === scene && activePool(p) !== collection)) return p;
  const next = { ...p, scene };
  if (activePool(p) === collection || activePool(next) === collection) next.scope = undefined;
  return next;
}

// rankPool returns candidates in library order. Never sort that sampling array in place.
export function leadingGames(items: readonly Item[], limit = 9) {
  const top: Item[] = [];
  if (limit <= 0) return top;
  for (const item of items) {
    if (top.length === limit && item.weight <= top[limit - 1].weight) continue;
    const at = top.findIndex(other => item.weight > other.weight);
    top.splice(at === -1 ? top.length : at, 0, item);
    if (top.length > limit) top.pop();
  }
  return top;
}

export function wallColumns(games: readonly GameView[]) {
  if (games.length < 6) return [];
  const columns: GameView[][] = [[], [], []];
  games.slice(0, 18).forEach((game, i) => columns[i % 3].push(game));
  for (const column of columns) {
    const size = column.length;
    // With five covers, repeating the first would put it next to itself at the seam.
    if (size === 5) column.push(column[1]);
    while (column.length < 6) column.push(column[column.length % size]);
  }
  return columns;
}
