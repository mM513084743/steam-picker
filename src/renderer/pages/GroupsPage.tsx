import { useEffect, useEffectEvent, useMemo, useRef, useState } from 'react';
import { useVirtualizer } from '@tanstack/react-virtual';
import { ArrowLeft, Box, ChevronDown, ChevronUp, Dices, Folders, List, Search, X } from 'lucide-react';
import { searchRank } from '../../core/librarySearch';
import type { GameView, LibraryResponse } from '../../shared/types';
import { getApi, cleanError } from '../api';
import { GameCover } from '../components/GameCover';
import { useToast } from '../components/Toast';
import { formatPlaytime } from '../lib/format';
import { moveFocus, shelfGroups, type Focus } from '../shelf/bridge';
import { soundEngine } from '../fx/soundEngine.js';
import { ShelfFrame } from '../shelf/ShelfFrame';
import { useLibraryGroups } from './LibraryGroups';
import { GameListRow } from './LibraryPage';
import './shelf.css';

interface Props {
  library: LibraryResponse;
  target?: number;
  onDrawGroup: (id:number) => void;
  onOpenGame: (id:number) => void;
}

type Panel = 'browse' | 'inspect' | 'members' | 'search';
type View = 'list' | 'shelf';

function read(key: string) {
  try { return localStorage.getItem(key); } catch { return null; }
}
function save(key: string, value: string) {
  try { localStorage.setItem(key, value); } catch { /* browse without persistence */ }
}
function display() {
  return {theme:document.documentElement.dataset.theme, low:document.documentElement.dataset.perf === 'low'};
}

