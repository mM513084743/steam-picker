import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { localDay } from '../src/core/cardRarity';
import { gameAlmanac } from '../src/core/gameAlmanac';
import { CalendarSlip, supportsAlmanac, TodaySlip, type AlmanacResult } from '../src/renderer/components/Almanac';
import { subscribeLocalDay, useLocalToday } from '../src/renderer/lib/useLocalToday';

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

function fakeWindow(start: Date) {
  vi.useFakeTimers();
  vi.setSystemTime(start);
  vi.stubGlobal('window', Object.assign(new EventTarget(), { setTimeout, clearTimeout }));
  vi.stubGlobal('document', new EventTarget());
}

describe('日课与回顾共用本地日历日', () => {
  it.each([
    [2026, 12, 31, '2027-01-01'], [2024, 2, 28, '2024-02-29'],
    [2024, 3, 10, '2024-03-11'], [2024, 11, 3, '2024-11-04'],
  ] as const)('%i-%i-%i 到下一个本地午夜才切换', (year, month, date, expected) => {
    const start = new Date(year, month - 1, date);
    fakeWindow(start);
    const dates: string[] = [];
    function Today() { return useLocalToday(); }
    const read = () => renderToStaticMarkup(createElement(Today));
    const stop = subscribeLocalDay(() => dates.push(read()));
    expect(read()).toBe(localDay(start));
    vi.advanceTimersByTime(new Date(year, month - 1, date + 1).getTime() - start.getTime() - 1);
    expect(dates).toEqual([]);
    vi.advanceTimersByTime(1);
    expect(dates).toEqual([expected]);
    expect(vi.getTimerCount()).toBe(1);
    stop();
    expect(vi.getTimerCount()).toBe(0);
  });

  it('休眠跨日或窗口聚焦后立即复核，只保留一个新午夜计时，离开后停用', () => {
    fakeWindow(new Date(2026, 11, 30, 21));
    const read = vi.fn(() => localDay(new Date()));
    const stop = subscribeLocalDay(read);
    vi.setSystemTime(new Date(2027, 0, 1, 9));
    document.dispatchEvent(new Event('visibilitychange'));
    expect(read).toHaveLastReturnedWith('2027-01-01');
    vi.setSystemTime(new Date(2027, 0, 3, 23, 59, 59));
    window.dispatchEvent(new Event('focus'));
    expect(read).toHaveLastReturnedWith('2027-01-03');
    expect(vi.getTimerCount()).toBe(1);
    vi.advanceTimersByTime(1000);
    expect(read).toHaveLastReturnedWith('2027-01-04');
    stop();
    window.dispatchEvent(new Event('focus'));
    document.dispatchEvent(new Event('visibilitychange'));
    expect(read).toHaveBeenCalledTimes(3);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('历签区分读取、失败和可用状态，切池按钮说明操作范围并在忙碌时禁用', () => {
    const slip = (data: AlmanacResult, busy = false) => renderToStaticMarkup(createElement(TodaySlip, {
      data, busy, onJump: vi.fn(), onOdds: vi.fn(), children: null,
    }));
    expect(slip(undefined)).toContain('正在读取黄历');
    const unavailable = slip(null);
    expect(unavailable).toContain('黄历暂不可用，仍可正常抽卡');
    expect(unavailable).toContain('完整黄历与概率');
    expect(unavailable).not.toContain('1901');
    expect(unavailable).not.toContain('点「宜」');
    const data = gameAlmanac('2027-01-01');
    expect(slip(data)).toContain('宜忌不改概率，点「宜」只换池');
    expect(slip(data)).toMatch(/>冲 [^<]+（仍可抽）<\/span>/);
    const buttons = slip(data, true).match(/<button[^>]+aria-description="切换到该卡池，不会直接抽卡"[^>]*>/g);
    expect(buttons).toHaveLength(data.recommended.length);
    for (const button of buttons!) {
      expect(button).toContain('disabled');
      expect(button).toContain('title="切换到该卡池，不会直接抽卡"');
    }
  });

  it('日期必须是真实公历日，日历签条范围外仍允许返回首池', () => {
    for (const key of ['1901-01-01', '2000-02-29', '2100-12-31']) expect(supportsAlmanac(key)).toBe(true);
    for (const key of ['1900-12-31', '2101-01-01', '2100-02-29', '2027-13-01', '2027-1-1', '2027-01-01Z']) {
      expect(supportsAlmanac(key), key).toBe(false);
      const slip = renderToStaticMarkup(createElement(CalendarSlip, {
        day: key, selected: true, busy: false, onDaily: vi.fn(),
      }));
      expect(slip).toContain('看今日的「日课宜忌」');
      expect(slip).toContain('该日期超出黄历范围');
      expect(slip).not.toContain('正在读取');
    }
  });
});
