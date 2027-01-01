import { readFileSync } from 'node:fs';
import { createElement, useState } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { builtins, defaults, rankPool, type Item } from '../src/core/batch';
import { gameAlmanac } from '../src/core/gameAlmanac';
import { nextDrawPool, sampleWithLocks } from '../src/core/pickerRound';
import { rollRarity } from '../src/core/cardRarity';
import { emptyGroup } from '../src/core/groups';
import { DrawControls, PoolBanner } from '../src/renderer/components/PoolBanner';
import { TodaySlip } from '../src/renderer/components/Almanac';
import { PoolMotif, PoolTitle } from '../src/renderer/components/PoolMotif';
import { PoolConfessions, PoolDirectory, PoolOdds } from '../src/renderer/components/PoolModals';
import {
  activePool, adjacentPool, batchSceneName, drawTiers, leadingGames, poolArt, poolDirectory, rarityRates, recommendedPool, savedDrawMode, selectPool, wallColumns, type PoolId,
} from '../src/renderer/lib/poolBanner';
import { createQuoteRotator, getSceneCopy, sceneCopies } from '../src/renderer/lib/sceneCopy';
import { makeGame } from './helpers';

vi.mock('react', async original => {
  const react = await original<typeof import('react')>();
  return { ...react, useState: vi.fn(react.useState) };
});

const groups = [
  { ...emptyGroup(), id: 4, name: '周末玩', members: [1, 2] },
  { ...emptyGroup(), id: 8, name: '另一组', members: [3] },
];
const games = [1, 2, 3].map(appid => makeGame({ appid, name: '游戏 ' + appid, installed: true }));
const item = (id: number, weight = 1): Item => ({
  id, weight, name: String(id), reasons: [], parts: [], rarity: 'SSR',
});

