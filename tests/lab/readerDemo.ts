import { emptyGroup } from '../../src/core/groups';
import { ReadOnlySession, type Scope } from '../../src/lab/readOnly';
import { catalog, noon } from './catalog';

export function readerDemo(personal: boolean, n = 1024) {
  const scope: Scope = { client: Symbol('local-demo'), profile: Symbol('synth') };
  const games = catalog(n);
  const groups = [
    {
      ...emptyGroup(),
      name: '花园',
      id: 1,
      members: games.filter((g) => g.appid % 5 === 0).map((g) => g.appid),
    },
    { ...emptyGroup(), name: '探索', mode: 'auto' as const, id: 2, tags: [2] },
  ];
  const session = new ReadOnlySession({ games, groups, now: noon / 1000 }, scope, personal);
  return { scope, session };
}
