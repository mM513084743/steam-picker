import type { GameView } from '../shared/types';
import { isGameLike } from './picker';
import { timeBucket } from './libraryOverview';

export type ExplorationActivity = { appid: number; views: number; choices: number; launchRequests: number };
export type ExplorationSlice = { key: string; title: string; games: GameView[] };

function slice(key: string, title: string): ExplorationSlice {
  return { key, title, games: [] };
}

// The denominator is the current group. Activities on removed games must not inflate it.
// A launch is only a request. Only a known, positive playtime belongs to "played".
export function explorationOf(input: GameView[], activity: ExplorationActivity[], scanned: boolean) {
  const ledger = new Map(activity.map(row => [row.appid, row]));
  const seen = new Set<number>();
  const played = slice('played', '玩过');
  const zero = slice('zero', '没玩过');
  const unknown = slice('unknown', '时长未知');
  const drawn = slice('drawn', '抽到过');
  const chosen = slice('chosen', '选定过');
  const launched = slice('launched', '请求启动过');
  const unseen = slice('unseen', '本机还没抽到过');
  const passed = slice('passed', '多次抽到未选定');
  const installed = slice('installed', '已安装没玩过');
  const tags = new Map<number, ExplorationSlice & { played: number; zero: number; unknown: number }>();
  let missingTags = 0;
  for (const game of input) {
    const id = game.appid;
    if (id === 480 || !isGameLike(game) || seen.has(id)) continue;
    seen.add(id);
    const time = timeBucket(game);
    const bucket = time === 'unknown' ? unknown : time === 'zero' ? zero : played;
    bucket.games.push(game);
    if (bucket === zero && game.installed && scanned) installed.games.push(game);
    const row = ledger.get(id);
    (row?.views ? drawn : unseen).games.push(game);
    if (row?.choices) chosen.games.push(game);
    if (row?.launchRequests) launched.games.push(game);
    if (row && row.views >= 2 && !row.choices && !row.launchRequests) passed.games.push(game);
    const ids = new Set<number>();
    for (const tag of game.tags) {
      if (!tag.name.trim() || tag.tagid <= 0 || ids.has(tag.tagid)) continue;
      ids.add(tag.tagid);
      let item = tags.get(tag.tagid);
      if (!item) {
        item = { ...slice('tag-' + tag.tagid, tag.name), played: 0, zero: 0, unknown: 0 };
        tags.set(tag.tagid, item);
      }
      item.games.push(game);
      if (bucket === played) item.played++;
      else if (bucket === zero) item.zero++;
      else item.unknown++;
    }
    if (!ids.size) missingTags++;
  }
  return {
    total: seen.size, played, zero, unknown, drawn, chosen, launched, missingTags,
    opportunities: scanned ? [installed, unseen, passed] : [zero, unseen, passed],
    tags: [...tags.values()].sort((a,b) => b.games.length - a.games.length ||
      b.zero - a.zero || a.key.localeCompare(b.key, 'en')).slice(0, 6),
  };
}
