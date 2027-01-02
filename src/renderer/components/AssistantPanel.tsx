import type { LibraryDraw } from '../../core/libraryOverview';
import { AssistantReview } from './AssistantReview';
import { useEffect, useRef, useState } from 'react';
import { BookOpen, Bot, Copy, RefreshCw, ShieldCheck } from 'lucide-react';
import { assistantOptions, type AssistantAction, type AssistantStatus } from '../../shared/assistant';
import type { LibraryResponse } from '../../shared/types';
import { getApi, cleanError } from '../api';
import { useActionFocus } from '../lib/useActionFocus';
import { AssistantGrantForm } from './AssistantGrantForm';
import { AssistantGuide } from './AssistantGuide';
import './assistant.css';

const names:Record<string,string> = {
  inventory_summary:'库存摘要', search_games:'搜索游戏', filter_games:'筛选游戏', game_detail:'游戏详情',
  list_groups:'分组统计', library_insights:'库存洞察', disk_usage:'磁盘占用', simulate_draw:'模拟抽选',
  propose_dynamic_group:'提议动态分组',propose_draw_pool:'提议临时卡池',
  group_decision:'保存分组',pool_decision:'进入临时抽卡',
  game_mod_info:'读取模组开发资料',direct_launch:'免确认启动游戏',
  get_mod_settings:'读取模组设置',propose_mod_settings:'提交模组提案',install_single_player_mod:'自动制作并安装',
  mod_restore:'还原模组设置',mod_decision:'应用模组提案',
  request_game_launch:'请求启动游戏',
};
const results = {ok:'成功',denied:'已拒绝',invalid:'参数无效',missing:'未找到',cancelled:'已取消',failed:'未完成'};
const stamp = (at:number)=>new Date(at).toLocaleString('zh-CN');

type Draw = (draw:LibraryDraw)=>void;
export function AssistantPage({library,onImport,onDraw}:{library:LibraryResponse|null;onImport:()=>void;onDraw:Draw}) {
  const [help,setHelp] = useState(false);
  return <div className="page-scroll assistant-page" data-testid="assistant-page">
    <header className="page-head">
      <h1><Bot size={24} aria-hidden/> AI 助手<span>（实验性）</span></h1>
      <button className="btn btn-secondary btn-sm" aria-haspopup="dialog" onClick={()=>setHelp(true)}>
        <BookOpen size={15} aria-hidden/>使用教程
      </button>
    </header>
    {library ? <AssistantPanel library={library} onDraw={onDraw}/> : <div className="empty-state">
      <Bot size={40} className="text-blue" aria-hidden/>
      <h2>先添加游戏库</h2>
      <p className="muted">导入后，可以让支持 MCP 的 AI 客户端查游戏、帮你选游戏，或请求启动游戏。</p>
      <button className="btn btn-primary" onClick={onImport}>去导入游戏库</button>
    </div>}
    {help && <AssistantGuide onClose={()=>setHelp(false)}/>}
  </div>;
}