describe('海报与卡池目录', () => {
  it('最近记录和日历按批次标识日课与私藏，旧普通批次保留原名', () => {
    const options = defaults();
    const batch = { key: 'label', at: 1, scene: builtins[0], options, count: 1, items: [], locks: [] };
    expect(batchSceneName(batch)).toBe(batch.scene.name);
    expect(batchSceneName({ ...batch, almanacDay: '2027-01-01' })).toBe('日课宜忌');
    const scope = { include: [1], exclude: [], all: false };
    expect(batchSceneName({ ...batch, options: { ...options, scope } })).toBe('私藏别录');
  });

  it('所有终稿都对应独立的 SVG、色值与材质，首池符印可显示实际值日', () => {
    expect(Object.keys(poolArt)).toHaveLength(15);
    const decorations: Record<PoolId, string[]> = {
      any: ['art-ornament', '归藏'], stock: ['逾期未玩', 'BILL #00H · PAID IN FULL · 立即兑现'],
      relax: ['breeze-svg', '悠然'], story: ['ink-mount', '入戏'], fast: ['slash-svg', '高能'],
      brain: ['art-frame', 'SEC·06', 'SOLVER'], daily_fortune: ['diamond-bg'],
      custom_collection: ['wax-seal', '亲选'], explore: ['compass-svg'], build: ['hazard-bar'],
      round: ['inf-badge', '∞'], rediscover: ['film-strip'], coop: ['CO-OP ×4'],
      ready: ['ready-dot', 'READY'], hard: ['ember-line'],
    };
    const motifs = new Set<string>();
    const labels = new Set<string>();
    for (const copy of sceneCopies) {
      const id = (copy.batchId ?? copy.id) as PoolId;
      const art = poolArt[id];
      for (const token of [art.mood, art.accent, art.ink, art.tag]) expect(token).toMatch(/^#[0-9a-f]{6}$/i);
      expect(['literary', 'kinetic', 'tactical', 'stamp', 'airy']).toContain(art.material);
      const motif = renderToStaticMarkup(createElement(PoolMotif, { id }));
      expect(motif).toMatch(/<(path|rect|circle) /);
      const title = renderToStaticMarkup(createElement(PoolTitle, { id, name: copy.name }));
      expect(title).toContain('>' + copy.name + '</h2>');
      if (id === 'daily_fortune') expect(title).not.toMatch(/talisman|大吉/);
      for (const mark of decorations[id]) expect(title).toContain(mark);
      expect(art.label).toMatch(/^[A-Z &]+$/);
      labels.add(art.label);
      motifs.add(motif);
    }
    expect(motifs.size).toBe(15);
    expect(labels.size).toBe(15);
    expect(renderToStaticMarkup(createElement(PoolTitle, {
      id: 'daily_fortune', name: '日课宜忌', officer: '闭',
    }))).toContain('闭日');
  });

  it('原有的 13 个内置情景可直达，有非空分组时只增加一个私藏池', () => {
    const builtinIds = builtins.map(s => s.id);
    const ids = poolDirectory(games).pools.map(pool => pool.id);
    expect(ids).toHaveLength(14);
    expect(ids.slice(0, 2)).toEqual(['daily_fortune', 'any']);
    expect(ids.slice(1).sort()).toEqual([...builtinIds].sort());
    for (const pool of poolDirectory(games).pools) {
      expect(pool.copy).toBe(getSceneCopy(pool.id));
      expect(activePool(selectPool(defaults(), pool.id), pool.id === 'daily_fortune')).toBe(pool);
    }
    for (const list of [groups.slice(0, 1), groups]) {
      expect(poolDirectory(games, list).pools).toHaveLength(15);
      expect(poolDirectory(games, list).pools.at(-1)?.copy).toBe(getSceneCopy('custom_collection'));
    }
  });

  it('空组、范围外和已移除的成员不占入口，动态规则仍可产生私藏池', () => {
    const empty = { ...emptyGroup(), id: 6 };
    const followed = { ...empty, id: 7, members: [1],
      steam: { key: 'x', kind: 'plain' as const, tags: [], match: 'any' as const, removed: [1], updated: 0 } };
    const auto = { ...empty, id: 9, mode: 'auto' as const, libraryRules: ['installed' as const] };
    const range = games.slice(0, 2);
    const skipped = [empty, groups[1], followed];
    expect(poolDirectory(range, skipped).pools).toHaveLength(14);
    expect(poolDirectory([], [...groups, auto]).collections).toEqual([]);
    const { pools, collections } = poolDirectory(range, [...skipped, auto, groups[0]]);
    expect(pools).toHaveLength(15);
    expect(collections.map(g => g.id)).toEqual([9, 4]);
    const p = defaults();
    expect(selectPool(p, 'custom_collection', collections).scope?.include).toEqual([9]);
    expect(selectPool(p, 'custom_collection', collections, 6)).toBe(p);
    expect(selectPool(p, 'custom_collection', collections, 4).scope?.include).toEqual([4]);
  });

  it('日课与万游仅切海报，共用同一份规则、候选和权重，保留组合范围', () => {
    const p = { ...defaults(), scope: { include: [4, 8], exclude: [], all: false } };
    p.filters.install = 'installed';
    const before = structuredClone(p);
    const daily = selectPool(p, 'daily_fortune');
    expect(daily).toBe(p);
    expect(selectPool(daily, 'any')).toBe(p);
    expect(activePool(p, true)?.id).toBe('daily_fortune');
    expect(activePool(p, false)?.id).toBe('any');
    expect(rankPool(games, daily, {}, {}, 100, groups)).toEqual(rankPool(games, before, {}, {}, 100, groups));
    expect(p).toEqual(before);
    const single = selectPool(p, 'custom_collection', groups);
    expect(activePool(single, true)?.id).toBe('custom_collection');
    expect(selectPool(single, 'daily_fortune')).toEqual({ ...p, scope: undefined });
    expect(selectPool({ ...single, scene: 'story' }, 'daily_fortune')).toEqual({ ...p, scope: undefined });
  });

  it('宜标签映射实际池，闭日仍可抽，完整黄历和普通池公示共用基础概率', () => {
    for (const day of ['2027-01-01', '2027-01-09', '2027-01-10']) {
      const data = gameAlmanac(day);
      const slip = renderToStaticMarkup(createElement(TodaySlip, {
        data, onJump: vi.fn(), busy: false, onOdds: vi.fn(), children: null,
      }));
      for (const item of data.recommended) {
        const target = recommendedPool(item.scene)!;
        expect(slip).toContain(target.copy.name + ' · ' + item.label);
        expect(activePool(selectPool(defaults(), target.id))?.id).toBe(item.scene);
      }
      expect(slip).not.toContain('disabled');
      const odds = (daily: boolean) => renderToStaticMarkup(createElement(PoolOdds, {
        daily, almanac: data, games, onClose: vi.fn(),
      }));
      expect(odds(true)).toContain('闭日也可正常抽卡');
      expect(odds(false)).not.toContain('今日完整黄历');
      expect(odds(true).split('pool-disclosure')[1]).toEqual(odds(false).split('pool-disclosure')[1]);
    }
  });

  it.each([
    [false, '本轮剩余', 15, '智能加权'],
    [true, '新一轮可抽', 18, '完全随机'],
  ] as const)('日课摘要与普通全库共用实际方式和数量 %s %s', (equal, countLabel, count, mode) => {
    const { pools } = poolDirectory(games, groups);
    for (const current of pools.slice(0, 2)) {
      const html = renderToStaticMarkup(createElement(PoolBanner, {
        pools, current, prefs: { ...defaults(), equal }, quotes: createQuoteRotator(),
        games: [], groups, busy: false, count, countLabel, date: '2027-01-01',
        onPool: vi.fn(), onOpen: vi.fn(), onApply: vi.fn(), children: null,
      }));
      expect(html).toContain(mode + ' · ' + countLabel + ' <b>' + count + '</b> 款');
      expect(html.match(/class="bl-count"/g)).toHaveLength(1);
    }
  });

  it('只有首池渲染历签，空候选操作和提示仍在', () => {
    const { pools } = poolDirectory(games, groups);
    for (const current of pools) {
      const html = renderToStaticMarkup(createElement(PoolBanner, {
        pools, current, prefs: selectPool(defaults(), current.id, groups), quotes: createQuoteRotator(),
        games: [], groups, busy: false, count: 0, countLabel: '本轮可抽', date: '2027-01-01',
        onPool: vi.fn(), onOpen: vi.fn(), onApply: vi.fn(), children: null, context: '缺少标签',
      }));
      expect(html.includes('今日历签')).toBe(current.id === 'daily_fortune');
      expect(html.includes('卡池范围')).toBe(current.id !== 'daily_fortune');
      expect(html).toContain('缺少标签');
      expect(html).toContain('调整筛选');
      expect(html).toContain('查看原因');
    }
  });

  it('双向切换可循环，也能从用户自建情景返回首尾两个池', () => {
    for (const list of [poolDirectory(games).pools, poolDirectory(games, groups).pools]) {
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
    expect(activePool(structuredClone(second))?.id).toBe('custom_collection');
    expect(result(selectPool(second, 'any', groups))).toEqual([1, 2, 3]);
    const scopedScene = { ...second, scene: 'stock' };
    expect(activePool(selectPool(scopedScene, 'any', groups))?.id).toBe('any');
    expect(selectPool(p, 'custom_collection', [])).toBe(p);
    expect(p.scope).toBeUndefined();
  });

  it('已存范围在分组清空、删除或超出来源范围后仍可明确退出，不能静默改抽其他组', () => {
    const p = selectPool(defaults(), 'custom_collection', groups, 8);
    for (const list of [[], [groups[0]], [groups[0], { ...groups[1], members: [] }], groups]) {
      const range = games.slice(0, 2);
      const { collections } = poolDirectory(range, list);
      expect(activePool(p)?.id).toBe('custom_collection');
      expect(rankPool(range, p, {}, {}, 100, list).items).toEqual([]);
      expect(selectPool(p, 'custom_collection', collections, 8)).toBe(p);
      for (const id of ['any', 'stock'] as const) {
        const next = selectPool(p, id, collections);
        expect(next.scope).toBeUndefined();
        expect(activePool(next)?.id).toBe(id);
      }
    }
  });

  it('普通组合筛选和自建情景不会被当成私藏', () => {
    const p = { ...defaults(), scope: { include: [4, 8], exclude: [], all: true } };
    expect(selectPool(p, 'relax', groups).scope).toEqual(p.scope);
    expect(activePool(p)?.id).toBe('any');
    expect(activePool({ ...p, scope: { include: [4], exclude: [8], all: false } })?.id).toBe('any');
    const custom = { ...builtins[0], id: 'my-plan', name: '自定' };
    expect(activePool({ ...p, scene: custom.id, custom: [custom] })).toBeUndefined();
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
    expect(html).toContain('不等于抽中概率');
    expect(html).toContain('1,000 条');
    expect(html).toContain('好评率未知时按基础概率抽取');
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
    expect(html).toContain('按游戏库顺序');
    expect(html).not.toContain('权重靠前');
    expect(html).not.toContain('游戏 1');
    expect(html).toContain('游戏 2');
  });
});

describe('卡池背景海报墙', () => {
  const covers = Array.from({ length: 18 }, (_, i) => makeGame({ appid: i + 1 }));
  const { pools } = poolDirectory(covers);
  function banner(count: number, lowPerf = false, paused = false) {
    return renderToStaticMarkup(createElement(PoolBanner, {
      pools, current: pools[0], prefs: { ...defaults(), lowPerf }, quotes: createQuoteRotator(),
      games: covers.slice(0, count), busy: false, paused, count, countLabel: '本轮可抽', date: '2027-01-01',
      onPool: vi.fn(), onOpen: vi.fn(), onApply: vi.fn(), children: null,
    }));
  }

  it('扩展至十八张仍按基础权重稳定选取，同权重保留原顺序', () => {
    const raw = Array.from({ length: 32 }, (_, i) => item(i, i % 4 + 1));
    const saved = structuredClone(raw);
    const top = leadingGames(raw, 18);
    expect(top).toEqual([...saved].sort((a, b) => b.weight - a.weight).slice(0, 18));
    expect(top.slice(0, 9)).toEqual(leadingGames(raw));
    expect(leadingGames(raw, 0)).toEqual([]);
    expect(raw).toEqual(saved);
  });

  it.each([6, 7, 9, 12, 13, 15, 17, 18])('%i 款按顺序轮询分三列，补齐六张，首尾衔接也不相邻重复', count => {
    const input = covers.slice(0, count);
    const saved = structuredClone(input);
    const columns = wallColumns(input);
    expect(columns).toHaveLength(3);
    for (const [col, column] of columns.entries()) {
      expect(column).toHaveLength(6);
      const dealt = saved.filter((_, i) => i % 3 === col);
      expect(column.slice(0, dealt.length)).toEqual(dealt);
      column.forEach((game, i) => expect(game.appid).not.toBe(column[(i + 1) % column.length].appid));
    }
    expect(input).toEqual(saved);
  });

  it.each([6, 18])('%i 款生成三条轨道，副本与主组同序且不计入主卡', count => {
    const html = banner(count);
    expect(html).toContain('class="pool-wall poster-wall-wrap" aria-hidden="true"');
    expect(html).toContain('data-wall-mode="scroll" data-wall-paused="false"');
    expect(html.match(/class="wall-track"/g)).toHaveLength(3);
    expect(html.match(/class="pool-print wall-card"/g)).toHaveLength(18);
    expect(html.match(/class="wall-card wall-card-clone" data-wall-clone="1"/g)).toHaveLength(18);
    const groups = html.split('class="wall-group"').slice(1).map(group =>
      [...group.matchAll(/src="steamcover:\/\/poster\/(\d+)"/g)].map(match => Number(match[1])));
    expect(groups).toEqual(wallColumns(covers.slice(0, count)).flatMap(column => {
      const ids = column.map(game => game.appid);
      return [ids, ids];
    }));
  });

  it.each([[0, false], [3, false], [5, false], [18, true]] as const)(
    '%i 款、低性能 %s 保留九个静态槽和缺图纹样，不生成轨道或副本', (count, lowPerf) => {
      const html = banner(count, lowPerf);
      expect(html).toContain('data-wall-mode="static"');
      expect(html.match(/class="pool-print wall-card"/g)).toHaveLength(9);
      expect(html.match(/class="pool-blank"/g) ?? []).toHaveLength(Math.max(0, 9 - count));
      expect(html).not.toMatch(/wall-track|wall-clone|wall-group/);
    });

  it('外部面板和卡池内弹窗都暂停巡航，保留原有轨道', () => {
    expect(banner(18, false, true)).toContain('data-wall-mode="scroll" data-wall-paused="true"');
    for (const dialog of ['directory', 'odds', 'confessions']) {
      vi.mocked(useState).mockReturnValueOnce([dialog, vi.fn()]);
      const html = banner(18);
      expect(html).toContain('<dialog');
      expect(html).toContain('data-wall-mode="scroll" data-wall-paused="true"');
    }
  });

  it('首次渲染即遵守系统减少动态和后台可见性设置', () => {
    try {
      vi.stubGlobal('window', { matchMedia: () => ({ matches: true }) });
      const reduced = banner(18);
      expect(reduced).toContain('data-wall-mode="static"');
      expect(reduced).not.toMatch(/wall-track|wall-clone/);
      vi.stubGlobal('window', { matchMedia: () => ({ matches: false }) });
      vi.stubGlobal('document', { hidden: true });
      expect(banner(18)).toContain('data-wall-mode="scroll" data-wall-paused="true"');
    } finally {
      vi.unstubAllGlobals();
    }
  });
});

describe('直接抽卡与锁卡', () => {
  const cards = Array.from({ length: 10 }, (_, i) => item(i + 1));
  const candidates = Array.from({ length: 20 }, (_, i) => item(i + 11));

  it('默认和旧沉浸偏好都用正常开包，只有明确选过快速才跳过动画', () => {
    for (const stored of [null, 'immersive', 'normal', 'other']) expect(savedDrawMode(stored)).toBe('normal');
    expect(savedDrawMode('quick')).toBe('quick');
  });

  it('四档直接可抽，呈现模式独立，偏好允许 2–10 款', () => {
    expect(drawTiers.map(t => t.size)).toEqual([1, 3, 5, 10]);
    expect(drawTiers.every(t => t.detail.startsWith('¥0 · '))).toBe(true);
    expect(drawTiers[3].detail).toBe('¥0 · 库内抽取');
    for (const mode of ['normal', 'quick'] as const) {
      const html = renderToStaticMarkup(createElement(DrawControls, { mode, onMode: vi.fn(), onDraw: vi.fn(), disabled: false }));
      expect(html.match(/data-count=/g)).toHaveLength(4);
      expect(html.match(/aria-pressed="true"/g)).toHaveLength(1);
      expect(html).toContain('aria-pressed="true">' + (mode === 'quick' ? '快速' : '正常'));
      expect(html).not.toContain('沉浸');
      expect(html).toContain('只从当前游戏库抽取 · 零余额消耗');
      expect(html).not.toContain('已购');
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

describe('卡池文案与基础概率', () => {
  it('目录、印章、规则、概率和抽卡控件不带其他游戏术语或手动换句入口', () => {
    const onClose = vi.fn();
    const text = [
      JSON.stringify([poolArt, sceneCopies, drawTiers]),
      renderToStaticMarkup(createElement(PoolDirectory, {
        pools: poolDirectory(games, groups).pools, prefs: defaults(), onPool: vi.fn(), onApply: vi.fn(), onManage: vi.fn(), onClose,
      })),
      renderToStaticMarkup(createElement(PoolOdds, { games, onClose })),
      renderToStaticMarkup(createElement(PoolConfessions, { onHistory: vi.fn(), onClose })),
      ...['PoolBanner.tsx', 'PoolMotif.tsx', 'PoolModals.tsx', 'poolBanner.css'].map(file =>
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
