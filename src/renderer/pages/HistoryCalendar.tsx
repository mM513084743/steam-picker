import { useMemo, useRef } from 'react';
import { ChevronLeft, ChevronRight, RotateCcw, X } from 'lucide-react';
import { localDay } from '../../core/cardRarity';
import { HelpTip } from '../components/HelpTip';
import './historyCalendar.css';

export type HistoryDayStats = {
  draws: number;
  chosen: number;
  launched: number;
};

export interface HistoryCalendarProps {
  month: string;
  onMonth: (month: string) => void;
  today?: string;
  // Only a successful read can establish an empty month ({}).
  days?: Record<string, HistoryDayStats> | null;
  selected: string;
  onSelect: (day: string) => void;
}

const WEEKDAYS = ['一', '二', '三', '四', '五', '六', '日'] as const;

function pad2(n: number): string {
  return String(n).padStart(2, '0');
}

function parseMonth(month: string): { year: number; monthIndex: number } {
  const match = /^(\d{4})-(\d{2})$/.exec(month.trim());
  if (match) {
    const y = Number(match[1]);
    const m = Number(match[2]);
    if (Number.isInteger(y) && m >= 1 && m <= 12) {
      return { year: y, monthIndex: m - 1 };
    }
  }
  const now = new Date();
  return { year: now.getFullYear(), monthIndex: now.getMonth() };
}

function formatMonth(year: number, monthIndex: number): string {
  const date = new Date(Date.UTC(year, monthIndex, 1));
  return `${date.getUTCFullYear()}-${pad2(date.getUTCMonth() + 1)}`;
}

const arrowSteps: Record<string, number> = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -7, ArrowDown: 7 };

function heatLevel(draws: number, maxDraws: number): 0 | 1 | 2 | 3 | 4 {
  if (draws <= 0) return 0;
  if (maxDraws <= 1) return 2;
  const ratio = draws / maxDraws;
  if (ratio <= 0.25) return 1;
  if (ratio <= 0.55) return 2;
  if (ratio <= 0.8) return 3;
  return 4;
}

