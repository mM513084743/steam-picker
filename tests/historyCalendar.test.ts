import { createElement, useRef, useState, type JSX } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { HistoryCalendar, type HistoryCalendarProps } from '../src/renderer/pages/HistoryCalendar';
import { calendarView, initialHistoryView, loadCalendar, PickerHistory } from '../src/renderer/pages/PickerHistory';

vi.mock('react', async original => {
  const react = await original<typeof import('react')>();
  return { ...react, useState: vi.fn(react.useState), useRef: vi.fn(react.useRef) };
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

// Run the actual components with React's server renderer and retain their
// event handlers so the same drawer cursor can be reused after closing.
function capture(render: () => JSX.Element) {
  let tree!: JSX.Element;
  function Probe() { return tree = render(); }
  const html = renderToStaticMarkup(createElement(Probe));
  return { tree, html };
}

type View = ReturnType<typeof initialHistoryView>;
const today = '2027-01-01';
const empty = { days: {}, history: [] };

function drawer(view: View, now = today, result?: unknown) {
  const onView = vi.fn();
  if (result) vi.mocked(useState).mockReturnValueOnce([result, vi.fn()]);
  const { tree, html } = capture(() => PickerHistory({
    profile: 1, view, today: now, onView, custom: [], recent: [], legacy: [], byId: new Map(),
    onDaily: vi.fn(), onDetail: vi.fn(), onRestore: vi.fn(), busy: false, timeline: [], outsideRange: vi.fn(),
  }));
  const [tabs, body] = tree.props.children;
  const [grid, slip, , message, pager] = view.tab === 'calendar' ? body.props.children : [];
  const cursor = () => onView.mock.lastCall![0] as View;
  return { tabs, grid: grid?.props, slip: slip?.props, message, pager, html, cursor };
}

describe('历史日历的本地月份与手动定位', () => {
  it('常驻页面跨年后才首次打开日历，未手选时继续跟随今天，不沿用旧月结果', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(2026, 11, 31, 23, 59, 59));
    const initial = initialHistoryView();
    vi.advanceTimersByTime(1000);
    const recent = drawer(initial);
    recent.tabs.props.children[1].props.onClick();
    const view = recent.cursor();
    expect(view).toMatchObject({ tab: 'calendar', month: '2027-01' });
    const jan = drawer(view);
    expect(jan.grid.month).toBe('2027-01');
    expect(jan.slip.day).toBe(today);
    expect(jan.html).toContain('今日黄历');
    const feb = drawer(view, '2027-02-01', { profile: 1, view, month: '2027-01', archive: { data: empty } });
    expect(feb.grid.month).toBe('2027-02');
    expect(feb.slip.day).toBe('2027-02-01');
    expect(feb.grid.days).toBeUndefined();
    expect(feb.html).not.toContain('这段时间没有抽卡记录');
  });

  it('清除单日筛选只回到所选月份，按钮与无障碍说明范围一致', () => {
    const page = drawer(calendarView('2026-12-31', true), '2027-02-01');
    expect(page.html).toContain('本月抽卡批次');
    expect(page.html).toContain('查看整月');
    expect(page.html).toContain('清除日期筛选，显示所选月份的记录');
    expect(page.html).not.toContain('显示全部记录');
    page.grid.onSelect('');
    expect(page.cursor()).toMatchObject({ tab:'calendar', month:'2026-12', date:'', offset:0 });
  });

  it('手选月份、日期、回顾定位和翻页跨月重开仍保留，回到本月后重新跟随', () => {
    const view: View = { ...initialHistoryView(), tab: 'calendar' };
    const first = drawer(view, today, { profile: 1, view, month: '2027-01', archive: { data: { ...empty, more: true } } });
    first.pager.props.children[2].props.onClick();
    const paged = first.cursor();
    expect(paged).toMatchObject({ month: '2027-01', offset: 50 });
    expect(drawer(paged, '2027-02-01').grid.month).toBe('2027-01');
    first.grid.onSelect(today);
    expect(drawer(first.cursor(), '2027-02-01').slip).toMatchObject({ day: today, selected: true });
    first.grid.onMonth('2026-12');
    const past = drawer(first.cursor(), '2027-02-01');
    expect(past.grid).toMatchObject({ month: '2026-12', selected: '' });
    expect(past.slip.day).toBeUndefined();
    past.grid.onMonth('2027-02');
    expect(drawer(past.cursor(), '2027-03-01').slip.day).toBe('2027-03-01');
    for (const selected of [false, true]) {
      const linked = drawer(calendarView('2026-12-31', selected), '2027-02-01');
      expect(linked.grid).toMatchObject({ month: '2026-12', selected: selected ? '2026-12-31' : '' });
    }
  });
});

