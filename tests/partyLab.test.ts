import { describe, it, expect } from 'vitest';
import { partyReport, parseShare, shareSelected, type Companion, type Seats } from '../src/lab/party';
import { makeGame, familyGame } from './helpers';
import { catalog, day, seats, squad } from './lab/catalog';

const games = catalog();
const parse = (games: unknown, date = day) =>
  parseShare(JSON.stringify({ format: 'pickdeck-party-1', date, games }));
const team = squad().slice(0, 2);
const getRow = (id: number, friends = team) =>
  partyReport(games, friends, seats, day).rows.find((r) => r.appid === id)!;
describe('opt-in party lists', () => {
  it('exports only explicit games and fields without identifying metadata', () => {
    const game = makeGame({
      appid: 1,
      note: 'sensitive',
      installDir: 'hidden',
      name: 'nickname',
      playtimeMinutes: 22,
    });
    expect(shareSelected([game], [1], day)).toEqual({
      format: 'pickdeck-party-1',
      date: day,
      games: [{ appid: 1 }],
    });
    expect(shareSelected([game], [1], day, { installed: true, minutes: true }).games).toEqual([
      { appid: 1, installed: false, minutes: 22 },
    ]);
    expect(
      shareSelected([{ ...game, playtimeSource: 'unknown' }], [1], day, { minutes: true }).games,
    ).toEqual([{ appid: 1 }]);
    for (const g of [familyGame({ appid: 1 }), { ...game, storeType: 'dlc' }, { ...game, appid: 480 }])
      expect(() => shareSelected([g], [g.appid], day)).toThrow();
    expect(() => shareSelected([game], [1, 1], day)).toThrow();
  });
  it('rejects impossible days and counts, duplicates, unexpected personal fields and malformed input', () => {
    for (const rows of [
      [null],
      [{ appid: 123, steamid: 'id' }],
      [{ appid: 0 }],
      [{ appid: 480 }],
      [{ appid: 1 }, { appid: 1 }],
      [{ appid: 2, minutes: -1 }],
      [{ appid: 2, minutes: 12, recent: 13 }],
      [{ appid: 2, installed: 1 }],
      [{ appid: 2, recent: 20161 }],
      Array(50001).fill({ appid: 1 }),
    ])
      expect(() => parse(rows)).toThrow();
    expect(() => parse([], '2026-02-29')).toThrow();
    expect(() => parseShare('{')).toThrow();
    expect(() => parseShare('春'.repeat(1500000))).toThrow('4 MB');
    expect(() => parseShare(JSON.stringify({ ...parse([]), account: 'name' }))).toThrow();
    expect(parse([{ appid: 1, minutes: 0, recent: 0 }]).games[0].minutes).toBe(0);
  });
  it('separates positive listings, recent activity and fresh discoveries', () => {
    expect(getRow(901)).toMatchObject({
      all: true,
      installedTogether: true,
      hiddenGem: true,
      players: 2,
      minutes: 500,
      recent: 180,
    });
    expect(getRow(903)).toMatchObject({ fresh: true, all: true, players: 0 });
    expect(getRow(904)).toMatchObject({ oneShort: true, missing: ['南风'], all: false });
    expect(getRow(908)).toMatchObject({ oneShort: true, missing: ['我'], shared: true, hiddenGem: false });
    const r = partyReport(games, team, seats, day);
    expect(r.active[0].players).toBe(2);
    expect(r.recent[0].appid).toBe(901);
    expect(r.lifetime[0].appid).toBe(904);
    expect(r.popular[0].listed).toBe(2);
  });
  it('keeps completed and excluded games in visibility counts but out of automatic suggestions', () => {
    for (const changes of [{ completed: true }, { blacklisted: true }, { playable: false }]) {
      const library = games.map((g) => (g.appid === 901 ? { ...g, ...changes } : g));
      const row = partyReport(library, team, seats, day).rows.find((g) => g.appid === 901)!;
      expect(row).toMatchObject({ all: true, listed: 2, hiddenGem: false });
      expect(row.match.length).toBeGreaterThan(0);
      expect(row.match.every((m) => !m.canTry)).toBe(true);
    }
  });
  it('counts recent play only for lists covering the requested period', () => {
    for (const date of ['2001-01-01', '2027-01-01']) {
      const other: Companion = {
        label: '异期',
        status: 'visible',
        list: parse([{ appid: 901, recent: 20000, minutes: 24000 }], date),
      };
      const report = partyReport(games, [team[0], other], seats, day);
      const row = report.rows.find((g) => g.appid === 901)!;
      expect(report.otherPeriods).toEqual(['异期']);
      expect(row).toMatchObject({
        listed: 2,
        players: 1,
        recent: 100,
        minutes: 24300,
        recentSamples: 1,
        hiddenGem: false,
      });
      expect(partyReport(games, [other], seats, day).recent).toHaveLength(0);
    }
  });
  it('never treats hidden or omitted fields as a zero, nor an invisible member as a match', () => {
    const hidden: Companion = { label: 'D', status: 'private' };
    const list: Companion = { label: 'E', status: 'visible', list: parse([{ appid: 901 }]) };
    expect(getRow(901, [hidden, ...team])).toMatchObject({ all: false, oneShort: false });
    expect(getRow(901, [list])).toMatchObject({
      all: true,
      installedTogether: false,
      players: null,
      recent: null,
      minutes: null,
      fresh: false,
    });
    expect(partyReport(games, [list], seats, day).active).toHaveLength(0);
    expect(partyReport(games, [{ label: 'M', status: 'failed' }], seats, day).popular).toHaveLength(0);
    expect(() => partyReport(games, [list, list], seats, day)).toThrow();
    expect(() => partyReport(games, [], seats, day)).toThrow();
  });
  it('checks seats and host-only play before suggesting multiplayer options', () => {
    expect(getRow(904).match).toEqual([
      { mode: 'coop', capacity: 4, host: false, canTry: false },
      { mode: 'local', capacity: 4, host: true, canTry: true },
    ]);
    expect(getRow(903).match[0]).toMatchObject({ capacity: null, canTry: true });
    expect(getRow(912).match).toHaveLength(0);
    expect(getRow(908).match[0].canTry).toBe(false);
    expect(getRow(906, squad().slice(0, 3)).match).toHaveLength(0);
    const friendOnly = partyReport([], [team[0]], new Map<number, Seats>([[901, { remote: 2 }]]), day);
    expect(friendOnly.rows[0].match[0].canTry).toBe(false);
  });
  it('handles ten thousand listings in one pass per teammate with a strict total budget', () => {
    const list = parse(Array.from({ length: 10000 }, (_, i) => ({ appid: 10000 + i })));
    const many = Array.from({ length: 11 }, (_, i): Companion => ({
      label: String(i),
      status: 'visible',
      list,
    }));
    expect(partyReport([], many.slice(0, 3), new Map(), day).rows).toHaveLength(10000);
    expect(() => partyReport([], many, new Map(), day)).toThrow('合计');
  });
});
