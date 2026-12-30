import type { Group } from '../../core/groups';
import type { GameView } from '../../shared/types';
import { BUNDLE_MAP, resolveActiveTheme, type ThemeBundle } from '../fx/themeBundles';

export interface ShelfGroup {
  id: number;
  name: string;
  type: 'manual' | 'auto' | 'steam';
  summary: string;
  games: { appid: number; title: string; subtitle: string; status: string; coverUrl: string }[];
}
export type Focus = {groupId: number; appid: number};
export type ShelfStage = 'archive' | 'members' | 'inspect';
export type ShelfStyle = Exclude<ThemeBundle,'rhine'> | 'default';
export type HostMessage =
  | {type:'rhine-set-groups'; groups: ShelfGroup[]; focus: Focus; stage: ShelfStage}
  | {type:'rhine-set-theme'; theme:'day'|'night'}
  | {type:'rhine-set-style'; style:ShelfStyle}
  | {type:'rhine-select-group'; focus: Focus; stage: ShelfStage};

export function shelfTheme(key?: string) {
  const theme = resolveActiveTheme(key as ThemeBundle);
  return {
    theme: BUNDLE_MAP[theme].isLight ? 'day' as const : 'night' as const,
    style: theme === 'rhine' ? 'default' as const : theme,
  };
}

export function shelfGroups(groups: Group[], index: Map<number, Set<number>>, games: GameView[]): ShelfGroup[] {
  const items = new Map(games.map(game => [game.appid, {
    appid: game.appid,
    title: game.name,
    subtitle: game.nameOriginal || '',
    status: game.installed ? '已安装' : '未安装',
    coverUrl: 'steamcover://poster/' + game.appid,
  }]));
  return groups.map(g => ({
    id: g.id, name: g.name, type: g.steam ? 'steam' : g.mode,
    summary: g.steam ? (g.steam.missing ? 'Steam 来源缺失' : 'Steam 同步') : g.mode === 'auto' ? '自动分组' : '手动分组',
    games: Array.from(index.get(g.id) ?? [], id => items.get(id)!).filter(Boolean),
  }));
}

// Ratings arrive while the detail dialog is open. Only replace the 3D library
// when its actual projection changed, otherwise the camera and cover atlas reset.
export function sameShelf(a: ShelfGroup[], b: ShelfGroup[]): boolean {
  return a === b || (a.length === b.length && a.every((group, i) => {
    const other = b[i];
    return group.id === other.id && group.name === other.name && group.type === other.type &&
      group.summary === other.summary && group.games.length === other.games.length &&
      group.games.every((game, j) => {
        const next = other.games[j];
        return game.appid === next.appid && game.title === next.title && game.subtitle === next.subtitle &&
          game.status === next.status && game.coverUrl === next.coverUrl;
      });
  }));
}

// Navigation within the playlist is over visible rows, not the unfiltered shelf.
export function moveInPlaylist(games: {appid:number}[], selectedId: number, key: string) {
  if (games.length === 0) return;
  if (key === 'Home') return games[0].appid;
  if (key === 'End') return games[games.length - 1].appid;
  if (key !== 'ArrowUp' && key !== 'ArrowDown') return;
  const index = games.findIndex(game => game.appid === selectedId);
  if (index < 0) return games[0].appid;
  return games[(index + (key === 'ArrowUp' ? -1 : 1) + games.length) % games.length].appid;
}

export function validSelection(groups: ShelfGroup[], data: unknown): data is Focus {
  if (!data || typeof data !== 'object') return false;
  const {groupId, appid} = data as Focus;
  return !!groups.find(g => g.id === groupId)?.games.some(game => game.appid === appid);
}

export function moveFocus(groups: ShelfGroup[], focus: Focus, key: string): Focus {
  const column = groups.findIndex(g => g.id === focus.groupId);
  const group = groups[column];
  if (!group) return focus;
  const row = group.games.findIndex(g => g.appid === focus.appid);
  const delta = key === 'ArrowLeft' || key === 'ArrowUp' ? -1 : 1;
  if (key === 'ArrowLeft' || key === 'ArrowRight') {
    const next = groups[(column + groups.length + delta) % groups.length];
    return {groupId: next.id, appid: next.games[0]?.appid ?? 0};
  }
  if (!group.games.length || (key !== 'ArrowUp' && key !== 'ArrowDown')) return focus;
  return {groupId: group.id, appid: group.games[(row + group.games.length + delta) % group.games.length].appid};
}