export function GroupsPage({ library, target, onDrawGroup, onOpenGame }: Props) {
  const notify = useToast();
  const prefix = 'steam-picker.groups.' + library.profile.id + '.';
  const [last] = useState(() => Number(read(prefix+'group')));
  const model = useLibraryGroups(library, target || last || 0);
  const groups = useMemo(() => shelfGroups(model.groups,model.index,library.games),
    [model.groups,model.index,library.games]);
  const byId = useMemo(() => new Map(library.games.map(g => [g.appid,g])), [library.games]);
  const [skin,setSkin] = useState(display);
  const [view,setView] = useState<View>(() => read(prefix+'view') === 'list' ? 'list' : 'shelf');
  const [error,setError] = useState(false);
  const shelf = !skin.low && !error && view === 'shelf';
  useEffect(() => {
    soundEngine.setEnabled(read('steam-picker.sound.' + library.profile.id) === 'on');
    soundEngine.setTheme(skin.theme ?? 'forest');
    return () => soundEngine.stopAllChannels();
  }, [library.profile.id, skin.theme]);
  const [panel,setPanel] = useState<Panel>('browse');
  const [inside,setInside] = useState(() => !!target || read(prefix+'inside') === 'yes');
  const [query,search] = useState('');
  const [selectedGame,pick] = useState(() => Number(read(prefix+'appid')));
  const active = groups.find(g => g.id === model.selected);
  const row = Math.max(0, active?.games.findIndex(g => g.appid === selectedGame) ?? 0);
  const game = byId.get(active?.games[row]?.appid ?? 0);
  const focus = {groupId: model.selected, appid:game?.appid ?? 0};
  const stage = useRef<HTMLDivElement>(null);
  const overview = useRef<HTMLDivElement>(null);
  const listOpen = shelf ? panel === 'members' : inside;
  const overviewOpen = shelf ? panel === 'search' : !inside;
  const [launching, setLaunching] = useState(false);
  const members = useMemo(() => active?.games.map(g => byId.get(g.appid)!) ?? [], [active,byId]);
  const q = query.trim().toLowerCase();
  const matches = groups.filter(g => !q || g.name.toLowerCase().includes(q) || g.games.some(item =>
    item.title.toLowerCase().includes(q) || item.subtitle.toLowerCase().includes(q)));
  const filtered = !q || !listOpen ? members : members.filter(g => searchRank(g,q) > 0);

  useEffect(() => {
    const observer = new MutationObserver(() => setSkin(display()));
    observer.observe(document.documentElement, {attributes:true,attributeFilter:['data-theme','data-perf']});
    return () => observer.disconnect();
  }, []);
  useEffect(() => {
    if (!model.ready) return;
    save(prefix+'group', String(focus.groupId));
    save(prefix+'appid', String(focus.appid));
    save(prefix+'inside', inside ? 'yes' : 'no');
  }, [model.ready,prefix,focus.groupId,focus.appid,inside]);
  useEffect(() => {
    if (!model.ready) return;
    if (overview.current) overview.current.scrollTop = Number(read(prefix+'scroll')) || 0;
    if (shelf && panel === 'search') stage.current?.querySelector<HTMLInputElement>('.group-browser input')?.focus();
    else if (!document.querySelector('.modal-overlay')) stage.current?.focus({preventScroll:true});
  }, [model.ready,overviewOpen,prefix,shelf,panel]);
  useEffect(() => {
    if (!game && (panel === 'inspect' || panel === 'members')) setPanel('browse');
  }, [panel,game]);
  function changeView(next: View) {
    setView(next);
    setError(false);
    save(prefix+'view', next);
    setInside(false);
    setPanel('browse');
    search('');
  }
  function choose(next: Focus, inspect = false) {
    if (shelf && (next.groupId !== focus.groupId || next.appid !== focus.appid)) {
      soundEngine.playCardFlip(skin.theme ?? 'forest');
    } else if (shelf && inspect) soundEngine.playUiClick(skin.theme ?? 'forest');
    model.select(next.groupId);
    pick(next.appid);
    setPanel(inspect ? 'inspect' : 'browse');
    search('');
    stage.current?.focus({preventScroll:true});
  }
  function toggle(next: Panel) {
    if (shelf) soundEngine.playUiClick(skin.theme ?? 'forest');
    setPanel(panel === next ? 'browse' : next);
    search('');
    stage.current?.focus({preventScroll:true});
  }
  function shortcut(key: string) {
    if (key === 'Escape') {
      if (panel !== 'browse') toggle('browse');
      else if (!shelf && inside) {setInside(false); search('');}
      return;
    }
    if (!shelf || !active || panel === 'search') return;
    if (key === '/') {toggle('search');return;}
    if (panel === 'members' && key.startsWith('Arrow')) {
      if (key === 'ArrowUp' || key === 'ArrowDown') pick(moveFocus(groups,focus,key).appid);
      return;
    }
    if (key.toLowerCase() === 's' && game) {toggle('members');return;}
    if (key === 'Enter' && game) {toggle('inspect');return;}
    if (key.startsWith('Arrow')) choose(moveFocus(groups,focus,key),panel === 'inspect');
  }
  const onKey = useEffectEvent((event: KeyboardEvent) => {
    if (event.ctrlKey || event.altKey || event.metaKey || event.isComposing ||
      document.querySelector('.modal-overlay,.drawer-overlay,dialog[open]')) return;
    const el = event.target as HTMLElement;
    if (event.key !== 'Escape' && (el.closest('input,textarea,select') ||
      (event.key === 'Enter' && el.closest('button')))) return;
    if (shelf && ['ArrowDown','ArrowUp','ArrowLeft','ArrowRight','/'].includes(event.key)) event.preventDefault();
    shortcut(event.key);
  });
  useEffect(() => {
    const handle = (e: KeyboardEvent) => onKey(e);
    window.addEventListener('keydown',handle);
    return () => window.removeEventListener('keydown',handle);
  }, []);

  async function launch() {
    if (!game || launching) return;
    setLaunching(true);
    try {
      const api = getApi();
      const result = await api.launchGame(game.appid, game.installed ? 'run' : 'install');
      if (!result.ok) throw Error(result.error || '无法调用 Steam');
      if (game.installed) await api.batchCommand(library.profile.id,{op:'started',id:game.appid});
      notify(game.installed ? '已请求 Steam 启动游戏' : '已请求 Steam 安装游戏','success');
    } catch (e) { notify(cleanError(e),'error'); }
    finally { setLaunching(false); }
  }
  const input = <label className="search-box">
    <Search size={15}/>
    <input autoFocus={shelf && panel==='search'} aria-label={listOpen ? '搜索组内游戏' : '搜索分组'}
      placeholder={listOpen ? '搜索组内游戏' : '搜索分组或游戏名'} value={query} onChange={e => search(e.target.value)} />
    {query && <button aria-label="清空搜索" className="icon-btn" onClick={()=>search('')}><X size={14}/></button>}
  </label>;

  return <div className="groups-page" data-testid="groups-page" data-view={shelf?'shelf':'list'} tabIndex={-1} ref={stage}>
    {shelf && game && <ShelfFrame groups={groups} focus={focus} theme={skin.theme}
      inspect={panel === 'inspect'} choose={choose} shortcut={shortcut}
      failed={() => {setError(true);setPanel('browse');setInside(false);search('');}} />}
    <header className="groups-top">
      <h1><Folders size={23}/> 分组 <small>{groups.length}</small></h1>
      <div className="groups-tools">
        <div className="groups-switch" role="group" aria-label="分组视图">
          <button aria-pressed={shelf} disabled={skin.low} onClick={()=>changeView('shelf')}><Box size={15}/>3D 收藏架</button>
          <button aria-pressed={!shelf} onClick={()=>changeView('list')}><List size={15}/>列表视图</button>
        </div>
        <button className="btn btn-primary btn-sm group-draw" disabled={!game || model.busy}
          title={active ? '从「'+active.name+'」抽卡' : '从本组抽卡'} onClick={()=>active && onDrawGroup(active.id)}>
          <Dices size={15}/>从「<span>{active?.name || '本组'}</span>」抽卡
        </button>
        {model.create}
        {shelf && <button className="icon-btn" aria-label="搜索分组或游戏" title="搜索分组或游戏  /" onClick={()=>toggle('search')}><Search size={17}/></button>}
      </div>
    </header>

    {!model.ready ? <div className="empty-state">{model.failed ? '分组读取失败，请重新进入分组页' : '正在读取分组……'}</div>
      : !active ? <div className="empty-state"><Folders size={40}/><h2>创建你的第一个分组</h2>
        <p>新建手动组、按标签或厂商自动归类，也可以导入 Steam 收藏夹。</p></div>
      : <>
        {!shelf && <div className="groups-list-head">
          {inside ? <button className="btn btn-ghost btn-sm" onClick={()=>{setInside(false);search('');}}><ArrowLeft size={15}/>全部分组</button>
            : <strong>全部分组</strong>}
          <span className="group-heading" title={active.name}>{inside ? active.name : '当前 · '+active.name}</span>
          <span className="muted small">{active.games.length} 款</span>
          {model.actions}
          {input}
        </div>}
        {!shelf && (error || skin.low) && <div className="groups-notice" role="status">
          {error ? '3D 收藏架加载失败，已切换到列表。点击「3D 收藏架」可重试。' : '低性能模式下使用列表视图。'}
        </div>}
        {shelf && !overviewOpen && !listOpen && <>
          <section className="shelf-info" aria-label="当前游戏">
            <div className="shelf-brow">{active.summary}　·　{game ? row+1 : 0} / {active.games.length}</div>
            <h2 title={game?.name}>{game?.name ?? '这个分组还没有游戏'}</h2>
            {game && <>
              {game.nameOriginal && game.nameOriginal !== game.name && <div className="shelf-original">{game.nameOriginal}</div>}
              <div className="shelf-meta">{game.installed?'已安装':'未安装'} · {formatPlaytime(game.playtimeMinutes,game.playtimeSource)}
                {game.metadata?.positive != null && ' · 好评 '+game.metadata.positive+'%'}</div>
              <div className="shelf-commands">
                <button className="btn btn-secondary btn-sm" onClick={()=>toggle('inspect')}>{panel==='inspect'?'返回收藏架':'游戏特写'}</button>
                <button className="btn btn-ghost btn-sm" onClick={()=>onOpenGame(game.appid)}>查看详情</button>
                {panel==='inspect' && <button className="btn btn-primary btn-sm" disabled={launching || !game.playable} onClick={launch}>{game.installed?'启动游戏':'安装游戏'}</button>}
                <button className="icon-btn" aria-label="上一款游戏" onClick={()=>shortcut('ArrowUp')}><ChevronUp size={18}/></button>
                <button className="icon-btn" aria-label="下一款游戏" onClick={()=>shortcut('ArrowDown')}><ChevronDown size={18}/></button>
              </div>
            </>}
            <div className="shelf-current"><button disabled={!game} title={active.name} onClick={()=>toggle('members')}><List size={15}/>{active.name}</button>{model.actions}</div>
            {panel!=='inspect' && <div className="shelf-groups" key={active.id}>
              {groups.map((g,i)=><button key={g.id} aria-pressed={g.id===active.id}
                ref={el=>{if(el && g.id===active.id) el.scrollIntoView({block:'nearest'});}}
                onClick={()=>g.id===active.id && game ? toggle('members') : choose({groupId:g.id,appid:g.games[0]?.appid??0})}>
                <small>{String(i+1).padStart(2,'0')}</small><span>{g.name}</span><small>{g.games.length}</small>
              </button>)}
            </div>}
          </section>
        </>}
        {(overviewOpen || listOpen) && <section className={'group-browser'+(shelf?' floating':'')}>
          {shelf && <div className="groups-list-head">
            <strong className="group-heading">{listOpen ? active.name : '全部分组'}</strong>{input}
            <button className="icon-btn" aria-label="返回收藏架" onClick={()=>toggle('browse')}><X size={17}/></button>
          </div>}
          {overviewOpen ? <div className="groups-overview" ref={overview} onScroll={e=>save(prefix+'scroll',String(e.currentTarget.scrollTop))}>
            {matches.map(group => <button key={group.id} data-testid={'group-'+group.id} className="group-tile"
              aria-pressed={group.id===active.id} onClick={()=>{
                const hit = q && group.games.find(g=>g.title.toLowerCase().includes(q) || g.subtitle.toLowerCase().includes(q));
                choose({groupId:group.id, appid: hit ? hit.appid : group.id===active.id ? focus.appid : group.games[0]?.appid ?? 0});
                if(!shelf) setInside(true);
              }}>
              {group.games.length ? <GameCover appid={group.games[0].appid} name={group.name}/> : <div className="tile-empty"><Folders/></div>}
              <strong title={group.name}>{group.name}</strong><span>{group.summary} · {group.games.length} 款</span>
            </button>)}
            {!matches.length && <p className="muted">没有匹配的分组</p>}
          </div> : <MemberList key={active.id+'-'+q} games={filtered} selected={focus.appid} follow={shelf} storageKey={prefix+'scroll.'+active.id}
            query={q} assign={model.assign} open={id=>{pick(id);if(shelf) toggle('inspect');else onOpenGame(id);}} />}
        </section>}
        {shelf && <footer className="shelf-hints">
          <span>← → 切分组</span><span>↑ ↓ 选游戏</span><button onClick={()=>toggle('members')} disabled={!game}>S 组内列表</button>
          <span>Enter 特写</span><span>/ 搜索</span><span>Esc 返回</span>
        </footer>}
      </>}
    {model.dialogs}
  </div>;
}

