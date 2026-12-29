import { expect, it } from 'vitest';
import { builtins } from '../src/core/batch';
import { gameAlmanac } from '../src/core/gameAlmanac';

it('handles the new lunar year, leap month, civil leap day and invalid input', () => {
  expect(gameAlmanac('2026-02-17')).toMatchObject({
    lunarYear: '丙午',
    lunarMonth: '正',
    lunarDay: '初一',
    officer: '成',
  });
  expect(gameAlmanac('2025-07-25')).toMatchObject({ lunarMonth: '闰六', lunarDay: '初一', leapMonth: true });
  expect(gameAlmanac('2024-02-29').lunarDay).toBe('二十');
  for (const day of ['2025-02-29', '2026-04-31', '1800-01-01', '2021-0-1', '2101-01-01']) {
    expect(() => gameAlmanac(day)).toThrow();
  }
});

it('matches all 24 HKO solar term dates in 2026 and keeps advice separate from the picker', () => {
  const terms: Record<string, string> = {};
  const officers = new Set<string>();
  const scenes = new Set(builtins.map((s) => s.id));
  for (let i = 0; i < 365; i++) {
    const day = new Date(Date.UTC(2026, 0, i + 1)).toISOString().slice(0, 10);
    const entry = gameAlmanac(day);
    if (entry.solarTerm) terms[day.slice(5)] = entry.solarTerm;
    officers.add(entry.officer);
    expect(entry.recommended.length).toBeGreaterThan(0);
    expect(entry.recommended.length).toBeLessThanOrEqual(entry.officer === '闭' ? 1 : 2);
    expect(entry.recommended.map((x) => x.scene)).not.toContain(entry.clashScene);
    for (const advice of [...entry.recommended, entry.taboo]) {
      expect(scenes.has(advice.scene)).toBe(true);
      expect(advice.label).toHaveLength(4);
    }
  }
  expect(officers.size).toBe(12);
  expect(terms).toEqual({
    '01-05': '小寒',
    '01-20': '大寒',
    '02-04': '立春',
    '02-18': '雨水',
    '03-05': '惊蛰',
    '03-20': '春分',
    '04-05': '清明',
    '04-20': '谷雨',
    '05-05': '立夏',
    '05-21': '小满',
    '06-05': '芒种',
    '06-21': '夏至',
    '07-07': '小暑',
    '07-23': '大暑',
    '08-07': '立秋',
    '08-23': '处暑',
    '09-07': '白露',
    '09-23': '秋分',
    '10-08': '寒露',
    '10-23': '霜降',
    '11-07': '立冬',
    '11-22': '小雪',
    '12-07': '大雪',
    '12-22': '冬至',
  });
});
