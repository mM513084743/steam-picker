import { describe, expect, it, vi } from 'vitest';
import { builtins, defaults, rankPool, type Batch, type Item, type PickState } from '../src/core/batch';
import {
  advanceRound, applyBatch, drawRules, planDraw, rankDrawDraft, restorePreferences, roundPool, sampleWithLocks, visibleBatch,
} from '../src/core/pickerRound';
import { makeGame } from './helpers';

const games = [1, 2, 3].map(appid => makeGame({ appid, name: '游戏 ' + appid, installed: true }));
const item = (id: number, weight = 1): Item => ({
  id, weight, name: String(id), reasons: [], parts: [], rarity: 'SSR',
});

describe('带锁卡保存偏好并抽卡', () => {
  const library = [1, 2, 3, 4, 5, 6, 7].map(appid => makeGame({ appid, installed: true }));
  const now = 1_700_000_000;
  const recent = { 1: { view: now }, 2: { view: now }, 3: { view: now } };
  const store = { personal: {}, recent };
  const original = {
    ...defaults(), equal: true, cooling: 'exclude' as const, trigger: 'view' as const, votes: { any: { 1: -1 } },
  };
  const cards = [item(1), item(2), item(3)];

  it('切回智能加权后剔除原来已排除的锁卡，补齐空位，保留有效锁卡的原位置和稀有度', () => {
    const draft = rankDrawDraft(library, original, { ...original, equal: false }, store, now, [1, 2]);
    expect(draft.locks).toEqual([2]);
    expect(draft.canAdd).toBe(true);
    expect(draft.items.map(i => i.id)).toEqual([2, 4, 5, 6, 7]);
    const next = sampleWithLocks(draft.items, 3, cards, draft.locks, () => 0)!;
    expect(next.items.map(i => i.id)).toEqual([4, 2, 5]);
    expect(next.items[1]).toBe(cards[1]);
    expect(next.shown).toEqual([4, 5]);
    expect(cards.map(i => i.id)).toEqual([1, 2, 3]);
    expect(recent).toEqual({ 1: { view: now }, 2: { view: now }, 3: { view: now } });
  });

  it('快捷组合省略默认目标时沿用本轮，真正更换目标或情景时重开', () => {
    const stored = JSON.parse(JSON.stringify({ ...original, goal: undefined }));
    expect(drawRules(stored)).toBe(drawRules({ ...original, goal: 'any' }));
    expect(drawRules(stored)).not.toBe(drawRules({ ...original, goal: 'new' }));
    expect(drawRules(stored)).not.toBe(drawRules({ ...original, scene: 'story' }));
    const next = rankDrawDraft(library, stored, { ...stored, goal: 'any' }, store, now, [1, 2]);
    expect(next.locks).toEqual([1, 2]);
  });

  it('只改张数、外观或权重时，不因锁卡自身已展示而取消锁定', () => {
    for (const patch of [{ size: 2 }, { lowPerf: true }, { scoreBonus: true }]) {
      const draft = rankDrawDraft(library, original, { ...original, ...patch }, store, now, [1, 2]);
      expect(draft.locks).toEqual([1, 2]);
      expect(sampleWithLocks(draft.items, 2, cards, draft.locks)).toBeNull();
      expect(draft.items.some(i => i.id === 3)).toBe(false);
    }
  });

  it.each(['view', 'choose', 'launch'] as const)('新启用严格冷却时按 %s 事件重新核验锁卡', trigger => {
    const data = { personal: {}, recent: { 1: { [trigger]: now }, 2: { [trigger]: now - 9 * 86400 } } };
    const draft = rankDrawDraft(library, defaults(), { ...original, trigger }, data, now, [1, 2]);
    expect(draft.locks).toEqual([2]);
    expect(draft.blocked).toBe(1);
  });

  it.each([
    ['完全随机', { equal: true }], ['不限制同类', { diverse: false }],
  ] as const)('从%s切回同批优先不同类型，补取标签但不改写原锁卡', (_, prior) => {
    const tagged = (appid: number, ...ids: number[]) => makeGame({
      appid, tags: ids.map((tagid, i) => ({ tagid, name: String(tagid), rank: i + 1, weight: 1 })),
    });
    const library = [tagged(1, 11, 12), tagged(2, 11, 12), tagged(3, 11)];
    const byId = new Map(library.map(g => [g.appid, g]));
    const initial = { ...defaults(), ...prior };
    const previous = rankPool(library, initial, {}, {}, now).items;
    previous[0].rarity = 'SSR';
    const draft = rankDrawDraft(library, initial, defaults(), { personal: {}, recent: {} }, now, [1]);
    const roll = () => 0.4;
    // 0.4 selects item 2 at equal weights, item 3 after the two-tag penalty.
    for (const pool of [draft.items, draft.items.slice(1)]) {
      const next = sampleWithLocks(pool, 2, previous, [1], roll, byId)!;
      expect(next.shown).toEqual([3]);
      expect(next.items[0]).toBe(previous[0]);
      expect(next.items[0].rarity).toBe('SSR');
      expect(previous[0].signature).toBeUndefined();
    }
    expect(sampleWithLocks(previous, 2, previous, [1], roll, byId)?.shown).toEqual([2]);
  });

  it('改为精准匹配时只保留符合条件的锁卡，只有锁卡时不能再抽', () => {
    const draft = rankDrawDraft(games, defaults(), {
      ...defaults(), strength: 'exact', scene: 'relax', votes: { relax: { 2: 1 } },
    }, store, now, [1, 2]);
    expect(draft.locks).toEqual([2]);
    expect(draft.canAdd).toBe(false);
    expect(draft.items.map(i => i.id)).toEqual([2]);
  });
});

