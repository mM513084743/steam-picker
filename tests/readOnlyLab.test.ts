import { it, describe, expect } from 'vitest';
import { ReadOnlySession } from '../src/lab/readOnly';
import { catalog, noon } from './lab/catalog';
import { readerDemo } from './lab/readerDemo';
import { makeGame, ME } from './helpers';
import { emptyGroup } from '../src/core/groups';

function demo(personal = true) {
  const { scope, session } = readerDemo(personal, 32);
  function call(name: string, args: unknown = {}) {
    const r = session.call(scope, name, args);
    expect(r.isError).toBeUndefined();
    return JSON.parse(r.content[0].text);
  }
  return { scope, session, call };
}

describe('read-only lab capability', () => {
  it('denies a different client or profile, discards data on revoke and needs a new grant after switching', () => {
    const { scope, session } = demo();
    const profile = { ...scope, profile: Symbol('synth') };
    const client = { ...scope, client: Symbol('local-demo') };
    for (const other of [client, profile]) {
      expect(session.list(other)).toEqual([]);
      expect(session.call(other, 'inventory_summary', {}).isError).toBe(true);
    }
    session.revoke();
    expect(session.list(scope)).toHaveLength(0);
    expect(session.call(scope, 'game_detail', { appid: 901 }).isError).toBe(true);
    expect(demo().call('inventory_summary').games).toBe(32);
  });
  it('limits projection and personal filters, rejects excess input, and stores no raw request', () => {
    const { scope, session, call } = demo(false);
    expect(call('inventory_summary')).toEqual({ demo: true, games: 32 });
    expect(session.list(scope)).toHaveLength(4);
    for (const args of [
      { profile: 1 },
      { installed: true },
      { fields: ['minutes'] },
      { fields: ['note'] },
      { fields: ['appid', 'appid'] },
      { fields: [] },
      { offset: -1 },
      { limit: 51 },
      { limit: 1.5 },
      { offset: '2' },
      null,
      JSON.parse('{"__proto__":{}}'),
      { tag: ' '.repeat(100) },
    ])
      expect(session.call(scope, 'filter_games', args).isError).toBe(true);
    expect(session.call(scope, 'disk_usage', {}).isError).toBe(true);
    expect(session.call(scope, 'private fixture', {}).isError).toBe(true);
    call('search_games', { query: 'private fixture' });
    expect(JSON.stringify(session.log())).not.toContain('private fixture');
    expect(session.log().at(-2)).toMatchObject({ tool: 'unknown', status: 'denied' });
    for (let i = 0; i < 102; i++) session.call(scope, 'inventory_summary', {});
    expect(session.log()).toHaveLength(100);
  });
  it('considers only catalog names and tags and never serializes private source values', () => {
    const scope = { profile: Symbol(), client: Symbol() };
    const secret = 'private fixture';
    const g = makeGame({
      appid: 9,
      name: secret,
      nameOriginal: 'Public',
      note: secret,
      nameFamily: secret,
      nameSchinese: secret,
      displayAlias: { id: 1, nameZh: secret, source: 'test' },
      customTags: secret,
      libraryPath: ME,
      installDir: secret,
      installed: true,
      fullyInstalled: true,
    });
    const session = new ReadOnlySession(
      { games: [g], groups: [{ ...emptyGroup(), id: 1, name: secret, members: [9] }], now: noon / 1000 },
      scope,
      true,
    );
    const args: Record<string, unknown> = { game_detail: { appid: 9 }, search_games: { query: secret } };
    for (const tool of session.list(scope)) {
      const answer = session.call(scope, tool.name, args[tool.name] ?? {});
      expect(answer.isError).toBeUndefined();
      expect(answer.content[0].text).not.toMatch(/private fixture|7656119/);
      if (tool.name === 'search_games') expect(JSON.parse(answer.content[0].text).total).toBe(0);
      if (tool.name === 'disk_usage')
        expect(JSON.parse(answer.content[0].text)).toMatchObject({ bytes: null, unknown: 1 });
    }
  });
  it('retains all tags for matching and distinguishes installed disk footprints from ready games', () => {
    const scope = { profile: Symbol(), client: Symbol() };
    const game = makeGame({
      appid: 77,
      installed: true,
      fullyInstalled: false,
      sizeOnDisk: 125,
      tags: Array.from({ length: 13 }, (_, i) => ({
        tagid: i + 1,
        rank: i + 1,
        name: 'type-' + (i + 1),
        weight: 1,
      })),
    });
    const session = new ReadOnlySession(
      {
        games: [game],
        now: noon / 1000,
        groups: [
          { ...emptyGroup(), id: 1, mode: 'auto', tags: [13] },
          { ...emptyGroup(), id: 2, mode: 'auto', tags: [1], exclude: [13] },
        ],
      },
      scope,
      true,
    );
    const call = (name: string, args: unknown = {}) => {
      const answer = session.call(scope, name, args);
      expect(answer.isError).toBeUndefined();
      return JSON.parse(answer.content[0].text);
    };
    const row = call('game_detail', {
      appid: 77,
      fields: ['tags', 'installed', 'fullyInstalled', 'sizeBytes'],
    }).game;
    expect(row).toMatchObject({ installed: true, fullyInstalled: false, sizeBytes: 125 });
    expect(row.tags).toHaveLength(12);
    expect(call('filter_games', { tag: 'type-13', installed: true, fullyInstalled: false }).total).toBe(1);
    expect(call('filter_games', { fullyInstalled: true }).total).toBe(0);
    expect(call('list_groups').rows).toEqual([
      { id: 1, count: 1 },
      { id: 2, count: 0 },
    ]);
    expect(call('simulate_draw', { group: 2 }).rows).toEqual([]);
    expect(call('disk_usage')).toMatchObject({ installed: 1, bytes: 125, unknown: 0 });
    const basic = new ReadOnlySession({ games: [game], groups: [], now: noon / 1000 }, scope, false);
    expect(basic.call(scope, 'filter_games', { fullyInstalled: true }).isError).toBe(true);
  });
  it('uses game ids in group filters and query rank, keeps unknown time separate and respects page size', () => {
    const { call, scope, session } = demo();
    expect(call('search_games', { query: '纸上花园' }).rows[0].appid).toBe(901);
    expect(call('filter_games', { tag: '建造', fields: ['appid'], limit: 1 })).toMatchObject({
      next: 1,
      rows: [{ appid: 901 }],
    });
    expect(call('filter_games', { offset: 99 })).toMatchObject({ next: null, rows: [] });
    const selected = call('filter_games', { fields: ['minutes'], limit: 50, unplayed: false });
    expect(selected.rows.every((g: { minutes: number }) => g.minutes > 0)).toBe(true);
    expect(session.call(scope, 'filter_games', { group: 99 }).isError).toBe(true);
    expect(session.call(scope, 'game_detail', {}).isError).toBe(true);
    const projected = call('library_insights', { fields: ['appid'] });
    expect(projected.rows.length).toBeGreaterThan(0);
    expect(Object.keys(projected.rows[0])).toEqual(['appid']);
  });
  it('keeps the source library intact, draws deterministically without repetition and supports short pools', () => {
    const scope = { profile: Symbol(), client: Symbol() };
    const games = catalog();
    const old = structuredClone(games);
    const r = new ReadOnlySession({ games, groups: [], now: noon / 1000 }, scope, true);
    const run = () =>
      JSON.parse(r.call(scope, 'simulate_draw', { count: 10, seed: 99, tag: '建造' }).content[0].text);
    const batch = run();
    expect(batch).toEqual(run());
    expect(batch.historyWritten).toBe(false);
    expect(batch.rows.length).toBeGreaterThan(0);
    expect(new Set(batch.rows.map((row: { appid: number }) => row.appid)).size).toBe(batch.candidates);
    expect(games).toEqual(old);
  });
});
