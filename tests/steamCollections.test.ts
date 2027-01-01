import { it, expect, afterEach, beforeEach } from 'vitest';
import path from 'node:path';
import { groupName, emptyGroup, groupFilter, type CollectionCommand } from '../src/core/groups';
import { AppDatabase } from '../src/main/db';
import { groupCommand } from '../src/main/groups';
import { collectionPath, parseCollections, applyCollections } from '../src/main/steamCollections';
import { makeApp, makeGame, makeSnapshot, ME, OTHER } from './helpers';

const key = 'user-collections.one';
function entry(id = 'one', name = '周末', added = [10, 10, 11, 99], filterSpec?: unknown) {
  return [
    'user-collections.' + id,
    { value: JSON.stringify({ id, name, added, removed: [11], filterSpec }) },
  ];
}
const parse = (...entries: unknown[]) => parseCollections(JSON.stringify(entries));
const rows = parse(entry(), entry('two', '稍后'));
const filters = (union = false) => ({
  nFormatVersion: 2,
  filterGroups: Array.from({ length: 7 }, (_, i) => ({
    rgOptions: i === 4 ? [1, 2] : [],
    bAcceptUnion: union,
  })),
  strSearchText: '',
  setSuggestions: {},
});
const tagged = (appid: number, ids: number[]) =>
  makeGame({ appid, tags: ids.map((tagid) => ({ tagid, name: '', rank: 1, weight: 1 })) });

it('restricts the local file to the profile account', () => {
  expect(collectionPath('steam', '76561197960265729')).toBe(
    path.join('steam', 'userdata', '1', 'config', 'cloudstorage', 'cloud-storage-namespace-1.json'),
  );
  for (const value of ['../', '76561197960265728', '99999999999999999'])
    expect(() => collectionPath('steam', value)).toThrow();
  expect(() => collectionPath(null, ME)).toThrow();
});
it('ignores unrelated data and tombstones, rejects damaged or ambiguous sources', () => {
  expect(parse(entry(), ['other', { value: 'bad' }], [key, { is_deleted: true }])[0].members).toEqual([
    10, 11, 99,
  ]);
  expect(parse([key, { is_deleted: true }])).toEqual([]);
  expect(() => parseCollections('bad')).toThrow();
  expect(() => parse(entry(), entry())).toThrow();
  expect(() => parse(entry(), ['user-collections.bad', { value: '{}' }])).toThrow();
});
it('applies any/all plus explicit adds and removals, and narrows unknown or empty rules to explicit adds', () => {
  const source = (spec: unknown) => parse(entry('one', 'test', [10, 11], spec))[0];
  const matches = groupFilter(source(filters()));
  expect(matches(tagged(12, [1, 2]))).toBe(true);
  expect(matches(tagged(12, [1]))).toBe(false);
  expect(matches(tagged(10, []))).toBe(true);
  expect(matches(tagged(11, [1, 2]))).toBe(false);
  expect(groupFilter(source(filters(true)))(tagged(12, [1]))).toBe(true);
  const empty = filters();
  empty.filterGroups[4].rgOptions = [];
  expect(source(empty).steam.kind).toBe('empty');
  const compound = filters();
  compound.filterGroups[0].rgOptions = [5];
  for (const spec of [
    empty,
    compound,
    { ...filters(), strSearchText: 'a' },
    { ...filters(), nFormatVersion: 3 },
  ]) {
    expect(groupFilter(source(spec))(tagged(12, [1, 2]))).toBe(false);
    expect(groupFilter(source(spec))(tagged(10, []))).toBe(true);
  }
});
let db: AppDatabase;
let id: number;
beforeEach(() => {
  db = new AppDatabase(':memory:');
  id = db.importSnapshot(makeSnapshot(ME, [makeApp({ appid: 10 }), makeApp({ appid: 11 })]), {
    source: 'import',
  }).profileId;
});
afterEach(() => db.close());
const apply = (cmd: CollectionCommand, input = rows) => applyCollections(db, id, cmd, input);
function follow() {
  const revision = apply({ op: 'preview' }).preview!.revision;
  return {
    op: 'import',
    mode: 'follow',
    conflict: 'rename',
    keys: [key],
    revision,
  } as const satisfies CollectionCommand;
}
it('reserves unsupported group names during manual saves, imports and refreshes', () => {
  const config = JSON.stringify({...emptyGroup(),mode:'auto',libraryRules:['future']});
  const result = db.raw().prepare('INSERT INTO library_groups(profile_id,name,config) VALUES(?,?,?)')
    .run(id,'周末',config);
  const group = {...emptyGroup(),name:'周末'};
  expect(() => groupCommand(db,id,{op:'save',group})).toThrow('占用');
  const hidden = Number(result.lastInsertRowid);
  expect(() => groupCommand(db,id,{op:'delete',id:hidden})).toThrow('不支持');
  expect(() => groupCommand(db,id,{op:'save',group:{...group,id:hidden}})).toThrow('不支持');
  expect(apply({...follow(),conflict:'skip'}).skipped).toBe(1);
  expect(apply({...follow(),mode:'copy',conflict:'merge'}).skipped).toBe(1);
  expect(apply(follow()).groups[0].name).toBe('周末（Steam）');
  expect(apply({op:'refresh'}).groups[0].name).toBe('周末（Steam）');
  expect(db.raw().prepare('SELECT config FROM library_groups WHERE id=?').get(hidden)).toEqual({config});
});

