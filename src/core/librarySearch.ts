import type { GameView } from '../shared/types';

export function searchRank(
  g: Pick<
    GameView,
    'name' | 'nameOriginal' | 'nameSchinese' | 'nameFamily' | 'appid' | 'customTags' | 'note' | 'tags'
  >,
  q: string,
) {
  if (/^\d+$/.test(q) && Number(q) === g.appid) return 6;
  const names = [g.name, g.nameOriginal, g.nameSchinese, g.nameFamily].map((n) => (n ?? '').toLowerCase());
  if (names.includes(q)) return 5;
  if (names.some((n) => n.startsWith(q))) return 4;
  if (names.some((n) => n.includes(q))) return 3;
  if (q === '黑魂' && names.some((n) => /dark\s*souls/.test(n))) return 2;
  if (
    /^[一-鿿]{2,8}$/.test(q) &&
    names.some((n) => {
      let i = 0;
      for (const c of n) if (c === q[i] && ++i === q.length) return true;
      return false;
    })
  )
    return 2;
  return [g.customTags, g.note, ...g.tags.map((t) => t.name)].some((t) => t.toLowerCase().includes(q))
    ? 1
    : 0;
}
