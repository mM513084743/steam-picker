import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Archive, FolderPlus, History, Search, ShieldCheck, TriangleAlert } from 'lucide-react';
import type { GameView } from '../../../shared/types';
import type { SaveCommand, SaveReply, SaveRow, SaveScope } from '../../../shared/saves';
import { searchRank } from '../../../core/librarySearch';
import { cloudInfo } from '../../../core/cloud';
import { getApi, cleanError } from '../../api';
import { HelpTip } from '../../components/HelpTip';

const blank: SaveReply = { rows: [] };
const statusText = { idle:'待预览', ready:'可备份', skipped:'已跳过', saved:'已备份到本机', failed:'未完成' };
function size(bytes: number) {
  return bytes < 1024 ? bytes + ' B' : bytes < 1048576 ? (bytes/1024).toFixed(1) + ' KB' : (bytes/1048576).toFixed(1) + ' MB';
}
function files(title: string, names?: string[]) {
  if (!names?.length) return null;
  return <details className="tool-files"><summary>{title} · {names.length} 个文件</summary>
    <ul>{names.map(name => <li key={name}>{name}</li>)}</ul></details>;
}

export function SaveNotice() {
  const paused = getApi().isLinux;
  return <div className="tool-notice"><ShieldCheck size={17} aria-hidden="true" />
    {paused ? 'Linux 暂无法确认游戏已退出，备份和恢复已暂停。可查看备份记录。' :
      '先退出游戏。备份不加密，恢复会改写本机存档。'}
    {!paused && <HelpTip title="本机存档" label="备份和恢复须知">
      只读写你授权的游戏专用目录，不会主动上传。存档可能含个人信息，请勿分享。
      查找 Steam 存档只检查当前账号和所选游戏的 remote 文件夹。其他位置请手动选择。
      目录授权保留到切换档案或重新打开应用，备份单独保留。恢复时请重新选择原目录。
      每款最多 6 个文件夹、256 个文件和 32 MB。未知格式或游戏运行状态不明时会跳过。
      恢复前会备份将被覆盖的文件。Steam 自己的云同步可能再次更改存档。
    </HelpTip>}
  </div>;
}

