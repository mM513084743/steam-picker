import { readFileSync } from 'node:fs';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { builtins, defaults, rankPool, type Item } from '../src/core/batch';
import { rollRarity } from '../src/core/cardRarity';
import { emptyGroup } from '../src/core/groups';
import { DrawControls } from '../src/renderer/components/PoolBanner';
import { PoolMotif } from '../src/renderer/components/PoolMotif';
import { PoolConfessions, PoolDirectory, PoolOdds } from '../src/renderer/components/PoolModals';
import {
  activePool, adjacentPool, drawTiers, leadingGames, nextDrawPool, poolArt, poolList, rankDrawDraft, rarityRates, sampleWithLocks, selectPool, type PoolId,
} from '../src/renderer/lib/poolBanner';
import { getSceneCopy, sceneCopies } from '../src/renderer/lib/sceneCopy';
import { makeGame } from './helpers';

const groups = [
  { ...emptyGroup(), id: 4, name: '周末玩', members: [1, 2] },
  { ...emptyGroup(), id: 8, name: '另一组', members: [3] },
];
const games = [1, 2, 3].map(appid => makeGame({ appid, name: '游戏 ' + appid, installed: true }));
const item = (id: number, weight = 1): Item => ({
  id, weight, name: String(id), reasons: [], parts: [], rarity: 'SSR',
});

