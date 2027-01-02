import { spawnSync } from 'node:child_process';
import { createHmac } from 'node:crypto';
import { once } from 'node:events';
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { createInterface } from 'node:readline';
import { describe, expect, it, vi } from 'vitest';
import { defaults } from '../src/core/batch';
import { emptyGroup } from '../src/core/groups';
import { ReadOnlySession } from '../src/core/readOnly';
import { ModWorkspace } from '../src/main/assistant/factorio';
import { AssistantGrant } from '../src/main/assistant/grant';
import { ToolProtocol } from '../src/main/assistant/protocol';
import { makeGame, ME } from './helpers';

const now = 1800000000;
function fixture() {
  const scope = {profile:Symbol(),client:Symbol()};
  const games = [makeGame({appid:9,installed:true,fullyInstalled:true,playtimeSource:'unknown',
    sizeOnDisk:5000,metadata:{developers:['studio']}}),makeGame({appid:10}),makeGame({appid:11})];
  const groups = [{...emptyGroup(),id:4,name:'private fixture',mode:'auto' as const,developers:['studio']}];
  const pick = {prefs:{...defaults(),cooling:'exclude' as const},personal:{10:{mult:1,until:now+120}},
    recent:{11:{choose:now-20}}};
  const data = {games,groups,pick,now,scanned:false};
  return {data,scope};
}

