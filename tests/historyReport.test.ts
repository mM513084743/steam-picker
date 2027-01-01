import { createElement, useRef, useState } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { builtins } from '../src/core/batch';
import { localDay } from '../src/core/cardRarity';
import { gameAlmanac } from '../src/core/gameAlmanac';
import { reportPeriod } from '../src/core/reportPeriod';
import { CalendarSlip, FullAlmanac, lunarDate, supportsAlmanac } from '../src/renderer/components/Almanac';
import { Distribution, HistoryReport, loadReport, ReportBody, reportWindow, type Report } from '../src/renderer/pages/HistoryReport';
import { calendarView, initialHistoryView } from '../src/renderer/pages/PickerHistory';
import { makeGame } from './helpers';

vi.mock('react', async original => {
  const react = await original<typeof import('react')>();
  return { ...react, useState: vi.fn(react.useState), useRef: vi.fn(react.useRef) };
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
  vi.clearAllMocks();
});

const day = '2027-01-01';
function fixture(): Report {
  return {
    period: reportPeriod(day, 'week'),
    totals: { newCards: 0, drawnGames: 0, choices: 0, chosenGames: 0, launchRequests: 0, requestedGames: 0 },
    grades: { N: 0, R: 0, SR: 0, SSR: 0, UR: 0, unknown: 0 },
    scenes: [], unattributedSceneCards: 0, oftenPassed: [], luckiest: null,
    observations: { baseline: 'available', days: 0, first: null, last: null, skipped: 0, starts: [] },
  };
}

const render = (report: Report) => renderToStaticMarkup(createElement(ReportBody, {
  report, day, byId: new Map([[1, makeGame({ appid: 1, name: '库内游戏' })]]),
  custom: [{ ...builtins[0], id: 'custom-1', name: '周末短篇' }],
  onCalendar: vi.fn(), onDaily: vi.fn(), onDetail: vi.fn(), busy: false,
}));

describe('回顾的本地日期与纯公历翻页', () => {
  it('本地午夜切月，跨年周按周一开始，最欧一天精确定位月历并清空分页', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(2026, 11, 31, 23, 59, 59));
    expect(initialHistoryView().month).toBe('2026-12');
    vi.advanceTimersByTime(1000);
    expect(initialHistoryView().month).toBe('2027-01');
    expect(reportWindow(localDay(new Date()), 'week', day)).toEqual({
      label: '2026-12-28 – 2027-01-03', previous: '2026-12-27', next: null,
    });
    expect(calendarView('2026-12-31', true)).toEqual({
      tab: 'calendar', month: '2026-12', date: '2026-12-31', offset: 0,
    });
    expect(calendarView('2026-12-31', false).date).toBe('');
  });

  it('跨闰月、夏令时和年末都不会跳过一天，首尾不产生非法参数', () => {
    expect(reportWindow('2024-03-31', 'month', day)).toMatchObject({ previous: '2024-02-29', next: '2024-04-01' });
    expect(reportWindow('2024-03-10', 'week', day)).toMatchObject({ previous: '2024-03-03', next: '2024-03-11' });
    expect(reportWindow('2024-02-29', 'year', day)).toMatchObject({ previous: '2023-12-31', next: '2025-01-01' });
    for (const unit of ['week', 'month', 'year'] as const) {
      expect(reportWindow('1000-01-01', unit, day).previous).toBeNull();
      const last = reportWindow('9999-12-31', unit, '9999-12-31');
      expect(last.next).toBeNull();
      expect(last.label).toMatch(/9999-12-31$/);
    }
  });

  it.each([
    ['week', '2026-12-27', '2026-12-20', '2026-12-21', '2027-01-04'],
    ['month', '2026-12-31', '2026-11-30', '2026-12-01', '2027-02-01'],
    ['year', '2026-12-31', '2025-12-31', '2026-01-01', '2028-01-01'],
  ] as const)('从历史翻回本期后，%s 跟随本机日期跨期，停在历史时则不追随', (unit, previous, earlier, before, tomorrow) => {
    const nextPage = (today: string, cursor?: string) => {
      const setCursor = vi.fn();
      vi.mocked(useState).mockReturnValueOnce([unit, vi.fn()]).mockReturnValueOnce([cursor, setCursor]);
      const focus = vi.fn();
      vi.mocked(useRef).mockReturnValueOnce({ current: { focus } });
      const view = HistoryReport({
        profile: 1, today, custom: [], byId: new Map(), busy: false,
        onCalendar: vi.fn(), onDetail: vi.fn(), onDaily: vi.fn(),
      });
      const [head, page] = view.props.children;
      page.props.focusPeriod();
      expect(focus).toHaveBeenCalledWith({ preventScroll: true });
      const next = head.props.children[1].props.children[2];
      if (!next.props.disabled) next.props.onClick();
      return { query: page.props.day, setCursor };
    };
    const past = nextPage(day, earlier);
    expect(past.setCursor).toHaveBeenCalledWith(before);
    expect(nextPage(tomorrow, before).query).toBe(before);
    const current = nextPage(day, previous);
    expect(current.setCursor).toHaveBeenCalledWith(undefined);
    const rolled = nextPage(tomorrow, current.setCursor.mock.calls[0][0]);
    expect(rolled.query).toBe(tomorrow);
    expect(rolled.setCursor).not.toHaveBeenCalled();
  });

  it('只在支持年份加载黄历，闰月不重复加字，节气和闭日保留说明', () => {
    for (const key of ['1901-01-01', '2100-12-31']) expect(supportsAlmanac(key)).toBe(true);
    for (const key of ['1900-12-31', '2101-01-01']) {
      expect(supportsAlmanac(key)).toBe(false);
      expect(renderToStaticMarkup(createElement(CalendarSlip, {
        day: key, selected: true, busy: false, onDaily: vi.fn(),
      }))).toContain('该日期超出黄历范围（1901–2100 年）');
    }
    const leap = gameAlmanac('2025-07-26');
    expect(lunarDate(leap)).toBe('闰六月初二');
    expect(lunarDate({ ...leap, lunarMonth: '六' })).toBe('闰六月初二');
    const full = (key: string) => renderToStaticMarkup(createElement(FullAlmanac, { data: gameAlmanac(key) }));
    expect(full('2027-01-05')).toContain('小寒');
    expect(full('2027-01-09')).toContain('宜忌和「冲」仅供娱乐，不改变候选游戏或抽卡概率，闭日也可正常抽卡');
  });
});

