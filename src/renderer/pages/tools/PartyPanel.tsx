import { useEffect, useMemo, useState } from 'react';
import { FileInput, FileOutput, Users } from 'lucide-react';
import { localDay } from '../../../core/cardRarity';
import type { PickState } from '../../../core/batch';
import { drawSummary } from '../../../core/libraryOverview';
import { checkedSquad, emptySquad, filteredParty, memberName, modes, ownerships, partyCandidates,
  squadMatches, type Member, type Ownership, type Squad } from '../../../core/party';
import type { GameView } from '../../../shared/types';
import { cleanError, getApi } from '../../api';
import { HelpTip } from '../../components/HelpTip';
import { includesGame, PartyExport, PartyPages } from './PartyExport';

export type PartyDraw = (games:GameView[],immersive:boolean,label:string)=>void;
type Props = {
  games:GameView[];profile:number;scanned:boolean;pick:PickState|null;now:number;
  onOpen:(id:number)=>void;onDraw:PartyDraw;drawError:string;
};
const pageSize = 20;

// One optional pinned squad per profile. Drafts remain on the mounted library
// page during a draw. Nothing in this view writes to personal ownership.
export function PartyPanel({games,profile,scanned,pick,now,onOpen,onDraw,drawError}:Props) {
  const [squad,setSquad] = useState<Squad>(emptySquad);
  const [busy,setBusy] = useState(true);
  const [error,setError] = useState('');
  const [note,setNote] = useState('');
  const [saved,setSaved] = useState(false);
  const [changed,setChanged] = useState(false);
  const [sharing,setSharing] = useState(false);
  const [alias,setAlias] = useState('');
  const [query,setQuery] = useState('');
  const [page,setPage] = useState(0);
  const {members,mode,ownership} = squad;
  useEffect(()=>{
    let live = true;
    void getApi().party(profile,{op:'load'}).then(result=>{
      if (!live) return;
      setSquad(result.squad ?? emptySquad());
      setSaved(!!result.saved);
    }).catch(e=>{if (live) {setSaved(true);setError(cleanError(e));}})
      .finally(()=>{if (live) setBusy(false);});
    return ()=>{live=false;};
  },[profile]);

  const day = localDay(new Date(now*1000));
  const active = members.filter(f=>f.active).length;
  const matches = useMemo(()=>squadMatches(games,members,day),[games,members,day]);
  const results = useMemo(()=>filteredParty(matches,{mode,ownership},scanned)
    .filter(row=>includesGame(row,query)),[matches,mode,ownership,scanned,query]);
  const candidates = useMemo(()=>partyCandidates(games,results,{mode,ownership}),[games,results,mode,ownership]);
  const summary = useMemo(()=>drawSummary(candidates,pick,now),[candidates,pick,now]);
  const library = useMemo(()=>new Set(games.map(g=>g.appid)),[games]);
  const current = Math.min(page,Math.max(0,Math.ceil(results.length/pageSize)-1));
  const update = (value:Squad)=>{
    setSquad(value);
    setChanged(true);
    setPage(0);
    setNote('');setError('');
  };
  const run = async(action:'save'|'clear'|'import',replace?:Member)=>{
    if (busy) return;
    setBusy(true);setNote('');setError('');
    try {
      if (action==='import') {
        const label = replace?.label ?? memberName(alias);
        if (!replace && members.some(m=>m.label===label)) throw Error('小队中已有这位好友，请点对应的“更新清单”。');
        const {list} = await getApi().party(profile,{op:'import'});
        if (!list) return;
        const updated = replace ? members.map(m=>m===replace ? {...m,list} : m) :
          [...members,{label,list,active:true}];
        update(checkedSquad({...squad,members:updated}));
        if (!replace) setAlias('');
      } else {
        const result = await getApi().party(profile,action==='save' ? {op:action,squad} : {op:action});
        if (result.saved === undefined) return;
        if (!result.saved) {
          setSquad(emptySquad());
          setAlias('');setQuery('');setPage(0);
        }
        setChanged(false);setSaved(result.saved);
        setNote(result.saved ? '已保存到当前档案，数据库备份也会包含这些清单。' : '已清空小队。');
      }
    } catch(e) { setError(cleanError(e)); }
    finally { setBusy(false); }
  };
  const draw = (immersive:boolean)=>{
    if (busy || !summary.drawable) return;
    onDraw(candidates,immersive,'联机抽选 · ' + (active+1) + ' 人 · ' +
      (mode==='any' ? ownerships[ownership] : modes[mode]));
  };
  if (sharing) return <PartyExport games={games} profile={profile} scanned={scanned}
    onClose={exported=>{setSharing(false);setNote(exported ? '清单已保存到本机。请自行交给好友。' : '');}}/>;

  return <div className="tool-stack" data-testid="party-tool">
    <div className="tool-notice">
      <span className="tool-grow">只用好友主动分享的清单，不读取 Steam 好友关系。</span>
      <HelpTip title="联机清单与隐私" label="小队说明">
        清单可能只含部分游戏。没列出不代表没有，家庭共享也不能确认独立副本。
        称呼只在本机使用。导入后临时保留，离开工具或换档后未保存的更改会丢失。
        保存小队需先征得好友同意，清单将替换本档案原小队并进入数据库备份。
        清空小队不会删除原文件或旧备份。
      </HelpTip>
      <button className="lo-btn" disabled={busy} onClick={()=>{setSharing(true);setError('');}}>
        <FileOutput size={15} aria-hidden />制作我的清单
      </button>
    </div>
    <section className="tool-card">
      <div className="tool-line">
        <h2 className="tool-grow"><Users size={17} aria-hidden /> 我的队伍 · {active+1} 人</h2>
        <span className="tool-secondary">{changed ? (saved ? '有更改尚未保存' : '本次临时使用') : saved ? '已保存' : '含我自己'}</span>
        <button className="lo-btn" disabled={busy || !changed || !members.length} onClick={()=>void run('save')}>保存小队</button>
        {(saved || members.length>0) && <button className="lo-btn" disabled={busy} onClick={()=>void run('clear')}>清空小队</button>}
      </div>
      {members.map(m=><div className="tool-row tool-line" key={m.label}>
        <label className="tool-grow"><input type="checkbox" disabled={busy} checked={m.active}
          onChange={e=>update({...squad,members:members.map(f=>f===m ? {...f,active:e.target.checked} : f)})}/> {m.label}</label>
        <span className="tool-secondary">{m.list.games.length} 款 · {m.list.date}</span>
        <button className="lo-btn" disabled={busy} onClick={()=>void run('import',m)}>更新清单</button>
        <button className="lo-btn" disabled={busy}
          onClick={()=>update({...squad,members:members.filter(f=>f!==m)})}>移出</button>
      </div>)}
      {members.length<15 && <div className="tool-line">
        <input className="input tool-grow" disabled={busy} aria-label="好友的本地称呼" maxLength={24}
          value={alias} onChange={e=>setAlias(e.target.value)} placeholder="给好友取个称呼，只在本机显示" />
        <button className="lo-btn lo-btn-primary" disabled={busy || !alias.trim()} onClick={()=>void run('import')}>
          <FileInput size={15} aria-hidden />导入好友清单
        </button>
      </div>}
      {busy && <p role="status">正在处理清单…</p>}
      {note && <p role="status">{note}</p>}
      {error && <p className="tool-error" role="alert">{error}</p>}
    </section>
    {!active ? <section className="tool-card">
      <h2>{members.length ? '勾选这次参加的好友' : '看看今晚能一起玩什么'}</h2>
      <p className="tool-secondary">让好友在「制作我的清单」中勾选游戏并发给你 JSON。导入后即可匹配，无需登录。</p>
    </section> : <section className="tool-card" data-testid="party-results">
      <div className="tool-line">
        <select className="select" aria-label="联机条件" disabled={busy} value={ownership}
          onChange={e=>{
            const value = e.target.value as Ownership;
            update({...squad,ownership:value,mode:value==='host' && (mode==='coop' || mode==='pvp') ? 'any' : mode});
          }}>
          {Object.entries(ownerships).map(([key,name])=><option key={key} value={key}>{name}</option>)}
        </select>
        <select className="select" aria-label="联机玩法" value={mode} disabled={busy}
          onChange={e=>update({...squad,mode:e.target.value as Squad['mode']})}>
          <option value="any">{ownership==='host' ? '本地或远程同乐' : '不限玩法'}</option>
          {Object.entries(modes).filter(([key])=>ownership!=='host' || key==='local' || key==='remote')
            .map(([key,name])=><option key={key} value={key}>{name}</option>)}
        </select>
        <input className="input tool-grow" value={query} placeholder="筛选游戏名或 AppID" aria-label="搜索联机游戏"
          onChange={e=>{setQuery(e.target.value);setPage(0);}}/>
      </div>
      <div className="tool-line">
        <h2 className="tool-grow" data-testid="party-count">匹配 {results.length} 款
          {ownership!=='oneShort' && <span className="tool-secondary">可抽 {summary.drawable ?? '…'} 款</span>}
        </h2>
        {ownership!=='oneShort' && <>
          <button data-testid="party-draw" className="lo-btn lo-btn-primary" disabled={busy || !summary.drawable}
            onClick={()=>draw(false)}>普通抽选</button>
          <button data-testid="party-immersive" className="lo-btn" disabled={busy || !summary.drawable}
            onClick={()=>draw(true)}>沉浸撕包</button>
        </>}
      </div>
      <div className="tool-line tool-secondary">
        {ownership==='oneShort' ? '仅供核对。缺一人列出，不代表对方没有这款游戏。' :
          ownership==='host' ? '只要求我拥有。请核对座位数和远程同乐条件。' :
          '清单不保证联机名额或独立副本。开玩前请核对玩法和人数。'}
        <HelpTip title="如何匹配" label="联机筛选说明">
          玩法按已同步的商店资料筛选，未标明不等于不支持。不限玩法也会列出单人游戏。
          只计自己拥有的游戏。没玩过要求所有人明确为零分钟，已安装要求所有人都提供完整安装信息。
          只抽筛选结果，沿用个人的排除、反馈和冷却规则。普通抽选和沉浸撕包范围相同。
        </HelpTip>
      </div>
      {ownership!=='oneShort' && (drawError || summary.reason) && <p className="tool-secondary">{drawError || summary.reason}</p>}
      {!results.length && <p>{ownership==='installedTogether' && !scanned ? '先扫描本机游戏安装情况。' :
        mode!=='any' ? '未找到符合玩法的游戏。可以更新商店资料或改选其他玩法。' : '没有符合条件的游戏，试试更改筛选。'}</p>}
      {!!results.length && <table className="tool-table party-table"><thead><tr>
        <th>游戏</th><th>商店标注</th><th>{ownership==='oneShort' ? '未列出' : '清单覆盖'}</th>
      </tr></thead><tbody>
        {results.slice(current*pageSize,(current+1)*pageSize).map(row=><tr key={row.appid}>
          <td>{library.has(row.appid) ? <button className="tool-link" onClick={()=>onOpen(row.appid)}>{row.name}</button> : row.name}
            {row.shared && ' · 仅家庭共享'}</td>
          <td>{row.match.map(m=>modes[m.mode]).join('、') || '未标明'}</td>
          <td>{ownership==='oneShort' ? row.missing.join('、') : (row.listed + Number(row.owned))+' / '+(active+1)}</td>
        </tr>)}
      </tbody></table>}
      <PartyPages page={current} change={setPage} total={results.length} size={pageSize}/>
    </section>}
  </div>;
}
