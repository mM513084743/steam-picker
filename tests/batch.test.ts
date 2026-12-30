import { describe, it, expect } from 'vitest';
import { emptyGroup } from '../src/core/groups';
import { retainBatches, type Batch, drawWeights, day, defaults, normal, rankPool, sample, untilTime, builtins } from '../src/core/batch';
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
    expect(mixed.items[1].reasons.join()).not.toContain('没玩过');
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

describe('情景组合', () => {
  const tagged = (appid: number, ...names: string[]) =>
    makeGame({ appid, tags: names.map((name, i) => ({ tagid: i + 1, rank: i + 1, name, weight: 1 })) });
  it('缺少标签时均衡和探索保留候选，精准排除，个人反馈仍可明确推荐', () => {
    const mixed = [tagged(1, '放松'), tagged(2), tagged(3)];
    for (const strength of ['balanced', 'explore'] as const) {
      const result = rankPool(mixed, { ...p, strength, votes: { relax: { 1: -1 } } }, {}, {}, now);
      expect(result.rejected).toBe(1);
      expect(result.missingTags).toBe(2);
      expect(result.items.map((x) => x.tier)).toEqual([0, 0]);
    }
    const strict = rankPool(mixed, { ...p, strength: 'exact', votes: { relax: { 3: 1 } } }, {}, {}, now);
    expect(strict.items.map((x) => x.id)).toEqual([1, 3]);
    expect(strict.missingTags).toBe(1);
    expect(rankPool(mixed.slice(1), { ...p, strength: 'exact' }, {}, {}, now).items).toHaveLength(0);
  });
  const catalog = [
    tagged(1, '放松', '休闲'),
    tagged(2, '放松'),
    tagged(3, '休闲'),
    tagged(4, '休闲'),
    tagged(5, '休闲', '困难'),
  ];
  const p = { ...defaults(), scene: 'relax' };
  it('个人反馈仅用于当前情景，完全随机忽略反馈', () => {
    const votes = { relax: { 1: -1, 5: 1 } };
    const pool = rankPool(catalog, { ...p, votes }, {}, {}, now).items;
    expect(pool.map((x) => x.id)).toEqual([2, 3, 4, 5]);
    expect(pool.at(-1)?.tier).toBe(2);
    expect(rankPool(catalog, { ...defaults(), votes }, {}, {}, now).items).toHaveLength(5);
    expect(rankPool(catalog, { ...p, equal: true, votes }, {}, {}, now).items).toHaveLength(5);
  });
  it('按层分配概率，候选数量不会稀释高匹配层', () => {
    const pool = rankPool(catalog, p, {}, {}, now).items;
    expect(pool.map((g) => g.tier)).toEqual([2, 1, 0, 0]);
    expect(drawWeights(pool)).toEqual([60, 30, 5, 5]);
    expect(sample(pool, 5, [], new Set(), () => 0).shown).toEqual([1, 2, 3, 4]);
    expect(rankPool(catalog, { ...p, strength: 'exact' }, {}, {}, now).items).toHaveLength(2);
  });
  it('完全随机忽略分层和多样性', () => {
    const pool = rankPool(catalog, { ...p, equal: true }, {}, {}, now).items;
    expect(drawWeights(pool, [pool[0]])).toEqual([1, 1, 1, 1, 1]);
  });
  it('任一、全部、排除和已删除范围', () => {
    const groups = [[1, 2], [2, 3], [3]].map((members, i) => ({ ...emptyGroup(), id: i + 1, members }));
    const ids = (include: number[], all = false, exclude: number[] = []) =>
      rankPool(games, { ...defaults(), scope: { include, all, exclude } }, {}, {}, now, groups).items.map(
        (x) => x.id,
      );
    expect(ids([1, 2])).toEqual([1, 2, 3]);
    expect(ids([1, 2], true)).toEqual([2]);
    expect(ids([1, 2], false, [3])).toEqual([1, 2]);
    expect(ids([99])).toEqual([]);
  });
  it('已锁定的相似卡降低同批概率', () => {
    const pool = rankPool(
      [tagged(1, 'a', 'b'), tagged(2, 'a', 'b'), tagged(3, 'a')],
      defaults(),
      {},
      {},
      now,
    ).items;
    expect(drawWeights(pool.slice(1), [pool[0]])).toEqual([0.75, 1.5]);
  });
  it('清库存不奖励时长未知的游戏', () => {
    const pool = rankPool(
      [games[0], makeGame({ appid: 8, playtimeSource: 'unknown' })],
      { ...defaults(), goal: 'stock' },
      {},
      {},
      now,
    ).items;
    expect(pool.map((x) => x.weight)).toEqual([3, 1]);
  });
});

it('incremental diversity matches full rescoring after locks, removals and tier exhaustion', () => {
  const pool = list.map((item, i) => ({
    ...item, tier: i % 3, share: [10,30,60][i % 3], signature: [0, i % 5, 10 + i % 3],
  }));
  const previous = pool.slice(0, 8);
  const locked = [previous[2], previous[7]];
  const keep = new Set(locked.map(item => item.id));
  const original = structuredClone(pool);
  for (let n = 0; n < 100; n++) {
    const rolls = Array.from({length: 10}, (_, i) => ((n + i * 31) % 100) / 100);
    let index = 0;
    const actual = sample(pool,10,previous,keep,()=>rolls[index++]);
    const left = pool.filter(item=>!keep.has(item.id));
    const held = [...locked];
    const shown = [];
    for (const roll of rolls.slice(0,8)) {
      const weights = drawWeights(left,held);
      let cursor = roll * weights.reduce((a,b)=>a+b,0);
      const [card] = left.splice(weights.findIndex(w=>(cursor-=w)<0),1);
      shown.push(card.id);
      held.push(card);
    }
    expect(actual.shown).toEqual(shown);
    expect(actual.items[2]).toBe(locked[0]);
    expect(actual.items[7]).toBe(locked[1]);
  }
  expect(pool).toEqual(original);
});

it.each([199, 200, 201])('I4 · 第 %i 批恢复、补位和撤销后保留批次，近期记录仍为最新 200 批', position => {
  const batches: Batch[] = Array.from({ length: 201 }, (_, n) => ({
    key: String(n + 1), at: now - n, count: 20, items: list.slice(0, 3), locks: [list[1].id],
    options: defaults(), scene: builtins[0],
  }));
  const source = batches[position - 1];
  const loaded = retainBatches(batches.slice(0, 200), [source]);
  const next = { ...source, key: 'replacement', items: list.slice(1, 4) };
  const after = retainBatches([next, ...loaded], [source]);
  const undone = retainBatches(after, [source]);
  expect(undone.slice(0, 200)).toEqual([next, ...batches.slice(0, 199)]);
  expect(undone.filter(h => h.key === source.key)).toEqual([source]);
  expect(undone.length).toBe(position === 199 ? 200 : 201);
  expect(retainBatches(undone, [])).toHaveLength(200);
});