describe('回顾手账', () => {
  it('首周如实显示完整统计范围，边界前的最欧日不能跳往无效日历', () => {
    expect(reportWindow('1000-01-01', 'week', day).label).toBe('0999-12-30 – 1000-01-05');
    const r = fixture();
    r.totals.newCards = 1;
    r.luckiest = { day: '0999-12-31', UR: 1, SSR: 0, SR: 0, R: 0, N: 0 };
    expect(render(r)).toContain('0999-12-31');
    expect(render(r)).not.toContain('翻看当天日历');
  });

  it('四项全空才显示空页，启动与快照破冰独立于抽卡计数', () => {
    const r = fixture();
    expect(render(r)).toContain('本机该周期暂无抽卡记录，不代表你在 Steam 上没玩过游戏');
    expect(render(r)).toContain('打开「日课宜忌」');
    expect(render(r)).not.toContain('抽一发');
    for (const key of ['choices', 'launchRequests', 'newCards'] as const) {
      const html = render({ ...r, totals: { ...r.totals, [key]: 1 } });
      expect(html).toContain('仅记发起的请求，不代表游戏已运行');
      expect(html).toContain('零时长破冰');
      expect(html).toContain('本机首次记录到游玩时长从零开始增加');
      expect(html).toContain('本期暂无 SR 及以上记录');
      expect(html).toContain('打开月历看看');
      expect(html).not.toContain('翻看当天日历');
    }
    r.observations.starts.push({ appid: 1, day });
    expect(render(r)).toContain('库内游戏 详情');
    expect(render(r)).toContain('0h → 开玩');
  });

  it('等级缺失时不把没有记录说成没抽到高等级', () => {
    const r = fixture();
    r.totals.newCards = 1;
    r.grades.unknown = 1;
    r.unattributedSceneCards = 1;
    const html = render(r);
    expect(html).toContain('本期暂无 SR 及以上记录');
    expect(html).not.toContain('本期暂未出');
    expect(html).toContain('本期暂无可统计的等级记录');
    expect(html).toContain('旧版或未标等级 1 张');
    expect(html).toContain('本期暂无可统计的卡池记录');
  });

  it('大样本中非零的比例不会显示为 0%，接近全数的比例不会显示为 100%', () => {
    const rows = [{ name: 'UR', value: 1 }, { name: 'R', value: 9999 }, { name: 'N', value: 0 }];
    for (const unit of ['张', '批'] as const) {
      const html = renderToStaticMarkup(createElement(Distribution, { title: '占比', unit, rows }));
      expect(html).toContain('UR 1 ' + unit + '，占 &lt;0.1%');
      expect(html).toContain('R 9999 ' + unit + '，占 &gt;99.9%');
      expect(html).toContain('N 0 ' + unit + '，占 0%');
      if (unit === '批') expect(html).toContain('width:0.01%');
    }
  });

  it('只单列前五个卡池，其余按批次合并，新卡张数不参与占比', () => {
    const r = fixture();
    r.totals.newCards = 9;
    r.scenes = ['daily_fortune', 'any', 'brain', 'fast', 'relax', 'stock', 'story']
      .map((scene, i) => ({ scene, batches: 1, cards: i === 0 ? 3 : 1 }));
    const html = render(r);
    expect(html).toContain('日课宜忌 1 批，占 14.3%');
    expect(html).toContain('其他卡池 2 批，占 28.6%');
    expect(html).not.toContain('纸上山河');
    r.scenes = r.scenes.slice(0, 5);
    expect(render(r)).not.toContain('其他卡池');
  });

  it('未知等级、缺情景与删库分别回退，卡池按批数，最欧按日', () => {
    const r = fixture();
    r.totals.newCards = 9;
    r.grades = { N: 3, R: 0, SR: 1, SSR: 0, UR: 1, unknown: 4 };
    r.scenes = ['story', 'custom-1', 'opaque-deleted-id'].map(scene => ({ scene, batches: 1, cards: 2 }));
    r.unattributedSceneCards = 3;
    r.luckiest = { N: 0, R: 0, SR: 1, SSR: 0, UR: 1, day: '2026-12-31' };
    r.oftenPassed = [1, 2].map(appid => ({ appid, views: 2, choices: 0, launchRequests: 0 }));
    const html = render(r);
    for (const text of ['N 3 张，占 60%', '另有旧版或未标等级 4 张（不混入 N 卡）',
      '另有旧版未归因情景卡 3 张', '已删情景', '纸上山河 1 批', '周末短篇', '翻看当天日历',
      '依次比较 UR、SSR、SR 张数', '按有新卡的批次数统计', '2026-12-31', 'AppID 2', '库内游戏 详情']) expect(html).toContain(text);
    expect(html).not.toMatch(/opaque-deleted-id|AppID 2 详情/);
  });

  it.each(['invalid', 'missing', 'available'] as const)('空周期也交代期前基线 %s 及损坏天数', baseline => {
    const r = fixture();
    const html = (skipped: number) => render({ ...r, observations: { ...r.observations, baseline, skipped } });
    expect(html(0)).toContain({ invalid: '期前基线损坏，未回溯', missing: '没有期前快照', available: '期前基线可读' }[baseline]);
    expect(html(0).includes('hr-warning')).toBe(baseline !== 'available');
    expect(html(2)).toContain('已跳过 2 天损坏的快照');
    expect(html(2)).toContain('未读到时长的游戏保持未知');
  });

  it.each(['张', '批'] as const)('条形与饼图可双向切换，扇区支持键盘和悬停高亮（%s）', unit => {
    const toggle = vi.fn(), choose = vi.fn(), hover = vi.fn();
    const chart = (pie: boolean, chosen = 1) => {
      vi.mocked(useState).mockReturnValueOnce([pie, toggle]).mockReturnValueOnce([chosen, choose])
        .mockReturnValueOnce([undefined, hover]);
      return Distribution({ title: '测试', unit, rows: [{ name: '甲', value: 1 }, { name: '乙', value: 3 }] });
    };
    const bars = chart(false);
    expect(renderToStaticMarkup(bars)).not.toContain('<svg');
    bars.props.children[0].props.children[1].props.children[1].props.onClick();
    expect(toggle).toHaveBeenCalledWith(true);
    const pie = chart(true);
    const ring = pie.props.children[1].props.children[0];
    const first = ring.props.children[0].props.children[0].props;
    expect(first).toMatchObject({ tabIndex: 0, role: 'button', 'aria-label': '甲 1 ' + unit + '，占 25%' });
    const second = ring.props.children[0].props.children[1].props;
    for (const key of [' ', 'Enter']) {
      first.onFocus();
      second.onMouseEnter();
      expect(hover).toHaveBeenLastCalledWith(1);
      const preventDefault = vi.fn();
      first.onKeyDown({ key, preventDefault });
      expect(preventDefault).toHaveBeenCalledOnce();
      expect(choose).toHaveBeenLastCalledWith(0);
      expect(hover).toHaveBeenLastCalledWith(undefined);
    }
    expect(renderToStaticMarkup(chart(true, 0))).toContain('<strong>25%</strong>');
    pie.props.children[0].props.children[1].props.children[0].props.onClick();
    expect(toggle).toHaveBeenLastCalledWith(false);
  });

  it('换档案、日期或周期后，早先的成功和失败都丢弃，当前请求允许重试', async () => {
    let finish!: (data: Report) => void, fail!: (error: Error) => void;
    const old = new Promise<Report>(resolve => { finish = resolve; });
    const late = new Promise<Report>((_, reject) => { fail = reject; });
    const activityReport = vi.fn().mockReturnValueOnce(old).mockReturnValueOnce(late)
      .mockRejectedValueOnce(Error('读取失败')).mockResolvedValueOnce(fixture());
    vi.stubGlobal('window', { steamPicker: { activityReport } });
    const deliver = vi.fn();
    const stop = loadReport({ profile: 1, day, unit: 'month' }, deliver);
    stop();
    const cancel = loadReport({ profile: 2, day: '2026-12-01', unit: 'month' }, deliver);
    cancel();
    const query = { profile: 2, day, unit: 'week' as const };
    loadReport(query, deliver);
    await Promise.resolve();
    expect(deliver).toHaveBeenLastCalledWith({ error: '读取失败' });
    loadReport(query, deliver);
    finish(fixture());
    fail(Error('旧档案'));
    await Promise.resolve();
    expect(deliver).toHaveBeenCalledTimes(2);
    expect(deliver).toHaveBeenLastCalledWith({ data: fixture() });
    expect(activityReport).toHaveBeenLastCalledWith(2, day, 'week');
  });
});
