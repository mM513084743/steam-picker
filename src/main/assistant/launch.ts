import { dialog, shell, type BrowserWindow } from 'electron';
import { safeName } from '../../core/readOnly';
import type { AppDatabase } from '../db';
import { buildSteamLaunchUrl, stillInstalled } from '../installScanner';
import type { ToolSession } from '../toolSession';

export type LaunchResult = {
  status:'ok'|'denied'|'cancelled'|'failed';
  message:string;
};
export type Launch = (appid:number,signal:AbortSignal,current:()=>boolean)=>Promise<LaunchResult>;

type Client = {
  win:BrowserWindow; label:string; profile:number; allowed:ReadonlySet<number>; direct?:boolean;
};
const denied:LaunchResult = {status:'denied',message:'此游戏不在可启动范围内，请检查授权和本机安装扫描。'};
const cancelled:LaunchResult = {status:'cancelled',message:'启动请求已取消或过期，请勿自动重试。'};

// All clients share a prompt budget and a lock with save operations. Only
// the host supplies the dialog text, application ID allowlist and URI scheme.
export class LaunchGate {
  private prompts:number[] = [];
  constructor(private db:AppDatabase,private tools:ToolSession) {}

  forClient({win,label,profile,allowed,direct}:Client):Launch {
    return async (appid,cancel,current)=>{
      const valid = () => !cancel.aborted && current() && allowed.has(appid) &&
        this.db.getInstallSummary(null)?.ok && this.db.canLaunchFromLibrary(profile,appid,'run');
      if (!valid()) return denied;
      const now = performance.now();
      this.prompts = this.prompts.filter(t=>now-t<60_000);
      if (this.prompts.length>=3 || this.tools.gameBusy)
        return {status:'denied',message:'正在处理其他操作或请求过于频繁，请勿自动重试。'};
      return this.tools.withGameLock(async():Promise<LaunchResult>=>{
        const game = this.db.getGamesById(profile,[appid])[0];
        if (!game || !valid() || !stillInstalled(game.libraryPath,appid)) return denied;
        this.prompts.push(now);
        if (!direct) {
          const title = safeName(game.nameOriginal).trim() || '名称未知';
          // The client's cancellation, disconnect or 45 second timeout invalidates
          // an in-flight approval even if Windows delivers a late positive answer.
          const signal = AbortSignal.any([cancel,AbortSignal.timeout(45_000)]);
          const answer = await dialog.showMessageBox(win,{
            type:'warning',title:'AI 助手 · 确认启动',message:'允许“'+label+'”通过 Steam 启动游戏？',
            detail:'游戏原名：'+title+'\nAppID：'+appid+
              '\n\n请核对当前 Steam 账号和游戏编号。Steam 可能记录游玩时间。这次确认只对本次请求有效。',
            buttons:['取消','启动游戏'],defaultId:0,cancelId:0,noLink:true,signal,
          }).catch(error=>{
            // Some hosts may reject instead of resolving with cancelId on abort.
            if (signal.aborted) return {response:0};
            throw error;
          });
          if (answer.response!==1 || signal.aborted || !valid()) return cancelled;
        }
        if (!valid() || !stillInstalled(game.libraryPath,appid)) return denied;
        await shell.openExternal(buildSteamLaunchUrl(appid,'run'));
        return {status:'ok',message:'已向 Steam 发送启动请求，无法确认游戏是否已启动。'};
      });
    };
  }
}
