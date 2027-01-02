import type { GameView } from '../shared/types';
import { isInBasePool } from './picker';

export function seeded(seed: number) {
  if (!Number.isSafeInteger(seed)) throw Error('无效种子');
  let state = seed >>> 0;
  const next = () => (state = (Math.imul(state, 1664525) + 1013904223) >>> 0) / 2 ** 32;
  return Object.assign(next, { cursor: () => state });
}
export function eligible(library: readonly GameView[]) {
  return [
    ...new Map(
      library
        .filter(
          (g) =>
            Number.isInteger(g.appid) &&
            g.appid > 0 &&
            g.appid <= 0xffffffff &&
            g.appid !== 480 &&
            isInBasePool(g) &&
            !g.completed,
        )
        .map((g) => [g.appid, g]),
    ).values(),
  ];
}
