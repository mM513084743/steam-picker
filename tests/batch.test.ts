import { describe, it, expect } from 'vitest';
import { day, defaults, normal, rankPool, sample, untilTime, builtins } from '../src/core/batch';
import { makeGame } from './helpers';
const now = 1800000000;
const games = Array.from({ length: 20 }, (_, i) => makeGame({ appid: i + 1, installed: i % 2 === 0 }));
const list = rankPool(games, defaults(), {}, {}, now).items;

describe('多选一', () => {
  it('无放回、按剩余权重抽取', () => {
    const rows = list.slice(0, 3).map((item, i) => ({ ...item, weight: [6, 3, 1][i] }));
    const result = sample(rows, 3, [], new Set(), () => 0.72);
    expect(result.shown).toEqual([2, 1, 3]);
    expect(result.count).toBe(3);
  });
  it('锁定位置不变、去重按实际数量', () => {
    const old = list.slice(0, 3);
    const result = sample(list.slice(3), 3, old, new Set([1, 3]), () => 0);
    expect(result.items.map((x) => x.id)).toEqual([1, 4, 3]);
    expect(result.count).toBe(17);
    expect(result.shown).toEqual([4]);
  });
  it('候选不足及空池不凑数', () => {
    expect(sample(list.slice(0, 2), 5, [], new Set()).items).toHaveLength(2);
    expect(sample([], 3, [], new Set()).items).toEqual([]);
    expect(sample([], 3, list.slice(0, 3), new Set([3])).items).toEqual([list[2]]);
  });
  it('连续抽取直至耗尽', () => {
    const seen = new Set<number>();
    for (let k = 0; k < 7; k++) {
      const r = sample(
        list.filter((x) => !seen.has(x.id)),
        3,
        [],
        new Set(),
      );
      for (const i of r.shown) {
        expect(seen.has(i)).toBe(false);
        seen.add(i);
      }
    }
    expect(seen.size).toBe(20);
  });
});
describe('动态权重', () => {
  it('按可信时长处理未玩和未知', () => {
    const p = defaults();
    p.factors.old = 5;
    const unknown = makeGame({ appid: 42, playtimeSource: 'unknown', playtimeMinutes: 0, rtTimeAcquired: 1 });
    const mixed = rankPool([games[0], unknown], p, {}, {}, now);
    expect(mixed.items.map((x) => x.weight)).toEqual([1.5, 1]);
    expect(mixed.items[1].reasons.join()).not.toContain('未玩');
  });
  it('完全随机忽略权重，不忽略硬性排除', () => {
    const p = defaults();
    p.equal = true;
    p.scene = 'ready';
    const a = rankPool(games, p, { 1: { until: 0, mult: 5 } }, { 1: { choose: now } }, now);
    expect(a.items).toHaveLength(10);
    expect(a.items.every((x) => x.weight === 1)).toBe(true);
    p.cooling = 'exclude';
    expect(rankPool(games, p, {}, { 1: { choose: now } }, now).items).toHaveLength(9);
  });
  it('已安装、来源和时间因素独立生效', () => {
    const p = defaults();
    p.factors.installed = 2;
    p.factors.owned = 3;
    p.factors.recent = 0.5;
    const game = makeGame({ appid: 1, installed: true, lastPlayed: now - 1, playtimeMinutes: 5 });
    expect(rankPool([game], p, {}, {}, now).items[0].weight).toBe(3);
  });
  it('排除优先，最低最高倍率截断', () => {
    const p = defaults();
    p.factors.fresh = 5;
    p.factors.installed = 3;
    expect(rankPool(games, p, { 1: { until: 0, mult: 5 } }, {}, now).items[0].weight).toBe(20);
    p.factors.fresh = 1;
    p.factors.owned = 0.1;
    p.factors.cool = 0.1;
    expect(
      rankPool([games[1]], p, { 2: { until: 0, mult: 0.25 } }, { 2: { choose: now } }, now).items[0].weight,
    ).toBe(0.01);
  });
  it('场景命中标签有上限、可禁止或必需', () => {
    const p = defaults(),
      g = makeGame({
        appid: 1,
        tags: ['放松', '休闲', '模拟'].map((name, tagid) => ({ name, tagid, rank: 1, weight: 1 })),
      });
    p.scene = 'relax';
    expect(rankPool([g], p, {}, {}, now).items[0].weight).toBe(6);
    p.custom = [{ ...builtins[0], id: 'test', require: ['休闲'], forbid: ['模拟'] }];
    p.scene = 'test';
    expect(rankPool([g, ...games], p, {}, {}, now).items).toHaveLength(0);
    p.custom[0].forbid = [];
    expect(rankPool([g, ...games], p, {}, {}, now).items).toHaveLength(1);
  });
  it('冷却默认只根据选择时间计算，支持按展示和启动', () => {
    const p = defaults();
    const recent = { 1: { view: now, choose: now - 8 * day, launch: now - 1 } };
    for (const [trigger, count] of [
      ['choose', 20],
      ['launch', 19],
      ['view', 19],
    ] as const) {
      p.trigger = trigger;
      p.cooling = 'exclude';
      expect(rankPool(games, p, {}, recent, now).items).toHaveLength(count);
    }
    p.cooling = 'reduce';
    expect(rankPool(games, p, {}, recent, now).items[0].weight).toBeCloseTo(0.3);
  });
  it('次日零点到期，恢复长期偏好', () => {
    const until = untilTime(0, now);
    expect(new Date(until * 1000).getHours()).toBe(0);
    const personal = { 1: { ...normal, until, mult: 2 } };
    expect(rankPool(games, defaults(), personal, {}, until - 1).snoozed).toBe(1);
    expect(rankPool(games, defaults(), personal, {}, until).items[0].weight).toBe(3);
  });
  it('5000 款游戏计算与十选一', () => {
    const many = Array.from({ length: 5000 }, (_, i) =>
      makeGame({ appid: i + 1, tags: [{ name: '放松', rank: 1, weight: 1, tagid: 1 }] }),
    );
    const start = performance.now();
    const pool = rankPool(many, { ...defaults(), scene: 'relax' }, {}, {}, now);
    const time = performance.now();
    expect(sample(pool.items, 10, [], new Set()).items).toHaveLength(10);
    console.log('5000 款，候选计算与抽样毫秒', time - start, performance.now() - time);
  });
});