describe('海报与卡池目录', () => {
  it('所有终稿都对应独立的 SVG、色值与材质，日课保留但尚未上架', () => {
    expect(Object.keys(poolArt)).toHaveLength(15);
    const motifs = new Set<string>();
    for (const copy of sceneCopies) {
      const id = (copy.batchId ?? copy.id) as PoolId;
      const art = poolArt[id];
      for (const token of [art.light, art.ink, art.glow]) expect(token).toMatch(/^#[0-9a-f]{6}$/i);
      expect(['scroll', 'speed', 'brief', 'ticket', 'air']).toContain(art.material);
      const motif = renderToStaticMarkup(createElement(PoolMotif, { id }));
      expect(motif).toContain('<path');
      motifs.add(motif);
    }
    expect(motifs.size).toBe(15);
    expect(poolArt.daily_fortune.seal).toEqual('大吉');
    expect(poolList(groups).some(pool => pool.id === 'daily_fortune')).toBe(false);
    const p = defaults();
    expect(selectPool(p, 'daily_fortune', groups)).toBe(p);
  });

  it('原有的 13 个内置情景可直达，有一个或多个分组时只增加一个私藏池', () => {
    const builtinIds = builtins.map(s => s.id);
    expect(poolList()).toHaveLength(13);
    expect(poolList([]).map(pool => pool.id).sort()).toEqual([...builtinIds].sort());
    for (const pool of poolList()) {
      expect(pool.copy).toBe(getSceneCopy(pool.id));
      expect(activePool(selectPool(defaults(), pool.id), groups)).toBe(pool);
    }
    for (const list of [groups.slice(0, 1), groups]) {
      expect(poolList(list)).toHaveLength(14);
      expect(poolList(list).at(-1)?.copy).toBe(getSceneCopy('custom_collection'));
    }
  });

  it('双向切换可循环，也能从用户自建情景返回首尾两个池', () => {
    for (const list of [poolList(), poolList(groups)]) {
      expect(adjacentPool(list, list[0], -1)).toBe(list.at(-1));
      expect(adjacentPool(list, list.at(-1), 1)).toBe(list[0]);
      expect(adjacentPool(list, undefined, 1)).toBe(list[0]);
      expect(adjacentPool(list, undefined, -1)).toBe(list.at(-1));
      for (const pool of list) expect(adjacentPool(list, adjacentPool(list, pool, 1), -1)).toBe(pool);
    }
  });

  it('私藏使用真实范围，变更分组只影响所选组，切回内置池时清除私藏范围', () => {
    const p = defaults();
    const collect = selectPool(p, 'custom_collection', groups);
    const second = selectPool(collect, 'custom_collection', groups, 8);
    const result = (prefs: typeof p) => rankPool(games, prefs, {}, {}, 100, groups).items.map(x => x.id);
    expect(result(collect)).toEqual([1, 2]);
    expect(result(second)).toEqual([3]);
    expect(second.scope).toEqual({ include: [8], exclude: [], all: false });
    expect(activePool(structuredClone(second), groups)?.id).toBe('custom_collection');
    expect(activePool(second, [])?.id).toBe('any');
    expect(result(selectPool(second, 'any', groups))).toEqual([1, 2, 3]);
    const scopedScene = { ...second, scene: 'stock' };
    expect(activePool(selectPool(scopedScene, 'any', groups), groups)?.id).toBe('any');
    expect(selectPool(p, 'custom_collection', [])).toBe(p);
    expect(p.scope).toBeUndefined();
  });

  it('普通组合筛选和自建情景不会被当成私藏', () => {
    const p = { ...defaults(), scope: { include: [4, 8], exclude: [], all: true } };
    expect(selectPool(p, 'relax', groups).scope).toEqual(p.scope);
    expect(activePool(p, groups)?.id).toBe('any');
    expect(activePool({ ...p, scope: { include: [4], exclude: [8], all: false } }, groups)?.id).toBe('any');
    const custom = { ...builtins[0], id: 'my-plan', name: '自定' };
    expect(activePool({ ...p, scene: custom.id, custom: [custom] }, groups)).toBeUndefined();
  });

  it('按基础权重稳定选出前九，公示使用同一顺序的前四，不改抽样数组', () => {
    const raw = [3, 2, 2, 7, 1, 1, 5, 3, 4, 5, 1, 12, 2].map((w, i) => item(i, w));
    const saved = structuredClone(raw);
    const top = leadingGames(raw);
    expect(top.map(x => x.id)).toEqual([11, 3, 6, 9, 8, 0, 7, 1, 2]);
    expect(raw).toEqual(saved);
    expect(leadingGames([])).toEqual([]);
    const html = renderToStaticMarkup(createElement(PoolOdds, {
      games: top.map(x => makeGame({ appid: x.id, name: '游戏 ' + x.id })), onClose: vi.fn(),
    }));
    expect([...html.matchAll(/title="游戏 (\d+)"/g)].map(m => Number(m[1]))).toEqual([11, 3, 6, 9]);
    expect(html).toContain('本期权重靠前');
  });

  it('公示只展示下一抽的候选，耗尽重开时排除锁卡，完全随机时不暗示权重', () => {
    const items = [item(1, 3), item(2, 2), item(3)];
    const remaining = items.slice(-1);
    expect(nextDrawPool(items, remaining, [1])).toBe(remaining);
    const fresh = nextDrawPool(items, [], [1]);
    expect(fresh.map(x => x.id)).toEqual([2, 3]);
    expect(nextDrawPool(items, [], [1, 2, 3])).toEqual([]);
    expect(nextDrawPool([], [], [])).toEqual([]);
    const html = renderToStaticMarkup(createElement(PoolOdds, {
      games: fresh.map(x => games[x.id - 1]), equal: true, onClose: vi.fn(),
    }));
    expect(html).toContain('候选展示');
    expect(html).not.toContain('权重靠前');
    expect(html).not.toContain('游戏 1');
    expect(html).toContain('游戏 2');
  });
});

describe('直接抽卡与锁卡', () => {
  const cards = Array.from({ length: 10 }, (_, i) => item(i + 1));
  const candidates = Array.from({ length: 20 }, (_, i) => item(i + 11));

  it('四档直接可抽，呈现模式独立，偏好允许 2–10 款', () => {
    expect(drawTiers.map(t => t.size)).toEqual([1, 3, 5, 10]);
    expect(drawTiers[3].detail).toBe('¥0 · 库内抽取');
    for (const mode of ['quick', 'immersive'] as const) {
      const html = renderToStaticMarkup(createElement(DrawControls, { mode, onMode: vi.fn(), onDraw: vi.fn(), disabled: false }));
      expect(html.match(/data-count=/g)).toHaveLength(4);
      expect(html.match(/aria-pressed="true"/g)).toHaveLength(1);
      for (const { label, detail, size } of drawTiers) {
        expect(html).toContain(label);
        expect(html).toContain('×' + size);
        expect(html).toContain(detail);
      }
    }
    for (let size = 1; size <= 10; size++) {
      expect(sampleWithLocks(candidates, size, [], [])?.shown).toHaveLength(size);
    }
  });

  it('锁定达到或超过目标张数时拒绝抽取，不消耗随机数或重置锁卡', () => {
    const random = vi.fn(() => 0);
    for (const { size } of drawTiers) {
      expect(sampleWithLocks(candidates, size, cards, cards.slice(-size).map(c => c.id), random)).toBeNull();
      expect(sampleWithLocks(candidates, size, cards, cards.map(c => c.id), random)).toBeNull();
    }
    expect(random).not.toHaveBeenCalled();
  });

  it('十连缩到三连保住尾部锁卡的原始稀有度和仍有效的卡位，仅补抽一张', () => {
    const next = sampleWithLocks(candidates, 3, cards, [2, 10], () => 0)!;
    expect(next.items[1]).toBe(cards[1]);
    expect(next.items).toContain(cards[9]);
    expect(next.shown).toEqual([11]);
    expect(next.items.map(c => c.id)).toEqual([10, 2, 11]);
    expect(cards[0].id).toBe(1);
  });

  it('十张卡的所有锁定组合在任意档位都保留原卡且只补差额', () => {
    for (let mask = 0; mask < 1 << cards.length; mask++) {
      const locked = cards.filter((_, i) => mask & (1 << i));
      const ids = locked.map(item => item.id);
      for (let n = 1; n <= 10; n++) {
        const result = sampleWithLocks(candidates, n, cards, ids, () => 0);
        if (locked.length >= n) {
          if (result !== null) throw Error('锁卡超过档位仍出卡 ' + mask + '/' + n);
        } else if (!result || result.items.length !== n || result.shown.length !== n - locked.length ||
          new Set(result.items.map(x => x.id)).size !== n || locked.some(item => !result.items.includes(item))) {
          throw Error('锁卡或张数错误 ' + mask + '/' + n);
        }
      }
    }
  });

  it('候选不足及开新一轮也不会重复抽到锁卡', () => {
    const short = sampleWithLocks([item(12)], 5, cards, [7, 10])!;
    expect(short.items.map(c => c.id)).toEqual([7, 10, 12]);
    const fresh = sampleWithLocks(cards, 5, cards, [1, 5], () => 0)!;
    expect(fresh.shown).toEqual([2, 3, 4]);
    expect(fresh.items[4]).toBe(cards[4]);
  });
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

describe('卡池文案与基础概率', () => {
  it('目录、印章、规则、概率和抽卡控件不带其他游戏术语或手动换句入口', () => {
    const onClose = vi.fn();
    const text = [
      JSON.stringify([poolArt, sceneCopies, drawTiers]),
      renderToStaticMarkup(createElement(PoolDirectory, {
        pools: poolList(groups), prefs: defaults(), onPool: vi.fn(), onApply: vi.fn(), onManage: vi.fn(), onClose,
      })),
      renderToStaticMarkup(createElement(PoolOdds, { games, onClose })),
      renderToStaticMarkup(createElement(PoolConfessions, { onHistory: vi.fn(), onClose })),
      ...['PoolBanner.tsx', 'PoolModals.tsx', 'poolBanner.css'].map(file =>
        readFileSync(new URL('../src/renderer/components/' + file, import.meta.url), 'utf8')),
    ].join('\n');
    expect(text).not.toMatch(/合成玉|原石|纠缠之缘|命座|干员|寻访|歪池|换一句/);
    expect(text).toContain('¥0.00 Steam 钱包余额');
    expect(text).not.toContain('均已购');
    expect(text).toContain('趣味规则展示，暂不累计或保存');
    expect(text).toContain('就玩这款');
    expect(text).toContain('忏悔 ×999');
    expect(text).toContain('忏悔 ×1');
  });

  it('规则与概率表用文字和色标同时标识等级', () => {
    const odds = renderToStaticMarkup(createElement(PoolOdds, { games, onClose: vi.fn() }));
    const rules = renderToStaticMarkup(createElement(PoolConfessions, { onHistory: vi.fn(), onClose: vi.fn() }));
    for (const grade of Object.keys(rarityRates)) {
      expect(odds).toContain('data-grade="' + grade + '"');
      expect(odds).toContain('class="pool-grade">' + grade + '<');
    }
    expect(rules.match(/class="pool-grade"/g)).toHaveLength(4);
    expect(rules.match(/class="pool-points"/g)).toHaveLength(12);
  });

  it('在真实 rollRarity 的每个基础区间边界核对公示值，最高相对上浮 10%', () => {
    expect(rarityRates).toEqual({ UR: 1, SSR: 4, SR: 13, R: 32, N: 50 });
    let from = 0;
    const modal = renderToStaticMarkup(createElement(PoolOdds, { games, onClose: vi.fn() }));
    for (const [grade, odds] of Object.entries(rarityRates)) {
      const start = from / 100;
      from += odds;
      expect(rollRarity(undefined, 0, () => start)).toBe(grade);
      expect(rollRarity(undefined, 0, () => from / 100 - 1e-8)).toBe(grade);
      expect(modal).toContain(odds.toFixed(1) + '%');
    }
    expect(from).toBe(100);
    expect(rollRarity(100, 1000, () => .010999)).toBe('UR');
    expect(rollRarity(100, 1000, () => .011001)).toBe('SSR');
    expect(rollRarity(60, 1000, () => .009001)).toBe('SSR');
  });
});
