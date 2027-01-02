import type { ToolSession } from '../toolSession';
import { app, dialog, ipcMain, shell } from 'electron';
import os from 'node:os';
import path from 'node:path';
import { IPC } from '../../shared/channels';
import type { AppContext } from '../context';
import { SaveController } from './controller';
import { steamState } from './running';

export function registerSaveIpc(ctx: AppContext, tools: ToolSession) {
  let controller: SaveController | undefined;
  let busy = false;
  tools.onReset(() => { controller = undefined; });
  ipcMain.handle(IPC.saves, async (event, profile: unknown, cmd: unknown) => {
    const {win,current} = tools.enter(event,'只允许从主窗口管理存档');
    // No trustworthy per-game running signal is available on Linux yet.
    // Decline requests before opening a folder dialog or walking a save tree.
    if (process.platform==='linux' && (!cmd || typeof cmd!=='object' || !('op' in cmd) ||
        !['list','versions','reveal','cancel'].some(op=>cmd.op===op)))
      throw Error('Linux 桌面暂不支持存档备份和恢复');
    if (busy) throw Error('正在处理存档，请稍候');
    if (!controller) {
      const home = app.getPath('home');
      controller = new SaveController({
        db: ctx.db,
        userData:app.getPath('userData'),
        deviceId:os.hostname() + '|' + app.getPath('userData'),
        broad:[home,app.getPath('desktop'),app.getPath('documents'),app.getPath('downloads'),
          app.getPath('appData'), ...['AppData','AppData/Local','AppData/LocalLow','Saved Games',
          '.local/share','.config','Documents/My Games'].map(p => path.join(home,p))],
        protected:[path.dirname(process.execPath),app.getAppPath()],
        steamRoot:ctx.locateSteam,
        current,
        state:steamState,
        choose:async title => {
          const result = await dialog.showOpenDialog(win,{
            title:'选择游戏专用存档目录 · ' + title,
            buttonLabel:'仅授权此文件夹',properties:['openDirectory','dontAddToRecent'],
          });
          return result.canceled ? undefined : result.filePaths[0];
        },
        confirm:async ({action,detail}) => {
          const { response } = await dialog.showMessageBox(win,{
            type:'warning', title:'本机存档', message:action, detail,
            buttons:['取消',action],defaultId:0,cancelId:0,noLink:true,
          });
          return response === 1;
        },
        reveal:file => shell.showItemInFolder(file),
      });
    }
    busy = true;
    try { return await controller.run(profile,cmd); }
    finally { busy = false; }
  });
}
