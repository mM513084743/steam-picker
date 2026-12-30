import { pinyin } from 'pinyin-pro';
import type { GameView } from '../../shared/types';

// Only reachable from the minimal library. Keys die with the corresponding local game objects.
const tokens = new WeakMap<GameView, string[]>();

export function pinyinMatch(game: GameView, needle: string) {
  let names = tokens.get(game);
  if (!names) {
    names = [];
    for (const title of new Set([game.name, game.nameOriginal, game.nameSchinese, game.nameFamily])) {
      if (!title || !/\p{Script=Han}/u.test(title)) continue;
      const parts = pinyin(title.toLowerCase(), { type: 'array', toneType: 'none', nonZh: 'consecutive' })
        .map(part => part.replace(/[^a-z0-9]/g, '')).filter(Boolean);
      names.push(parts.join(''), parts.map(s => s[0]).join(''));
    }
    tokens.set(game, names);
  }
  return names.some(s => s.includes(needle));
}
