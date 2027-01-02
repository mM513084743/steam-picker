import { setTimeout as delay } from 'node:timers/promises';
import { withRequestDeadline } from './requestDeadline';
import { gameId, money, owned, pricePlan, regions, type Deal, type Feed, type Money, type PriceV3, type Region } from '../core/value';
import type { GameView } from '../shared/types';
import type { FetchLike } from '../core/familyGateway';

type Dict = Record<string, unknown>;
const record = (v:unknown):v is Dict => v !== null && typeof v === 'object' && !Array.isArray(v);
export const validRegion = (value: unknown): value is Region => typeof value === 'string' && Object.hasOwn(regions,value);
const validApp = (n:unknown): n is number => typeof n === 'number' && Number.isInteger(n) && n > 0 && n <= 0xffffffff && n !== 480;
const maxGames = 50_000;
const day = 86400000;
const sampleId = (id:number) => '00000000-0000-4000-8000-' + String(id).padStart(12,'0');
const empty = (region:Region,now:number):Feed => ({country:region,collectedMs:now,lookup:{},prices:[]});

function amount(minor:number, currency:string): Money {
  if (!Number.isSafeInteger(minor) || minor < 0 || minor > 1_000_000_000)
    throw Error('报价金额超出范围');
  return {amount:minor / 100,amountInt:minor,currency};
}
function localMoney(value:unknown,currency:string) {
  if (value == null) return null;
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0 ||
      Math.abs(value * 100 - Math.round(value * 100)) > 0.000001)
    throw Error('报价金额必须是非负数，最多保留两位小数');
  return amount(Math.round(value*100),currency);
}
function insert(feed:Feed,appid:number,current:Money|null,low:Money|null,expiry:string|null=null) {
  const id = sampleId(appid);
  feed.lookup['app/' + appid] = id;
  feed.prices.push({id,historyLow:{all:low},deals:current ? [{price:current,expiry}] : []});
}

// Local prices never get labelled as a verified store response. Preserve zero,
// and distinguish a missing price from a damaged or mixed-currency file.
export function importPrices(data:unknown,region:Region, now:number,allowed:Set<number>) {
  if (!record(data) || data.format !== 'steam-picker-prices-v1' || !validRegion(region) ||
      !Array.isArray(data.prices) || !data.prices.length || data.prices.length > maxGames)
    throw Error('请使用抽选器报价格式，最多 5 万条');
  const currency = regions[region];
  if (data.country !== region || data.currency !== currency) throw Error('报价文件的地区或币种与所选地区不一致');
  if (typeof data.source !== 'string' || !data.source.trim() || data.source.length > 60 ||
      /[\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/.test(data.source)) throw Error('请标明报价来源');
  const iso = data.collectedAt;
  if (typeof iso !== 'string' || !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{3})?Z$/.test(iso)) throw Error('请用 UTC 时间标明报价日期');
  const date = Date.parse(iso);
  const canonical = iso.includes('.') ? iso : iso.slice(0,-1)+'.000Z';
  if (!Number.isFinite(date) || new Date(date).toISOString() !== canonical ||
    date > now || date < 0) throw Error('报价采集时间无效或晚于本机时间');
  const feed = empty(region,date);
  const seen = new Set<number>();
  for (const row of data.prices) {
    if (!record(row) || !validApp(row.appid) || seen.has(row.appid) ||
        (row.currency !== undefined && row.currency !== currency) || (row.country !== undefined && row.country !== region) ||
        (!Object.hasOwn(row,'current') && !Object.hasOwn(row,'low'))) throw Error('报价中有重复编号、无效条目或不同地区币种');
    seen.add(row.appid);
    const current = localMoney(row.current,currency), low = localMoney(row.low,currency);
    if (allowed.has(row.appid)) insert(feed,row.appid,current,low);
  }
  if (!feed.prices.length) throw Error('报价文件与当前自有游戏没有匹配项');
  return {feed,label:data.source.trim()};
}

