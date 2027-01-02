import { useMemo, useState } from 'react';
import { ShieldCheck } from 'lucide-react';
import { searchRank } from '../../core/librarySearch';
import { isGameLike } from '../../core/picker';
import { assistantOptions, type AssistantAction, type AssistantRight } from '../../shared/assistant';
import type { LibraryResponse } from '../../shared/types';
import { HelpTip } from './HelpTip';

// Primary task: name a client and choose a game. The radio group is explicit,
// the optional permissions stay quiet, and only the confirm button uses the
// primary accent. Avoid rendering a 20k-option inventory in the DOM.
export function AssistantGrantForm({library,busy,onGrant}:{
  library:LibraryResponse; busy:boolean; onGrant:(action:AssistantAction)=>void;
}) {
  const [label,setLabel] = useState('');
  const [whole,setWhole] = useState(false);
  const [query,setQuery] = useState('');
  const [picked,setPicked] = useState<number>();
  const [rights,setRights] = useState<AssistantRight[]>([]);
  const games = useMemo(()=>library.games.filter(g=>isGameLike(g) && g.appid!==480 &&
    Number.isInteger(g.appid) && g.appid>0 && g.appid<=0xffffffff),[library.games]);
  const showing = useMemo(()=>{
    const q = query.trim().toLowerCase();
    if (!q) return games.slice(0,50);
    return games.map(g=>({g,rank:searchRank(g,q)})).filter(item=>item.rank>=2)
      .sort((a,b)=>b.rank-a.rank || a.g.appid-b.g.appid).slice(0,50).map(item=>item.g);
  },[games,query]);
  const chosen = showing.find(g=>g.appid===picked);
  const canLaunch = !!library.install?.ok && (whole
    ? games.some(g=>g.playable && g.fullyInstalled) : !!chosen?.playable && chosen.fullyInstalled);
  const target = whole ? 'library' : chosen?.appid;
  const allowed = !!target && !!games.length && !!label.trim() && (!rights.includes('launch') || canLaunch);
  const scope = (all:boolean)=>{
    setWhole(all);
    setRights([]);
    setPicked(undefined);
    setQuery('');
  };
  const advanced = assistantOptions.filter(o=>o.id.startsWith('propose'));
  const selected = advanced.filter(o=>rights.includes(o.id)).length;
  return <section className="assistant-card assistant-form">
    <div className="assistant-line">
      <h2>连接 AI 客户端</h2>
      <HelpTip label="了解授权和隐私" title="哪些内容会交给 AI">
        <p>使用支持本机 MCP 的客户端。基础授权能查游戏数量、编号、原名和商店标签。仅提供授权时的快照。</p>
        <p>不会提供账号、登录凭据、密钥、真实路径、私人备注、联机清单或存档。启动请求仅接受已授权的游戏编号，不能安装游戏或运行任意命令。</p>
        <p>称呼只方便你识别，无法验证软件身份。拿到配置的程序拥有相同权限。换游戏或更新快照时，请先撤销旧授权。</p>
      </HelpTip>
    </div>
    <label className="assistant-field">客户端称呼
      <input className="input" placeholder="给这个客户端取个名字" aria-label="客户端称呼"
        value={label} disabled={busy} maxLength={28} onChange={e=>setLabel(e.target.value)} />
    </label>
    <div className="assistant-range">
      <div className="assistant-line" role="radiogroup" aria-label="可查询的游戏">
        <label><input type="radio" name="assistant-target" checked={!whole} disabled={busy}
          onChange={()=>scope(false)} />仅一款游戏</label>
        <label><input type="radio" name="assistant-target" checked={whole} disabled={busy}
          onChange={()=>scope(true)} />本档案全部游戏（{games.length}）</label>
      </div>
      {!whole && <div className="assistant-picker">
        <input className="input" type="search" aria-label="搜索要授权的游戏" placeholder="游戏名或 AppID"
          value={query} maxLength={64} disabled={busy} onChange={e=>{
            setQuery(e.target.value);
            setPicked(undefined);
            setRights([]);
          }} />
        <select className="select" aria-label="选择要授权的游戏" value={chosen?.appid ?? ''} disabled={busy}
          onChange={e=>{setPicked(Number(e.target.value) || undefined);setRights([]);}}>
          <option value="">{!showing.length ? '没有匹配的游戏' : showing.length===50 ? '选择游戏 · 前 50 项' : '选择游戏'}</option>
          {showing.map(g=><option key={g.appid} value={g.appid}>{g.name} · {g.appid}</option>)}
        </select>
      </div>}
      <p className="assistant-muted">基础资料包含游戏编号、原名和商店标签。</p>
    </div>
    <fieldset className="assistant-permissions">
      <legend>额外权限 <span className="assistant-muted">按需勾选</span></legend>
      {assistantOptions.filter(o=>!o.id.startsWith('propose')).map(o=>{
        const restricted = !whole && o.libraryOnly;
        const unavailable = o.id==='launch' && !canLaunch;
        return <label key={o.id} className={o.id==='launch' ? 'assistant-launch' : undefined}>
          <input type="checkbox" disabled={busy || restricted || unavailable}
            checked={rights.includes(o.id)} aria-label={o.label}
            aria-describedby={'assistant-option-'+o.id}
            onChange={e=>setRights(e.target.checked ? [...rights,o.id] : rights.filter(r=>r!==o.id))} />
          <span>{o.label}</span>
          <span className="assistant-muted" id={'assistant-option-'+o.id}>{restricted ?
            (o.id==='groups' ? '编号和成员 · 仅全库可用' : '试抽不写历史 · 仅全库可用') :
            unavailable && (!!target || !library.install?.ok) ? '请先扫描安装情况，选择已完整安装的游戏' : o.detail}</span>
        </label>;
      })}
      {whole && <details className="assistant-advanced">
        <summary>高级操作 · 需本机确认{selected>0 && ' · 已选 '+selected+' 项'}</summary>
        {advanced.map(o=><label key={o.id}>
          <input type="checkbox" aria-label={o.label} disabled={busy} checked={rights.includes(o.id)}
            aria-describedby={'assistant-option-'+o.id}
            onChange={e=>setRights(e.target.checked ? [...rights,o.id] : rights.filter(r=>r!==o.id))} />
          <span>{o.label}</span>
          <span className="assistant-muted" id={'assistant-option-'+o.id}>{o.detail}</span>
        </label>)}
      </details>}
    </fieldset>
    <div className="assistant-line assistant-apply">
      <button className="btn btn-primary" data-testid="assistant-grant" disabled={busy || !allowed}
        onClick={()=>{if(target && allowed) onGrant({op:'grant',label,target,rights});}}>
        <ShieldCheck size={16} aria-hidden/>授权客户端
      </button>
      <span className="assistant-muted">{rights.length ? '基础资料 + '+rights.length+' 项额外权限' : '仅基础资料'}</span>
    </div>
  </section>;
}