describe('desktop assistant snapshots',()=>{
  it('freezes the active account weights, cooldowns and dynamic membership without treating unknown as zero',()=>{
    const {data,scope} = fixture();
    const reader = new ReadOnlySession(data,scope,true);
    data.games[0].nameOriginal = 'private fixture';
    data.games[0].blacklisted = true;
    data.pick.personal[10].until = 0;
    data.pick.recent[11].choose = 0;
    data.groups[0].developers.length = 0;
    const call = (tool:string,args={})=>{
      const result = reader.call(scope,tool,args);
      expect(result.isError).toBeUndefined();
      expect(result.content[0].text).not.toContain('private fixture');
      return JSON.parse(result.content[0].text);
    };
    expect(call('inventory_summary')).toMatchObject({games:3,unknownMinutes:1,eligible:1,installationScanned:false});
    expect(call('list_groups').rows).toEqual([{id:4,count:1}]);
    expect(call('filter_games',{group:4,fields:['appid']}).rows).toEqual([{appid:9}]);
    expect(call('simulate_draw',{count:10,fields:['appid']})).toMatchObject({
      historyWritten:false,candidates:1,rows:[{appid:9}],
    });
    expect(call('disk_usage')).toMatchObject({installed:null,bytes:null,unknown:null});
    expect(call('game_detail',{appid:9,fields:['minutes','installed','fullyInstalled','sizeBytes']}).game)
      .toEqual({minutes:null,installed:null,fullyInstalled:null,sizeBytes:null});
    for (const installed of [true,false]) expect(call('filter_games',{installed}).total).toBe(0);
    reader.revoke();
    expect(reader.call(scope,'inventory_summary',{}).isError).toBe(true);
    expect(reader.log()).toEqual([]);
  });
  it('applies the saved same-batch diversity setting to the simulated draw',()=>{
    const {scope} = fixture();
    const tags = (ids:number[])=>ids.map((tagid,i)=>({tagid,rank:i+1,name:'标签'+tagid,weight:1}));
    const games = [makeGame({appid:1,tags:tags([10,20])}),makeGame({appid:2,tags:tags([10,20])}),
      makeGame({appid:3,tags:tags([30,40])})];
    const draw = (diverse:boolean)=>{
      const pick = {prefs:{...defaults(),diverse},personal:{},recent:{}};
      const session = new ReadOnlySession({games,groups:[],now,pick},scope,true);
      return JSON.parse(session.call(scope,'simulate_draw',{count:2,seed:1,fields:['appid']}).content[0].text).rows;
    };
    expect(draw(false)).toEqual([{appid:1},{appid:2}]);
    expect(draw(true)).toEqual([{appid:1},{appid:3}]);
  });
  it('requires explicit personal fields and distinguishes family sharing from unknown ownership',()=>{
    const {scope} = fixture();
    const games = [makeGame({appid:1,nameOriginal:'Foo/Bar'}),
      makeGame({appid:2,ownedByMe:false,familyOnly:true}),makeGame({appid:3,ownedByMe:false,familyOnly:false})];
    const session = new ReadOnlySession({games,groups:[],now},scope,true);
    const rows = (args:object)=>JSON.parse(session.call(scope,'filter_games',args).content[0].text).rows;
    expect(rows({})[0]).toEqual({appid:1,name:'Foo/Bar',tags:[]});
    expect(rows({fields:['owned']})).toEqual([{owned:true},{owned:false},{owned:null}]);
    expect(rows({fields:['appid'],owned:true})).toEqual([{appid:1}]);
    expect(rows({fields:['appid'],owned:false})).toEqual([{appid:2}]);
  });
  it('suppresses identifiers, credentials and paths in imported catalog strings and untrusted aliases',()=>{
    const {scope} = fixture();
    const raw = [ME,'/home/fixture','/fixture','~/fixture','路径 /fixture','"/fixture"','路径：/fixture','C:\\Users\\fixture\\data','file:///home/fixture/save','/home/fixture/archive',
      'https://test.invalid/a','token=fixture','Cookie: fixture','Bearer fixture','a+fixture@b.invalid',
      'x'.repeat(32),'\\\\fixture\\data','~/fixture/path','sessionid=fixture','password=fixture'];
    const games = raw.map((value,i)=>makeGame({appid:i+1,nameOriginal:value,note:'private fixture',
      displayAlias:{id:1,source:'test',nameZh:'private fixture'},libraryPath:'private fixture',
      tags:[{tagid:1,name:value,rank:1,weight:1}]}));
    for (const personal of [false,true]) {
      const reader = new ReadOnlySession({games,groups:[],now},scope,personal);
      const page = JSON.parse(reader.call(scope,'filter_games',{limit:50}).content[0].text);
      expect(page.rows).toHaveLength(raw.length);
      for (const game of page.rows) expect(game).toMatchObject({name:'…',tags:['…']});
      const search = reader.call(scope,'search_games',{query:'fixture'});
      expect(JSON.parse(search.content[0].text).total).toBe(0);
    }
  });
  it('negotiates a tools-only session and rejects other methods, malformed messages and unexpected fields',()=>{
    const {scope,data} = fixture();
    const output = vi.fn();
    const rpc = new ToolProtocol(new ReadOnlySession(data,scope),scope,output);
    const send = (method:string,params:unknown={})=>rpc.reply(JSON.stringify({jsonrpc:'2.0',id:7,method,params}));
    expect(rpc.reply('{')).toMatchObject({error:{code:-32700}});
    expect(rpc.reply('[]')).toMatchObject({error:{code:-32600}});
    expect(send('tools/list')).toMatchObject({error:{code:-32002}});
    expect(send('initialize')).toMatchObject({error:{code:-32602}});
    const init = {protocolVersion:'2025-06-18',capabilities:{},clientInfo:{name:'fixture',version:'1'}};
    expect(send('initialize',init)).toMatchObject({result:{
      protocolVersion:init.protocolVersion,capabilities:{tools:{listChanged:false}},
    }});
    expect(send('initialize',init)).toMatchObject({error:{code:-32602}});
    expect(send('tools/list')).toMatchObject({error:{code:-32002}});
    expect(rpc.reply('{"jsonrpc":"2.0","method":"notifications/initialized"}')).toBeUndefined();
    expect(send('tools/list')).toMatchObject({result:{tools:expect.any(Array)}});
    for (const method of ['resources/read','prompts/get','tools/execute','shutdown'])
      expect(send(method)).toMatchObject({error:{code:-32601}});
    expect(send('tools/list',{path:'fixture'})).toMatchObject({error:{code:-32602}});
    expect(send('tools/call',{name:'filter_games',profile:22})).toMatchObject({error:{code:-32602}});
    expect(send('tools/call',{name:'filter_games',arguments:null})).toMatchObject({result:{isError:true}});
    expect(send('tools/call',{name:'private fixture'})).toMatchObject({result:{isError:true}});
    expect(send('tools/call',{name:'search_games',arguments:{query:'private fixture'}})).toMatchObject({result:{}});
    expect(output.mock.calls.map(([entry])=>entry.status)).toEqual(['invalid','denied','ok']);
    expect(JSON.stringify(output.mock.calls)).not.toContain('fixture');
  });
});

