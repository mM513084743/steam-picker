import { expect, it, vi } from 'vitest';
import { estimate } from '../src/core/value';
import { importPrices, limitedJson, PriceSourceClient, steamPrice } from '../src/main/pricing';
import type { FetchLike } from '../src/core/familyGateway';
import { familyGame, makeGame } from './helpers';

const now = Date.parse('2026-12-20T10:00:00Z');
const row = { appid:220, current:0.29, low:0 };
const file = { format:'steam-picker-prices-v1', source:'本地记录', country:'CN', currency:'CNY',
  collectedAt:'2026-12-20T10:00:00Z', prices:[row,{appid:330,low:null}] };
const opts = { region:'CN' as const, source:'steam' as const,
  games:[makeGame({appid:220}),makeGame({appid:330})],
  signal:new AbortController().signal, check:()=>{}, progress:()=>{} };
const steam = {appid:220,id:220,item_type:0,type:0,success:1,visible:true};
const option = {packageid:36,final_price_in_cents:'700',formatted_final_price:'¥7.00',
  included_game_count:1,must_purchase_as_set:false};
const key = 'ephemeral-key';
const currency = 'CNY';
const api = 'https://api.isthereanydeal.com';

it('本地文件以分合计，免费、缺价和库外项目互不混淆',()=>{
  const {feed,label} = importPrices({...file,prices:[...file.prices,{appid:10,current:1}]},'CN',now,new Set([220,330]));
  expect(label).toBe('本地记录');
  expect(feed.prices).toHaveLength(2);
  const report = estimate(opts.games,feed,'CN',now);
  expect(report.owned.current).toEqual({minor:29,count:1,missing:1});
  expect(report.owned.low).toEqual({minor:0,count:1,missing:1});
  expect(estimate(opts.games,feed,'CN',report.nextReview!).owned.current.minor).toBeNull();
  expect(estimate(opts.games,feed,'CN',now+31*86400_000).nextReview).toBeNull();
});
it('拒绝混币、重复、非法日期、未来、错误精度和过大金额',()=>{
  for (const bad of [
    {...file,country:'US'}, {...file,currency:'USD'}, {...file,source:'x\nx'},
    {...file,collectedAt:'2026-02-30T10:00:00Z'}, {...file,collectedAt:new Date(now+1).toISOString()},
    {...file,prices:[row,row]}, ...[{currency:'EUR'}, {appid:480}, {appid:'220'}, {current:-1},
      {low:'-'}, {current:0.0101}, {current:200_000_000}].map(change=>({...file,prices:[{...row,...change}]})),
  ]) expect(()=>importPrices(bad,'CN',now,new Set([220]))).toThrow();
  expect(()=>importPrices(file,'CN',now,new Set([1]))).toThrow(/匹配/);
});
it('Steam 单款的标价、币种、类型与折扣期限需匹配，套餐和不可见条目不算免费',()=>{
  const expires = now+7200_000;
  const parsed = steamPrice({...steam,best_purchase_option:{...option,
    active_discounts:[{discount_end_date:expires/1000}]}},'CN',now);
  expect(parsed).toEqual({price:{amount:7,amountInt:700,currency},expiry:new Date(expires).toISOString()});
  expect(steamPrice({...steam,is_free:true},'US',now)?.price.amountInt).toBe(0);
  for (const extra of [{visible:false},{success:2},{type:1},{item_type:1}])
    expect(steamPrice({...steam,is_free:true,...extra},'US',now)).toBeNull();
  for (const change of [{included_game_count:2},{must_purchase_as_set:true},{packageid:0},{bundleid:23},
    {formatted_final_price:'$7.00'},{formatted_final_price:'¥8.00'},{final_price_in_cents:'7.00'},
    {active_discounts:[{discount_end_date:now/1000}]}])
    expect(steamPrice({...steam,best_purchase_option:{...option,...change}},'CN',now)).toBeNull();
  for (const [region,display] of [['HK','HK$ 7.00'],['DE','7,00€'],['US','$7.00']] as const)
    expect(steamPrice({...steam,best_purchase_option:{...option,formatted_final_price:display}},region,now)?.price.amountInt).toBe(700);
});
it('Steam 请求每批 50 款，只发自有游戏编号与地区，响应不能夹带另一款',async()=>{
  const games = Array.from({length:51},(_,i)=>makeGame({appid:1000+i,name:'private-title'}));
  const fetch = vi.fn<FetchLike>(async url=>{
    const {ids} = JSON.parse(new URL(url).searchParams.get('input_json')!);
    return Response.json({response:{store_items:[{...steam,appid:ids[0].appid,is_free:true}]}});
  });
  const feed = await new PriceSourceClient(fetch,0).query({...opts,
    games:[...games,familyGame({appid:123}),makeGame({appid:480}),games[2]]});
  expect(fetch.mock.calls.map(([url,init])=>{
    expect(init).toMatchObject({credentials:'omit',redirect:'error',cache:'no-store'});
    expect(init?.headers).toBeUndefined();
    const u = new URL(url);
    expect(u.origin).toEqual('https://api.steampowered.com');
    expect(decodeURIComponent(url)).not.toMatch(/private-title|steamid|owner|playtime|:123,|:480\b/);
    return JSON.parse(u.searchParams.get('input_json')!).ids.length;
  })).toEqual([50,1]);
  expect(feed.prices).toHaveLength(2);
  const other = await new PriceSourceClient(async()=>Response.json({response:{store_items:[
    {...steam,appid:999,is_free:true}]}})).query(opts);
  expect(other.prices).toHaveLength(0);
});
it('ITAD 按两步各 200 个编号查询，仅向固定主机附临时请求头，跳过附码、已过期和错币报价',async()=>{
  const games = Array.from({length:201},(_,i)=>makeGame({appid:1000+i}));
  const uuid = (n:number)=>'cabeeeee-0011-1234-1234-'+String(n).padStart(12,'0');
  const base = {timestamp:'2026-01-01T00:00:00Z',expiry:null,url:'tracking-data',
    price:{amount:1,amountInt:100,currency}};
  const fetch = vi.fn<FetchLike>(async(url,init)=>{
    const ids:string[] = JSON.parse(String(init?.body));
    if (url===api+'/lookup/id/shop/61/v1') return Response.json(Object.fromEntries(ids.map(id=>[id,uuid(+id.slice(4))])));
    if (url!==api+'/games/prices/v3?country=CN&vouchers=false') throw Error();
    return Response.json(ids.map(id=>({id,historyLow:{all:base.price},deals:[
      {...base,voucher:'private'}, {...base,expiry:base.timestamp}, {...base,price:{...base.price,currency:'USD'}},
      {...base,price:{amount:2.19,amountInt:219,currency}},
    ]})));
  });
  const feed = await new PriceSourceClient(fetch,0).query({...opts,source:'itad',key,games});
  expect(JSON.stringify(feed)).not.toMatch(/tracking-data|private|ephemeral/);
  expect(fetch.mock.calls.map(([url,init])=>{
    expect(url.startsWith(api+'/')).toBe(true);
    expect(url).not.toContain(key);
    expect(init).toMatchObject({method:'POST',headers:{'ITAD-API-Key':key},credentials:'omit',redirect:'error'});
    return JSON.parse(String(init?.body)).length;
  })).toEqual([200,1,200,1]);
  expect(estimate(games,feed,'CN',Date.now()).owned).toMatchObject({current:{minor:201*219},low:{minor:201*100}});
});
it.each([403,429])('收到 %s 停止后续请求并执行退避',async status=>{
  const fetch = vi.fn<FetchLike>(async()=>new Response(null,{status,headers:{'Retry-After':'90'}}));
  const client = new PriceSourceClient(fetch,0);
  await expect(client.query(opts)).rejects.toThrow(/暂停/);
  await expect(client.query(opts)).rejects.toThrow(/暂停/);
  expect(fetch).toHaveBeenCalledTimes(1);
});
it('密钥或 URL 不随异常返回，响应同时限制声明和实际大小',async()=>{
  const query = {...opts,source:'itad' as const};
  const fetch = vi.fn<FetchLike>(async()=>{ throw Error(api+key); });
  const client = new PriceSourceClient(fetch,0);
  await expect(client.query(query)).rejects.toThrow(/密钥/);
  await expect(client.query({...query,key})).rejects.toThrow(/^报价连接失败，请检查网络或代理设置$/);
  expect(fetch).toHaveBeenCalledTimes(1);
  await expect(limitedJson(new Response('[]',{headers:{'Content-length':'100'}}),4)).rejects.toThrow();
  await expect(limitedJson(new Response('[1,2]'),4)).rejects.toThrow();
});
it.each(['cancel','timeout'])('ITAD 正文停滞也能 %s，取消读取，不启动下一批',async reason=>{
  vi.useFakeTimers();
  const ac = new AbortController();
  const stop = vi.fn();
  const body = new ReadableStream<Uint8Array>({cancel:stop});
  const fetch = vi.fn<FetchLike>(async()=>new Response(body));
  const query = new PriceSourceClient(fetch,0).query({...opts,source:'itad',key,signal:ac.signal});
  const result = query.then(()=> 'unexpected',error=>error.message);
  try {
    await vi.advanceTimersByTimeAsync(0);
    expect(body.locked).toBe(true);
    if (reason==='cancel') ac.abort();
    await vi.advanceTimersByTimeAsync(reason==='cancel' ? 0 : 15_000);
    expect(stop).toHaveBeenCalledOnce();
    expect(await result).toMatch(reason==='cancel' ? /已停止，本地原有报价未变/ : /超时，本地原有报价未变，可稍后重试/);
    expect(fetch).toHaveBeenCalledOnce();
    expect(fetch.mock.calls[0][1]?.signal?.aborted).toBe(true);
    expect(vi.getTimerCount()).toBe(0);
  } finally { ac.abort(); vi.useRealTimers(); }
});