// Steam returns a decimal string in cents and a display price. Require the
// expected currency marker as well as a single-game package in this region.
const symbols:Record<Region,RegExp> = {
  CN:/^[¥￥]\s*[\d,.]+$/, HK:/^HK\$\s*[\d,.]+$/, US:/^\$\s*[\d,.]+$/, DE:/^[\d.,]+\s*€$/,
};
export function steamPrice(raw:unknown,region:Region,now:number) {
  if (!record(raw) || raw.success !== 1 || raw.visible !== true || raw.type !== 0 ||
    (raw.item_type !== undefined && raw.item_type !== 0)) return null;
  if (raw.is_free === true) return {price:amount(0,regions[region]),expiry:null};
  const offer = raw.best_purchase_option;
  if (!record(offer) || offer.included_game_count !== 1 || offer.must_purchase_as_set === true ||
      !validAppIdField(offer.packageid) || offer.bundleid ||
      typeof offer.formatted_final_price !== 'string' || !symbols[region].test(offer.formatted_final_price.trim()) ||
      !/^\d{1,10}$/.test(String(offer.final_price_in_cents)) ||
      !['string','number'].includes(typeof offer.final_price_in_cents)) return null;
  const minor = Number(offer.final_price_in_cents);
  const display = offer.formatted_final_price.replace(/[^\d.,]/g,'');
  const decimal = region === 'DE' ? display.replace(/\./g,'').replace(',','.') : display.replace(/,/g,'');
  if (!/^\d+(?:\.\d{2})?$/.test(decimal) || Math.round(Number(decimal)*100) !== minor ||
      minor > 1_000_000_000) return null;
  let expires = Infinity;
  if (Array.isArray(offer.active_discounts)) {
    for (const discount of offer.active_discounts) {
      if (!record(discount)) continue;
      const value = discount.discount_end_date;
      if (typeof value === 'number' && Number.isSafeInteger(value) && value > 0)
        expires = Math.min(expires,value*1000);
    }
  }
  if (expires <= now) return null;
  return {price:amount(minor,regions[region]),expiry:expires < now+day ? new Date(expires).toISOString() : null};
}
function validAppIdField(id:unknown) {
  return typeof id === 'number' && Number.isInteger(id) && id > 0 && id <= 0xffffffff;
}

function itadMoney(value:unknown,currency:string) {
  if (!record(value)) return null;
  const minor = money(value as Money,currency);
  return minor != null && minor <= 1_000_000_000 ? amount(minor,currency) : null;
}
function quote(data:Dict, id:string, currency:string, now:number):PriceV3 {
  const low = record(data.historyLow) ? itadMoney(data.historyLow.all,currency) : null;
  // Keep no vendor links, tracking data, voucher strings or arbitrary response fields.
  // Retain the best verified quote at collection time, not an unbounded
  // list of listings. Once that offer expires a new query is needed.
  let best: Deal | undefined;
  if (Array.isArray(data.deals)) for (const item of data.deals) {
    if (!record(item) || item.voucher != null || (item.expiry !== null &&
        (typeof item.expiry !== 'string' || !(Date.parse(item.expiry)>now))) ||
        typeof item.timestamp !== 'string' || !(Date.parse(item.timestamp)<=now)) continue;
    const price = itadMoney(item.price,currency);
    if (price && (!best || price.amountInt < best.price.amountInt)) {
      best = {price,expiry:item.expiry === null ? null : new Date(item.expiry).toISOString()};
    }
  }
  return {id,historyLow:{all:low},deals:best ? [best] : []};
}

export async function limitedJson(response:Response,limit:number,signal?:AbortSignal) {
  if (!response.body) throw Error('报价响应异常');
  const reader = response.body.getReader();
  const cancel = () => { void reader.cancel().catch(()=>{}); };
  signal?.addEventListener('abort', cancel, {once:true});
  try {
    if (Number(response.headers.get('content-length')) > limit) throw Error('报价响应异常');
    const chunks: Uint8Array[] = [];
    let total = 0;
    while (true) {
      signal?.throwIfAborted();
      const {done,value} = await reader.read();
      if (done) break;
      total += value.length;
      if (total > limit) throw Error('报价响应过大');
      chunks.push(value);
    }
    signal?.throwIfAborted();
    return JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(Buffer.concat(chunks))) as unknown;
  } catch (error) {
    if (!signal?.aborted) cancel();
    throw error;
  } finally {
    signal?.removeEventListener('abort',cancel);
    reader.releaseLock();
  }
}

type Query = {
  games:GameView[]; region:Region; source:'steam'|'itad'; key?:string;
  signal:AbortSignal; check:()=>void;
  progress:(stage:'lookup'|'prices',current:number,total:number)=>void;
};

function retryMs(header:string|null) {
  const seconds = header && /^\d+$/.test(header) ? Number(header)*1000 : Date.parse(header ?? '')-Date.now();
  return Number.isFinite(seconds) ? Math.max(60_000,seconds) : 300_000;
}

