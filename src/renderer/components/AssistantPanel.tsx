import { useEffect, useRef, useState } from 'react';
import { Copy, RefreshCw, ShieldCheck } from 'lucide-react';
import type { AssistantAction, AssistantStatus } from '../../shared/assistant';
import { getApi, cleanError } from '../api';
import { useActionFocus } from '../lib/useActionFocus';
import { HelpTip } from './HelpTip';
import './assistant.css';

const names:Record<string,string> = {
  inventory_summary:'库存摘要', search_games:'搜索游戏', filter_games:'筛选游戏', game_detail:'游戏详情',
  list_groups:'分组统计', library_insights:'库存洞察', disk_usage:'磁盘占用', simulate_draw:'模拟抽选',
};
const results = {ok:'成功',denied:'拒绝',invalid:'参数无效',missing:'未找到'};
const stamp = (at:number)=>new Date(at).toLocaleString('zh-CN');

// Configuration stays in the main process. Neither the log nor React state
// receives socket addresses, local paths, bearer credentials or tool payloads.
export function AssistantPanel({profile}:{profile:number}) {
  const [data,setData] = useState<AssistantStatus>({clients:[],log:[]});
  const [label,setLabel] = useState('');
  const [personal,setPersonal] = useState(false);
  const [busy,setBusy] = useState(true);
  const [error,setError] = useState('');
  const seq = useRef(0);
  const countLabel = useRef<HTMLElement>(null);
  const newestClient = useRef<HTMLDivElement>(null);
  const logTitle = useRef<HTMLElement>(null);
  const rememberFocus = useActionFocus(busy);
  async function run(cmd: AssistantAction) {
    // The first status read runs on mount, without a button or a focus change.
    if (!busy) rememberFocus(cmd.op==='grant' ? newestClient : cmd.op==='clear-log' ? logTitle : countLabel);
    const n = ++seq.current;
    setBusy(true);setError('');
    try {
      const result = await getApi().assistant(profile,cmd);
      if (n!==seq.current) return;
      setData(result);
      if (cmd.op==='grant' && result.clients.some(c=>c.label===cmd.label.trim())) {
        setLabel('');setPersonal(false);
      }
    } catch(e) { if (n===seq.current) setError(cleanError(e)); }
    finally { if (n===seq.current) setBusy(false); }
  }
  useEffect(()=>{
    const unsubscribe = getApi().onProfileReset(()=>{
      ++seq.current;
      rememberFocus(null);
      setData({clients:[],log:[]});
      setLabel('');setPersonal(false);setBusy(false);setError('');
    });
    void run({op:'status'});
    return ()=>{++seq.current;unsubscribe();};
  },[profile]);
  const count = data.clients.length;
  return <div className="assistant-controls" data-testid="assistant-panel">
    <div className="row gap-8 wrap align-center">
      <strong ref={countLabel} tabIndex={-1} data-testid="assistant-count">{count ? '已授权 '+count+' 个客户端' : '已关闭'}</strong>
      <span className="muted small">换档、重新建库或退出后自动关闭</span>
      <button className="btn btn-ghost btn-sm" disabled={busy} onClick={()=>void run({op:'status'})}>
        <RefreshCw size={14} aria-hidden />刷新状态
      </button>
      {count>0 && <button className="btn btn-danger-ghost btn-sm" disabled={busy}
        onClick={()=>void run({op:'disable'})}>关闭全部连接</button>}
    </div>
    <p className="assistant-notice">外部 AI 可能把查询结果发到云端。只给可信客户端授权，勿分享配置。</p>
    {data.clients.map((client,i)=><div key={client.id} className="row gap-8 wrap align-center assistant-client">
      <div className="grow" tabIndex={-1} ref={i===count-1 ? newestClient : undefined}>
        <strong>{client.label}</strong> · {client.connected ? '已连接' : '等待连接'} · {client.personal ? '含个人数据' : '仅基础资料'}
        <div className="small muted">{stamp(client.created)} · {client.games} 款游戏的只读快照</div>
      </div>
      <button className="btn btn-secondary btn-sm" disabled={busy} onClick={()=>void run({op:'copy',id:client.id})}>
        <Copy size={14} aria-hidden />复制配置
      </button>
      <button className="btn btn-danger-ghost btn-sm" disabled={busy} onClick={()=>void run({op:'revoke',id:client.id})}>
        撤销授权
      </button>
    </div>)}
    {count<4 && <>
      <div className="row gap-8 wrap align-center">
        <input className="input grow" placeholder="客户端称呼，仅本机显示" aria-label="客户端称呼"
          value={label} disabled={busy} maxLength={28} onChange={e=>setLabel(e.target.value)} />
        <button className="btn btn-secondary btn-sm" data-testid="assistant-grant" disabled={busy || !label.trim()}
          onClick={()=>void run({op:'grant',label,personal})}><ShieldCheck size={15} aria-hidden />授权客户端</button>
      </div>
      <div className="row gap-8 wrap align-center">
        <label className="check-row">
          <input type="checkbox" disabled={busy} checked={personal} onChange={e=>setPersonal(e.target.checked)}/>
          另允许个人数据和模拟抽选
        </label>
        <HelpTip label="可查询哪些数据" title="可查询的数据">
          <p>基础授权允许统计、搜索和筛选游戏，查看 AppID、原名和商店标签。仅含授权时这份档案的快照。</p>
          <p>个人授权还包括拥有情况、时长、安装和磁盘占用、分组编号及成员、库存洞察和按个人偏好试抽。试抽不写历史或改变锁卡。</p>
          <p>不提供密码、密钥、账号、真实路径、私人备注、联机清单或存档。不能修改数据、运行命令或启动游戏。</p>
        </HelpTip>
        <span className="small muted">{personal ? '含时长、安装、分组及库存洞察' : '仅游戏编号、原名和商店标签'}</span>
      </div>
    </>}
    {error ? <p className="text-red" role="alert">{error}</p> : data.message && <p role="status">{data.message}</p>}
    <details className="assistant-history">
      <summary ref={logTitle}>本次调用记录 · {data.log.length} 条</summary>
      <div className="row gap-8 wrap align-center">
        <span className="muted small">点“刷新状态”查看最近 100 条，不保留参数或返回内容。</span>
        <button className="btn btn-ghost btn-sm" disabled={busy || !data.log.length}
          onClick={()=>void run({op:'clear-log'})}>清空调用记录</button>
      </div>
      <ol>{data.log.map((entry,i)=><li key={i}>
        {stamp(entry.at)} · {entry.label} · {names[entry.tool] ?? '未授权工具'} · {results[entry.status]}
      </li>)}</ol>
    </details>
  </div>;
}