describe('一批抽卡的计算与提交', () => {
  const prefs = defaults();
  const state: PickState = { prefs, history: [], recent: { 1: { view: 10 }, 2: { choose: 20 } }, personal: {} };
  const library = [1, 2, 3, 4, 5].map(appid => makeGame({ appid, installed: true }));
  const byId = new Map(library.map(g => [g.appid, g]));
  const cards = [item(1), item(2), item(3)];
  const pool = library.map(g => item(g.appid));
  const round = {
    candidates: library, byId, prefs, store: state, now: 1000, cards, locks: [1],
    ...roundPool(pool, [1, 2, 3], [1]),
  };

  it('日课只记录抽卡时的本地日期，不改变抽样、锁卡、等级或还原后的偏好', () => {
    const now = vi.spyOn(Date, 'now').mockReturnValue(new Date(2028, 1, 29, 23, 59).getTime());
    try {
      const random = vi.fn(() => 0.9);
      const daily = planDraw(round, { value: prefs, almanac: true }, random);
      const normal = planDraw(round, { value: prefs }, () => 0.9);
      if (daily.kind !== 'batch' || normal.kind !== 'batch') throw Error('expected both draws to succeed');
      expect(daily.batch.almanacDay).toBe('2028-02-29');
      expect(normal.batch).not.toHaveProperty('almanacDay');
      expect(daily).toEqual({ ...normal, batch: { ...normal.batch, key: daily.batch.key, almanacDay: '2028-02-29' } });
      expect(random).toHaveBeenCalledTimes(4);
      expect(restorePreferences(prefs, daily.batch)).toEqual(restorePreferences(prefs, normal.batch));
      now.mockReturnValue(new Date(2028, 2, 1, 0, 1).getTime());
      expect(planDraw(round, { value: prefs, swap: 2, almanac: true }, () => 0)).toMatchObject({
        kind: 'batch', batch: { almanacDay: '2028-03-01' },
      });
      expect(daily.batch.almanacDay).toBe('2028-02-29');
    } finally { now.mockRestore(); }
  });

  it('切到其他场景或单个分组后，不沿用上一张日课的标记', () => {
    for (const value of [
      { ...prefs, scene: 'story' },
      { ...prefs, scope: { include: [1], exclude: [], all: false } },
    ]) {
      const result = planDraw({ ...round, prefs: value }, { value, almanac: true }, () => 0.9);
      if (result.kind !== 'batch') throw Error(result.kind);
      expect(result.batch).not.toHaveProperty('almanacDay');
    }
  });

  it('只补新卡和新等级，回看中抽卡丢弃前进分支，提交时合并最新状态', () => {
    const random = vi.fn(() => 0.9);
    const result = planDraw(round, { value: prefs }, random);
    expect(result.kind).toBe('batch');
    if (result.kind !== 'batch') throw Error(result.kind);
    expect(result.shown).toEqual([5, 4]);
    expect(result.batch.items[0]).toBe(cards[0]);
    expect(result.batch.items.map(i => i.rarity)).toEqual(['SSR', 'N', 'N']);
    expect(random).toHaveBeenCalledTimes(4);
    expect(result.prefs).toBeUndefined();
    const next = advanceRound(result, ['a', 'b'], 0, [1, 2, 3]);
    expect(next).toEqual({ timeline:['a', result.batch.key], seen:[1, 2, 3, 5, 4] });
    const current = { ...state, prefs:{ ...prefs, sound:true } };
    const stored = applyBatch(current, result, next.timeline);
    expect(stored.prefs).toBe(current.prefs);
    expect(stored.history[0]).toBe(result.batch);
    expect(stored.recent).toEqual({ ...state.recent, 5:{view:result.batch.at}, 4:{view:result.batch.at} });
    expect(state.history).toEqual([]);
    expect(state.recent[5]).toBeUndefined();
  });

  it('新条件重开本轮时只记录有效锁卡和新卡，预览、保存与可见结果一致', () => {
    const votes = { any: { 1: -1 } };
    const value = { ...prefs, votes };
    const result = planDraw({ ...round, prefs:{ ...prefs, equal:true, votes }, locks:[1, 2] }, { value }, () => 0);
    if (result.kind !== 'batch') throw Error(result.kind);
    expect(result.prefs).toBe(value);
    expect(result.batch.options).not.toHaveProperty('votes');
    const next = advanceRound(result, ['old'], 0, [1, 2, 3]);
    expect(next).toEqual({ timeline:[result.batch.key], seen:[2, 3, 4] });
    const stored = applyBatch(state, result, next.timeline);
    const visible = visibleBatch(stored.history[0], byId, value, stored.personal, [], 1000);
    expect(visible).toEqual({ cards:result.batch.items, locks:[2] });
    expect(visible.cards[1]).toBe(cards[1]);
    expect(stored.recent[2]).toEqual({ choose:20 });
    expect(visibleBatch(result.batch, byId, value, {}, [2], 1000).locks).toEqual([]);
  });

  it('锁满、候选耗尽与移除最后一张分别处理，不消耗随机数', () => {
    const random = vi.fn(() => 0);
    expect(planDraw(round, { value:{ ...prefs, size:1 } }, random).kind).toBe('locked');
    const end = { ...round, cards:[item(1)], remaining:[], nextPool:[] };
    expect(planDraw(end, { value:prefs }, random).kind).toBe('exhausted');
    expect(planDraw(end, { value:prefs, swap:1, remove:true }, random).kind).toBe('removed-last');
    expect(random).not.toHaveBeenCalled();
  });

  it('替换只占一个位置，候选耗尽时普通换批重启，已锁卡不会再次展示', () => {
    const swap = planDraw(round, { value:prefs, swap:2 }, () => 0);
    if (swap.kind !== 'batch') throw Error(swap.kind);
    expect(swap.shown).toEqual([4]);
    expect(swap.batch.items.map(i => i.id)).toEqual([1, 4, 3]);
    expect(swap.batch.locks).toEqual([1]);
    expect(swap.restart).toBe(false);
    const end = roundPool(pool, [1, 2, 3, 4, 5], [1]);
    expect(end.total).toBe(5);
    const fresh = planDraw({ ...round, ...end }, { value:prefs }, () => 0);
    if (fresh.kind !== 'batch') throw Error(fresh.kind);
    expect(fresh.restart).toBe(true);
    expect(fresh.shown).toEqual([2, 3]);
  });
});

