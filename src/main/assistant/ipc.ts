import { app, clipboard, dialog, ipcMain } from 'electron';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { safeName } from '../../core/readOnly';
import { isGameLike } from '../../core/picker';
import type { ToolSession } from '../toolSession';
import { IPC } from '../../shared/channels';
import type { AssistantAction, AssistantClient, AssistantLog, AssistantStatus } from '../../shared/assistant';
import type { AppContext } from '../context';
import { reviewProposal } from './review';
import { groupCommand, readProfileGroups } from '../groups';
import { pickerCommand } from '../pickerStore';
import { LaunchGate } from './launch';
import { assistantOptions, type AssistantRight } from '../../shared/assistant';
import { selectMod, confirmMod } from './modDialogs';
import { stardewId } from './stardew';
import { factorioId } from './factorio';
import { AssistantGrant } from './grant';

type Client = Omit<AssistantClient,'connected'> & {grant:AssistantGrant};
const stale = '档案或窗口已变更，请重新授权';
const bad = 'AI 助手请求无效';

function grantRequest(cmd:Extract<AssistantAction,{op:'grant'}>) {
  const {target,rights,label} = cmd;
  if (Object.keys(cmd).some(k=>!['op','label','target','rights'].includes(k)) ||
      typeof label!=='string' || !label.trim() || label.length>28 ||
      /[\u0000-\u001f\u007f-\u009f\u061c\u200b-\u200f\u2028-\u202e\u2060-\u206f\ufeff]/.test(label) ||
      (target!=='library' && (!Number.isInteger(target) || target<1 || target>0xffffffff || target===480)) ||
      !Array.isArray(rights) || rights.length>assistantOptions.length || new Set(rights).size!==rights.length)
    throw Error(bad);
  if ((rights.includes('modAssistant') || rights.includes('autoMod')) &&
      ((target!==factorioId && target!==stardewId) || (rights.includes('modAssistant') && rights.includes('autoMod')))) throw Error(bad);
  const opted = assistantOptions.filter(o=>rights.includes(o.id) && (!o.libraryOnly || target==='library'));
  if ((target==='library' && (rights.includes('full') || rights.includes('modInfo'))) ||
      (rights.includes('full') && (rights.includes('launch') || rights.includes('modInfo')))) throw Error(bad);
  if (opted.length!==rights.length) throw Error(bad);
  return {label:label.trim(),target,rights:opted.map(o=>o.id) as AssistantRight[],opted};
}