export const priceStopped = '查询已停止，本地原有报价未变。';
export class PriceSourceClient {
  private pause = {steam:0,itad:0};
  private next = 0;
  constructor(private request:FetchLike, private interval = 400) {}

  async query({ games,region,source,key,signal,check,progress }:Query) {
    games = owned(games);
    if ((source !== 'steam' && source !== 'itad') || !validRegion(region) || !games.length || games.length > maxGames) throw Error('请选择有效的报价范围');
    if (source === 'itad' && (typeof key !== 'string' || !/^[!-~]{1,512}$/.test(key)))
      throw Error('请填写已获授权的 IsThereAnyDeal 密钥');
    if (Date.now() < this.pause[source]) throw Error('报价服务已暂停，请稍后再试');
    const guard = () => { if (signal.aborted) throw Error(priceStopped); check(); };
    const fetchJson = async (url:string,body?:string[]) => {
      guard();
      const wait = this.next-Date.now();
      if (wait > 0) await delay(wait,undefined,{signal}).catch(guard);
      guard();
      this.next = Date.now()+this.interval;
      const init:RequestInit = {credentials:'omit',redirect:'error',cache:'no-store',referrerPolicy:'no-referrer'};
      if (body) {
        init.headers = {'Content-Type':'application/json','ITAD-API-Key':key!};
        init.body = JSON.stringify(body);
        init.method = 'POST';
      }
      try {
        return await withRequestDeadline(15_000,signal,async requestSignal => {
          let response:Response;
          try { response = await this.request(url,{...init,signal:requestSignal}); }
          catch { throw Error('报价连接失败，请检查网络或代理设置'); }
          requestSignal.throwIfAborted();
          guard();
          if (!response.ok) {
            void response.body?.cancel().catch(()=>{});
            if (response.status === 403 || response.status === 429) {
              this.pause[source] = Date.now()+retryMs(response.headers.get('retry-after'));
              throw Error(response.status === 429 ? '请求过于频繁，已暂停查询' : '服务拒绝访问，已暂停查询');
            }
            throw Error(response.status === 401 ? '密钥无效或未获此接口授权' : '未能取得报价，请稍后再试');
          }
          try { return await limitedJson(response,8*1024*1024,requestSignal); }
          catch { throw Error('未能读取完整报价，原有数据未变'); }
        });
      } catch (error) {
        guard();
        if (error instanceof DOMException && error.name === 'TimeoutError') throw Error('报价查询超时，本地原有报价未变，可稍后重试。');
        throw error;
      }
    };
    const feed = empty(region,Date.now());
    if (source === 'steam') {
      const ids = games.map(g => g.appid);
      for (let i=0;i<ids.length;i+=50) {
        const batch = ids.slice(i,i+50), selected = new Set(batch);
        progress('prices',i,ids.length);
        const input = {ids:batch.map(appid=>({appid})),context:{language:'schinese',country_code:region},data_request:{}};
        const json = await fetchJson('https://api.steampowered.com/IStoreBrowseService/GetItems/v1/?input_json=' +
          encodeURIComponent(JSON.stringify(input)));
        if (!record(json) || !record(json.response) || !Array.isArray(json.response.store_items) || json.response.store_items.length > batch.length)
          throw Error('Steam 商店报价格式已变化');
        for (const row of json.response.store_items) {
          if (!record(row) || !validApp(row.appid) || !selected.has(row.appid)) continue;
          const item = steamPrice(row,region,Date.now());
          if (item) insert(feed,row.appid,item.price,null,item.expiry);
        }
      }
    } else {
      const api = 'https://api.isthereanydeal.com';
      const plan = pricePlan(games,feed);
      for (const [i,req] of plan.lookup.entries()) {
        progress('lookup',i,plan.lookup.length);
        const json = await fetchJson(api+req.path,req.body);
        if (!record(json)) throw Error('游戏编号响应无效');
        for (const shop of req.body) feed.lookup[shop] = gameId(json[shop]);
      }
      const prices = pricePlan(games,feed).prices;
      for (const [i,req] of prices.entries()) {
        progress('prices',i,prices.length);
        const json = await fetchJson(api+req.path,req.body);
        if (!Array.isArray(json) || json.length > req.body.length) throw Error('价格服务响应无效');
        const selected = new Set(req.body);
        for (const row of json) {
          if (!record(row)) continue;
          const id = gameId(row.id);
          if (id && selected.has(id)) feed.prices.push(quote(row,id,regions[region],Date.now()));
        }
      }
    }
    guard();
    return feed;
  }
}
