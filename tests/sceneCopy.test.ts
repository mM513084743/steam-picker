import { createHash } from 'node:crypto';
import { describe, expect, it, vi } from 'vitest';
import { builtins } from '../src/core/batch';
import { createQuoteRotator, createSceneQuoteSession, getSceneCopy, sceneCopies } from '../src/renderer/lib/sceneCopy';

const scenes = [
  ['free_draw', 'any', '万游归藏', '常驻自由抽卡'],
  ['backlog_clear', 'stock', '旧债清偿', '清理游戏库'],
  ['chill_relax', 'relax', '偷得浮生', '轻松解压'],
  ['immersive_story', 'story', '纸上山河', '沉浸剧情'],
  ['action_thrill', 'fast', '疾风骤雨', '来点刺激'],
  ['strategy_puzzle', 'brain', '推枰问道', '动动脑筋'],
  ['daily_fortune', undefined, '日课宜忌', '每日黄历'],
  ['custom_collection', undefined, '私藏别录', '自定义分组'],
  ['free_exploration', 'explore', '寻幽探胜', '自由探索'],
  ['build_manage', 'build', '百工营造', '建造经营'],
  ['one_more_run', 'round', '一局未了', '再来一局'],
  ['revisit_classic', 'rediscover', '旧卷重展', '翻出老游戏'],
  ['coop_friends', 'coop', '联袂同游', '朋友联机'],
  ['ready_to_play', 'ready', '整装待发', '即开即玩'],
  ['hardcore_challenge', 'hard', '百折不回', '挑战自我'],
] as const;

describe('情景文案定稿', () => {
  it('13 个内置情景和两组预留文案都能按原始 id 查询', () => {
    expect(sceneCopies).toHaveLength(15);
    expect(new Set(builtins.map(s => s.id))).toEqual(new Set(scenes.map(s => s[1]).filter(Boolean)));
    for (const [id, batchId, name, subtitle] of scenes) {
      const copy = getSceneCopy(id);
      expect(copy).toMatchObject({ id, name, subtitle });
      expect(copy?.batchId).toBe(batchId);
      if (batchId) expect(getSceneCopy(batchId)).toBe(copy);
    }
  });

  it('不为玩家自建情景或对象原型属性兜底', () => {
    const rotator = createQuoteRotator();
    for (const id of ['my-weekend', 'toString', '__proto__', '']) {
      expect(getSceneCopy(id)).toBeNull();
      expect(rotator.current(id)).toBeNull();
      expect(rotator.next(id)).toBeNull();
    }
  });

  it('105 条寄语逐字匹配定稿，每组七条，无空串或重复', () => {
    const quotes = scenes.flatMap(([id]) => {
      const group = getSceneCopy(id)!.quotes;
      expect(group).toHaveLength(7);
      return group;
    });
    expect(quotes.every(q => q.trim() !== '' && q === q.trim())).toBe(true);
    expect(new Set(quotes).size).toBe(105);
    expect(quotes).toEqual(expect.arrayContaining([
      'Steam！启动！',
      'G 胖不会数三，但是没玩过的游戏不止三个了',
      'A 大一个 DOOM，香蕉道一个泰图斯',
      '逻辑思维 [中等：成功] —— 这些线索之间一定存在隐藏的关联',
      '感知 [极难：成功] —— 看似毫无关联的证物，其实指向同一个答案',
      '战略配备已呼叫：380mm 轨道火力正在接近',
      'Remember No Russian',
      'I have a god damn plan!',
    ]));
    // SCENES.md 第 3 节各条去掉行首「- 」后用 LF 连接，不依赖其他工作树。
    expect(createHash('sha256').update(quotes.join('\n')).digest('hex'))
      .toBe('86abf604936514c36022e66f865dab2f828e45f575b38820438f33aca218eead');
  });
});