it('follows just the selected IDs, survives rename/removal/restoration, and stops after local deletion', () => {
  const [first] = apply(follow()).groups;
  expect(apply(follow()).skipped).toBe(1);
  const renamed = parse(entry('one', '新组名', [12]), entry('two', '其他'));
  const next = apply({ op: 'refresh' }, renamed).groups;
  expect(next).toHaveLength(1);
  expect(next[0]).toMatchObject({ name: '新组名', members: [12], id: first.id });
  expect(apply({ op: 'refresh' }, []).groups[0]).toMatchObject({ steam: { missing: true }, members: [12] });
  expect(apply({ op: 'refresh' }).groups[0].steam?.missing).toBeUndefined();
  groupCommand(db, id, { op: 'delete', id: first.id });
  expect(apply({ op: 'refresh' }).groups).toEqual([]);
});
it('prevents direct changes to linked groups and isolates profiles', () => {
  const [g] = apply(follow()).groups;
  expect(() => groupCommand(db, id, { op: 'save', group: { ...g, steam: undefined } })).toThrow();
  expect(() => groupCommand(db, id, { op: 'assign', appid: 12, ids: [g.id], expected: [] })).toThrow();
  expect(groupCommand(db, id, { op: 'assign', appid: 10, ids: [], expected: [] })[0]).toEqual(g);
  const other = db.importSnapshot(makeSnapshot(OTHER, [makeApp({ appid: 20 })]), {
    source: 'import',
  }).profileId;
  expect(applyCollections(db, other, { op: 'refresh' }, rows).groups).toEqual([]);
});
it('copies only visible library members, supports explicit merge and keeps independent edits', () => {
  const local = { ...emptyGroup(), name: '周末', members: [3] };
  groupCommand(db, id, { op: 'save', group: local });
  expect(apply({ ...follow(), conflict: 'skip' }).skipped).toBe(1);
  expect(apply({ ...follow(), mode: 'copy', conflict: 'merge' }).groups[0].members).toEqual([3, 10]);
  const linked = apply(follow()).groups[1];
  expect(linked.name).toBe('周末（Steam）');
  const copy = apply({ ...follow(), mode: 'copy' }).groups[2];
  expect(copy.members).toEqual([10]);
  expect(copy.steam).toBeUndefined();
  expect(apply({ op: 'refresh' }, []).groups[2]).toEqual(copy);
});
it('rejects stale previews and invalid inputs without side effects', () => {
  const stale = apply(follow(), parse(entry('one', 'changed')));
  expect(stale.preview?.stale).toBe(true);
  expect(stale.preview?.rows[0].name).toBe('changed');
  expect(() => apply({ ...follow(), keys: [key, 'bad'] })).toThrow();
  expect(() => apply({ ...follow(), conflict: 'merge' })).toThrow();
  expect(apply({ op: 'preview' }).groups).toEqual([]);
});

it('swaps linked names in a single refresh without moving membership', () => {
  const before = apply({ ...follow(), keys: rows.map((r) => r.steam.key) }).groups;
  const after = apply(
    { op: 'refresh' },
    parse(entry('one', '稍后', [10]), entry('two', '周末', [12])),
  ).groups;
  expect(after.map((g) => [g.id, g.name, g.members])).toEqual([
    [before[0].id, '稍后', [10]],
    [before[1].id, '周末', [12]],
  ]);
});
it('uses the saved name for long-name skip and merge', () => {
  const input = parse(entry('one', '夜'.repeat(51)));
  const cmd = {
    ...follow(),
    mode: 'copy' as const,
    revision: apply({ op: 'preview' }, input).preview!.revision,
  };
  const first = apply(cmd, input).groups[0];
  expect(apply({ ...cmd, conflict: 'skip' }, input).skipped).toBe(1);
  groupCommand(db, id, { op: 'save', group: { ...first, members: [12] } });
  expect(apply({ ...cmd, conflict: 'merge' }, input).groups).toEqual([{ ...first, members: [12, 10] }]);
});
it('keeps emoji intact at the copy suffix boundary', () => {
  expect(groupName('a'.repeat(43) + '🎲abc', '（副本）')).toBe('a'.repeat(43) + '（副本）');
  expect(groupName('a'.repeat(42) + '🎲abc', '（副本）')).toBe('a'.repeat(42) + '🎲（副本）');
});
