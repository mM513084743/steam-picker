import { it, expect, describe } from 'vitest';
import {
  communityIndex,
  platformLinks,
  reconcileCloud,
  supportRow,
  TrialQueue,
  verifiedSupport,
} from '../src/lab/compatibility';
import { platform } from './lab/catalog';

describe('platform facts and community evidence', () => {
  it('keeps independent platform fields even when store, manifest or local switch differ', () => {
    expect(reconcileCloud('unknown', 'unknown')).toBe('unknown');
    expect(reconcileCloud('no', 'unknown')).toBe('no');
    expect(reconcileCloud('unknown', 'yes')).toBe('yes');
    expect(reconcileCloud('no', 'yes')).toBe('unknown');
    const sample = platform();
    expect(sample[1]).toMatchObject({ cloud: 'yes', local: 'off', linux: 'unknown', deck: 'unsupported' });
    expect(sample[6]).toMatchObject({ cloud: 'unknown', conflict: true });
    expect(supportRow(sample[0]).reports).toBeNull();
    expect(platformLinks(901)).toEqual({
      proton: 'https://www.protondb.com/app/901',
      steamdb: 'https://steamdb.info/app/901/',
    });
    for (const id of [0, 480, 1.5, -1, 2 ** 32]) expect(() => platformLinks(id)).toThrow();
  });
  it('applies personal evidence only to missing data, never an explicit conflict', () => {
    const [gap, positive, negative, , , , conflict] = platform();
    expect(verifiedSupport(gap, 'no')).toEqual({ editable: true, manual: true, cloud: 'no' });
    expect(verifiedSupport(gap, 'unknown').cloud).toBe('unknown');
    expect(verifiedSupport(positive, 'no')).toEqual({ editable: false, manual: false, cloud: 'yes' });
    expect(verifiedSupport(negative, 'yes').cloud).toBe('no');
    expect(verifiedSupport(conflict, 'no')).toEqual({ editable: false, manual: false, cloud: 'unknown' });
  });
  it('counts contributions without inventing a compatibility rating or persisting notes', () => {
    const { byId, rejected } = communityIndex([
      { appId: 1, variant: 'native', text: 'test' },
      { appId: 1, variant: 'older' },
      { appId: 1 },
      { appId: 1, variant: 'notListed' },
      { appId: 2, variant: 'ge' },
      null,
      { appId: '1' },
      { appId: 480 },
    ]);
    expect(byId.get(1)).toEqual({ reports: 4, native: 1, unspecified: 2 });
    expect(byId.get(2)?.reports).toBe(1);
    expect(rejected).toBe(3);
  });
  it('requires consent, shares concurrent requests, caches, spaces starts and pauses on 429', async () => {
    let ms = 0;
    const calls: number[] = [];
    const q = new TrialQueue(
      async (id) => {
        calls.push(ms);
        return id === 2 ? { status: 429, retryMs: 120000 } : { status: 200, tier: 'gold' };
      },
      () => ms,
      async (t) => {
        ms += t;
      },
    );
    expect((await q.read(1)).source).toBe('disabled');
    q.allow();
    const a = q.read(1);
    expect(q.read(1)).toBe(a);
    const result = await Promise.all([a, q.read(2), q.read(3)]);
    expect(result.map((r) => r.source)).toEqual(['fresh', 'paused', 'paused']);
    expect(calls).toEqual([0, 1000]);
    ms += 90000;
    expect((await q.read(1)).source).toBe('cache');
    expect((await q.read(3)).source).toBe('paused');
    ms += 30000;
    expect((await q.read(3)).source).toBe('fresh');
    q.revoke();
    expect((await q.read(1)).tier).toBeUndefined();
  });
  it('labels stale data, pauses after 403, and never falls back to a very old cache', async () => {
    let ms = 0,
      calls = 0;
    const q = new TrialQueue(
      async () => {
        calls++;
        if (calls === 1) return { status: 200, tier: 'silver' };
        if (calls === 2) return { status: 403 };
        throw Error('offline');
      },
      () => ms,
      async (t) => {
        ms += t;
      },
    );
    q.allow();
    await q.read(1);
    ms = 86400000;
    expect(await q.read(1)).toEqual({ source: 'stale', tier: 'silver', fetchedMs: 0 });
    ms += 3600000;
    expect((await q.read(2)).source).toBe('paused');
    ms = 30 * 86400000;
    expect(await q.read(1)).toEqual({ source: 'unavailable' });
    expect(calls).toBe(3);
  });
  it('revocation invalidates queued and pending responses even if consent is re-enabled', async () => {
    let calls = 0;
    let finish!: () => void;
    const waiting = new Promise<void>((resolve) => {
      finish = resolve;
    });
    const q = new TrialQueue(
      async () => {
        calls++;
        await waiting;
        return { status: 200, tier: 'platinum' };
      },
      () => 0,
      async () => {},
    );
    q.allow();
    const running = q.read(1),
      other = q.read(2);
    await Promise.resolve();
    q.revoke();
    q.allow();
    finish();
    expect(await Promise.all([running, other])).toEqual([{ source: 'disabled' }, { source: 'disabled' }]);
    expect(calls).toBe(1);
    expect((await q.read(1)).source).toBe('fresh');
  });
});