async function connect(grant:AssistantGrant) {
  const {env} = grant.config('test','test');
  const socket = net.createConnection({path:env.STEAM_PICKER_PIPE});
  const done = new Promise<void>(resolve=>socket.once('close',()=>resolve()));
  socket.on('error',()=>socket.destroy());
  const lines = createInterface({input:socket});
  const [challenge] = await once(lines,'line');
  expect(/^[a-f0-9]{64}$/.test(challenge) && challenge!==env.STEAM_PICKER_GRANT).toBe(true);
  const proof = createHmac('sha256',Buffer.from(env.STEAM_PICKER_GRANT,'hex')).update(challenge).digest('hex');
  return {socket,done,lines,proof};
}
const ping = '{"jsonrpc":"2.0","id":1,"method":"ping"}\n';
async function open(client:Awaited<ReturnType<typeof connect>>) {
  const reply = once(client.lines,'line');
  client.socket.write(client.proof.slice(0,12));
  client.socket.write(client.proof.slice(12)+'\n'+ping);
  expect(JSON.parse((await reply)[0])).toEqual({jsonrpc:'2.0',id:1,result:{}});
}

describe('local per-client transport',()=>{
  it.each(['ordinary','full','autoMod'] as const)('releases %s on EOF before socket close',async mode=>{
    const data={...fixture().data,games:[makeGame({appid:427520})]};
    const root=fs.mkdtempSync(path.join(process.cwd(),'.test-eof-'));
    const mods=path.join(root,'mods');
    fs.mkdirSync(mods);
    const grant=new AssistantGrant(data,mode==='ordinary'?[]:[mode],()=>true,vi.fn(),undefined,
      mode==='autoMod'?new ModWorkspace('mod',mods,()=>true):undefined);
    try {
      await grant.start();
      const atEnd=new Promise<boolean>(resolve=>grant['server'].once('connection',socket=>{
        socket.once('end',()=>resolve(mode==='ordinary'?!grant['authorized']:grant.closed));
      }));
      const first=await connect(grant);
      await open(first);
      first.socket.end();
      expect(await atEnd).toBe(true);
      if(mode==='ordinary'){
        const second=await connect(grant);
        await open(second);
        second.socket.end();
        await second.done;
      }else expect(()=>grant.config('test','test')).toThrow(/失效/);
      await first.done;
    } finally {grant.close();fs.rmSync(root,{recursive:true,force:true});}
  });

  it('only accepts a fresh proof and drops stale connections synchronously when the profile is invalidated',async()=>{
    let active = true;
    const grant = new AssistantGrant(fixture().data,[],()=>active,vi.fn());
    try {
      await grant.start();
      const {env} = grant.config('test','test');
      const directory = path.dirname(env.STEAM_PICKER_PIPE);
      if (process.platform!=='win32') expect(fs.statSync(directory).mode & 0o777).toBe(0o700);
      const stale = await connect(grant);
      stale.socket.write(ping);
      await stale.done;
      const other = await connect(grant);
      other.socket.write(stale.proof+'\n');
      await other.done;
      expect(grant.connected).toBe(false);
      const accepted = await connect(grant);
      await open(accepted);
      expect(grant.connected).toBe(true);
      active = false;
      accepted.socket.write(ping);
      await accepted.done;
      expect(grant.closed).toBe(true);
      expect(()=>grant.config('test','test')).toThrow(/失效/);
      if (process.platform!=='win32') await vi.waitFor(()=>expect(fs.existsSync(directory)).toBe(false));
    } finally {grant.close();}
  });
  it('disconnects oversized, malformed or excessive messages without affecting a separate grant',async()=>{
    const grant = new AssistantGrant(fixture().data,['groups'],()=>true,vi.fn());
    const second = new AssistantGrant(fixture().data,[],()=>true,vi.fn());
    try {
      await grant.start();
      await second.start();
      const independent = await connect(second);
      await open(independent);
      for (const bad of ['a'.repeat(16*1024+1),Buffer.from([0xff,0x0a]),ping.repeat(181)]) {
        const client = await connect(grant);
        await open(client);
        client.socket.write(bad);
        await client.done;
        expect(grant.connected).toBe(false);
      }
      grant.close();
      expect(second.connected).toBe(true);
      second.close();
      await independent.done;
    } finally {grant.close();second.close();}
  });
});

