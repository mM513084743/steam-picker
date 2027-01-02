import { useEffect, useMemo, useRef, useState } from 'react';
import { Archive, FolderPlus, History, Search, ShieldCheck } from 'lucide-react';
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
  const label = (id: number) => all.get(id)?.name || 'AppID ' + id;
  const byId = (id: number) => rows.find(row => row.appid === id);
  const display = (row: SaveRow) => row.folders.map((name,i) => (i+1) + ' · ' + name).join(' / ');
  // Revoke the precise ticket on cancellation, changing scope, or unmount.
  // A late cleanup from one preview must never invalidate its replacement.
  useEffect(() => () => {
    if (ticket) void getApi().saves(profile,{op:'cancel',ticket}).catch(()=>{});
  },[ticket,profile]);
  const clearPreview = () => {
    setData({rows:rows.map(({appid,cloud,folders}) => ({appid,cloud,folders,status:'idle'}))});
    setError('');
  };
  async function run(command: SaveCommand) {
    const id = ++request.current;
    setBusy(true);
    setError('');
    try {
      const result = await getApi().saves(profile,command);
      if (id !== request.current) return;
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
    <div className="tool-notice"><ShieldCheck size={17} aria-hidden="true" />
      {paused ? 'Linux 桌面暂不能确认游戏已退出，存档备份和恢复已暂停。仍可查看备份记录。' :
        '先退出游戏。备份不加密，恢复会改写本机存档。'}
      {!paused && <HelpTip title="本机存档" label="备份和恢复须知">
        只读写你授权的游戏专用目录，不会主动上传。存档可能含个人信息，请勿分享。
        查找 Steam 存档只检查当前账号和所选游戏的 remote 文件夹。其他位置请手动选择。
        目录授权保留到切换档案或重新打开应用，备份单独保留。恢复时请重新选择原目录。
        每款最多 6 个文件夹、256 个文件和 32 MB。未知格式或游戏运行状态不明时会跳过。
        恢复前会备份将被覆盖的文件。Steam 自己的云同步可能再次更改存档。
      </HelpTip>}
    </div>
    <section className="tool-card">
      <h2>选择游戏</h2>
      <div className="tool-line">
        <label className="tool-search"><Search size={15} aria-hidden="true" />
          <input className="input" aria-label="搜索存档游戏" placeholder="游戏名或 AppID" value={query}
            disabled={busy} onChange={e => { setQuery(e.target.value);setChosen(0);clearPreview(); }} /></label>
        <select className="select tool-grow" value={appid} disabled={busy || !found.length} aria-label="选择存档游戏"
          onChange={e => {setChosen(Number(e.target.value));clearPreview();}}>
          {!found.length && <option value={0}>找不到匹配的游戏</option>}
          {found.map(g => <option key={g.appid} value={g.appid}>{g.name} · {g.appid}</option>)}
        </select>
        <button className="lo-btn" disabled={!appid || busy} onClick={() => void run({op:'versions',appid})}>
          <History size={15} aria-hidden="true" />备份记录
        </button>
      </div>
      {current && <div className="tool-line">
        <button className={paused ? 'lo-btn' : 'lo-btn lo-btn-primary'} disabled={paused || busy} onClick={() => void run({op:'pick',appid})}>
          <FolderPlus size={15} aria-hidden="true" />选择存档文件夹
        </button>
        <button className="lo-btn" disabled={paused || busy} onClick={() => void run({op:'locate',appid})}>查找 Steam 存档</button>
        <span className="tool-secondary">{cloudInfo(current).label}</span>
      </div>}
    </section>

    {busy && <p role="status">正在处理，请勿启动游戏或更改存档…</p>}
    {error && <p role="alert" className="tool-error">{error}</p>}
    {message && <p role="status">{message}</p>}
    {versions && <section className="tool-card" data-testid="save-versions">
      <h2>备份记录 · {label(versions.appid)}</h2>
      {!versions.items.length && <p>还没有这款游戏的本机备份。</p>}
      {!paused && versions.items.length > 0 && !byId(versions.appid) && <p>要恢复，请先选择备份时使用的全部存档目录。</p>}
      {versions.items.map(item => <div className="tool-line tool-row" key={item.id}>
        <strong>{item.pending ? '上次恢复中断 · 待回滚' : item.kind === 'save' ? '手动备份' : '恢复前备份'}</strong>
        <span className="tool-grow">{new Date(item.savedAt).toLocaleString('zh-CN')}</span>
        <button className="lo-btn" disabled={busy}
          onClick={() => void run({op:'reveal',appid:versions.appid,version:item.id})}>显示文件</button>
        <button className="lo-btn" disabled={paused || busy || !byId(versions.appid)}
          onClick={() => void run({op:'preview',appid:versions.appid,version:item.id})}>
          {item.kind === 'save' ? '预览恢复' : '预览回滚'}
        </button>
      </div>)}
    </section>}
    {!paused && preview && ticket && <section className="tool-card tool-important">
      <h2>核对更改 · {label(preview.appid)}</h2>
      <p>写入 {size(preview.bytes)} · 先备份当前文件 {size(preview.rollbackBytes)}</p>
      {files('将覆盖',preview.overwrite)}{files('将新建',preview.create)}{files('回滚时将移除',preview.remove)}
      <div className="tool-line">
        <button className="lo-btn lo-btn-primary" disabled={busy}
          onClick={()=>void run({op:'restore',ticket})}>核对目录并确认恢复</button>
        <button className="lo-btn" disabled={busy} onClick={clearPreview}>取消</button>
      </div>
    </section>}

    {!paused && <section className="tool-card" data-testid="save-folders">
      <h2>本次备份 <span className="tool-secondary">已选 {rows.length} 款 · 云存档未知 {rows.filter(x=>x.cloud==='unknown').length} 款</span></h2>
      {!rows.length ? <p className="tool-secondary">还没有授权目录。每款游戏单独保存，下次可只恢复其中一款。</p> : <>
        <div className="tool-line">
          <select className="select" disabled={busy} value={scope} aria-label="备份范围"
            onChange={e=>{setScope(e.target.value as SaveScope);clearPreview();}}>
            <option value="all">全部已添加的游戏</option>
            <option value="no-cloud">仅本人确认无 Steam 云存档</option>
            <option value="selected">仅勾选的游戏</option>
          </select>
          <button className="lo-btn" disabled={busy || (scope === 'selected' && !selected.length)}
            onClick={()=>void run({op:'scan',scope,selected})}>预览备份</button>
          {ticket && !preview && <button className="lo-btn lo-btn-primary" disabled={busy}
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
            <button className="lo-btn" disabled={busy} onClick={()=>void run({op:'versions',appid:row.appid})}>记录</button>
            <button className="lo-btn" disabled={busy} onClick={()=>void run({op:'forget',appid:row.appid})}>移出本次</button>
          </div>
          {row.reason && <p>{row.reason}</p>}{files('文件清单',row.names)}
        </div>)}
      </>}
    </section>}
  </div>;
}
