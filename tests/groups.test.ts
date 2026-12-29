import { it, expect, afterEach, beforeEach } from 'vitest';
import { emptyGroup, groupFilter } from '../src/core/groups';
import { AppDatabase } from '../src/main/db';
import { groupCommand } from '../src/main/groups';
import { parseMetadata } from '../src/main/storeApi';
import { makeApp, makeGame, makeSnapshot, ME, OTHER } from './helpers';

const metadata = parseMetadata({
  basic_info: {
    developers: [{ name: 'LocalThunk' }, { name: 'LocalThunk' }, null],
    publishers: [{ name: 'Playstack' }],
  },
});
const game = makeGame({
  appid: 2379780,
  metadata,
  tags: [
    { tagid: 11, rank: 1, name: '卡牌', weight: 1 },
    { tagid: 12, rank: 2, name: '肉鸽', weight: 1 },
  ],
});
const dynamic = { ...emptyGroup(), mode: 'auto' as const, name: '卡牌肉鸽', tags: [11, 12] };
it('uses stable Steam tag IDs, supports all, any and veto', () => {
  expect(groupFilter(dynamic)(game)).toBe(true);
  expect(groupFilter({ ...dynamic, tags: [11, 13] })(game)).toBe(false);
  expect(groupFilter({ ...dynamic, tags: [11, 13], match: 'any' })(game)).toBe(true);
  expect(groupFilter({ ...dynamic, tags: [11], exclude: [12] })(game)).toBe(false);
  expect(groupFilter(dynamic)(makeGame({ appid: 12 }))).toBe(false);
});
it('combines developer and publisher with tags and ignores missing company data', () => {
  expect(metadata.developers).toEqual(['LocalThunk']);
  const rule = { ...dynamic, developers: ['other', 'localthunk'], publishers: ['PLAYSTACK'] };
  expect(groupFilter(rule)(game)).toBe(true);
  expect(groupFilter({ ...rule, developers: ['Playstack'] })(game)).toBe(false);
  expect(groupFilter({ ...rule, tags: [] })(game)).toBe(true);
  expect(groupFilter(rule)({ ...game, metadata: undefined })).toBe(false);
});
let db: AppDatabase;
let id: number;
beforeEach(() => {
  db = new AppDatabase(':memory:');
  id = db.importSnapshot(makeSnapshot(ME, [makeApp({ appid: game.appid })]), { source: 'import' }).profileId;
});
afterEach(() => db.close());
it('assigns multiple groups, updates rules and keeps membership across inventory refresh', () => {
  const a = groupCommand(db, id, { op: 'save', group: { ...emptyGroup(), name: 'A' } })[0];
  const b = groupCommand(db, id, { op: 'save', group: { ...emptyGroup(), name: 'B' } })[1];
  groupCommand(db, id, { op: 'save', group: dynamic });
  const all = groupCommand(db, id, { op: 'assign', appid: game.appid, ids: [a.id, b.id], expected: [] });
  expect(all.map((g) => groupFilter(g)(game))).toEqual([true, true, true]);
  db.importSnapshot(makeSnapshot(ME, [makeApp({ appid: game.appid })]), { source: 'import' });
  const left = groupCommand(db, id, { op: 'delete', id: b.id });
  expect(left.map((g) => groupFilter(g)(game))).toEqual([true, true]);
  expect(db.getLibrary(id).games).toHaveLength(1);
  expect(
    groupCommand(db, id, { op: 'assign', appid: game.appid, ids: [], expected: [a.id] }).map((g) => groupFilter(g)(game)),
  ).toEqual([false, true]);
});
it('isolates profiles and rejects invalid, duplicate and conflicting rules', () => {
  const other = db.importSnapshot(makeSnapshot(OTHER, [makeApp({ appid: 22 })]), {
    source: 'import',
  }).profileId;
  const [a] = groupCommand(db, id, { op: 'save', group: dynamic });
  expect(groupCommand(db, other, { op: 'list' })).toEqual([]);
  expect(() => groupCommand(db, other, { op: 'delete', id: a.id })).toThrow();
  expect(() => groupCommand(db, other, { op: 'save', group: a })).toThrow();
  expect(() => groupCommand(db, id, { op: 'save', group: dynamic })).toThrow();
  expect(() => groupCommand(db, id, { op: 'save', group: { ...a, exclude: [11] } })).toThrow();
  expect(() => groupCommand(db, id, { op: 'save', group: { ...a, tags: [] } })).toThrow();
  expect(() => groupCommand(db, id, { op: 'assign', appid: 22, ids: [a.id], expected: [] })).toThrow();
  expect(groupCommand(db, id, { op: 'list' })).toEqual([a]);
});

it('I2 · 拒绝按旧归属覆盖新分组，重读后可同时保留甲乙丙', () => {
  const appid = game.appid;
  const [a, b, c] = ['甲', '乙', '丙'].map(name =>
    groupCommand(db, id, { op: 'save', group: { ...emptyGroup(), name } }).at(-1)!.id);
  const assign = (expected: number[], ids: number[]) =>
    groupCommand(db, id, { op: 'assign', appid, ids, expected });
  assign([], [a]);
  assign([a], [a, b]);
  expect(() => assign([a], [a, c])).toThrow('未覆盖');
  expect(groupCommand(db, id, { op: 'list' }).map(g => g.members)).toEqual([[appid], [appid], []]);
  expect(assign([b, a], [a, b, c]).map(g => g.members)).toEqual([[appid], [appid], [appid]]);
  expect(() => assign([a, b], [])).toThrow('未覆盖');
  expect(assign([a, b, c], [b]).map(g => g.members)).toEqual([[], [appid], []]);
});
