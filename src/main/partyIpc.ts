import fs from 'node:fs';
import path from 'node:path';
import { dialog, ipcMain } from 'electron';
import { localDay } from '../core/cardRarity';
import { checkedSquad, desktopShare, maxShareBytes, parseShare, shareSelected } from '../core/party';
import { IPC } from '../shared/channels';
import type { PartyAction, PartyResult } from '../shared/party';
import type { AppContext } from './context';
import { chooseJson } from './libraryFiles';

// No friend graph, network or snapshot import. Only the explicit "save team"
// action persists lists. The exchange format has no labels or account data.
export function registerPartyIpc(ctx: AppContext) {
  let busy = false;
  ipcMain.handle(IPC.party,async(event,profile:unknown,input:unknown):Promise<PartyResult>=>{
    const win = ctx.getMainWindow();
    const frame = event.senderFrame;
    const db = ctx.db;
    const revision = db.profileRevision;
    if (!win || win.isDestroyed() || !frame || event.sender !== win.webContents || frame !== win.webContents.mainFrame)
      throw Error('请在主窗口管理联机清单');
    if (typeof profile !== 'number' || !input || typeof input !== 'object' || Array.isArray(input))
      throw Error('联机请求无效');
    const check = () => {
      if (db.profileRevision !== revision || db.getActiveProfile()?.id !== profile ||
          win.isDestroyed() || ctx.getMainWindow() !== win || win.webContents.mainFrame !== frame)
        throw Error('档案或窗口已变化，请重新打开联机抽选');
    };
    check();
    if (busy) throw Error('正在处理另一份清单，请稍候');
    const cmd = input as PartyAction;
    const sql = db.raw();
    if (cmd.op === 'load') {
      const row = sql.prepare('SELECT payload FROM party_squads WHERE profile_id=?').get(profile) as {payload:string}|undefined;
      if (!row) return {};
      try { return {squad:checkedSquad(JSON.parse(row.payload)),saved:true}; }
      catch { throw Error('已保存的小队无法读取，可清空后重新导入'); }
    }
    busy = true;
    try {
      if (cmd.op === 'import') {
        const raw = await chooseJson(win,'导入好友主动分享的联机清单',maxShareBytes);
        check();
        if (raw === undefined) return {};
        const list = desktopShare(JSON.stringify(raw));
        if (!list.games.length) throw Error('好友清单里没有游戏');
        return {list};
      }
      if (cmd.op === 'clear' || cmd.op === 'save') {
        const save = cmd.op === 'save' ? checkedSquad(cmd.squad) : null;
        if (save && !save.members.length) throw Error('请先加入一位好友');
        const response = await dialog.showMessageBox(win,{
          title:'本地小队',type:'question',
          message:save ? '保存 ' + save.members.length + ' 位好友的清单和筛选条件？' : '清空当前档案的小队？',
          detail:save ? '本地称呼、游戏编号和好友主动分享的安装与时长数据会替换原小队，随数据库一起备份。请先取得好友同意。' :
            '移除本次和已保存的成员及筛选条件。好友的原文件和已有数据库备份不受影响。',
          buttons:['取消',save ? '保存小队' : '清空小队'],defaultId:0,cancelId:0,noLink:true,
        });
        check();
        if (response.response !== 1) return {};
        if (save) {
          sql.prepare('INSERT OR REPLACE INTO party_squads(profile_id,payload) VALUES (?,?)').run(profile,JSON.stringify(save));
        } else sql.prepare('DELETE FROM party_squads WHERE profile_id=?').run(profile);
        return {saved:!!save};
      }
      if (cmd.op !== 'export' || typeof cmd.minutes !== 'boolean' || typeof cmd.installed !== 'boolean' || !cmd.preview)
        throw Error('联机请求无效');
      const preview = parseShare(JSON.stringify(cmd.preview));
      const selected = preview.games.map(g=>g.appid);
      if (!selected.length) throw Error('请先勾选要分享的游戏');
      const verify = () => {
        check();
        const lib = db.getLibrary(profile);
        if (cmd.installed && !lib.install?.ok) throw Error('请先扫描本机安装状态');
        const approved = shareSelected(lib.games,selected,localDay(new Date()),cmd);
        if (JSON.stringify(preview) !== JSON.stringify(approved)) throw Error('游戏资料已变化，请重新预览');
        return approved;
      };
      verify();
      const fields = ['日期','游戏编号',...(cmd.installed ? ['安装情况'] : []),...(cmd.minutes ? ['已知的游玩分钟数'] : [])];
      const answer = await dialog.showMessageBox(win,{
        title:'导出联机清单',type:'question',
        message:'将勾选的 ' + selected.length + ' 款游戏导出为 JSON？',
        detail:'文件将包含' + fields.join('、') + '。拿到文件的人能看到这些信息。不会自动发送给好友。',
        buttons:['取消','选择保存位置'],defaultId:0,cancelId:0,noLink:true,
      });
      check();
      if (answer.response !== 1) return {};
      const dest = await dialog.showSaveDialog(win,{
        title:'保存为新的联机清单',defaultPath:'pickdeck-party-'+preview.date+'.json',
        properties:['dontAddToRecent'],filters:[{name:'JSON',extensions:['json']}],
      });
      check();
      if (dest.canceled || !dest.filePath) return {};
      const file = dest.filePath;
      if (!path.isAbsolute(file) || !/\.json$/i.test(file) || file.startsWith('\\\\') || file.startsWith('//') ||
          /\.asar[/\\]/i.test(file) || path.basename(file).includes(':')) throw Error('请使用本机的 JSON 文件名');
      // Recompute the exact outbound fields after both native dialogs.
      const body = JSON.stringify(verify());
      try { fs.writeFileSync(file,body,{encoding:'utf8',flag:'wx',mode:0o600,flush:true}); }
      catch (error) {
        if ((error as NodeJS.ErrnoException).code === 'EEXIST') throw Error('文件已存在，请换一个新文件名');
        throw Error('写入失败，请检查目标位置和剩余空间');
      }
      return {exported:true};
    } finally { busy = false; }
  });
}
