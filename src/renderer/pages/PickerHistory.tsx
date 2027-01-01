import { useEffect, useRef, useState } from 'react';
import { recentBatchLimit, type Batch, type PickState, type Preferences } from '../../core/batch';
import { localDay } from '../../core/cardRarity';
import type { GameView, PickerMeta } from '../../shared/types';
import { cleanError, getApi } from '../api';
import { formatDateTime } from '../lib/format';
import { batchSceneName } from '../lib/poolBanner';
import { HistoryCalendar } from './HistoryCalendar';
import { CalendarSlip } from '../components/Almanac';
import { HistoryReport } from './HistoryReport';

// Keep just the cursor on the page. Closing the drawer discards the loaded
// results and cancels their delivery, without forgetting the selected day.
type View = {
  tab: 'recent' | 'calendar' | 'report';
  month: string;
  date: string;
  offset: number;
  followToday?: boolean;
};

export function initialHistoryView(): View {
  return { tab: 'recent', month: localDay(new Date()).slice(0, 7), date: '', offset: 0, followToday: true };
}

export function calendarView(day: string, selected: boolean): View {
  return { tab: 'calendar', month: day.slice(0, 7), date: selected ? day : '', offset: 0 };
}

type Archive = { data: PickState } | { error: string };

export function loadCalendar(profile: number, { month, date, offset }: Pick<View, 'month' | 'date' | 'offset'>,
  deliver: (result: Archive) => void) {
  let live = true;
  async function read() {
    try {
      const data = await getApi().batchCommand(profile, { op: 'load', month, date, offset });
      if (!data?.days || !Array.isArray(data.history)) throw Error('未收到完整的日历记录');
      if (live) deliver({ data });
    } catch (error) {
      if (live) deliver({ error: cleanError(error) });
    }
  }
  void read();
  return () => { live = false; };
}

interface Props {
  profile: number;
  today: string;
  custom: Preferences['custom'];
  onDaily: () => void;
  view: View;
  onView: (view: View) => void;
  recent: Batch[];
  legacy: PickerMeta['history'];
  byId: ReadonlyMap<number, GameView>;
  current?: string;
  busy: boolean;
  timeline: (string | null)[];
  outsideRange: (batch: Batch) => boolean;
  onDetail: (id: number, source?: Batch) => void;
  onRestore: (batch: Batch) => void;
}

export function PickerHistory({
  profile, today, custom, onDaily, view, onView, recent, legacy, byId, current, busy, timeline, outsideRange, onDetail, onRestore,
}: Props) {
  const { tab, date, offset } = view;
  const calendar = tab === 'calendar';
  const calendarTab = useRef<HTMLButtonElement>(null);
  // The picker can stay mounted for months before the drawer first opens.
  // Pin explicit dates, report links and pages to the month they came from.
  const currentMonth = today.slice(0, 7);
  const month = view.followToday ? currentMonth : view.month;
  const showMonth = (m: string) => onView({ ...calendarView(m, false), followToday: m === currentMonth });
  const showPage = (offset: number) => onView({ tab: 'calendar', month, date, offset });
  const [result, setResult] = useState<{ profile: number; view: View; month: string; archive: Archive }>();
  // History remains readable during a write. Refresh the same page when it settles.
  useEffect(() => {
    if (view.tab !== 'calendar') return;
    return loadCalendar(profile, { month, date: view.date, offset: view.offset },
      archive => setResult({ profile, view, month, archive }));
  }, [profile, view, month, busy]);
  const page = result?.profile === profile && result.view === view && result.month === month
    ? result.archive : undefined;
  const archive = page && 'data' in page ? page.data : undefined;
  const failed = page && 'error' in page;
  const tabs = (
    <div className="history-tabs" role="group" aria-label="历史视图">
      <button aria-pressed={tab === 'recent'} onClick={() => onView({ ...view, tab: 'recent' })}>最近记录</button>
      <button ref={calendarTab} aria-pressed={calendar} onClick={() => !calendar && onView({ ...view, month, tab: 'calendar' })}>日历</button>
      <button aria-pressed={tab === 'report'} onClick={() => onView({ ...view, tab: 'report' })}>回顾</button>
    </div>
  );
  if (tab === 'report') return (
    <>
      {tabs}
      <HistoryReport key={profile} profile={profile} today={today} custom={custom} byId={byId}
        busy={busy} onDetail={onDetail} onDaily={onDaily} onCalendar={(day, selected) => {
          onView(calendarView(day, selected));
          calendarTab.current?.focus({ preventScroll: true });
          calendarTab.current?.closest('dialog')?.scrollTo(0, 0);
        }} />
    </>
  );
  return (
    <>
      {tabs}
      {calendar ? <>
        <HistoryCalendar today={today} month={month} selected={date} days={failed ? null : archive?.days}
          onMonth={showMonth} onSelect={d => d ? onView(calendarView(d, true)) : showMonth(month)} />
        <CalendarSlip day={date || (month === currentMonth ? today : undefined)}
          selected={!!date} busy={busy} onDaily={onDaily} />
        <p>按抽卡日期统计批次，记录按时间从新到旧排列。</p>
        {failed ? (
          <div className="pk-tags" role="alert">
            日历读取失败{page.error && ' · ' + page.error}
            <button type="button" onClick={() => {
              calendarTab.current?.focus({ preventScroll: true });
              onView({ ...view });
            }}>重试</button>
          </div>
        ) : !archive ? <span role="status">读取中……</span> : !archive.history.length ? '这段时间没有抽卡记录。' : null}
        {(offset > 0 || archive?.more) && <div className="pk-tags">
          <button disabled={!offset} onClick={() => showPage(offset - 50)}>上一页</button>
          <span>第 {1 + offset/50} 页</span>
          <button disabled={!archive?.more} onClick={() => showPage(offset + 50)}>下一页</button>
        </div>}
      </> : <p>最近 200 批 · 恢复其他批次会载入当时的抽卡条件。</p>}
      {!calendar && !recent.length && !legacy.length && <p>还没有抽卡记录。</p>}
      {(calendar ? archive?.history ?? [] : recent.slice(0, recentBatchLimit)).map((h) => (
        <div className="pk-rule" data-batch-key={h.key} key={h.key}>
          <small>
            {formatDateTime(h.at)} · {batchSceneName(h)} · 候选 {h.count} 款
          </small>
          <div className="pk-tags">
            {h.items.map((x) => (
              <button
                title={'权重 ' + x.weight.toFixed(2)}
                className={h.chosen === x.id ? 'marked' : ''}
                key={x.id}
                onClick={() => onDetail(x.id, h)}
              >
                {x.name}
                {x.rarity && ' · ' + x.rarity}{h.launched === x.id ? ' · 已发起启动' : h.chosen === x.id ? ' · 已选' : ''}
              </button>
            ))}
          </div>
          <button className="pk-outline" disabled={busy} onClick={() => onRestore(h)}>
            {h.key === current ? "当前批次" : timeline.includes(h.key) ? "跳至本批" :
              outsideRange(h) ? "退出筛选并恢复本批" : "恢复本批"}
          </button>
        </div>
      ))}
      {!calendar && !!legacy.length && <h3>旧版单款抽卡</h3>}
      {!calendar && legacy.map((x) => (
        <button
          key={x.id}
          className="pk-link"
          disabled={!byId.has(x.appid)}
          onClick={() => onDetail(x.appid)}
        >
          {x.name}
          <small>{formatDateTime(x.drawnAt)}</small>
        </button>
      ))}
    </>
  );
}
