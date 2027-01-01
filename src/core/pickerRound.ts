import type { GameView } from '../shared/types';
import {
  allowsAlmanac, builtins, currentScene, rankPool, recentBatchLimit, retainBatches, sample,
  type Batch, type Item, type PickState, type Preferences,
} from './batch';
import { localDay, rollRarity } from './cardRarity';

// Switching the number of cards or their presentation never resets locks or the round.
export function drawRules(cfg: Preferences) {
  // A saved shortcut can omit its default goal in JSON. Both forms use the scene's own goal.
  const { lowPerf, sound, motion, pack, revealSpeed, foilMode, backdrop, custom, plans, badge, size, goal = 'any', ...other } = cfg;
  return JSON.stringify([other, goal, currentScene(cfg)]);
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

export function visibleBatch(
  batch: Batch | undefined, byId: ReadonlyMap<number, GameView>, prefs: Preferences,
  personal: PickState['personal'], skips: number[], now: number,
) {
  const scene = currentScene(prefs);
  const cards = (batch?.items ?? []).filter(({ id }) => {
    const game = byId.get(id);
    return game?.playable && !game.blacklisted && !skips.includes(id) &&
      (prefs.equal || prefs.votes?.[scene.id]?.[id] !== -1) &&
      (prefs.filters.includeCompleted || !game.completed) && (personal[id]?.until ?? 0) <= now;
  });
  const locks = (batch?.locks ?? []).filter(id => cards.some(card => card.id === id));
  return { cards, locks };
}

export function roundPool(items: Item[], seen: number[], locks: number[]) {
  const ids = new Set(seen);
  const remaining = items.filter(item => !ids.has(item.id));
  for (const item of remaining) ids.add(item.id);
  return { remaining, total: ids.size, nextPool: nextDrawPool(items, remaining, locks) };
}

interface Round {
  candidates: GameView[];
  byId: ReadonlyMap<number, GameView>;
  store: Pick<PickState, 'personal' | 'recent' | 'groups'>;
  now: number;
  prefs: Preferences;
  cards: Item[];
  locks: number[];
  remaining: Item[];
  nextPool: Item[];
}

interface DrawRequest {
  value: Preferences;
  almanac?: boolean;
  swap?: number;
  remove?: boolean;
}

export interface BatchPlan {
  kind: 'batch';
  batch: Batch;
  shown: number[];
  restart: boolean;
  prefs?: Preferences;
}

type DrawPlan = BatchPlan | { kind:'locked' } | { kind:'exhausted' } | { kind:'removed-last' };

// Plan once. The caller writes one batch, then uses that very batch for the
// history, the quick view and the immersive view. No UI or persistence here.
export function planDraw(
  round: Round, { value, almanac, swap = 0, remove = false }: DrawRequest, random = Math.random,
): DrawPlan {
  const { prefs, candidates, store, now, locks, cards, byId, remaining, nextPool } = round;
  const changed = value !== prefs && drawRules(value) !== drawRules(prefs);
  const restart = !swap && (changed || !remaining.length);
  const draft = changed ? rankDrawDraft(candidates, prefs, value, store, now, locks) : null;
  const retained = draft?.locks ?? locks;
  const available = draft?.items ?? (swap ? remaining : nextPool);
  const diversity = !value.equal && value.diverse !== false ? byId : undefined;
  const result = swap
    ? sample(available, cards.length, cards, new Set(cards.map(x => x.id).filter(id => id !== swap)), random, diversity)
    : sampleWithLocks(available, value.size, cards, retained, random, diversity);
  if (!result) return { kind:'locked' };
  const { items, shown, count } = result;
  if (!shown.length && !remove) return { kind:'exhausted' };
  if (!items.length) return { kind:'removed-last' };

  const { custom, plans, votes, badge, lowPerf, ...options } = value;
  const fresh = new Set(shown);
  const batch: Batch = {
    key: crypto.randomUUID(),
    at: Math.floor(Date.now() / 1000),
    scene: currentScene(value),
    options,
    count,
    items: items.map(item => {
      if (!fresh.has(item.id)) return item;
      const meta = byId.get(item.id)?.metadata;
      return { ...item, rarity: rollRarity(meta?.positive ?? undefined, meta?.reviews ?? 0, random) };
    }),
    locks: retained.filter(id => id !== swap),
  };
  if (almanac && allowsAlmanac(value)) batch.almanacDay = localDay(new Date(batch.at * 1000));
  return { kind:'batch', batch, shown, restart, prefs: value !== prefs ? value : undefined };
}

export function advanceRound(plan: BatchPlan, timeline: (string | null)[], pos: number, seen: number[]) {
  const previous = plan.restart ? [] : timeline.slice(0, pos + 1);
  return {
    timeline: [...previous, plan.batch.key].slice(-recentBatchLimit),
    seen: [...(plan.restart ? plan.batch.locks : seen), ...plan.shown],
  };
}

// Apply to the latest state, after a successful write. A held game did not get
// a second view event and a draw without a draft must not replace preferences.
export function applyBatch(state: PickState, plan: BatchPlan, timeline: (string | null)[]): PickState {
  const { batch, shown } = plan;
  const active = new Set(timeline);
  const recent = { ...state.recent };
  for (const id of shown) recent[id] = { ...recent[id], view: batch.at };
  const history = retainBatches([batch, ...state.history], state.history.filter(h => active.has(h.key)));
  return { ...state, prefs: plan.prefs ?? state.prefs, recent, history };
}

// History restores the original draw filters and scene, but presentation settings
// belong to the current session. Never overwrite a subsequently edited scene.
export function restorePreferences(p: Preferences, h: Batch): Preferences {
  const config = {
    ...p,
    minScore: undefined,
    scoreBonus: undefined,
    scope: undefined,
    goal: 'any' as const,
    strength: undefined,
    diverse: undefined,
    ...h.options,
    pack: p.pack, sound: p.sound, badge: p.badge, lowPerf: p.lowPerf,
    foilMode: p.foilMode, revealSpeed: p.revealSpeed, backdrop: p.backdrop, motion: p.motion,
    scene: h.scene.id,
  };
  if (!builtins.some((s) => s.id === h.scene.id)) {
    // Keep any current edit to the scenario, restore a separate copy if needed.
    const original = p.custom.find((s) => s.id === h.scene.id);
    if (!original || JSON.stringify(h.scene) !== JSON.stringify(original)) {
      const copy = {
        ...h.scene,
        id: crypto.randomUUID(),
        name: h.scene.name + '（历史）',
        favorite: false,
      };
      config.custom = [...p.custom, copy];
      config.scene = copy.id;
    }
  }
  return config;
}
