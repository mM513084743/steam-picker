import { app, clipboard, dialog, ipcMain } from 'electron';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { isGameLike } from '../../core/picker';
import { EVENTS, IPC } from '../../shared/channels';
import type { AssistantAction, AssistantClient, AssistantLog, AssistantStatus } from '../../shared/assistant';
import type { AppContext } from '../context';
import { readProfileGroups } from '../groups';
import { pickerCommand } from '../pickerStore';
import { AssistantGrant } from './grant';

type Client = Omit<AssistantClient,'connected'> & {grant:AssistantGrant};
const stale = '档案或窗口已变更，请重新授权';
const bad = '本机助手请求无效';

export function registerAssistantIpc(ctx:AppContext) {
  const { db } = ctx;
  const clients = new Map<string,Client>();
  const calls:AssistantLog[] = [];
  let busy = false;
  let generation = 0;
  const disable = () => {
    generation++;
    for (const entry of clients.values()) entry.grant.close();
    clients.clear();
  };
  const reset = () => {disable();calls.length=0;};
  db.onProfileInvalidated(()=>{
    const visible = clients.size>0 || calls.length>0 || busy;
    reset();
    // A same-profile resync does not necessarily remount the settings view.
    // Never expose a profile identifier or let a closing window abort a sync.
    if (visible) {
      try { ctx.emit(EVENTS.assistantReset,null); } catch { /* window already closed */ }
    }
  });
  const status = ():AssistantStatus => {
    const list:AssistantClient[] = [];
    for (const [id,{grant,...view}] of clients) {
      if (grant.closed) clients.delete(id);
      else list.push({...view,connected:grant.connected});
    }
    return {clients:list,log:[...calls].reverse()};
  };
  const tracked = new WeakSet<Electron.WebContents>();
  ipcMain.handle(IPC.assistant,async(event,profile:unknown,input:unknown):Promise<AssistantStatus>=>{
    const win = ctx.getMainWindow();
    const frame = event.senderFrame;
    if (!win || win.isDestroyed() || !frame || event.sender!==win.webContents || frame!==win.webContents.mainFrame)
      throw Error('请在主窗口管理本机助手');
    if (!tracked.has(event.sender)) {
      tracked.add(event.sender);
      event.sender.on('did-navigate',reset);
      event.sender.once('destroyed',reset);
    }
    const revision = db.profileRevision;
    const start = generation;
    const valid = ()=>start===generation && revision===db.profileRevision && !win.isDestroyed() &&
      ctx.getMainWindow()===win && !win.webContents.isDestroyed() && frame===win.webContents.mainFrame;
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
      if (cmd.op==='copy') {
        const client = clients.get(cmd.id);
        if (!client) throw Error('这份授权已失效');
        const answer = await dialog.showMessageBox(win,{
          type:'warning',title:'复制客户端配置',message:'仅粘贴到你信任的本机 MCP 客户端',
          detail:'配置包含本机程序路径和“'+client.label+'”的临时凭据。持有配置的程序可读取已授权数据。剪贴板历史或同步功能可能保留副本，请勿粘贴到聊天、网页或日志。',
          buttons:['取消','复制配置'],defaultId:0,cancelId:0,noLink:true,
        });
        if (!valid() || clients.get(client.id)!==client) throw Error(stale);
        if (answer.response!==1) return status();
        const script = app.isPackaged ? path.join(process.resourcesPath,'mcp-stdio.cjs') :
          path.join(app.getAppPath(),'scripts','mcp-stdio.cjs');
        const config = client.grant.config(process.execPath,script);
        // Never expose the bearer credential, path or connection config via
        // IPC, log, file, diagnostic report or application storage.
        try { clipboard.writeText(JSON.stringify({mcpServers:{'steam-picker':config}},null,2)); }
        catch { throw Error('复制失败，请检查系统剪贴板'); }
        return {...status(),message:'配置已复制。只粘贴到可信客户端的本地配置中。'};
      }
      if (cmd.op!=='grant' || typeof cmd.personal!=='boolean' || typeof cmd.label!=='string' ||
          !cmd.label.trim() || cmd.label.length>28 || /[\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/.test(cmd.label))
        throw Error(bad);
      const personal = cmd.personal;
      const label = cmd.label.trim();
      const current = status().clients;
      if (current.length>=4) throw Error('最多同时授权 4 个客户端，请先撤销不用的授权');
      if (current.some(c=>c.label===label)) throw Error('请给不同客户端取不同的本机称呼');
      const choice = await dialog.showMessageBox(win,{
        type:'warning',title:'本机只读助手',message:'允许“'+label+'”查询当前档案的库存快照？',
        detail:'包含游戏编号、原名和商店标签。'+
          (personal ? '还包括拥有情况、时长、安装情况、磁盘占用、分组编号和成员，以及基于个人偏好的试抽和库存洞察。' : '不授权个人时长、安装、分组和抽选。')+
          '外部 AI 可能把查询结果发送到云端。持有配置的程序拥有相同权限。换档、重新同步建库或退出抽选器会撤销本次授权。',
        buttons:['取消','确认授权'],defaultId:0,cancelId:0,noLink:true,
      });
      if (!valid()) throw Error(stale);
      if (choice.response!==1) return status();
      const lib = db.getLibrary(profile);
      const games = lib.games.filter(g=>isGameLike(g) && g.appid!==480);
      const created = Date.now();
      const id = randomUUID();
      const grant = new AssistantGrant({
        games,now:Math.floor(created/1000),scanned:!!lib.install?.ok,
        groups:personal ? readProfileGroups(db,profile).groups : [],
        pick:personal ? pickerCommand(db,profile,{op:'preview'}) ?? undefined : undefined,
      },personal,valid,entry=>{
        calls.push({...entry,label});
        if (calls.length>100) calls.shift();
      });
      await grant.start();
      if (!valid()) {grant.close();throw Error(stale);}
      clients.set(id,{id,label,personal,created,games:games.length,grant});
      return {...status(),message:'已授权。复制配置后在本机客户端中连接。'};
    } finally { busy=false; }
  });
}