it('取消或档案切换后不再发下一批',async()=>{
  for (const cancel of [true,false]) {
    const ac = new AbortController();
    let stale = false;
    const fetch = vi.fn<FetchLike>(async()=>{
      if (cancel) ac.abort(); else stale = true;
      return Response.json({response:{store_items:[]}});
    });
    const games = Array.from({length:51},(_,i)=>makeGame({appid:1000+i}));
    await expect(new PriceSourceClient(fetch,0).query({...opts,games,signal:ac.signal,
      check:()=>{ if (stale) throw Error('档案切换'); }})).rejects.toThrow(cancel ? /停止/ : /档案切换/);
    expect(fetch).toHaveBeenCalledTimes(1);
  }
});

const itadGames = ['cabeeeee-0011-1234-1234-000000000220','cabeeeee-0011-1234-1234-000000000330'];
const lookup = {'app/220':itadGames[0],'app/330':itadGames[1]};
const stamp = '2025-02-06T19:21:30+01:00';
const steamOffer = {price:{amount:3.45,amountInt:345,currency},timestamp:stamp,shop:{id:61},expiry:null};
const otherOffer = {...steamOffer,shop:{id:13},price:{amount:1,amountInt:100,currency}};
const steamQuery = {...opts,source:'itad-steam' as const,key};

