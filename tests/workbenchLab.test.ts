import { describe, it, expect } from 'vitest';
import { odds, presets } from '../src/lab/odds';
import { forecasts } from './lab/forecasts';
import { readPack, back } from '../src/lab/skin';
import { packs, artwork } from './lab/skins';
import { yearbook, periodKey } from './lab/yearbook';
import { day, catalog } from './lab/catalog';
import { platform } from './lab/catalog';
import { downloads } from './lab/downloads';
import { fromBufferPromise } from 'yauzl';
import { buffer } from 'node:stream/consumers';
import { sha } from '../src/lab/saves/archive';

describe('offline workbench', () => {
  it('validates six cohesive built-in packs and keeps the special UR back confined to two', () => {
    const list = packs();
    expect(list).toHaveLength(6);
    const images = artwork();
    expect(images.compass).not.toEqual(images.emperor);
    for (const p of list) {
      const special = ['forest', 'prism'].includes(p.skin);
      expect(back(p, 'UR')).toBe(special ? 'emperor' : 'builtin');
      for (const grade of ['N', 'R', 'SR', 'SSR'] as const)
        expect(back(p, grade)).toBe(special ? 'compass' : 'builtin');
    }
    const forest = list[0];
    for (const patch of [
      { frame: 'prism' },
      { rare: 'unknown' },
      { script: 'x' },
      { version: 0 },
      { backs: 'file:///bad' },
      { tokens: { ...forest.tokens, bg: 'url(bad)' } },
      { tokens: { ...forest.tokens, text: forest.tokens.panel } },
      { tokens: { ...forest.tokens, accent: forest.tokens.onAccent } },
    ])
      expect(() => readPack(JSON.stringify({ ...forest, ...patch }))).toThrow();
    expect(() =>
      readPack(JSON.stringify({ ...forest, tokens: { ...forest.tokens, link: '#919191' } })),
    ).toThrow('对比');
    expect(() => readPack(' '.repeat(4097))).toThrow();
  });
  it('compares identical natural rolls and keeps count continuity on bounded draws', () => {
    const [baseline, short, long] = presets.map((p) => odds(p.rules, 100000, 120));
    expect(baseline.extra).toBe(0);
    expect(short.totals.UR - short.extra).toBe(baseline.totals.UR);
    expect(long.totals.UR - long.extra).toBe(baseline.totals.UR);
    expect(long.longest).toBeLessThan(180);
    expect(short.longest).toBeLessThan(90);
    const forced = odds(presets[1].rules, 1, 1, {}, { belowSr: 9, belowUr: 89 });
    expect(forced.last).toEqual([{ grade: 'UR', promoted: true }]);
    expect(forced.state).toEqual({ belowSr: 0, belowUr: 0 });
  });
  it('continues one stream across clicks and calculates rating effects without rerolling the sample', () => {
    const [base, min, max] = forecasts(10000);
    for (const [i, p] of presets.entries()) {
      const whole = odds(p.rules, 40, 20261230);
      const first = odds(p.rules, 30, 20261230);
      const tail = odds(p.rules, 10, first.seed, {}, first.state);
      expect(tail.last).toEqual(whole.last);
      expect(tail.state).toEqual(whole.state);
      expect(tail.seed).toBe(whole.seed);
      expect(min[i].totals.UR).toBeLessThanOrEqual(base[i].totals.UR);
      expect(max[i].totals.UR).toBeGreaterThanOrEqual(base[i].totals.UR);
      expect(base[i].totals.UR - base[i].extra).toBe(base[0].totals.UR);
    }
  });
  it('builds consistent daily, weekly, monthly and annual facts with deliberate gaps', async () => {
    const { days, reports, actions } = await yearbook();
    const annual = reports[periodKey(day, 'year')];
    expect(days.at(-1)?.day).toEqual(day);
    expect(annual.totals.newCards).toBe(days.reduce((sum, d) => sum + d.cards.length, 0));
    expect(actions.length).toBe(annual.totals.choices);
    expect(annual.observations.days).toBeLessThan(days.length);
    expect(annual.observations.starts).toHaveLength(catalog().filter((g) => g.playtimeMinutes).length);
    expect(annual.grades.unknown).toBeGreaterThan(0);
    expect(reports[periodKey('2026-01-01', 'week')].observations).toMatchObject({
      days: 3,
      first: '2026-01-01',
      last: '2026-01-03',
    });
    for (const unit of ['week', 'month'] as const) {
      const periods = Object.values(reports).filter((r) => r.period.unit === unit);
      expect(periods.reduce((sum, r) => sum + r.observations.days, 0)).toBe(annual.observations.days);
      expect(periods.reduce((sum, r) => sum + r.totals.newCards, 0)).toEqual(annual.totals.newCards);
      expect(periods.reduce((sum, r) => sum + r.totals.launchRequests, 0)).toEqual(
        annual.totals.launchRequests,
      );
    }
  });
  it('uses consistent app names, support and save statuses for the same items', async () => {
    const sample = platform();
    const { vault, bundles } = await downloads();
    expect(Object.keys(bundles)).toHaveLength(15);
    for (const [key, url] of Object.entries(bundles)) {
      const archive = await fromBufferPromise(Buffer.from(url.split(',')[1], 'base64'));
      const files = new Map<string, Buffer>();
      try {
        for await (const entry of archive.eachEntry()) {
          files.set(entry.fileName, await buffer(await archive.openReadStreamPromise(entry)));
        }
      } finally {
        archive.close();
      }
      const index = JSON.parse(files.get('manifest.json')!.toString());
      expect(index.demo).toBe(true);
      expect(index.archives.map((r: { appid: number }) => r.appid).join('-')).toBe(key);
      expect(files.size).toBe(index.archives.length + 1);
      for (const file of index.archives) expect(sha(files.get(file.file)!)).toBe(file.sha256);
    }
    for (const row of vault.rows)
      expect(sample.find((g) => g.appid === row.appid)).toMatchObject({ cloud: row.cloud, name: row.name });
  });
});
