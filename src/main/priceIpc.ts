import { app, dialog, ipcMain } from 'electron';
import { IPC, EVENTS } from '../shared/channels';
import type { PriceAction, PriceReport, PriceSource, PriceScope } from '../shared/value';
import { estimate, owned, regions, unplayedForValue, validValueHours, valueHoursLabel, type Feed, type Region } from '../core/value';
import { timeBucket } from '../core/libraryOverview';
import { isGameLike } from '../core/picker';
import type { GameView } from '../shared/types';
import type { AppContext } from './context';
import type { ToolSession } from './toolSession';
import { chooseJson } from './libraryFiles';
import { PriceSourceClient, importPrices, priceStopped, validRegion } from './pricing';

type Cached = { feed:Feed; label:string; source:PriceSource; scope:PriceScope; queriedBelowHours?:number };
const select = (games:GameView[], scope:PriceScope, belowHours:number) =>
  owned(games).filter(g=>scope === 'owned' || unplayedForValue(g,belowHours));
const obsolete = '游戏库已变更，请重新确认范围';

export function registerPriceIpc(ctx:AppContext, tools:ToolSession) {
  const client = new PriceSourceClient(ctx.fetchImpl);
  const cache = new Map<Region,Cached>();
  let pending: AbortController | undefined;
  tools.onReset(() => {
    pending?.abort();
    pending = undefined;
    cache.clear();
  });
  ipcMain.handle(IPC.prices,async (event, profile:unknown, input:unknown):Promise<PriceReport|null> => {
    const {win,current} = tools.enter(event,'请在主窗口查看估值');
    const db = ctx.db;
    if (!input || typeof input !== 'object' || Array.isArray(input) || typeof profile !== 'number' ||
      profile !== db.getActiveProfile()?.id) throw Error(obsolete);
    const cmd = input as PriceAction;
    if (cmd.op === 'cancel') {
      pending?.abort();
      return null;
    }
    if (!validRegion(cmd.region)) throw Error('请选择可用地区');
    const {region,belowHours = 0} = cmd;
    if (!validValueHours(belowHours)) throw Error('估值时长上限无效');
    const guard = () => {
      if (!current() || profile !== db.getActiveProfile()?.id) throw Error(obsolete);
    };
    const summary = ({feed,scope,source,label,queriedBelowHours}:Cached):PriceReport => {
      const games = db.getLibrary(profile).games;
      // Read only from the saved feed. Newly eligible IDs remain unpriced
      // until an explicit, separately confirmed query includes them.
      const selected = select(games,scope,belowHours);
      return {
        ...estimate(selected,feed,region,Date.now(),belowHours), label,scope,source,queriedBelowHours,
        family:games.filter(g => !g.ownedByMe && g.familyOnly && isGameLike(g)).length,
        unknownTime:owned(games).filter(g => timeBucket(g) === 'unknown').length,
      };
    };
    if (cmd.op === 'read') {
      const saved = cache.get(region);
      return saved ? summary(saved) : null;
    }
    if (cmd.op === 'query' && app.isPackaged) throw Error('此版本仅支持本地报价文件');
    if (pending) throw Error('已有查询在进行，请稍候');
    if (cmd.op === 'clear') { cache.delete(region); return null; }
    const ac = new AbortController();
    pending = ac;
    const check = () => { guard(); if (ac.signal.aborted) throw Error(priceStopped); };
    try {
      const games = db.getLibrary(profile).games;
      let saved: Cached;
      if (cmd.op === 'file') {
        const raw = await chooseJson(win,'导入本地报价文件',8*1024*1024,check);
        check();
        if (raw === undefined) return cache.has(region) ? summary(cache.get(region)!) : null;
        const {feed,label} = importPrices(raw,region,Date.now(),new Set(owned(games).map(g=>g.appid)));
        saved = {feed,label,scope:'owned',source:'file'};
      } else if (cmd.op === 'query') {
        const {source,scope,ids} = cmd;
        if ((source !== 'steam' && source !== 'itad' && source !== 'itad-steam') || (scope !== 'owned' && scope !== 'untouched') ||
          !Array.isArray(ids) || ids.length > 50_000 || !ids.length ||
          (source === 'steam' && cmd.key !== undefined)) throw Error('报价请求无效');
        const picks = select(games,scope,belowHours);
        const requested = new Set(ids);
        if (picks.length !== ids.length || ids.length !== requested.size || !picks.every(g=>requested.has(g.appid)))
          throw Error(obsolete);
        const label = source === 'steam' ? 'Steam 商店' :
          source === 'itad-steam' ? 'IsThereAnyDeal · 仅 Steam' : 'IsThereAnyDeal · 跨店';
        const decision = await dialog.showMessageBox(win,{
          type:'question', title:'确认联网查询', message:'向 ' + label + ' 查询 ' + ids.length + ' 款游戏的报价',
          detail:(scope === 'untouched' ? '仅查询没玩过的自有游戏（' + valueHoursLabel(belowHours) + '，时长未知不计入）。' : '') +
            '将发送这些游戏的 AppID 和地区（' + region + ' / ' + regions[region] +
            '），不发送 Steam 账号、时长或备注。' +
            (source !== 'steam' ? '本次还会向 IsThereAnyDeal 发送你填写的密钥和映射的游戏编号。请仅使用有权使用的密钥。' : '') +
            (source === 'itad-steam' ? '只查 Steam 的现价和历史低价。' :
              source === 'itad' ? '最低价可能来自不同商店。' : '') +
            '成功后将替换本次会话中这个地区的报价。',
          buttons:['取消','开始查询'],cancelId:0,defaultId:0,noLink:true,
        });
        check();
        if (decision.response !== 1) return cache.has(region) ? summary(cache.get(region)!) : null;
        const fresh = select(db.getLibrary(profile).games,scope,belowHours);
        if (fresh.length !== picks.length || !fresh.every(g=>requested.has(g.appid))) throw Error(obsolete);
        const feed = await client.query({games:picks,region,source,signal:ac.signal,check,key:cmd.key,
          progress:(stage,current,total)=>{
            check(); win.webContents.send(EVENTS.priceProgress,{profile,stage,current,total});
          }});
        if (!feed.prices.length) throw Error('没有取得可用的报价，保留原有数据');
        saved = {feed,label,source,scope,...(scope === 'untouched' ? {queriedBelowHours:belowHours} : {})};
      } else throw Error('报价命令无效');
      check();
      const result = summary(saved);
      if (cmd.op === 'query' && !result.owned.current.count && !result.owned.low.count)
        throw Error('没有取得可用的报价，保留原有数据');
      cache.set(region,saved);
      return result;
    } finally {
      if (pending === ac) pending = undefined;
    }
  });
}
