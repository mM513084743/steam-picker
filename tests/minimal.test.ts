import { describe, expect, it } from 'vitest';
import { clearFilters, eligibleForMinimal, initialMode, minimalLibrary, minimalSearch, newRound, pickOne, showPickFirst } from '../src/core/minimal';
import { pinyinMatch } from '../src/renderer/lib/minimalPinyin';
import { makeGame, familyGame } from './helpers';

const games = [
  makeGame({ appid: 1, note: '黑暗之魂 haizhihun 黑魂' }),
  makeGame({ appid: 2, name: '黑暗之魂 III', nameOriginal: 'DARK SOULS III', installed: true }),
  makeGame({ appid: 3, nameFamily: '黑暗之魂', name: '传火模拟器', nameSchinese: '黑暗之魂 重制版', playtimeMinutes: 22 }),
  familyGame({ appid: 4, name: '星露谷物语', installed: true }),
];
const search = (query: string) => minimalSearch(games, { ...clearFilters, query }, pinyinMatch).map(g => g.appid);

describe('极简模式 · 本机偏好与游戏库', () => {
  it('新装先选择，有旧档案直接打开完整版，已选模式优先', () => {
    expect(initialMode(null, false)).toBe('choose');
    expect(initialMode('corrupt', false)).toBe('choose');
    expect(initialMode(null, true)).toBe('full');
    expect(initialMode('unknown', true)).toBe('full');
    for (const hasProfile of [true, false]) for (const mode of ['minimal', 'full'])
      expect(initialMode(mode, hasProfile)).toBe(mode);
  });
  it('不收录测试程序、非游戏和重复 AppID；仍可查看未判定条目及暂不可玩的游戏', () => {
    const list = minimalLibrary([games[0], games[0], makeGame({ appid: 480 }), makeGame({ appid: 5, storeType: 'dlc' }),
      makeGame({ appid: 6, storeType: null, playable: false })]);
    expect(list.map(g => g.appid)).toEqual([1, 6]);
  });
  it('中文全称、简称、原名、家庭名和手动别名都排在备注前面', () => {
    expect(search(' 黑暗之魂 ')).toEqual([3, 2, 1]);
    expect(search('黑魂')).toEqual([2, 3, 1]);
    expect(search('传火')).toEqual([3]);
    expect(search('dark souls')).toEqual([2]);
    expect(search('3')).toEqual([3]);
    expect(search('没有这款')).toEqual([]);
  });
  it('本地拼音、首字母和混合标题，支持空格、大小写与多音字', () => {
    expect(search('hei an zhi hun')).toEqual([2, 3]);
    expect(search('HAZH')).toEqual([2, 3]);
    expect(search('xlGwy')).toEqual([4]);
    expect(search('xinglugu')).toEqual([4]);
    expect(pinyinMatch(makeGame({ appid: 22, name: '重庆 森林' }), 'chongqing')).toBe(true);
  });
  it('两个条件取交集，未知时长或空时长不计为没玩过', () => {
    const withUnknown = [...games, familyGame({ appid: 6, playtimeMinutes: 0, installed: true }),
      makeGame({ appid: 7, playtimeMinutes: null, installed: true })];
    const list = minimalSearch(withUnknown, { query: '', unplayed: true, installed: true }, pinyinMatch);
    expect(list.map(g => g.appid)).toEqual([2]);
  });
  it('尊重暂停、已通关、永久排除与共享限制，保留手动搜索结果，暂停到时自动解除', () => {
    const all = [games[0], games[1], makeGame({ appid: 3, blacklisted: true }), makeGame({ appid: 4, completed: true }),
      familyGame({ appid: 5, playable: false }), familyGame({ appid: 6, playable: true })];
    const personal = { 2: { until: 50, mult: 5 }, 6: { until: 0, mult: .25 } };
    expect(eligibleForMinimal(all, personal, 49).map(g => g.appid)).toEqual([1, 6]);
    expect(eligibleForMinimal(all, personal, 50).map(g => g.appid)).toEqual([1, 2, 6]);
    expect(minimalSearch(all, clearFilters, pinyinMatch)).toHaveLength(6);
  });
});

describe('极简模式 · 等概率单选', () => {
  it('每一等份恰好对应当前结果的一款，置顶不改变源列表', () => {
    const ids = games.map(g => g.appid);
    for (let i = 0; i < games.length; i++) {
      const { pickedId } = pickOne(games, newRound, () => (i + .5) / games.length);
      expect(pickedId).toBe(ids[i]);
      expect(showPickFirst(games, pickedId).map(g => g.appid)).toEqual([pickedId, ...ids.filter(id => id !== pickedId)]);
    }
    expect(games.map(g => g.appid)).toEqual(ids);
    expect(showPickFirst(games, 999)).toBe(games);
  });
  it.each([2, 3, 4])('%i 款连选多轮，轮内不重复且首尾不相邻重复', length => {
    const pool = games.slice(0, length);
    let round = newRound;
    for (let n = 0; n < 30; n++) {
      const picked = new Set<number | null>();
      for (let i = 0; i < length; i++) {
        const next = pickOne(pool, round, () => n % 2 ? 0 : .99999);
        expect(next.pickedId).not.toBe(round.pickedId);
        picked.add(next.pickedId);
        round = next;
      }
      expect(picked.size).toBe(length);
    }
  });
  it('空库不扩大范围，单项不反复抽，候选刷新后不会选出旧游戏', () => {
    const fail = () => { throw Error('不应该抽选'); };
    const first = pickOne([games[0]], newRound);
    expect(pickOne([games[0]], first, fail)).toBe(first);
    expect(pickOne([], first, fail)).toBe(newRound);
    expect(pickOne([games[1]], first).pickedId).toEqual(2);
  });
});