describe('寄语轮换', () => {
  it('各情景独立，两个 id 共享同一队列，重复读取不往前走', () => {
    const rotator = createQuoteRotator(() => 0.5);
    const first = rotator.current('relax');
    const other = rotator.next('any');
    expect(rotator.current('chill_relax')).toBe(first);
    const second = rotator.next('chill_relax');
    expect(second).not.toBe(first);
    expect(rotator.current('relax')).toBe(second);
    expect(rotator.current('free_draw')).toBe(other);
    expect(createQuoteRotator(() => 0.5).next('relax')).toBe(first);
  });

  it('14 个普通情景多轮无放回，换轮首尾不相同', () => {
    for (let seed = 1; seed <= 16; seed++) {
      let state = seed;
      const rotator = createQuoteRotator(() => (state = state * 16807 % 2147483647) / 2147483647);
      for (const { id, quotes } of sceneCopies) {
        if (id === 'daily_fortune') continue;
        let last: string | null = null;
        for (let round = 0; round < 4; round++) {
          const drawn = Array.from({ length: 7 }, () => rotator.next(id));
          expect(new Set(drawn)).toEqual(new Set(quotes));
          expect(drawn[0]).not.toBe(last);
          last = drawn[6];
        }
      }
    }
  });

  it('每日黄历遵循本地日期，同日重抽、切换和重建都不变，跨日自动轮换', () => {
    vi.useFakeTimers();
    try {
      const rotator = createQuoteRotator();
      const id = 'daily_fortune';
      vi.setSystemTime(new Date(2028, 1, 29, 0, 1));
      const quote = rotator.current(id);
      expect(quote).toBe(rotator.next(id, '2028-02-29'));
      rotator.next('stock');
      vi.setSystemTime(new Date(2028, 1, 29, 23, 59));
      expect(rotator.next(id)).toBe(quote);
      expect(createQuoteRotator().current(id)).toBe(quote);
      vi.advanceTimersByTime(60_000);
      expect(rotator.current(id)).not.toBe(quote);
      expect(rotator.current(id)).toBe(rotator.next(id, '2028-03-01'));
      const week = Array.from({ length: 7 }, (_, i) => rotator.next(id, new Date(2028, 11, 28 + i)));
      expect(new Set(week)).toEqual(new Set(getSceneCopy(id)!.quotes));
    } finally {
      vi.useRealTimers();
    }
  });
});

describe('同一账号的寄语回看', () => {
  const copy = getSceneCopy('any')!;
  const session = () => createSceneQuoteSession(() => 0.5);

  it('上一批、下一批、恢复旧批次与重复挂载都不消耗新寄语', () => {
    const { read } = session();
    const expected = createQuoteRotator(() => 0.5);
    expect(read(copy)).toBe(expected.current(copy.id));
    const a = read(copy, 'a');
    expect(a).toBe(expected.next(copy.id));
    const b = read(copy, 'b');
    expect(b).toBe(expected.next(copy.id));
    expect(a).not.toBe(b);
    expect(read(copy, 'a')).toBe(a);
    expect(read(copy, 'b')).toBe(b);
    expect(read(copy, 'b')).toBe(b);
    expect(read(copy)).toBe(b);
    expect(read(getSceneCopy('relax'))).toBeTruthy();
    expect(read(copy, 'a')).toBe(a);
    expect(read(copy, 'c')).toBe(expected.next(copy.id));
  });

  it('不同档案独立，重名批次不串用，上一次的自定义情景不带出旧句子', () => {
    const first = session(), second = session();
    first.read(copy, 'other');
    const a = first.read(copy, 'same');
    const b = second.read(copy, 'same');
    expect(a).not.toBe(b);
    expect(first.read(null, 'same')).toBeNull();
    expect(first.read(copy, 'same')).toBe(a);
    expect(second.read(copy, 'same')).toBe(b);
    expect(session().read(copy, 'same')).toBe(b);
  });

  it('新批次按场景轮换，日课按本地日期更新', () => {
    const { read } = session();
    const daily = getSceneCopy('daily_fortune');
    expect(read(copy)).toBe(read(copy));
    const first = read(copy, 'a');
    expect(read(getSceneCopy('relax'))).toBeTruthy();
    const other = read(copy);
    expect(other).not.toBe(first);
    expect(read(copy)).toBe(other);
    const day = read(daily, 'day', '2028-02-29');
    expect(read(daily, 'next', '2028-02-29')).toBe(day);
    expect(read(daily, 'day', '2028-03-01')).not.toBe(day);
  });
});
