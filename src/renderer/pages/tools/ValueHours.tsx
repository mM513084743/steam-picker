import { useLayoutEffect, useRef, useState } from 'react';
import { SlidersHorizontal } from 'lucide-react';
import { unplayedForValue, validValueHours, valueHoursLabel } from '../../../core/value';
import type { GameView } from '../../../shared/types';
import { Modal } from '../../components/Modal';

// Keep the active rule visible beside the request preview. Editing is local:
// show exactly which minutes count before applying, with a separate reset.
export function ValueHours({hours, games, busy, onApply}: {
  hours:number; games:GameView[]; busy:boolean; onApply:(hours:number)=>void;
}) {
  const [editing,setEditing] = useState(false);
  const [draft,setDraft] = useState('');
  const input = useRef<HTMLInputElement>(null);
  useLayoutEffect(() => {
    if (editing) {
      input.current?.focus();
      input.current?.select();
    }
  },[editing]);
  const value = Number(draft);
  const valid = value > 0 && validValueHours(value);
  const apply = (next:number) => {
    if (busy) return;
    setEditing(false);
    if (hours !== next) onApply(next);
  };
  // Integer minutes must be strictly below the upper bound. Scale the
  // hundredths first to avoid e.g. 4.15 h becoming 249.00000000000003 min.
  const lastMinute = Math.ceil(Math.round(value * 100) * 3 / 5) - 1;
  return <>
    <button type="button" className="lo-btn lo-btn-outline value-hours" aria-haspopup="dialog"
      aria-disabled={busy} onClick={()=>{
        if (busy) return;
        setDraft(hours ? String(hours) : '');
        setEditing(true);
      }}>
      <SlidersHorizontal size={15} aria-hidden />没玩过 · {valueHoursLabel(hours)}
    </button>
    {editing && <Modal title="哪些游戏算没玩过？" size="sm" onClose={()=>setEditing(false)}>
      <form className="tool-stack value-hours-form" noValidate onSubmit={e=>{
        e.preventDefault();
        if (valid) apply(value);
      }}>
        <label className="tool-line">
          游玩时长低于
          <input className="input" ref={input} aria-label="时长上限（小时）" type="number" inputMode="decimal"
            value={draft} min="0.01" max="1000000" step="0.01" placeholder="例如 2.5"
            onChange={e=>setDraft(e.target.value)} aria-invalid={!!draft && !valid} aria-describedby="value-preview" />
          小时
        </label>
        <p role="status" id="value-preview">{valid ?
          (lastMinute === 0 ? '仅 0 分钟' : '0 至 ' + lastMinute + ' 分钟') +
            ' · 计入 ' + games.filter(g=>unplayedForValue(g,value)).length + ' 款自有游戏' :
          draft ? '请输入 0.01 到 100 万之间的小时数，最多两位小数。' : '当前设定为' + valueHoursLabel(hours) + '。'}</p>
        <p className="tool-secondary">仅影响当前档案的估值。时长未知不计入，调整时不联网。</p>
        <div className="tool-line value-hours-actions">
          {hours > 0 && <button type="button" className="tool-link" onClick={()=>apply(0)}>恢复仅 0 分钟</button>}
          <button type="button" className="btn btn-secondary" onClick={()=>setEditing(false)}>取消</button>
          <button type="submit" className="btn btn-primary" disabled={!valid || busy}>应用</button>
        </div>
      </form>
    </Modal>}
  </>;
}