describe('从历史恢复抽卡条件', () => {
  const old = { ...defaults(), pack:'endfield' as const, size:5, sound:true, scene:'relax' };
  const { custom, plans, votes, ...options } = old;
  const scene = builtins.find(scene => scene.id === 'relax')!;
  const batch: Batch = { key:'old', at:1, count:3, items:[item(2)], locks:[2], scene, options };

  it('恢复当时条件，沿用当前主题、声音、反馈和性能设置，不带入新筛选', () => {
    const current = {
      ...defaults(), pack:'forest' as const, minScore:85, scoreBonus:true, lowPerf:true,
      scope:{ include:[7], exclude:[], all:false }, votes:{ any:{ 1:-1 } },
    };
    const restored = restorePreferences(current, batch);
    expect(restored).toMatchObject({ scene:'relax', size:5, pack:'forest', sound:false, lowPerf:true });
    expect(restored.scope).toBeUndefined();
    expect(restored.minScore).toBeUndefined();
    expect(restored.scoreBonus).toBeUndefined();
    expect(restored.votes).toBe(current.votes);
    expect(current.minScore).toBe(85);
  });

  it('旧自定义情景只在被编辑或删除后创建独立副本，不覆盖同名现行规则', () => {
    const original = { ...scene, id:'custom-a', name:'周末', favorite:true };
    const prior = { ...batch, scene:original };
    const unchanged = { ...defaults(), custom:[original] };
    expect(restorePreferences(unchanged, prior).custom).toBe(unchanged.custom);
    for (const custom of [[], [{ ...original, name:'新周末' }]]) {
      const next = restorePreferences({ ...defaults(), custom }, prior);
      expect(next.scene).not.toBe(original.id);
      expect(next.custom.slice(0, -1)).toEqual(custom);
      expect(next.custom.at(-1)).toMatchObject({ id:next.scene, name:'周末（历史）', favorite:false });
      expect(original.favorite).toBe(true);
    }
  });
});
