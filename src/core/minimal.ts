import type { GameView } from '../shared/types';
import type { Personal } from './batch';
import { searchRank } from './librarySearch';
import { isGameLike, isInBasePool } from './picker';

export type UseMode = 'minimal' | 'full';
export type MinimalFilters = { query: string; installed: boolean; unplayed: boolean };
export const clearFilters: MinimalFilters = { query: '', installed: false, unplayed: false };
export type MinimalRound = { pickedId: number | null; seen: ReadonlySet<number> };
export const newRound: MinimalRound = { pickedId: null, seen: new Set() };
export const modeStorageKey = 'steam-picker.mode';

export function initialMode(saved: string | null, hasProfiles: boolean): UseMode | 'choose' {
  if (saved === 'full' || saved === 'minimal') return saved;
  return hasProfiles ? 'full' : 'choose';
}

export function minimalLibrary(games: GameView[]): GameView[] {
  const unique = new Map<number, GameView>();
  for (const g of games) {
    if (g.appid !== 480 && isGameLike(g)) unique.set(g.appid, g);
  }
  return [...unique.values()];
}

export function minimalSearch(
  games: GameView[],
  filters: MinimalFilters,
  phonetic: (game: GameView, query: string) => boolean,
): GameView[] {
  const query = filters.query.trim().toLowerCase();
  const sound = query.replace(/[\s'’-]/g, '');
  const trySound = /^[a-z]{2,}[a-z0-9]*$/.test(sound);
  // Preserve library order within a rank. Native names always win over tags and notes.
  const byRank: GameView[][] = [[], [], [], [], [], [], []];
  for (const g of games) {
    if (filters.installed && !g.installed) continue;
    if (filters.unplayed && (g.playtimeSource === 'unknown' || g.playtimeMinutes !== 0)) continue;
    let rank = query ? searchRank(g, query) : 1;
    if (rank < 2 && trySound && phonetic(g, sound)) rank = 2;
    if (rank) byRank[rank].push(g);
  }
  return byRank.reverse().flat();
}

// Personal pauses are explicit exclusions. Scene settings, past draws and weights stay in full mode.
export function eligibleForMinimal(games: GameView[], personal: Record<number, Personal>, nowSec: number) {
  return games.filter(g => isInBasePool(g) && !g.completed && !(personal[g.appid]?.until > nowSec));
}

export function pickOne(
  candidates: GameView[],
  round: MinimalRound,
  random: () => number = Math.random,
): MinimalRound {
  if (!candidates.length) return newRound;
  if (candidates.length === 1 && round.pickedId === candidates[0].appid) return round;
  let pool = candidates.filter(g => !round.seen.has(g.appid));
  const reset = !pool.length;
  if (reset) {
    pool = candidates.length > 1 ? candidates.filter(g => g.appid !== round.pickedId) : candidates;
  }
  const pickedId = pool[Math.floor(random() * pool.length)].appid;
  return { pickedId, seen: new Set(reset ? [] : round.seen).add(pickedId) };
}

export function showPickFirst(games: GameView[], pickedId: number | null): GameView[] {
  if (pickedId === null) return games;
  const index = games.findIndex(g => g.appid === pickedId);
  if (index < 1) return games;
  return [games[index], ...games.slice(0, index), ...games.slice(index + 1)];
}
