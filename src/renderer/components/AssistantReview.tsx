import { useEffect, useMemo, useState } from 'react';
import type { LibraryResponse } from '../../shared/types';
import type { ProposalReview } from '../../shared/assistant';
import { Modal } from './Modal';

// Keep long inventories navigable without mounting thousands of rows.
// Closing leaves the proposal pending. Only the two explicit decisions consume it.
export function AssistantReview({review,library,busy,message,onClose,decide}:{
  review:ProposalReview; library:LibraryResponse; busy:boolean; message?:string;
  onClose:()=>void; decide:(op:'dismiss'|'accept')=>void;
}) {
  const {label,summary,ids,excluded,blocked,expires} = review;
  const group = review.kind==='group';
  const [page,setPage] = useState(0);
  const [expired,setExpired] = useState(()=>Date.now()>=expires);
  const names = useMemo(()=>new Map(library.games.map(g=>[g.appid,g.name])),[library.games]);
  const last = Math.max(0,Math.ceil(ids.length/30)-1);
  const start = Math.min(page,last)*30;
  useEffect(()=>{
    const timer = window.setTimeout(()=>setExpired(true),Math.max(0,expires-Date.now()));
    return ()=>window.clearTimeout(timer);
  },[expires]);
  return <Modal title={group?'核对动态分组':'核对临时卡池'} onClose={onClose}>
    <div className="assistant-review">
      <span className="assistant-muted">来自「{label}」 · {new Date(expires).toLocaleTimeString('zh-CN')} 失效</span>
      <strong>{summary}</strong>
      {group && <span>分组会随游戏库更新。保存后可在「分组」修改或删除。</span>}
      <details open>
        <summary>{group?'符合条件':'可以抽取'} · {ids.length} 款</summary>
        <ol start={start+1} tabIndex={0}>
          {ids.slice(start,start+30).map(id=><li key={id}><bdi>{names.get(id)}</bdi> · {id}</li>)}
        </ol>
        {last>0 && <div className="assistant-line">
          <button className="btn btn-ghost btn-sm" disabled={!start} onClick={()=>setPage(start/30-1)}>上一页</button>
          <span aria-live="polite">{start/30+1} / {last+1}</span>
          <button className="btn btn-ghost btn-sm" disabled={page>=last} onClick={()=>setPage(page+1)}>下一页</button>
        </div>}
      </details>
      {!!excluded.length && <details>
        <summary>已排除 · {excluded.length} 款及原因</summary>
        <ol tabIndex={0}>{excluded.map((text,i)=><li key={i}><bdi>{text}</bdi></li>)}</ol>
      </details>}
      {!group && <span>抽卡会记入历史，不会启动游戏。</span>}
      {(expired || blocked || message) && <strong role="alert">{expired?'提案已过期。':blocked || message}</strong>}
      <div className="assistant-line">
        <button className="btn btn-secondary" disabled={busy} onClick={()=>decide('dismiss')}>放弃提案</button>
        <button className="btn btn-primary" disabled={busy || !!blocked || expired}
          onClick={()=>decide('accept')}>{group?'保存分组':'立即抽卡'}</button>
      </div>
    </div>
  </Modal>;
}