it('仅 Steam 查单店史低和日期，现价与史低按 UUID 合并，绝不混用其他商店或跨店最低价',async()=>{
  const fetch = vi.fn<FetchLike>()
    .mockResolvedValueOnce(Response.json(lookup))
    .mockResolvedValueOnce(Response.json([
      {id:itadGames[1],lows:[otherOffer]},
      {id:itadGames[0],lows:[otherOffer,{...steamOffer,url:key}]},
    ]))
    .mockResolvedValueOnce(Response.json(itadGames.map((id,i)=>({
      id,historyLow:{all:otherOffer.price},deals:[otherOffer,...(i ? [] : [steamOffer])],
    }))));
  const feed = await new PriceSourceClient(fetch,0).query(steamQuery);
  expect(fetch.mock.calls.map(([url,init])=>{
    expect(init).toMatchObject({method:'POST',headers:{'ITAD-API-Key':key},credentials:'omit',redirect:'error'});
    expect(String(init?.body)).not.toContain(key);
    return url;
  })).toEqual([api+'/lookup/id/shop/61/v1',api+'/games/storelow/v2?country=CN&shops=61',
    api+'/games/prices/v3?country=CN&vouchers=false&shops=61']);
  expect(JSON.stringify(feed)).not.toContain(key);
  const report = estimate(opts.games,feed,'CN',Date.now());
  expect(report.rows[0]).toMatchObject({current:345,low:345,lowAt:Date.parse(stamp)});
  expect(report.rows[1]).toMatchObject({current:null,low:null});
  expect(report.owned.low).toEqual({count:1,minor:345,missing:1});
  expect(estimate(opts.games,feed,'CN',feed.collectedMs+31*86400000).rows[0].lowAt).toBeUndefined();
});
it('仅 Steam 支持缺现价的史低、零价和无报价。错币、伪造时间、重复商店和冲突编号均不采信',async()=>{
  const free = {...steamOffer,price:{amount:0,amountInt:0,currency}};
  for (const bad of [
    [steamOffer,steamOffer],[{...steamOffer,price:{...steamOffer.price,currency:'USD'}}],
    [{...steamOffer,timestamp:'2025-02-30T00:00:00Z'}],[{...steamOffer,timestamp:'2222-01-01T00:00:00Z'}],
    [{...steamOffer,shop:{id:'61'}}],[],[null],
  ]) {
    const fetch = vi.fn<FetchLike>()
      .mockResolvedValueOnce(Response.json(lookup))
      .mockResolvedValueOnce(Response.json([{id:itadGames[0],lows:bad},{id:itadGames[1],lows:[free]}]))
      .mockResolvedValueOnce(Response.json([]));
    const feed = await new PriceSourceClient(fetch,0).query(steamQuery);
    expect(estimate(opts.games,feed,'CN',Date.now()).owned.low).toEqual({count:1,minor:0,missing:1});
  }
  const conflict = vi.fn<FetchLike>()
    .mockResolvedValueOnce(Response.json(lookup))
    .mockResolvedValueOnce(Response.json(Array(2).fill({id:itadGames[0],lows:[free]})))
    .mockResolvedValueOnce(Response.json([]));
  const feed = await new PriceSourceClient(conflict,0).query(steamQuery);
  expect(estimate(opts.games,feed,'CN',Date.now()).rows[0]).toMatchObject({ambiguous:true,low:null});
});
it.each([403,429])('ITAD 两个入口共用退避，%i 指明被拒绝的步骤和等待，不回显服务端正文',async status=>{
  const fetch = vi.fn<FetchLike>().mockResolvedValueOnce(Response.json(lookup)).mockResolvedValueOnce(
    new Response(key,{status,headers:{'Retry-After':'90','Content-Type':'application/json'}}));
  const client = new PriceSourceClient(fetch,0);
  const message = await client.query(steamQuery).then(()=>'',e=>e.message);
  expect(message).toContain('Steam 历史低价');
  expect(message).toContain(String(status));
  expect(message).toMatch(/90 秒/);
  expect(message).not.toContain(key);
  await expect(client.query({...steamQuery,source:'itad'})).rejects.toThrow(/暂停/);
  expect(fetch).toHaveBeenCalledTimes(2);
});