export function registerAssistantIpc(ctx:AppContext, tools:ToolSession) {
  const { db } = ctx;
  const launches = new LaunchGate(db,tools);
  const clients = new Map<string,Client>();
  const calls:AssistantLog[] = [];
  function record(entry:AssistantLog) {
    calls.push(entry);
    if (calls.length>100) calls.shift();
  }
  let busy = false;
  let generation = 0;
  const disable = () => {
    generation++;
    for (const entry of clients.values()) entry.grant.close();
    clients.clear();
  };
  tools.onReset(() => { disable(); calls.length=0; });
  const status = ():AssistantStatus => {
    const list:AssistantClient[] = [];
    for (const [id,{grant,...view}] of clients) {
      if (grant.closed) clients.delete(id);
      else {
        const pending = grant.pending?.ref;
        const mod=grant.mod;
        list.push({...view,connected:grant.connected,
          ...(mod ? {mod:{appid:mod.appid,mode:mod.mode,restore:mod.canRestore,ticket:grant.connected?mod.pending?.ticket:undefined}} : {}),...(pending ? {pending} : {})});
      }
    }
    return {clients:list,log:[...calls].reverse()};
  };
  ipcMain.handle(IPC.assistant,async(event,profile:unknown,input:unknown):Promise<AssistantStatus>=>{
    const {win,current:isCurrent} = tools.enter(event,'请在主窗口管理 AI 助手');
    const start = generation;
    const valid = () => start===generation && isCurrent();
    if (!valid() || typeof profile!=='number' || profile!==db.getActiveProfile()?.id) throw Error(stale);
    if (!input || typeof input!=='object' || Array.isArray(input)) throw Error(bad);
    const cmd = input as AssistantAction;
    if (cmd.op==='status') return status();
    if (cmd.op==='clear-log') { calls.length=0;return status(); }
    if (cmd.op==='disable') {
      disable();
      return {...status(),message:'已关闭全部连接，之前复制的配置均已失效。'};
    }
    if (cmd.op==='revoke') {
      const client = clients.get(cmd.id);
      if (!client) throw Error('这份授权已失效');
      client.grant.close();
      clients.delete(client.id);
      return {...status(),message:'已撤销这项授权，对应的旧配置已失效。'};
    }
    if (busy) throw Error('正在处理助手授权，请稍候');
    busy = true;
    try {
      if (cmd.op==='mod-local-restore') {
        const appid=cmd.appid??factorioId;
        if ((appid!==stardewId && appid!==factorioId) || !db.getGamesById(profile,[appid]).some(g=>g.appid===appid && isGameLike(g))) throw Error(bad);
        const workspace=await selectMod(win,valid,false,tools,true,appid);
        if (!workspace || !valid()) return status();
        const applied=await tools.withGameLock(()=>confirmMod(win,'本机',workspace,'restore',valid));
        if (valid()) record({label:'本机',tool:'mod_restore',status:applied?'ok':'cancelled',at:Date.now()});
        return {...status(),message:applied?'已还原上次修改，请重新授权以刷新设置。':'已取消。'};
      }
      if (cmd.op==='mod-apply' || cmd.op==='mod-dismiss' || cmd.op==='mod-restore') {
        const client=clients.get(cmd.id);
        const workspace=client?.grant.mod;
        const restore=cmd.op==='mod-restore';
        const ticket=cmd.op==='mod-restore'?'restore':cmd.ticket;
        const active=()=>valid() && !!client && clients.get(cmd.id)===client && !client.grant.closed &&
          (restore || (client.grant.connected && !!ticket && ticket!=='restore' && workspace?.pending?.ticket===ticket));
        if (!client || !workspace || !active()) throw Error('授权或提案已失效，请刷新状态');
        const applied=cmd.op==='mod-dismiss'?false:await tools.withGameLock(()=>
          confirmMod(win,client.label,workspace,ticket,active));
        if (cmd.op==='mod-dismiss') workspace.clear();
        if (valid()) record({label:client.label,tool:restore?'mod_restore':'mod_decision',
          status:applied?'ok':'cancelled',at:Date.now()});
        return {...status(),message:applied ? (restore?'已还原上次修改。':
          workspace.mode==='mod'?'已生成模组。请启动游戏核对 PickDeck Helper 是否加载。':workspace.mode==='stack'?'堆叠上限已更新。':'自动保存设置已更新。') :
          cmd.op==='mod-dismiss'?'已放弃模组提案。':'已取消。'};
      }
      if (cmd.op==='review' || cmd.op==='dismiss' || cmd.op==='accept') {
        const client = clients.get(cmd.id);
        const pending = client?.grant.pending;
        if (!client || !pending || pending.ref.ticket!==cmd.ticket)
          return {...status(),message:'提案已失效，请保持连接并重新提交。'};
        const {ref,draft} = pending;
        const finish = (cancel:boolean)=>{
          client.grant.discard();
          record({label:client.label,tool:ref.kind==='group'?'group_decision':'pool_decision',
            status:cancel?'cancelled':'ok',at:Date.now()});
        };
        if (cmd.op==='dismiss') {
          finish(true);
          return {...status(),message:'已放弃提案。'};
        }
        const result = reviewProposal(db,profile,draft);
        if (!valid() || client.grant.pending!==pending) throw Error(stale);
        const signature = JSON.stringify(result);
        if (cmd.op==='review' || !pending.reviewed || pending.reviewed!==signature || result.blocked) {
          pending.reviewed = signature;
          return {...status(),review:{...ref,...result,id:client.id,label:client.label},
            message:cmd.op==='accept'?'请重新核对当前名单和条件。':undefined};
        }
        if ('group' in draft) {
          groupCommand(db,profile,{op:'save',group:draft.group});
          finish(false);
          return {...status(),message:'已新建「'+draft.group.name+'」。可在「分组」中修改或删除。'};
        }
        finish(false);
        return {...status(),drawIds:result.ids};
      }
      if (cmd.op==='copy' || cmd.op==='copy-dsh') {
        const dsh = cmd.op==='copy-dsh';
        const client = clients.get(cmd.id);
        if (!client) throw Error('这份授权已失效');
        const answer = await dialog.showMessageBox(win,{
          type:'warning',title:dsh?'复制 DSH 插件配置':'复制客户端配置',message:'仅粘贴到你信任的本机 MCP 客户端',
          detail:(client.rights.includes('autoMod')?'持有配置的程序可以直接写入所选目录中的助手模组。请勿分享配置。\n\n':'')+(client.rights.includes('full') ? '完全权限不限时。拿到配置的程序可以免确认启动所选游戏，断开即失效。请勿通过云剪贴板传输。\n\n' : '')+'配置包含本机程序路径和“'+client.label+'”的临时凭据。持有配置的程序可使用这份授权。剪贴板历史或同步功能可能保留副本，请勿粘贴到聊天、网页或日志。',
          buttons:['取消','复制配置'],defaultId:0,cancelId:0,noLink:true,
        });
        if (!valid() || clients.get(client.id)!==client) throw Error(stale);
        if (answer.response!==1) return status();
        const script = app.isPackaged ? path.join(process.resourcesPath,'mcp-stdio.cjs') :
          path.join(app.getAppPath(),'scripts','mcp-stdio.cjs');
        const config = client.grant.config(process.execPath,script);
        // Never expose the bearer credential, path or connection config via
        // IPC, log, file, diagnostic report or application storage.
        // JSON flow values keep Windows paths and arguments quoted in YAML.
        const content = dsh ? [
          '- id: mcp-steam-picker',
          '  name: "@deepseek-ai/dsh-mcp-client"',
          '  config: '+JSON.stringify({serverName:'steam-picker',transport:'stdio',...config}),
        ].join('\n') : JSON.stringify({mcpServers:{'steam-picker':config}},null,2);
        try { clipboard.writeText(content); }
        catch { throw Error('复制失败，请检查系统剪贴板'); }
        return {...status(),message:dsh?'DSH 配置已复制。请加入本机插件列表，替换旧的同名项。':'配置已复制。只粘贴到可信客户端的本地配置中。'};
      }
      if (cmd.op!=='grant') throw Error(bad);
      const {target,rights,label,opted} = grantRequest(cmd);
      const current = status().clients;
      if (current.length>=4) throw Error('最多同时授权 4 个客户端，请先撤销不用的授权');
      if (current.some(c=>c.label===label)) throw Error('请给不同客户端取不同的本机称呼');
      // A single-game approval never loads the rest of a large inventory.
      const rows = target==='library' ? db.getLibrary(profile).games : db.getGamesById(profile,[target]);
      const scanned = !!db.getInstallSummary(null)?.ok;
      const games = rows.filter(g=>isGameLike(g) && g.appid!==480 &&
        Number.isInteger(g.appid) && g.appid>0 && g.appid<=0xffffffff &&
        (target==='library' || g.appid===target));
      if (!games.length) throw Error('请从当前档案选择游戏');
      const allowed = new Set<number>();
      const direct = rights.includes('full');
      const automatic = rights.includes('autoMod');
      if (direct || rights.includes('launch')) {
        for (const g of games) if (scanned && g.playable && g.fullyInstalled) allowed.add(g.appid);
        if (!allowed.size) throw Error('所选范围内没有可启动的游戏，请先扫描安装情况');
      }
      const summary = target==='library' ? '本档案全部 '+games.length+' 款游戏' :
        '仅限 '+(safeName(games[0].nameOriginal) || '名称未知')+'（AppID '+target+'）';
      const choice = await dialog.showMessageBox(win,{
        type:'warning',title:'AI 助手 · 确认授权',message:direct ? '允许“'+label+'”免确认启动这款游戏？' : '允许“'+label+'”使用以下权限？',
        detail:(automatic?target===stardewId?'允许反复免确认写入 8 种作物基础售价，影响所有存档。不能删除或还原。仅用于单机，请先退出游戏并备份。断开即失效。\n\n':'自动制作并安装：持有配置的程序能反复免确认写入移速和背包设置，不能删除、卸载或还原。可能影响成就和已有存档，缩小背包可能丢失物品。仅限单机，先备份存档。断开后旧配置失效。\n\n':'')+(direct ? '连接期间不限时。持有配置的程序可反复启动这款游戏，无需再确认。误操作或恶意指令可能打断当前任务，Steam 可能记录游玩时间。断开即失效，也可在「我的连接」撤销。\n\n' : '')+summary+'\n基础资料：游戏编号、原名和商店标签。\n'+
          opted.map(o=>o.label+'：'+o.detail+'。\n').join('')+
          '\n外部 AI 可能把查询结果发送到云端。持有配置的程序拥有相同权限。换档、重新同步建库或退出抽选器后授权失效。',
        buttons:['取消','确认授权'],defaultId:0,cancelId:0,noLink:true,
      });
      if (!valid()) throw Error(stale);
      if (choice.response!==1) return status();
      const wantsMod=rights.includes('modAssistant') || automatic;
      const mod=wantsMod?await selectMod(win,valid,automatic,tools,false,games[0].appid):undefined;
      if (!valid()) throw Error(stale);
      if (wantsMod && !mod) return status();
      const created = Date.now();
      const id = randomUUID();
      const grant = new AssistantGrant({
        games,now:Math.floor(created/1000),scanned,
        groups:rights.includes('groups') ? readProfileGroups(db,profile).groups : [],
        pick:rights.includes('draw') ? pickerCommand(db,profile,{op:'preview'}) ?? undefined : undefined,
      },rights,valid,entry=>{
        record({...entry,label});
      },allowed.size ? launches.forClient({win,label,profile,allowed,direct}) : undefined,mod);
      await grant.start();
      if (!valid()) {grant.close();throw Error(stale);}
      clients.set(id,{id,label,target,rights,created,games:games.length,grant});
      return {...status(),message:'已授权。请复制配置，粘贴到本机 MCP 客户端的设置里。'};
    } finally { busy=false; }
  });
}
