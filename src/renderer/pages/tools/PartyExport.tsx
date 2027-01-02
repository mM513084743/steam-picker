import { useLayoutEffect, useMemo, useRef, useState } from 'react';
import { FileOutput } from 'lucide-react';
import { localDay } from '../../../core/cardRarity';
import { shareSelected, type Share } from '../../../core/party';
import type { GameView } from '../../../shared/types';
import { cleanError, getApi } from '../../api';

export function PartyPages({page,change,total,size}:{
  page:number;change:(n:number)=>void;total:number;size:number;
}) {
  const pages = Math.ceil(total/size);
  if (pages<=1) return null;
  return <div className="tool-line">
    <button disabled={page<=0} className="lo-btn" onClick={()=>change(page-1)}>上一页</button>
    第 {page+1} / {pages} 页
    <button disabled={page+1>=pages} className="lo-btn" onClick={()=>change(page+1)}>下一页</button>
  </div>;
}

export function includesGame(game:{appid:number;name:string},query:string) {
  const text = query.trim().toLowerCase();
  return !text || game.name.toLowerCase().includes(text) || String(game.appid).includes(text);
}

// The preview is an immutable copy. A change to the library while the dialog
// is open is caught by recomputing it from the active database before export.
export function PartyExport({games,profile,scanned,onClose,onSelection}:{
  onSelection:(selected:boolean)=>void;
  games:GameView[]; profile:number; scanned:boolean; onClose:(exported:boolean)=>void;
}) {
  const [query,setQuery] = useState('');
  const [selected,setSelected] = useState(new Set<number>());
  useLayoutEffect(() => { onSelection(selected.size > 0); },[selected.size,onSelection]);
  const [minutes,setMinutes] = useState(false);
  const [installed,setInstalled] = useState(false);
  const [preview,setPreview] = useState<Share>();
  const [page,setPage] = useState(0);
  const [reviewPage,setReviewPage] = useState(0);
  const heading = useRef<HTMLHeadingElement>(null);
  useLayoutEffect(() => { heading.current?.focus(); },[preview]);
  const [busy,setBusy] = useState(false);
  const [error,setError] = useState('');
  const visible = useMemo(()=>games.filter(game=>game.ownedByMe && includesGame(game,query)),[games,query]);
  const size = 12;
  const current = Math.min(page,Math.max(0,Math.ceil(visible.length/size)-1));
  const shown = visible.slice(current*size,(current+1)*size);
  const names = useMemo(()=>new Map(games.map(g=>[g.appid,g.name])),[games]);
  const toggle = (ids:number[],add:boolean)=>{
    const next = new Set(selected);
    for (const key of ids) { if (add) next.add(key); else next.delete(key); }
    setSelected(next);
  };
  const review = ()=>{
    setError('');
    try {
      setPreview(shareSelected(games,[...selected],localDay(new Date()),{minutes,installed:installed && scanned}));
      setReviewPage(0);
    } catch (e) { setError(cleanError(e)); }
  };
  const save = async()=>{
    if (!preview || busy) return;
    setBusy(true);
    setError('');
    try {
      const result = await getApi().party(profile,{op:'export',preview,minutes,installed:installed && scanned});
      if (result.exported) onClose(true);
    } catch (e) { setError(cleanError(e)); }
    finally { setBusy(false); }
  };
  return <section className="tool-stack tool-card" data-testid="party-export">
    <div className="tool-line">
      <h2 className="tool-grow" tabIndex={-1} ref={heading}>{preview ? '核对导出内容' : '勾选要分享的自有游戏'} · {selected.size} 款</h2>
      <button className="lo-btn" disabled={busy} onClick={()=>onClose(false)}>返回小队</button>
    </div>
    <p>清单会透露游戏偏好，只发给信任的人。导出的文件不含账号、密码、路径和备注。</p>
    {error && <p className="tool-error" role="alert">{error}</p>}
    {preview ? <>
      <div className="tool-line">
        <span className="tool-grow">日期 {preview.date} · 游戏名称仅供核对，不写入文件</span>
        <button className="lo-btn" disabled={busy} onClick={()=>{setPreview(undefined);setError('');}}>修改选择</button>
        <button className="lo-btn lo-btn-primary" disabled={busy} onClick={()=>void save()}>
          <FileOutput size={16} aria-hidden />导出 JSON
        </button>
      </div>
      <table className="tool-table"><thead><tr><th>游戏</th><th>AppID</th>
        {installed && <th>已完整安装</th>}{minutes && <th>游玩分钟</th>}</tr></thead>
        <tbody>{preview.games.slice(reviewPage*size,(reviewPage+1)*size).map(g=><tr key={g.appid}>
          <td>{names.get(g.appid) ?? '未知游戏'}</td><td>{g.appid}</td>
          {installed && <td>{g.installed ? '是' : '否'}</td>}
          {minutes && <td>{g.minutes ?? '不提供'}</td>}
        </tr>)}</tbody>
      </table>
      <PartyPages page={reviewPage} change={setReviewPage} total={preview.games.length} size={size}/>
    </> : <>
      <div className="tool-line">
        <span>默认只含日期和 AppID</span>
        <label><input type="checkbox" checked={minutes} onChange={e=>setMinutes(e.target.checked)}/> 附带已知时长</label>
        <label><input type="checkbox" disabled={!scanned} checked={installed && scanned}
          onChange={e=>setInstalled(e.target.checked)}/> 附带安装状态{!scanned && '（需先扫描）'}</label>
      </div>
      <div className="tool-line">
        <input className="input tool-grow" value={query} aria-label="搜索要分享的游戏" placeholder="游戏名或 AppID"
          onChange={e=>{setQuery(e.target.value);setPage(0);}} />
        <button className="lo-btn" disabled={!shown.length} onClick={()=>toggle(shown.map(g=>g.appid),true)}>勾选本页</button>
        <button className="lo-btn" disabled={!selected.size} onClick={()=>setSelected(new Set())}>清空选择</button>
        <button className="lo-btn lo-btn-primary" disabled={!selected.size} onClick={review}>预览清单</button>
      </div>
      <div className="party-picks">{shown.map(g=><label key={g.appid}>
        <input type="checkbox" checked={selected.has(g.appid)} onChange={e=>toggle([g.appid],e.target.checked)}/>
        <span>{g.name} <span className="tool-secondary">· {g.appid}</span></span>
      </label>)}</div>
      {!shown.length && <p>没有匹配的自有游戏。</p>}
      <PartyPages page={current} change={setPage} total={visible.length} size={size}/>
    </>}
  </section>;
}
