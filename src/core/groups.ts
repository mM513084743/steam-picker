import type { GameView } from '../shared/types';

export function groupName(name: string, suffix = '') {
  return (
    name
      .trim()
      .slice(0, 48 - suffix.length)
      .replace(/[\uD800-\uDBFF]$/, '')
      .trimEnd() + suffix
  );
}

export type SteamSource = {
  key: string;
  kind: 'plain' | 'empty' | 'tags' | 'unsupported';
  tags: number[];
  match: 'any' | 'all';
  removed: number[];
  updated: number;
  missing?: boolean;
};
export type CollectionCommand =
  | { op: 'preview' }
  | { op: 'refresh' }
  | {
      op: 'import';
      keys: string[];
      revision: string;
      mode: 'follow' | 'copy';
      conflict: 'rename' | 'skip' | 'merge';
    };
export type CollectionRow = Group & { steam: SteamSource };
export type CollectionResult = {
  groups: Group[];
  preview?: { rows: CollectionRow[]; revision: string; stale?: boolean };
  applied: number;
  skipped: number;
};
export type Group = {
  steam?: SteamSource;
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
    const source = group.steam;
    if (!source) return (game: GameView) => ids.has(game.appid);
    const removed = new Set(source.removed);
    return (game: GameView) => {
      if (removed.has(game.appid)) return false;
      if (ids.has(game.appid)) return true;
      if (source.kind !== 'tags' || !source.tags.length) return false;
      const has = (id: number) => game.tags.some((t) => t.tagid === id);
      return source.match === 'any' ? source.tags.some(has) : source.tags.every(has);
    };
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