describe('granular desktop permissions',()=>{
  it('separates fields, filters, summaries and tools in all 32 combinations without activating actions in the reader',()=>{
    const {data,scope} = fixture();
    const options = ['activity','installation','groups','draw','launch'] as const;
    for (let mask=0;mask<32;mask++) {
      const rights = options.filter((_,i)=>mask&(1<<i));
      const reader = new ReadOnlySession({...data,scanned:true},scope,rights);
      rights.length=0;
      const names = reader.list(scope).map(t=>t.name);
      expect(names).toHaveLength(4+[1,2,4,8].filter(bit=>mask&bit).length);
      expect(names).not.toContain('request_game_launch');
      const call = (name:string,args:unknown={})=>reader.call(scope,name,args);
      const summary = JSON.parse(call('inventory_summary').content[0].text);
      expect(Object.hasOwn(summary,'unplayed')).toBe(!!(mask&1));
      expect(Object.hasOwn(summary,'unknownMinutes')).toBe(!!(mask&1));
      expect(Object.hasOwn(summary,'installationScanned')).toBe(!!(mask&2));
      expect(Object.hasOwn(summary,'eligible')).toBe(!!(mask&8));
      for (const [tool,bit] of [['library_insights',1],['disk_usage',2],['list_groups',4],['simulate_draw',8]] as const) {
        expect(names.includes(tool)).toBe(!!(mask&bit));
        expect(!call(tool).isError).toBe(!!(mask&bit));
      }
      for (const [field,bit] of [['minutes',1],['owned',1],['installed',2],['fullyInstalled',2],['sizeBytes',2]] as const) {
        const detail = call('game_detail',{appid:9,fields:[field]});
        expect(!detail.isError).toBe(!!(mask&bit));
        if (mask&bit) expect(Object.keys(JSON.parse(detail.content[0].text).game)).toEqual([field]);
      }
      for (const [filter,bit] of [[{group:4},4],[{unplayed:false},1],[{owned:false},1],
        [{installed:false},2],[{fullyInstalled:false},2]] as const) {
        expect(!call('filter_games',filter).isError).toBe(!!(mask&bit));
        expect(!call('simulate_draw',filter).isError).toBe(!!(mask&bit) && !!(mask&8));
      }
      expect(call('request_game_launch',{appid:9}).isError).toBe(true);
    }
  });

  it('does not use withheld installation data to explain or rank playtime recommendations',()=>{
    const {scope} = fixture();
    const visible = (installed:boolean)=>{
      const games = [makeGame({appid:9,installed,playtimeMinutes:0,metadata:{positive:96,reviews:390}})];
      const reader = new ReadOnlySession({games,groups:[],now,scanned:true},scope,['activity']);
      return reader.call(scope,'library_insights',{}).content[0].text;
    };
    expect(visible(true)).toEqual(visible(false));
    expect(visible(true)).not.toContain('安装');
  });

  it('advertises one explicit action, rejects forged payloads, handles cancel and scrubs host errors',async()=>{
    const {scope,data} = fixture();
    const record = vi.fn();
    const launch = vi.fn(async(_id:number,signal:AbortSignal)=>{
      await new Promise<void>(resolve=>signal.addEventListener('abort',()=>resolve(),{once:true}));
      return {status:'cancelled' as const,message:'已取消'};
    });
    const rpc = new ToolProtocol(new ReadOnlySession(data,scope),scope,record,launch);
    const send = (method:string,params:unknown={},id?:number)=>rpc.reply(JSON.stringify({jsonrpc:'2.0',id,method,params}));
    const action = (args:unknown,id=2)=>send('tools/call',{name:'request_game_launch',arguments:args},id);
    send('initialize',{protocolVersion:'2025-06-18',capabilities:{},clientInfo:{}},1);
    send('notifications/initialized');
    expect(send('tools/list',{},3)).toMatchObject({result:{tools:expect.arrayContaining([expect.objectContaining({
      name:'request_game_launch',annotations:{readOnlyHint:false,idempotentHint:false,destructiveHint:false,openWorldHint:true},
      inputSchema:{type:'object',properties:{appid:{type:'integer',minimum:1,maximum:0xffffffff}},
        required:['appid'],additionalProperties:false},
    })])}});
    for (const invalid of [null,[],undefined,{},'9',{appid:9.1},{appid:-1},{appid:0},{appid:2**32},
      {appid:'9'},{appid:9,mode:'install'},{appid:9,url:'private fixture'},{appid:9,command:'private fixture'}])
      expect(await action(invalid)).toMatchObject({result:{isError:true}});
    expect(launch).not.toHaveBeenCalled();
    const pending = action({appid:9});
    expect(send('ping',{},3)).toMatchObject({result:{}});
    expect(action({appid:9})).toMatchObject({error:{code:-32600}});
    expect(await action({appid:9},4)).toMatchObject({result:{isError:true}});
    expect(launch).toHaveBeenCalledOnce();
    send('notifications/cancelled',{requestId:3});
    expect(launch.mock.calls[0][1].aborted).toBe(false);
    send('notifications/cancelled',{requestId:2});
    expect(await pending).toBeUndefined();
    expect(record.mock.calls.at(-1)?.[0].status).toBe('cancelled');
    expect(launch.mock.calls[0][1].aborted).toBe(true);
    launch.mockRejectedValueOnce(Error('private fixture'));
    const failed = await action({appid:9},5);
    expect(failed).toMatchObject({result:{isError:true}});
    expect(JSON.stringify([failed,record.mock.calls])).not.toContain('private fixture');
    expect(record.mock.calls.at(-1)?.[0]).toEqual({at:expect.any(Number),status:'failed',tool:'request_game_launch'});
  });
});

it('answers a disposable DSH discovery probe without opening the grant socket',()=>{
  // A valid endpoint shape with no listener: any attempted connection would fail.
  const endpoint = process.platform==='win32'
    ? '\\\\.\\pipe\\steam-picker-'+'0'.repeat(32) : '/tmp/steam-picker-000000/query.sock';
  const probe = spawnSync(process.execPath,['scripts/mcp-stdio.cjs'],{
    input:'{"jsonrpc":"2.0","id":0,"method":"server/discover"}\n',
    env:{...process.env,STEAM_PICKER_PIPE:endpoint,STEAM_PICKER_GRANT:'0'.repeat(64)},
    encoding:'utf8',timeout:4000,
  });
  expect(probe.status).toBe(0);
  expect(JSON.parse(probe.stdout)).toEqual({jsonrpc:'2.0',id:0,error:{code:-32601,message:'Method not found'}});
});