// Only an explicit review requests the local preview. Logs never carry proposal contents.
function AssistantPanel({library,onDraw}:{library:LibraryResponse;onDraw:Draw}) {
  const profile = library.profile.id;
  const [data,setData] = useState<AssistantStatus>({clients:[],log:[]});
  const [draft,setDraft] = useState(0);
  const [busy,setBusy] = useState(true);
  const [error,setError] = useState('');
  const seq = useRef(0);
  const countLabel = useRef<HTMLElement>(null);
  const newestClient = useRef<HTMLDivElement>(null);
  const logTitle = useRef<HTMLElement>(null);
  const rememberFocus = useActionFocus(busy);
  async function run(cmd: AssistantAction) {
    if (!busy) rememberFocus(cmd.op==='grant' ? newestClient : cmd.op==='clear-log' ? logTitle : countLabel);
    const n = ++seq.current;
    setBusy(true);setError('');
    try {
      const result = await getApi().assistant(profile,cmd);
      if (n!==seq.current) return;
      if (result.drawIds?.length) {
        onDraw({profile,ids:result.drawIds,immersive:false,returnTo:'assistant',label:'AI 临时卡池'});
        return;
      }
      setData(result);
      if (cmd.op==='disable' || (cmd.op==='grant' && result.clients.some(c=>c.label===cmd.label.trim())))
        setDraft(v=>v+1);
    } catch(e) { if (n===seq.current) setError(cleanError(e)); }
    finally { if (n===seq.current) setBusy(false); }
  }
  useEffect(()=>{
    const unsubscribe = getApi().onProfileReset(()=>{
      ++seq.current;
      rememberFocus(null);
      setData({clients:[],log:[]});
      setDraft(v=>v+1);setBusy(false);setError('');
    });
    void run({op:'status'});
    return ()=>{++seq.current;unsubscribe();};
  },[profile]);
  const count = data.clients.length;
  return <div className="assistant-controls" data-testid="assistant-panel">
    <div className="assistant-notice">
      <ShieldCheck size={17} aria-hidden/>仅授权可信的本机 MCP 客户端。外部 AI 可能把查询结果发到云端，请勿分享配置。
    </div>
    <div className="assistant-columns">
      {count<4 ? <AssistantGrantForm key={draft} library={library} busy={busy} onGrant={cmd=>void run(cmd)} /> :
        <section className="assistant-card"><h2>已授权 4 个客户端</h2>
          <p>请先撤销不用的授权，再连接其他客户端。</p></section>}
      <div className="assistant-side">
        <section className="assistant-card">
          <div className="assistant-line">
            <h2>我的连接</h2>
            <strong className="assistant-count" ref={countLabel} tabIndex={-1} data-testid="assistant-count">
              {count ? '已授权 '+count+' 个客户端' : '已关闭'}</strong>
            <button className="btn btn-ghost btn-sm" disabled={busy} onClick={()=>void run({op:'status'})}>
              <RefreshCw size={14} aria-hidden/>刷新状态
            </button>
          </div>
          {!count && <div className="assistant-start">
            <h3>还没有连接 AI 客户端</h3>
            <ol>
              <li>在左侧选择游戏，确认授权范围。</li>
              <li>复制配置，粘贴到客户端的 MCP 设置。</li>
              <li>保持抽选器开启，去 AI 客户端提问。</li>
            </ol>
          </div>}
          {data.clients.map((client,i)=><div key={client.id} className="assistant-line assistant-client">
            <div className="grow" tabIndex={-1} ref={i===count-1 ? newestClient : undefined}>
              <strong>{client.label}</strong> · {client.connected ? '已连接' : '等待连接'}
              <div className="assistant-muted">{client.target==='library' ? '本档案全部 '+client.games+' 款' :
                (library.games.find(g=>g.appid===client.target)?.name ?? '一款游戏')+' · AppID '+client.target}
                {' · '}{stamp(client.created)}</div>
              {client.rights.includes('full') && <strong>免确认启动 · 不限时 · 断开即失效</strong>}
              <div className="assistant-muted">{['基础资料',...assistantOptions.filter(o=>client.rights.includes(o.id))
                .map(o=>o.label)].join('、')}</div>
            </div>
            <div className="assistant-line assistant-client-actions">
              <button className="btn btn-secondary btn-sm" disabled={busy} onClick={()=>void run({op:'copy',id:client.id})}>
                <Copy size={14} aria-hidden/>复制配置
              </button>
              <button className="btn btn-secondary btn-sm" disabled={busy} onClick={()=>void run({op:'copy-dsh',id:client.id})}>
                复制 DSH 配置
              </button>
              <button className="btn btn-danger-ghost btn-sm" disabled={busy} onClick={()=>void run({op:'revoke',id:client.id})}>
                撤销授权
              </button>
            </div>
            {client.mod && <div className="assistant-line assistant-pending">
              <strong>{client.mod.appid===413150?'星露谷物语 1.6':'异星工厂 2.0'} · {client.mod.mode==='stack'?'堆叠上限':client.mod.mode==='ini'?'自动保存':client.rights.includes('autoMod')?'免确认写入 · 不可删除':'单机模组'}</strong>
              {client.mod.ticket && <>
                <button className="btn btn-secondary btn-sm" disabled={busy}
                  onClick={()=>void run({op:'mod-apply',id:client.id,ticket:client.mod!.ticket!})}>核对修改</button>
                <button className="btn btn-ghost btn-sm" disabled={busy}
                  onClick={()=>void run({op:'mod-dismiss',id:client.id,ticket:client.mod!.ticket!})}>放弃提案</button>
              </>}
              {client.mod.restore && <button className="btn btn-secondary btn-sm" disabled={busy}
                onClick={()=>void run({op:'mod-restore',id:client.id})}>还原上次修改</button>}
            </div>}
            {client.pending && <div className="assistant-line assistant-pending">
              <strong>待确认 · {client.pending.kind==='group'?'动态分组':'临时卡池'}</strong>
              <button className="btn btn-secondary btn-sm" disabled={busy}
                onClick={()=>void run({op:'review',id:client.id,ticket:client.pending!.ticket})}>查看提案</button>
            </div>}
          </div>)}
          {data.review && <AssistantReview key={data.review.ticket} review={data.review} library={library}
            busy={busy} message={error || data.message} onClose={()=>{if (!busy) setData({...data,review:undefined});}}
            decide={op=>void run({op,id:data.review!.id,ticket:data.review!.ticket})} />}
          {error ? <p className="text-red" role="alert">{error}</p> : data.message && <p role="status">{data.message}</p>}
          <div className="assistant-line">
            <span className="assistant-muted">换档、重新建库或退出后，授权自动失效。</span>
            {count>0 && <button className="btn btn-danger-ghost btn-sm" disabled={busy}
              onClick={()=>void run({op:'disable'})}>关闭全部连接</button>}
          </div>
        </section>
        <details className="assistant-card assistant-history">
          <summary ref={logTitle}>本次调用记录 · {data.log.length} 条</summary>
          <div className="assistant-line">
            <span className="assistant-muted">点「刷新状态」查看最近 100 条，不保留参数或返回内容。</span>
            <button className="btn btn-ghost btn-sm" disabled={busy || !data.log.length}
              onClick={()=>void run({op:'clear-log'})}>清空调用记录</button>
          </div>
          <ol>{data.log.map((entry,i)=><li key={i}>
            {stamp(entry.at)} · {entry.label} · {names[entry.tool] ?? '未授权工具'} · {(entry.tool==='request_game_launch' || entry.tool==='direct_launch') && entry.status==='ok' ? '已交给 Steam' : results[entry.status]}
          </li>)}</ol>
        </details>
      </div>
    </div>
  </div>;
}
