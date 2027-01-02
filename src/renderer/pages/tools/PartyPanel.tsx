import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { ToolNavigation } from './useToolNavigation';
import { FileInput, FileOutput, Users, UserRoundPlus, ArrowRight } from 'lucide-react';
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
  tools: ToolNavigation;
  games:GameView[];profile:number;scanned:boolean;pick:PickState|null;now:number;
  onOpen:(id:number)=>void;onDraw:PartyDraw;drawError:string;
};
const pageSize = 20;

export function PartyNotice() {
  return <div className="tool-notice">
    <span>只用好友主动分享的清单，不读取 Steam 好友关系。</span>
    <HelpTip title="联机清单与隐私" label="小队说明">
      清单可能只含部分游戏。没列出不代表没有，家庭共享也不能确认独立副本。
      称呼只在本机使用。导入后临时保留，离开工具或换档后未保存的更改会丢失。
      保存小队需先征得好友同意，清单将替换本档案原小队并进入数据库备份。
      清空小队不会删除原文件或旧备份。
    </HelpTip>
  </div>;
}

// One optional pinned squad per profile. Drafts remain on the mounted library
// page during a draw. Nothing in this view writes to personal ownership.
export function PartyPanel({games,profile,scanned,pick,now,onOpen,onDraw,drawError,tools}:Props) {
  const { setDraft } = tools;
  const [squad,setSquad] = useState<Squad>(emptySquad);
  const [busy,setBusy] = useState(true);
  const [error,setError] = useState('');
  const [note,setNote] = useState('');
  const [saved,setSaved] = useState<Squad | 'unreadable'>();
  const shareTrigger = useRef<HTMLButtonElement>(null);
  const restoreFocus = useRef(false);
  const [sharing,setSharing] = useState(false);
  const [exporting,setExporting] = useState(false);
  const [alias,setAlias] = useState('');
  const [query,setQuery] = useState('');
  const [page,setPage] = useState(0);
  const {members,mode,ownership} = squad;
  // Lists are immutable. Compare at most 15 member records, never rescan
  // 100,000 games to see whether a checkbox or filter was toggled back.
  const changed = !saved || saved === 'unreadable' ? !!members.length :
    saved.mode !== mode || saved.ownership !== ownership || saved.members.length !== members.length ||
    members.some((member,index) => {
      const before = saved.members[index];
      return before.label !== member.label || before.active !== member.active || before.list !== member.list;
    });
  const editing = !!alias.trim() || changed;
  useLayoutEffect(() => {
    if (!sharing && restoreFocus.current) {
      shareTrigger.current?.focus();
      restoreFocus.current = false;
    }
  }, [sharing]);
  useLayoutEffect(() => {
    setDraft(exporting ? (editing ? 'both' : 'export') : editing ? 'squad' : undefined);
    return () => setDraft(undefined);
  },[editing,exporting,setDraft]);
  useEffect(()=>{
    let live = true;
    void getApi().party(profile,{op:'load'}).then(result=>{
      if (!live) return;
      setSquad(result.squad ?? emptySquad());
      setSaved(result.squad);
    }).catch(e=>{if (live) {setSaved('unreadable');setError(cleanError(e));}})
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
        const next = {...squad,members:updated};
        // The IPC already returned a validated list and the alias is trimmed.
        // Check squad-wide limits while retaining unchanged list identities.
        checkedSquad(next);
        update(next);
        if (!replace) setAlias('');
      } else {
        const result = await getApi().party(profile,action==='save' ? {op:action,squad} : {op:action});
        if (result.saved === undefined) return;
        if (!result.saved) {
          setSquad(emptySquad());
          setAlias('');setQuery('');setPage(0);
        }
        setSaved(result.saved ? squad : undefined);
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
  const closeExport = (exported: boolean) => {
    const close = () => {
      restoreFocus.current = true;
      setSharing(false);
      setExporting(false);
      setNote(exported ? '清单已保存到本机。请自行交给好友。' : '');
    };
    if (exported) close();
    else tools.leave(close,true);
  };
  if (sharing) return <PartyExport games={games} profile={profile} scanned={scanned}
    onSelection={setExporting} onClose={closeExport}/>;

  const welcome = !members.length && !saved;
  const share = <button ref={shareTrigger} className="lo-btn" disabled={busy} onClick={()=>{setSharing(true);setError('');}}>
    <FileOutput size={15} aria-hidden />制作我的清单
  </button>;

  return <div className="tool-stack" data-testid="party-tool">
    <div className={welcome ? 'party-start' : undefined}>
      <section className="tool-card">
        {welcome ? <>
          <h2><UserRoundPlus size={18} aria-hidden /> 收到好友清单</h2>
          <p className="tool-secondary">给好友取个本机称呼，再导入对方分享的 JSON，找出能一起玩的游戏。</p>
        </> : <div className="tool-line">
          <h2 className="tool-grow"><Users size={17} aria-hidden /> 我的小队 · {active+1} 人
            <span className="tool-secondary">含我</span></h2>
          <span className="tool-secondary">{changed ? (saved ? '尚未保存更改' : '仅本次使用') : saved === 'unreadable' ? '读取失败' : saved ? '已保存' : ''}</span>
          <button className="lo-btn" disabled={busy || !changed || !members.length} onClick={()=>void run('save')}>保存小队</button>
          {share}
          <button className="lo-btn lo-btn-outline tool-remove" disabled={busy} onClick={()=>void run('clear')}>清空小队</button>
        </div>}
        {!!members.length && <div className="party-members">
          {members.map(m=><div className="tool-row tool-line" key={m.label}>
            <label className="tool-grow"><input type="checkbox" disabled={busy} checked={m.active}
              onChange={e=>update({...squad,members:members.map(f=>f===m ? {...f,active:e.target.checked} : f)})}/> {m.label}</label>
            <span className="tool-secondary">{m.list.games.length} 款 · {m.list.date}</span>
            <button className="lo-btn" disabled={busy} onClick={()=>void run('import',m)} aria-label={'更新' + m.label + '的清单'}>更新清单</button>
            <button className="lo-btn" disabled={busy}
              aria-label={'移出' + m.label} onClick={()=>update({...squad,members:members.filter(f=>f!==m)})}>移出</button>
          </div>)}
        </div>}
        {members.length<15 && <div className="tool-line">
          <input className="input tool-grow" disabled={busy} aria-label="好友的本地称呼" maxLength={24}
            value={alias} onChange={e=>setAlias(e.target.value)} placeholder={welcome ? '好友称呼' : '再加一位好友，先填本机称呼'} />
          <button className={active ? 'lo-btn' : 'lo-btn lo-btn-primary'} disabled={busy || !alias.trim()} onClick={()=>void run('import')}>
            <FileInput size={15} aria-hidden />导入好友清单
          </button>
        </div>}
        {busy && <p role="status">正在处理清单…</p>}
        {note && <p role="status">{note}</p>}
        {error && <p className="tool-error" role="alert">{error}</p>}
      </section>
      {welcome && <section className="tool-card">
        <h2><FileOutput size={18} aria-hidden /> 发给好友</h2>
        <p className="tool-secondary">勾选想分享的游戏，核对后导出清单。不会自动发送。</p>
        <div className="tool-line">{share}</div>
      </section>}
    </div>
    {!members.length && saved && saved !== 'unreadable' && <p role="status">要删除已保存的小队，请点「清空小队」。</p>}
    {!!members.length && !active && <p role="status">勾选这次参加的好友，即可匹配游戏。</p>}
    {!!active && <section className="tool-card" data-testid="party-results">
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
            onClick={()=>draw(false)}>普通抽卡</button>
          <button data-testid="party-immersive" className="lo-btn" disabled={busy || !summary.drawable}
            onClick={()=>draw(true)}>沉浸开包</button>
        </>}
      </div>
      <div className="tool-line tool-secondary">
        {ownership==='oneShort' ? '仅供核对。清单里没列出的游戏，好友也可能拥有。' :
          ownership==='host' ? '只要求我拥有。请核对座位数和远程同乐条件。' :
          '开玩前请核对人数、玩法和独立副本。'}
        <HelpTip title="如何匹配" label="联机筛选说明">
          清单不保证联机名额或独立副本。玩法按已同步的商店资料筛选，未标明不等于不支持。不限玩法也会列出单人游戏。
          只计自己拥有的游戏。没玩过要求所有人明确为零分钟，已安装要求所有人都提供完整安装信息。
          只抽筛选结果，沿用个人的排除、反馈和冷却规则。普通抽卡和沉浸开包范围相同。
        </HelpTip>
      </div>
      {ownership!=='oneShort' && (drawError || summary.reason) && <p className="tool-secondary">{drawError || summary.reason}</p>}
      {!results.length && <div className="tool-line" role="status">
        {query.trim() ? '当前条件下没有匹配的游戏。' : ownership==='installedTogether' && !scanned ? '先扫描本机游戏安装情况。' :
          mode!=='any' ? '没有匹配的游戏，可更新商店资料或更换玩法。' : '未找到匹配的游戏，试试调整条件或更换清单。'}
        {query.trim() && <button className="lo-btn" onClick={()=>{setQuery('');setPage(0);}}>清空搜索</button>}
      </div>}
      {!!results.length && <table className="tool-table party-table"><thead><tr>
        <th>游戏</th><th>商店标注</th><th>{ownership==='oneShort' ? '未列出' : '清单覆盖'}</th>
      </tr></thead><tbody>
        {results.slice(current*pageSize,(current+1)*pageSize).map(row=><tr key={row.appid}>
          <td>{library.has(row.appid) ? <button className="tool-link" onClick={()=>onOpen(row.appid)}>{row.name} <ArrowRight size={13} aria-hidden /></button> : row.name}
            {row.shared && ' · 仅家庭共享'}</td>
          <td>{row.match.map(m=>modes[m.mode]).join('、') || '未标明'}</td>
          <td>{ownership==='oneShort' ? row.missing.join('、') : (row.listed + Number(row.owned))+' / '+(active+1)}</td>
        </tr>)}
      </tbody></table>}
      <PartyPages page={current} change={setPage} total={results.length} size={pageSize}/>
    </section>}
  </div>;
}
