import { describe, it, expect } from 'vitest';
import { applyProgress, diskPlan, spending, GiB, type Receipt } from '../src/lab/organizer';
import { sessionPool } from '../src/lab/discovery';
import { shareSelected, partyReport } from '../src/lab/party';
import { catalog, sessions, day, seats, squad } from './lab/catalog';
import { receipts, needs } from './lab/organizerDemo';
import { makeGame } from './helpers';

const games = catalog();
describe('offline backlog', () => {
  it('shares completion and time decisions across draws without copying notes or mutating the source', () => {
    const plans = sessions();
    const note = '暂时搁置';
    const before = applyProgress(games, plans);
    const changed = applyProgress(games, new Map([[901, { stage: 'finished', minutes: 45, note }]]));
    expect(changed[0].completed).toBe(true);
    expect(games[0].completed).toBe(false);
    expect(before).toEqual(games);
    expect(JSON.stringify(shareSelected(changed, [901], day))).not.toContain(note);
    expect(JSON.stringify(changed)).not.toContain(note);
    expect(
      partyReport(changed, squad().slice(0, 2), seats, day)
        .rows.find((g) => g.appid === 901)
        ?.match.every((m) => !m.canTry),
    ).toBe(true);
    expect(sessionPool(changed, plans, null).games).toHaveLength(21);
    plans.set(901, { minutes: 60, stage: 'playing' });
    expect(sessionPool(games, plans, 30).games.some((g) => g.appid === 901)).toBe(false);
    expect(() => applyProgress(games, new Map([[901, { minutes: 1441 }]]))).toThrow();
    expect(() => applyProgress(games, new Map([[901, { note: 'a'.repeat(81) }]]))).toThrow();
  });
  it('calculates selection-wide space after reserve and shows missing/partial sizes', () => {
    const enough = diskPlan([...games, ...games], needs, 16 * GiB, 4 * GiB, [903, 903, 906]);
    expect(enough).toMatchObject({
      required: 11.5 * GiB,
      available: 12 * GiB,
      status: 'fits',
      installed: 16,
      hidden: 2,
    });
    expect(enough.occupied).toBe(games.reduce((n, g) => n + (g.sizeOnDisk ?? 0), 0));
    expect(diskPlan(games, needs, 8 * GiB, 4 * GiB, [903]).status).toBe('fits');
    expect(diskPlan(games, needs, 8 * GiB, 4 * GiB, [903, 909])).toMatchObject({
      status: 'unknown',
      missing: 1,
    });
    expect(diskPlan(games, needs, 2 * GiB, 4 * GiB, [903, 909])).toMatchObject({
      status: 'short',
      gap: 6 * GiB,
    });
    expect(
      diskPlan(
        [makeGame({ appid: 903, installed: true, fullyInstalled: false, sizeOnDisk: 125 })],
        new Map(),
        0,
        0,
        [903],
      ),
    ).toMatchObject({ status: 'unknown', occupied: 125, rows: [{ partial: true }] });
    expect(() => diskPlan(games, needs, -1, 0, [])).toThrow();
    expect(() => diskPlan(games, needs, 1, 0, [901])).toThrow();
    expect(() => diskPlan(games, needs, 1, 0, [480])).toThrow();
  });
  it('separates self, gifts, refunds and incomplete information per currency with no duplicate recharges', () => {
    const cn = spending(games, [...receipts, ...receipts].reverse(), 'CNY');
    expect(cn).toMatchObject({
      personal: 14600,
      unplayed: 3600,
      count: 1,
      refunded: 2400,
      gifts: 5800,
      bundles: 13800,
      wallet: 20000,
    });
    expect(spending(games, receipts, 'HKD')).toMatchObject({
      personal: 11300,
      unplayed: 2500,
      count: 1,
      refunded: 500,
    });
    const extra: Receipt[] = [
      { id: 21, kind: 'self', appid: 908, currency: 'CNY', minor: 1000 },
      { id: 22, kind: 'self', appid: 901, currency: 'CNY', minor: 1000 },
      { id: 23, kind: 'refund', against: 22, currency: 'CNY', minor: 500 },
    ];
    expect(spending(games, [...receipts, ...extra], 'CNY')).toMatchObject({
      personal: 16100,
      unplayed: 4100,
      count: 1,
    });
    expect(spending(games, [], 'CNY').rows).toEqual([]);
  });
  it('fails closed on conflicting IDs, invalid currencies, excessive and unmatched refunds', () => {
    const refund = { kind: 'refund', against: 1, currency: 'CNY', id: 51, minor: 3601 } as const;
    for (const row of [
      refund,
      { ...refund, minor: -5 },
      { ...refund, against: 20 },
      { ...refund, against: 4 },
      { ...refund, currency: 'HKD' as const },
      { ...receipts[0], minor: 59 },
    ]) {
      expect(() => spending(games, [...receipts, row], 'CNY')).toThrow();
    }
    expect(() =>
      spending(games, [...receipts, { ...refund, minor: 1801 }, { ...refund, minor: 1801, id: 52 }], 'CNY'),
    ).toThrow('累计');
  });
});
