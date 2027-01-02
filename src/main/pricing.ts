import type { OnlinePriceSource, PriceProgress } from '../shared/value';
import { setTimeout as delay } from 'node:timers/promises';
import { withRequestDeadline } from './requestDeadline';
import { gameId, money, owned, pricePlan, regions, type Deal, type Feed, type Money, type StoreLow, type PriceV3, type Region } from '../core/value';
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
function steamOffer(item:unknown):item is Dict {
  return record(item) && record(item.shop) && item.shop.id===61;
}

// The historical date belongs to the offer, not to the cache expiry clock.
// Accept an unambiguous Steam row only. Never keep tracking URLs or raw text.
function steamLow(row:Dict,currency:string,now:number):StoreLow|null {
  if (!Array.isArray(row.lows)) return null;
  const matches = row.lows.filter(steamOffer);
  if (matches.length!==1) return null;
  const {timestamp,price} = matches[0];
  const value = itadMoney(price,currency);
  if (!value || typeof timestamp!=='string' ||
      !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d+)?(?:Z|[+-]\d\d:\d\d)$/.test(timestamp)) return null;
  const at = Date.parse(timestamp);
  const day = timestamp.slice(0,10);
  const date = Date.parse(day+'T00:00:00Z');
  if (!(at>=0 && at<=now) || !Number.isFinite(date) || new Date(date).toISOString().slice(0,10)!==day) return null;
  return {price:value,at};
}

function quote(data:Dict, id:string, currency:string, now:number, steamOnly:boolean):PriceV3 {
  const low = !steamOnly && record(data.historyLow) ? itadMoney(data.historyLow.all,currency) : null;
  // Keep no vendor links, tracking data, voucher strings or arbitrary response fields.
  // Retain the best verified quote at collection time, not an unbounded
  // list of listings. Once that offer expires a new query is needed.
  let best: Deal | undefined;
  if (Array.isArray(data.deals)) for (const item of data.deals) {
    if (!record(item) || (steamOnly && !steamOffer(item)) || item.voucher != null || (item.expiry !== null &&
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
  games:GameView[]; region:Region; source:OnlinePriceSource; key?:string;
  signal:AbortSignal; check:()=>void;
  progress:(stage:PriceProgress['stage'],current:number,total:number)=>void;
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
    if ((source !== 'steam' && source !== 'itad' && source !== 'itad-steam') || !validRegion(region) || !games.length || games.length > maxGames) throw Error('请选择有效的报价范围');
    const service = source==='steam' ? 'steam' : 'itad';
    if (service === 'itad' && (typeof key !== 'string' || !/^[!-~]{1,512}$/.test(key)))
      throw Error('请填写已获授权的 IsThereAnyDeal 密钥');
    const pauseText = ()=> '已暂停查询，请等 '+Math.max(1,Math.ceil((this.pause[service]-Date.now())/1000))+' 秒再试。';
    if (Date.now() < this.pause[service]) throw Error(pauseText());
    const guard = () => { if (signal.aborted) throw Error(priceStopped); check(); };
    const fetchJson = async (url:string,body?:string[],stage:PriceProgress['stage']='prices') => {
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
            const part = stage==='lookup' ? '游戏编号匹配' : stage==='storelow' ? 'Steam 历史低价' : '报价';
            const title = (service==='itad' ? 'IsThereAnyDeal ' : 'Steam 商店')+part;
            if (response.status === 403 || response.status === 429) {
              this.pause[service] = Date.now()+retryMs(response.headers.get('retry-after'));
              if (response.status === 429) throw Error(title+'请求过于频繁（429）。'+pauseText());
              // Only report the response class. Never display provider text,
              // request headers or a reflected key in the UI or diagnostics.
              const hint = response.headers.get('content-type')?.toLowerCase().includes('text/html')
                ? '收到网页响应，请检查网络或代理。'
                : service==='itad' ? '请核对应用 API Key 和接口权限。' : '';
              throw Error(title+'请求被拒绝（403）。'+hint+pauseText());
            }
            throw Error(response.status === 401 && service==='itad'
              ? title+'未通过验证（401），请检查应用 API Key 和接口权限。' : '未能取得报价，请稍后再试');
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
        const json = await fetchJson(api+req.path,req.body,'lookup');
        if (!record(json)) throw Error('游戏编号响应无效');
        for (const shop of req.body) feed.lookup[shop] = gameId(json[shop]);
      }
      const prices = pricePlan(games,feed).prices;
      const steamOnly = source==='itad-steam';
      const currency = regions[region];
      for (const [i,req] of prices.entries()) {
        const selected = new Set(req.body);
        const batch = async (path:string,stage:'prices'|'storelow')=>{
          progress(stage,i,prices.length);
          const json = await fetchJson(api+path,req.body,stage);
          if (!Array.isArray(json) || json.length>req.body.length) throw Error('价格服务响应无效');
          const rows = new Map<string,Dict|null>();
          for (const row of json) {
            if (!record(row)) continue;
            const id = gameId(row.id);
            if (id && selected.has(id)) rows.set(id,rows.has(id) ? null : row);
          }
          return rows;
        };
        const lows = steamOnly ? await batch('/games/storelow/v2?country='+region+'&shops=61','storelow') : undefined;
        const offers = await batch(req.path+(steamOnly ? '&shops=61' : ''),'prices');
        for (const id of selected) {
          const offer = offers.get(id), history = lows?.get(id);
          if (offer===null || history===null) {
            feed.prices.push({id,historyLow:{all:null},deals:[],ambiguous:true});
            continue;
          }
          if (!offer && !history) continue;
          const entry = quote(offer ?? {},id,currency,Date.now(),steamOnly);
          if (steamOnly) entry.steamLow = history ? steamLow(history,currency,Date.now()) : null;
          feed.prices.push(entry);
        }
      }
    }
    guard();
    return feed;
  }
}
