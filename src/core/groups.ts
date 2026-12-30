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
export const ruleNames = {
  owned: '自己拥有', family: '家庭共享', installed: '已安装', uninstalled: '未安装',
  zero: '没玩过', completed: '已通关', playable: '可玩', high: '好评率 ≥90%',
};
export type LibraryRule = keyof typeof ruleNames;
export function matchesRule(g: GameView, key: LibraryRule) {
  switch (key) {
    case 'owned': return g.ownedByMe;
    case 'family': return g.familyOnly;
    case 'installed': return g.installed;
    case 'uninstalled': return !g.installed;
    case 'zero': return g.playtimeSource !== 'unknown' && g.playtimeMinutes === 0;
    case 'completed': return g.completed;
    case 'playable': return g.playable;
    case 'high': return (g.metadata?.positive ?? -1) >= 90;
  }
}
export type Group = {
  libraryRules?: LibraryRule[];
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
export function manualMembership(groups: Group[], appid: number): number[] {
  return groups
    .filter(g => g.mode === 'manual' && !g.steam && g.members.includes(appid))
    .map(g => g.id);
}

export type GroupCommand =
  | { op: 'list' }
  | { op: 'save'; group: Group }
  | { op: 'delete'; id: number }
  | { op: 'assign'; appid: number; ids: number[]; expected: number[] };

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
  return !!(g.libraryRules?.length || g.tags.length || g.developers.length || g.publishers.length);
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
    if (!hasRule(group) || group.libraryRules?.some(k => !matchesRule(game,k))) return false;
    if (developers.size && !game.metadata?.developers?.some((n) => developers.has(normalizeCompany(n))))
      return false;
    if (publishers.size && !game.metadata?.publishers?.some((n) => publishers.has(normalizeCompany(n))))
      return false;
    if (excluded.size && (!game.tags.length || game.tags.some((t) => excluded.has(t.tagid)))) return false;
    const has = (id: number) => game.tags.some((t) => t.tagid === id);
    return !group.tags.length || (group.match === 'all' ? group.tags.every(has) : group.tags.some(has));
  };
}
