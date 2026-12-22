import type { GameView } from '../shared/types';

export type Group = {
  id: number;
  name: string;
  mode: 'manual' | 'auto';
  members: number[];
  tags: number[];
  exclude: number[];
  match: 'all' | 'any';
  developers: string[];
  publishers: string[];
};
export type GroupCommand =
  | { op: 'list' }
  | { op: 'save'; group: Group }
  | { op: 'delete'; id: number }
  | { op: 'assign'; appid: number; ids: number[] };

export function emptyGroup(): Group {
  return {
    id: 0,
    name: '',
    mode: 'manual',
    members: [],
    tags: [],
    exclude: [],
    match: 'all',
    developers: [],
    publishers: [],
  };
}
export const normalizeCompany = (name: string) => name.normalize('NFKC').trim().toLowerCase();
export function hasRule(g: Group) {
  return !!(g.tags.length || g.developers.length || g.publishers.length);
}
export function groupFilter(group: Group) {
  if (group.mode === 'manual') {
    const ids = new Set(group.members);
    return (game: GameView) => ids.has(game.appid);
  }
  const developers = new Set(group.developers.map(normalizeCompany));
  const publishers = new Set(group.publishers.map(normalizeCompany));
  const excluded = new Set(group.exclude);
  return (game: GameView) => {
    if (!hasRule(group)) return false;
    if (developers.size && !game.metadata?.developers?.some((n) => developers.has(normalizeCompany(n))))
      return false;
    if (publishers.size && !game.metadata?.publishers?.some((n) => publishers.has(normalizeCompany(n))))
      return false;
    if (excluded.size && (!game.tags.length || game.tags.some((t) => excluded.has(t.tagid)))) return false;
    const has = (id: number) => game.tags.some((t) => t.tagid === id);
    return !group.tags.length || (group.match === 'all' ? group.tags.every(has) : group.tags.some(has));
  };
}