function MemberList({games, selected, follow, storageKey, query, assign, open}: {
  games:GameView[]; selected:number; follow:boolean; storageKey:string; query:string; assign:(g:GameView)=>void; open:(id:number)=>void;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const virtual = useVirtualizer({count:games.length,getScrollElement:()=>ref.current,estimateSize:()=>84,overscan:4,
    initialOffset:query ? 0 : Number(read(storageKey)) || 0});
  useEffect(() => {
    if (!follow || query) return;
    const index = games.findIndex(g => g.appid === selected);
    if (index >= 0) virtual.scrollToIndex(index, {align:'auto'});
  },[follow,selected,query,games,virtual]);
  return <div ref={ref} className="group-members" onScroll={e=>{if(!query) save(storageKey,String(e.currentTarget.scrollTop));}}>
    {!games.length && <div className="empty-state">{query ? '没有匹配的游戏' : '这个分组还没有游戏'}</div>}
    <div style={{height:virtual.getTotalSize(),position:'relative'}}>
      {virtual.getVirtualItems().map(item=>{
        const g = games[item.index];
        return <div className="group-member" ref={virtual.measureElement} key={g.appid} data-index={item.index}
          data-current={selected===g.appid} style={{transform:'translateY('+item.start+'px)'}}
          onContextMenu={e=>{e.preventDefault();assign(g);}}>
          <GameListRow game={g} onOpen={open}/>
        </div>;
      })}
    </div>
  </div>;
}