export function HistoryCalendar({
  month,
  onMonth,
  today: todayKey = localDay(new Date()),
  days,
  selected,
  onSelect,
}: HistoryCalendarProps) {
  const { year, monthIndex } = parseMonth(month);
  const normalizedMonth = formatMonth(year, monthIndex);
  const keyboardTarget = useRef('');
  const status = days === undefined ? '读取中……' : days === null ? '读取失败' : undefined;
  const currentMonthKey = todayKey.slice(0, 7);

  const { cells, summary, maxDraws } = useMemo(() => {
    const firstDow = (new Date(Date.UTC(year, monthIndex, 1)).getUTCDay() + 6) % 7; // Monday = 0
    const daysInMonth = new Date(Date.UTC(year, monthIndex + 1, 0)).getUTCDate();

    let draws = 0;
    let chosen = 0;
    let launched = 0;
    let activeDays = 0;
    let peak = 0;

    const monthCells: Array<{
      key: string;
      day: number;
      stats: HistoryDayStats;
    }> = [];

    for (let d = 1; d <= daysInMonth; d++) {
      const key = `${normalizedMonth}-${pad2(d)}`;
      const raw = days?.[key];
      const stats: HistoryDayStats = raw
        ? {
            draws: Math.max(0, raw.draws || 0),
            chosen: Math.max(0, raw.chosen || 0),
            launched: Math.max(0, raw.launched || 0),
          }
        : { draws: 0, chosen: 0, launched: 0 };

      draws += stats.draws;
      chosen += stats.chosen;
      launched += stats.launched;
      if (stats.draws > 0 || stats.chosen > 0 || stats.launched > 0) activeDays++;
      if (stats.draws > peak) peak = stats.draws;

      monthCells.push({ key, day: d, stats });
    }

    const padded: Array<null | (typeof monthCells)[number]> = [
      ...Array.from({ length: firstDow }, () => null),
      ...monthCells,
    ];

    return {
      cells: padded,
      summary: { draws, chosen, launched, activeDays },
      maxDraws: peak,
    };
  }, [year, monthIndex, normalizedMonth, days]);

  const selectedStats = selected ? days?.[selected] : undefined;

  return (
    <section className="hc-root" aria-label="抽卡历史日历" data-testid="history-calendar">
      {/* Month navigation */}
      <div className="hc-head">
        <div className="hc-nav" role="group" aria-label="切换月份">
          <button
            type="button"
            className="hc-nav-btn"
            aria-label="上个月"
            data-testid="history-cal-prev"
            disabled={normalizedMonth <= '1000-01'}
            onClick={() => onMonth(formatMonth(year, monthIndex - 1))}
          >
            <ChevronLeft size={16} aria-hidden="true" />
          </button>
          <strong className="hc-month-title" data-testid="history-cal-month">
            {year} 年 {monthIndex + 1} 月
          </strong>
          <button
            type="button"
            className="hc-nav-btn"
            aria-label="下个月"
            data-testid="history-cal-next"
            disabled={normalizedMonth >= '9999-12'}
            onClick={() => onMonth(formatMonth(year, monthIndex + 1))}
          >
            <ChevronRight size={16} aria-hidden="true" />
          </button>
        </div>

        <div className="hc-head-actions">
          {normalizedMonth !== currentMonthKey && (
            <button
              type="button"
              className="hc-chip-btn"
              data-testid="history-cal-today"
              onClick={() => onMonth(currentMonthKey)}
            >
              回到本月
            </button>
          )}
          {selected && (
            <button
              type="button"
              className="hc-chip-btn is-clear"
              data-testid="history-cal-clear"
              onClick={() => onSelect('')}
            >
              <RotateCcw size={12} aria-hidden="true" />
              <span>查看整月</span>
            </button>
          )}
        </div>
      </div>

      {/* Monthly summary (per-batch counts) */}
      <div className="hc-summary" aria-label="本月批次汇总" aria-busy={days === undefined} data-testid="history-cal-summary">
        <div className="hc-stat">
          <span className="hc-stat-label">本月抽卡批次</span>
          <strong className="hc-stat-val">{days ? summary.draws : '—'}</strong>
        </div>
        <div className="hc-stat">
          <span className="hc-stat-label">选中批次</span>
          <strong className="hc-stat-val">{days ? summary.chosen : '—'}</strong>
        </div>
        <div
          className="hc-stat"
          title="按批次统计在本应用内发起过启动请求的批次数，不代表实际 Steam 游玩记录"
        >
          <span className="hc-stat-label">发起启动</span>
          <strong className="hc-stat-val">{days ? summary.launched : '—'}</strong>
        </div>
        <div className="hc-stat">
          <span className="hc-stat-label">活跃天数</span>
          <strong className="hc-stat-val">{days ? summary.activeDays : '—'}</strong>
        </div>
      </div>

      {/* 7-column calendar grid */}
      <div className="hc-weekdays" aria-hidden="true">
        {WEEKDAYS.map((w) => (
          <span key={w}>{w}</span>
        ))}
      </div>

      <div className="hc-grid" role="grid" aria-label={`${year} 年 ${monthIndex + 1} 月抽卡日历`}>
        {cells.map((cell, idx) => {
          if (!cell) {
            return <span key={`pad-${idx}`} className="hc-pad" aria-hidden="true" />;
          }
          const { key, day, stats } = cell;
          const isSelected = selected === key;
          const isToday = key === todayKey;
          const hasActivity = stats.draws > 0 || stats.chosen > 0 || stats.launched > 0;
          const level = days ? heatLevel(stats.draws, maxDraws) : undefined;
          const desc = status ? `${key}：${status}` : hasActivity
            ? `${key}：抽卡 ${stats.draws} 批 · 选中 ${stats.chosen} 批 · 发起启动 ${stats.launched} 批（仅启动请求）`
            : `${key}：无抽卡记录`;

          return (
            <button
              key={key}
              type="button"
              className={`hc-day${isSelected ? ' is-selected' : ''}${isToday ? ' is-today' : ''}${hasActivity ? ' has-data' : ''}`}
              data-day={key}
              data-heat={level}
              aria-label={desc}
              aria-pressed={isSelected}
              aria-current={isToday ? 'date' : undefined}
              title={desc}
              ref={isSelected ? button => {
                // Keep the grid mounted during IPC. Only a keyboard move should take
                // focus, including when the destination is in a different month.
                if (button && keyboardTarget.current === key) {
                  keyboardTarget.current = '';
                  button.focus();
                }
              } : undefined}
              onKeyDown={event => {
                const step = arrowSteps[event.key];
                if (!step || event.altKey || event.ctrlKey || event.metaKey) return;
                event.preventDefault();
                const next = new Date(Date.UTC(year, monthIndex, day + step));
                if (next.getUTCFullYear() < 1000 || next.getUTCFullYear() > 9999) return;
                keyboardTarget.current = next.toISOString().slice(0, 10);
                onSelect(keyboardTarget.current);
              }}
              onClick={() => onSelect(isSelected ? '' : key)}
            >
              <span className="hc-day-num">{day}</span>
              <span className="hc-dots" aria-hidden="true">
                {stats.draws > 0 && <i className="hc-dot is-draw" />}
                {stats.chosen > 0 && <i className="hc-dot is-chosen" />}
                {stats.launched > 0 && <i className="hc-dot is-launch" />}
              </span>
            </button>
          );
        })}
      </div>

      {/* Selected day bar */}
      {selected && (
        <div className="hc-selected-bar" role="status" data-testid="history-cal-selected">
          <span className="hc-selected-text">
            已筛选 <strong>{selected}</strong>
            {status ? ' · ' + status : selectedStats
              ? ` · 抽卡 ${selectedStats.draws} 批 / 选中 ${selectedStats.chosen} 批 / 发起启动 ${selectedStats.launched} 批`
              : ' · 当日无记录'}
          </span>
          <button
            type="button"
            className="hc-selected-close"
            aria-label="清除日期筛选，显示所选月份的记录"
            onClick={() => onSelect('')}
          >
            <X size={13} aria-hidden="true" />
          </button>
        </div>
      )}

      {/* Legend & launch clarification */}
      <div className="hc-footer">
        <div className="hc-legend" aria-label="图例">
          <span className="hc-legend-item">
            <i className="hc-dot is-draw" aria-hidden="true" /> 抽卡
          </span>
          <span className="hc-legend-item">
            <i className="hc-dot is-chosen" aria-hidden="true" /> 选中批次
          </span>
          <span className="hc-legend-item">
            <i className="hc-dot is-launch" aria-hidden="true" /> 发起启动
          </span>
          <span className="hc-scale" aria-hidden="true" title="当日抽卡批次数热力">
            少
            <i className="hc-swatch" data-heat="0" />
            <i className="hc-swatch" data-heat="1" />
            <i className="hc-swatch" data-heat="2" />
            <i className="hc-swatch" data-heat="4" />
            多
          </span>
          <HelpTip label="日历统计说明" title="日历统计说明">
            <p>汇总按批次统计。「发起启动」只记录在本应用内请求启动的批次，不代表游戏已运行。</p>
            <p>再次点击已选日期或点「查看整月」，即可显示所选月份的记录。</p>
          </HelpTip>
        </div>
      </div>
    </section>
  );
}