// Search the library, authorize only game folders, then preview before writing.
// No folder paths, filenames, receipts or selections in renderer storage.
export function SavePanel({ profile, games, onOpen }: {
  profile: number; games: GameView[]; onOpen: (id: number) => void;
}) {
  const paused = getApi().isLinux;
  const [query,setQuery] = useState('');
  const [chosen,setChosen] = useState(0);
  const [scope,setScope] = useState<SaveScope>('all');
  const [selected,setSelected] = useState<number[]>([]);
  const [data,setData] = useState<SaveReply>(blank);
  const [busy,setBusy] = useState(false);
  const [error,setError] = useState('');
  const request = useRef(0);
  const all = useMemo(() => new Map(games.map(g => [g.appid,g])),[games]);
  const found = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return games.slice(0,80);
    return games.map(g => ({g,rank:searchRank(g,q)})).filter(x => x.rank > 0)
      .sort((a,b) => b.rank-a.rank).slice(0,80).map(x => x.g);
  },[query,games]);
  const current = found.find(g=>g.appid === chosen) ?? found[0];
  const appid = current?.appid ?? 0;
  const {rows,versions,preview,ticket,message} = data;
  const summary = rows.filter(row => row.status === 'ready');
  const version = versions?.items.find(v => v.id === preview?.version);
  const rollback = version?.kind === 'rollback';
  const step = useRef<HTMLHeadingElement>(null);
  const historyTrigger = useRef<HTMLButtonElement | null>(null);
  const revealTrigger = useRef<HTMLButtonElement | null>(null);
  const search = useRef<HTMLInputElement>(null);
  const stepId = preview?.version ?? versions?.appid;
  useLayoutEffect(() => {
    if (stepId !== undefined) step.current?.focus();
  },[stepId]);
  useLayoutEffect(() => {
    const button = revealTrigger.current;
    if (!button || busy) return;
    revealTrigger.current = null;
    // Re-enabling the clicked control does not restore native focus.
    if (document.activeElement === document.body)
      (button.isConnected ? button : step.current)?.focus();
  },[busy,versions]);
  const showHistory = (button: HTMLButtonElement, id: number) => {
    historyTrigger.current = button;
    void run({op:'versions',appid:id});
  };
  const closeHistory = () => {
    clearPreview();
    const button = historyTrigger.current;
    (button?.isConnected ? button : search.current)?.focus();
    historyTrigger.current = null;
  };
  const label = (id: number) => all.get(id)?.name || 'AppID ' + id;
  const byId = (id: number) => rows.find(row => row.appid === id);
  const display = (row: SaveRow) => row.folders.map((name,i) => (i+1) + ' · ' + name).join(' / ');
  // Revoke the precise ticket on cancellation, changing scope, or unmount.
  // A late cleanup from one preview must never invalidate its replacement.
  useEffect(() => () => {
    if (ticket) void getApi().saves(profile,{op:'cancel',ticket}).catch(()=>{});
  },[ticket,profile]);
  const clearPreview = (keepHistory = false) => {
    setData({versions: keepHistory ? versions : undefined,
      rows:rows.map(({appid,cloud,folders}) => ({appid,cloud,folders,status:'idle'}))});
    setError('');
  };
  async function run(command: SaveCommand) {
    const id = ++request.current;
    setBusy(true);
    setError('');
    try {
      const result = await getApi().saves(profile,command);
      if (id !== request.current) {
        // The player may leave while the main process is still scanning.
        if (result.ticket) void getApi().saves(profile,{op:'cancel',ticket:result.ticket}).catch(()=>{});
        return;
      }
      // Preview re-reads the archive. Never label a ticket using a stale
      // history row or offer a write without the exact, current version.
      if (command.op === 'preview' && (!result.ticket || result.preview?.appid !== command.appid ||
          result.preview.version !== command.version || result.versions?.appid !== command.appid ||
          !result.versions.items.some(item => item.id === command.version))) {
        if (result.ticket) void getApi().saves(profile,{op:'cancel',ticket:result.ticket}).catch(()=>{});
        setData({rows:result.rows});
        setError('备份记录有变化，请重新打开记录并预览。');
        return;
      }
      setData(result);
      setSelected(old => old.filter(key => result.rows.some(item => item.appid === key)));
    } catch (e) {
      if (id === request.current) {
        setData(old => ({rows:old.rows,versions:old.versions}));
        setError(cleanError(e));
      }
    } finally { if (id === request.current) setBusy(false); }
  }
  useEffect(() => {
    void run({op:'list'});
    return () => { ++request.current; };
  }, [profile]);

  return <div className="tool-stack" data-testid="save-tool">
    {!preview && <section className="tool-card" data-testid="save-selection">
      <h2>{paused ? '选择游戏，查看备份' : '选择游戏'}</h2>
      <div className="tool-line">
        <label className="tool-search"><Search size={15} aria-hidden="true" />
          <input ref={search} className="input" aria-label="搜索存档游戏" placeholder="游戏名或 AppID" value={query}
            disabled={busy} onChange={e => { setQuery(e.target.value);setChosen(0);clearPreview(); }} /></label>
        <select className="select tool-grow" value={appid} disabled={busy || !found.length} aria-label="选择存档游戏"
          onChange={e => {setChosen(Number(e.target.value));clearPreview();}}>
          {!found.length && <option value={0}>找不到匹配的游戏</option>}
          {found.map(g => <option key={g.appid} value={g.appid}>{g.name} · {g.appid}</option>)}
        </select>
        <button className={paused && !versions ? 'lo-btn lo-btn-primary' : 'lo-btn'} disabled={!appid || busy}
          onClick={e => showHistory(e.currentTarget,appid)}>
          <History size={15} aria-hidden="true" />备份记录
        </button>
      </div>
      {current && <div className="tool-line">
        <button className={paused || rows.length ? 'lo-btn' : 'lo-btn lo-btn-primary'} disabled={paused || busy} onClick={() => void run({op:'pick',appid})}>
          <FolderPlus size={15} aria-hidden="true" />授权存档文件夹
        </button>
        <button className="lo-btn" disabled={paused || busy} onClick={() => void run({op:'locate',appid})}>查找 Steam 存档</button>
        <span className="tool-secondary">{cloudInfo(current).label}</span>
      </div>}
      {!paused && !rows.length && current && !busy && <p className="tool-secondary">
        先授权这款游戏的存档文件夹。找不到位置时，可试试「查找 Steam 存档」。
      </p>}
      {!current && <p role="status" className="tool-secondary">试试其他游戏名或 AppID。</p>}
    </section>}

    {busy && <p role="status">{paused ? '正在读取备份记录…' : '正在处理，请勿启动游戏或更改存档…'}</p>}
    {error && <p role="alert" className="tool-error">{error}</p>}
    {message && <p role="status">{message}</p>}
    {versions && !preview && <section className="tool-card" data-testid="save-versions">
      <div className="tool-line">
        <h2 className="tool-grow" tabIndex={-1} ref={step}>备份记录 · {label(versions.appid)}</h2>
        <button className="lo-btn lo-btn-outline" disabled={busy} onClick={closeHistory}>收起记录</button>
      </div>
      {!versions.items.length && <p>还没有这款游戏的本机备份。</p>}
      {!paused && versions.items.length > 0 && !byId(versions.appid) && <p>要恢复，请先选择备份时使用的全部存档目录。</p>}
      {versions.items.map(item => <div className="tool-line tool-row" key={item.id}>
        <strong>{item.pending ? '上次恢复中断 · 待回滚' : item.kind === 'save' ? '手动备份' : '恢复前备份'}</strong>
        <span className="tool-grow">{new Date(item.savedAt).toLocaleString('zh-CN')}</span>
        <button className="lo-btn" disabled={busy}
          onClick={e => {
            revealTrigger.current = e.currentTarget;
            void run({op:'reveal',appid:versions.appid,version:item.id});
          }}>显示文件</button>
        <button className="lo-btn" disabled={paused || busy || !byId(versions.appid)}
          onClick={() => void run({op:'preview',appid:versions.appid,version:item.id})}>
          {item.kind === 'save' ? '预览恢复' : '预览回滚'}
        </button>
      </div>)}
    </section>}
    {!paused && preview && version && ticket && <section className="tool-card tool-important" data-testid="save-review">
      <h2 tabIndex={-1} ref={step}><TriangleAlert size={18} aria-hidden /> {rollback ? '核对回滚' : '核对恢复'} · {label(preview.appid)}</h2>
      <p>{rollback ? '恢复前备份' : '手动备份'} · {new Date(version.savedAt).toLocaleString('zh-CN')}</p>
      <p>将先备份当前文件 {size(preview.rollbackBytes)}，再写入 {size(preview.bytes)}。请保持游戏关闭。</p>
      {files('将覆盖',preview.overwrite)}{files('将新建',preview.create)}{files('回滚时将移除',preview.remove)}
      <div className="tool-line">
        <button className="lo-btn" disabled={busy} onClick={()=>clearPreview(true)}>取消</button>
        <button className="lo-btn lo-btn-primary" disabled={busy}
          onClick={()=>void run({op:'restore',ticket})}>{rollback ? '核对目录并确认回滚' : '核对目录并确认恢复'}</button>
      </div>
    </section>}

    {!paused && !preview && !!rows.length && <section className="tool-card" data-testid="save-folders">
      <h2>本次备份 <span className="tool-secondary">已授权 {rows.length} 款 · 云存档未知 {rows.filter(x=>x.cloud==='unknown').length} 款</span></h2>
      <div className="tool-line">
        <select className="select" disabled={busy} value={scope} aria-label="备份范围"
          onChange={e=>{setScope(e.target.value as SaveScope);clearPreview();}}>
          <option value="all">全部已添加的游戏</option>
          <option value="no-cloud">仅本人确认无 Steam 云存档</option>
          <option value="selected">仅勾选的游戏</option>
        </select>
        <button className={ticket || versions ? 'lo-btn' : 'lo-btn lo-btn-primary'} disabled={busy || (scope === 'selected' && !selected.length)}
          onClick={()=>void run({op:'scan',scope,selected})}>{ticket ? '重新预览' : '预览备份'}</button>
        {scope === 'selected' && !selected.length && <span className="tool-secondary">请勾选下方要备份的游戏</span>}
        {ticket && <button className="lo-btn lo-btn-primary" disabled={busy}
          onClick={()=>void run({op:'backup',ticket})}><Archive size={15} aria-hidden />备份 {summary.length} 款 · {size(summary.reduce((n,r)=>n+(r.bytes??0),0))}</button>}
      </div>
      {rows.map(row => <div className="tool-row" key={row.appid}>
        <div className="tool-line">
          {scope === 'selected' && <input type="checkbox" checked={selected.includes(row.appid)} disabled={busy}
            aria-label={'备份' + label(row.appid)} onChange={e=>{
              setSelected(e.target.checked ? [...selected,row.appid] : selected.filter(n=>n!==row.appid));clearPreview();
            }} />}
          <button className="tool-link" onClick={()=>onOpen(row.appid)}>{label(row.appid)}</button>
          <span className="tool-grow tool-secondary">{display(row)}</span>
          <strong>{statusText[row.status]} {row.bytes != null && row.count ? size(row.bytes) : ''}</strong>
          <button className="lo-btn" disabled={busy} aria-label={label(row.appid)+'的备份记录'}
            onClick={e=>showHistory(e.currentTarget,row.appid)}>备份记录</button>
          <button className="lo-btn lo-btn-outline" disabled={busy} aria-label={'解除授权 · '+label(row.appid)}
            title="仅解除本次目录授权，不删除文件" onClick={()=>void run({op:'forget',appid:row.appid})}>解除授权</button>
        </div>
        {row.reason && <p>{row.reason}</p>}{files('文件清单',row.names)}
      </div>)}
    </section>}
  </div>;
}
