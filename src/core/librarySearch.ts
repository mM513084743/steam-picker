import type { GameView } from '../shared/types';

export function searchRank(
  g: Pick<
    GameView,
    'name' | 'nameOriginal' | 'nameSchinese' | 'nameFamily' | 'appid' | 'customTags' | 'note' | 'tags'
  >,
  q: string,
) {
  if (/^\d+$/.test(q) && Number(q) === g.appid) return 6;
  const chinese = /^[一-鿿]{2,8}$/.test(q);
  let rank = 0;
  for (const name of [g.name, g.nameOriginal, g.nameSchinese, g.nameFamily]) {
    const n = (name ?? '').toLowerCase();
    if (n === q) return 5;
    if (n.startsWith(q)) rank = 4;
    else if (rank < 3 && n.includes(q)) rank = 3;
    else if (rank < 2 && chinese) {
      if (q === '黑魂' && /dark\s*souls/.test(n)) rank = 2;
      else if (n.includes(q[0])) {
        let i = 0;
        for (const c of n) if (c === q[i] && ++i === q.length) { rank = 2; break; }
      }
    }
  }
  if (rank) return rank;
  // Chinese queries have no case variants. Avoid folding every tag of every game.
  const matches = (text: string) => (chinese ? text : text.toLowerCase()).includes(q);
  return matches(g.customTags) || matches(g.note) || g.tags.some(t => matches(t.name)) ? 1 : 0;
}
