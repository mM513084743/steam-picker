import { useEffect, useState } from 'react';
import { recentBatchLimit, type Batch, type PickState } from '../../core/batch';
import { localDay } from '../../core/cardRarity';
import type { GameView, PickerMeta } from '../../shared/types';
import { cleanError, getApi } from '../api';
import { formatDateTime } from '../lib/format';
import { HistoryCalendar } from './HistoryCalendar';

// Keep just the cursor on the page. Closing the drawer discards the loaded
// results and cancels their delivery, without forgetting the selected day.
export function initialHistoryView() {
  return { calendar:false, month:localDay(new Date()).slice(0, 7), date:'', offset:0 };
}

type View = ReturnType<typeof initialHistoryView>;

interface Props {
  profile: number;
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
  profile, view, onView, recent, legacy, byId, current, busy, timeline, outsideRange, onDetail, onRestore,
}: Props) {
  const { calendar, month, date, offset } = view;
  const [result, setResult] = useState<{ profile: number; view: View; data?: PickState | null; error?: string }>();
  useEffect(() => {
    if (!view.calendar) return;
    let live = true;
    const { month, date, offset } = view;
    getApi().batchCommand(profile, { op:'load', month, date, offset })
      .then(data => { if (live) setResult({ profile, view, data }); })
      .catch(error => { if (live) setResult({ profile, view, error:cleanError(error) }); });
    return () => { live = false; };
  }, [profile, view]);
  const page = result?.profile === profile && result.view === view ? result : undefined;
  const archive = page?.data;
  const archiveError = page?.error;
  return (
    <>
      <div className="pk-tags">
        <button aria-pressed={!calendar} onClick={() => calendar && onView({ ...view, calendar:false })}>最近记录</button>
        <button aria-pressed={calendar} onClick={() => !calendar && onView({ ...view, calendar:true })}>日历</button>
      </div>
      {calendar ? <>
        <HistoryCalendar month={month} selected={date} days={archive?.days ?? {}}
          onMonth={m => onView({ ...view, month:m, date:'', offset:0 })}
          onSelect={d => onView({ ...view, date:d === date ? '' : d, offset:0 })} />
        <p>按抽卡日期统计批次，记录按时间从新到旧排列。</p>
        {archiveError || (!archive ? '读取中……' : !archive.history.length ? '这段时间没有抽卡记录。' : null)}
        {(offset > 0 || archive?.more) && <div className="pk-tags">
          <button disabled={!offset} onClick={() => onView({ ...view, offset:offset - 50 })}>上一页</button>
          <span>第 {1 + offset/50} 页</span>
          <button disabled={!archive?.more} onClick={() => onView({ ...view, offset:offset + 50 })}>下一页</button>
        </div>}
      </> : <p>最近 200 批 · 恢复其他批次会载入当时的抽卡条件。</p>}
      {!calendar && !recent.length && !legacy.length && <p>还没有抽卡记录。</p>}
      {(calendar ? archive?.history ?? [] : recent.slice(0, recentBatchLimit)).map((h) => (
        <div className="pk-rule" data-batch-key={h.key} key={h.key}>
          <small>
            {formatDateTime(h.at)} · {h.scene.name} · 参与抽卡 {h.count} 款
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