describe('日历读取和日期焦点', () => {
  it('读取、失败与有效空数据分别呈现，重试保留查询且不复用错误', () => {
    const view = { ...calendarView(today, true), offset: 50 };
    const query = { profile: 1, view, month: view.month };
    const loading = drawer(view);
    const error = { ...query, archive: { error: '本机读取异常' } };
    const failed = drawer(view, today, error);
    for (const { html } of [loading, failed]) {
      expect(html).not.toMatch(/无抽卡记录|当日无记录|这段时间没有抽卡记录|hc-stat-val">0/);
      expect(html.match(/hc-stat-val">—/g)).toHaveLength(4);
      expect(html.match(/data-day="/g)).toHaveLength(31);
      expect(html).not.toMatch(/data-day="[^"]+" data-heat/);
    }
    expect(loading.html).toContain('读取中……');
    expect(failed.html).toContain('日历读取失败 · 本机读取异常');
    expect(failed.html).toContain('重试');
    failed.message.props.children.at(-1).props.onClick();
    expect(failed.cursor()).toEqual(view);
    expect(drawer(failed.cursor(), today, error).html).not.toContain('本机读取异常');
    const loaded = drawer(view, today, { ...query, archive: { data: empty } });
    expect(loaded.html.match(/hc-stat-val">0/g)).toHaveLength(4);
    expect(loaded.html).toContain('当日无记录');
    expect(loaded.html).toContain('这段时间没有抽卡记录。');
  });

  it('空返回和缺项可重试，取消后的成功或失败都不覆盖新查询', async () => {
    const batchCommand = vi.fn().mockResolvedValueOnce(empty).mockRejectedValueOnce(Error('旧请求'))
      .mockResolvedValueOnce(null).mockResolvedValueOnce({ history: [] })
      .mockRejectedValueOnce(Error('读取异常')).mockResolvedValueOnce(empty);
    vi.stubGlobal('window', { steamPicker: { batchCommand } });
    const deliver = vi.fn();
    const query = { ...calendarView(today, true), offset: 50 };
    loadCalendar(1, query, deliver)();
    loadCalendar(2, query, deliver)();
    for (let i = 0; i < 4; i++) {
      loadCalendar(3, query, deliver);
      await Promise.resolve();
    }
    expect(deliver.mock.calls.map(([result]) => result)).toEqual([
      { error: '未收到完整的日历记录' }, { error: '未收到完整的日历记录' },
      { error: '读取异常' }, { data: empty },
    ]);
    expect(batchCommand).toHaveBeenLastCalledWith(3, { op: 'load', month: '2027-01', date: today, offset: 50 });
  });

  it('方向键跨年切日，加载和返回数据不重复抢焦点，日期不越存储边界', () => {
    const target = { current: '' };
    const onSelect = vi.fn();
    function dayButton(selected: string, days?: HistoryCalendarProps['days']) {
      vi.mocked(useRef).mockReturnValueOnce(target);
      const { tree } = capture(() => HistoryCalendar({
        month: selected.slice(0, 7), selected, today, days, onMonth: vi.fn(), onSelect,
      }));
      const cells: JSX.Element[] = tree.props.children[3].props.children;
      return cells.find(cell => cell.props['data-day'] === selected)!.props;
    }
    const preventDefault = vi.fn(), focus = vi.fn();
    dayButton('2026-12-31', {}).onKeyDown({ key: 'ArrowRight', preventDefault });
    expect(onSelect).toHaveBeenCalledWith(today);
    const pending = dayButton(today);
    pending.ref({ focus });
    expect(focus).toHaveBeenCalledOnce();
    dayButton(today, null).ref({ focus });
    const loaded = dayButton(today, { [today]: { draws: 2, chosen: 1, launched: 0 } });
    loaded.ref({ focus });
    expect(loaded['aria-label']).toContain('抽卡 2 批');
    expect(focus).toHaveBeenCalledOnce();
    loaded.onKeyDown({ key: 'ArrowDown', preventDefault });
    expect(onSelect).toHaveBeenLastCalledWith('2027-01-08');
    dayButton('1000-01-01').onKeyDown({ key: 'ArrowLeft', preventDefault });
    dayButton('9999-12-31').onKeyDown({ key: 'ArrowRight', preventDefault });
    expect(onSelect).toHaveBeenCalledTimes(2);
    expect(preventDefault).toHaveBeenCalledTimes(4);
  });
});
