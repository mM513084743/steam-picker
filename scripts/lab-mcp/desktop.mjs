/** Opt-in, isolated desktop MCP smoke test. No real Steam, AI account or system clipboard. */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { _electron } from 'playwright-core';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { desktopTarget, verifyDesktopTarget } from '../picker-target.mjs';
import { captureHiddenWindow } from '../picker-graphics.mjs';

const root = path.resolve(fileURLToPath(new URL('../../',import.meta.url)));
const target = desktopTarget(...process.argv.slice(2));
const home = fs.mkdtempSync(path.join(os.tmpdir(),'sp-assistant-'));
const profile = path.join(home,'助手测试');
const linux = process.platform==='linux';
const env = {...process.env,STEAM_PICKER_USER_DATA:profile,STEAM_PICKER_TEST_ART:'1',PICKER_HEADLESS:'1'};
if (linux) Object.assign(env,{HOME:home,XDG_CONFIG_HOME:path.join(home,'config'),
  XDG_DATA_HOME:path.join(home,'data'),XDG_CACHE_HOME:path.join(home,'cache')});
delete env.ELECTRON_RUN_AS_NODE;
delete env.STEAM_PICKER_DEVTOOLS;
const snapshot = (steamid,count)=>JSON.stringify({
  steamid,generated_at:new Date().toISOString(),export_kind:'steam-picker-family-v1',
  family_groupid:'900001',members:[{steamid,role:1}],
  apps:Array.from({length:count},(_,i)=>({appid:1000+i,name:'合成游戏 '+(1000+i),
    owner_steamids:[steamid],owned_by_me:true,app_type:0,exclude_reason:0,rt_playtime_raw:0})),
});
const clients = [];
function closed(client) {
  return new Promise((resolve,reject)=>{
    const timer = setTimeout(()=>reject(Error('Client did not disconnect')),8000);
    client.onclose = ()=>{ clearTimeout(timer);resolve(); };
  });
}
async function connect(config) {
  const client = new Client({name:'steam-picker-fixture',version:'1.0.0'});
  const transport = new StdioClientTransport({...config,
    env:{...config.env,...(linux && env.LD_LIBRARY_PATH ? {LD_LIBRARY_PATH:env.LD_LIBRARY_PATH} : {})},
    stderr:'pipe'});
  clients.push(client);
  await client.connect(transport,{timeout:8000});
  await client.ping();
  return client;
}
async function call(client,name,args={},deny=false) {
  const result = await client.callTool({name,arguments:args});
  assert.equal(!!result.isError,deny,name);
  const text = result.content[0].text;
  assert(!/7656119|[a-z]:\\|\/home\/|private fixture|STEAM_PICKER_/i.test(text),'Unexpected private data');
  return JSON.parse(text);
}

let app;
try {
  app = await _electron.launch({executablePath:target.executablePath,cwd:root,env,timeout:30000,
    chromiumSandbox:linux,args:[...(process.platform==='win32' && env.PICKER_ASSISTANT_LAYOUT ?
      ['--force-device-scale-factor=1'] : []),...(target.packaged ? [] : [root]),...(linux ? ['--password-store=basic'] : [])]});
  const w = await app.firstWindow();
  w.setDefaultTimeout(15000);
  await verifyDesktopTarget(app,target,profile);
  await app.evaluate(({dialog,clipboard,shell,BrowserWindow})=>{
    const win = BrowserWindow.getAllWindows()[0];
    win.setFocusable(false);
    win.webContents.setBackgroundThrottling(false);
    globalThis.fetch = async()=>new Response(null,{status:404});
    globalThis.assistantUrls = [];
    const intercept = async url=>{globalThis.assistantUrls.push(url);};
    shell.openExternal = intercept;
    if (shell.openExternal!==intercept) throw Error('Steam must be intercepted');
    const copy = text=>{
      const prefix = '- id: mcp-steam-picker\n  name: "@deepseek-ai/dsh-mcp-client"\n  config: ';
      globalThis.testConfig = text.startsWith(prefix) ? JSON.parse(text.slice(prefix.length))
        : JSON.parse(text).mcpServers['steam-picker'];
    };
    clipboard.writeText = copy;
    if (clipboard.writeText!==copy) throw Error('No test clipboard');
    dialog.showMessageBox = async(_win,options)=>{
      if (options.defaultId!==0 || options.cancelId!==0 || options.buttons[0]!=='取消')
        throw Error('Dialogs must default to cancel');
      if (options.message.includes('免确认启动这款游戏') &&
          !['不限时','反复启动','游玩时间','撤销','断开即失效','AppID 1000'].every(t=>options.detail.includes(t)))
        throw Error('Missing direct launch warning');
      if (options.buttons[1]==='启动游戏') {
        if (!options.detail.includes('AppID：1000') || !options.message.includes('启动测试') ||
            !options.detail.includes('合成游戏 1000') || !options.signal) throw Error('Missing launch context');
        globalThis.launchDialogs=(globalThis.launchDialogs??0)+1;
        if (globalThis.holdLaunch) {
          return new Promise(resolve=>options.signal.addEventListener('abort',()=>{
            globalThis.sawAbort=true;
            resolve({response:1});
          },{once:true}));
        }
      }
      if (globalThis.cancelAssistantDialog) {
        globalThis.cancelAssistantDialog = false;
        return {response:options.cancelId};
      }
      return {response:1};
    };
  });
  const takeConfig = async()=>{
    const config = await app.evaluate(()=>{
      const pending = globalThis.testConfig;
      delete globalThis.testConfig;
      return pending;
    });
    assert(config && config.env?.ELECTRON_RUN_AS_NODE==='1');
    const real = fs.realpathSync.native;
    assert.equal(path.relative(real(config.command),real(target.executablePath)),'');
    const expected = target.packaged ? path.join(path.dirname(target.executablePath),'resources','mcp-stdio.cjs')
      : path.join(root,'scripts','mcp-stdio.cjs');
    assert(config.args.length===1 && path.relative(real(config.args[0]),real(expected))==='');
    return config;
  };
  const test = id=>w.getByTestId(id);
  const active = ()=>w.evaluate(async()=>(await window.steamPicker.getBootstrap()).activeProfileId);
  const load = id=>w.evaluate(async id=>{
    const api = window.steamPicker;
    const state = await api.batchCommand(id,{op:'load'});
    const groups = await api.groups(id,{op:'list'});
    const {games} = await api.getLibrary();
    return {state,groups,games:games.map(g=>[g.appid,g.blacklisted,g.completed,g.playtimeMinutes,g.lastPlayed])};
  },id);
  const manage = (id,action)=>w.evaluate(([id,cmd])=>window.steamPicker.assistant(id,cmd),[id,action]);
  const importGames = text=>w.evaluate(s=>window.steamPicker.importSnapshot(s),text);
  const shot = async name=>{
    if (!env.PICKER_OUTPUT) return;
    await w.evaluate(async()=>{await document.fonts.ready;});
    const {png} = await app.evaluate(captureHiddenWindow);
    fs.mkdirSync(env.PICKER_OUTPUT,{recursive:true});
    fs.writeFileSync(path.join(env.PICKER_OUTPUT,name+'.png'),Buffer.from(png,'base64'));
  };
  const layout = async stage=>{
    if (!env.PICKER_ASSISTANT_LAYOUT) return;
    const {checkLibraryLayout} = await import('../picker-tools.mjs');
    await checkLibraryLayout({app,w,shot},stage);
  };
  await test('mode-full').click({timeout:25000});
  await test('nav-assistant').click();
  await test('assistant-page').getByRole('heading',{name:'先添加游戏库'}).waitFor();
  assert.equal(await test('assistant-panel').count(),0);
  await test('assistant-page').getByRole('button',{name:'去导入游戏库'}).click();
  await importGames(snapshot('76561197960265729',1024));
  await w.reload();
  await test('images-later').click();
  // 'later' waits on IPC. A still-modal image prompt must not receive
  // the subsequent navigation keystroke.
  await test('images-later').waitFor({state:'detached'});
  await test('picker-page').waitFor();
  const id = await active();
  const groups = await w.evaluate(id=>window.steamPicker.groups(id,{op:'save',group:{
    id:0,name:'private fixture',mode:'manual',members:[1000,1001],tags:[],exclude:[],
    match:'all',developers:[],publishers:[],
  }}),id);
  const group = groups.find(g=>g.name==='private fixture').id;
  await test('nav-assistant').press('Enter');
  await test('assistant-panel').waitFor();
  assert.equal(await test('nav-assistant').getAttribute('aria-current'),'page');
  assert.match(await test('nav-assistant').innerText(),/AI 助手\s*（实验性）/);
  const panel = test('assistant-panel');
  const button = name=>panel.getByRole('button',{name,exact:true});
  assert.equal(await test('assistant-count').innerText(),'已关闭');
  const focused = async locator=>assert.ok(await locator.evaluate(el=>document.activeElement===el),
    'Expected keyboard focus on '+locator);
  const label = panel.getByLabel('客户端称呼');
  const personal = panel.getByRole('checkbox',{name:'游玩与归属'});
  const one = panel.getByRole('radio',{name:'仅一款游戏'});
  const all = panel.getByRole('radio',{name:/本档案全部游戏/});
  const launch = panel.getByRole('checkbox',{name:'请求启动游戏'});
  const grantButton = test('assistant-grant');
  const copyButton = button('复制配置');
  const cancelDialog = async trigger=>{
    await app.evaluate(()=>{globalThis.cancelAssistantDialog=true;});
    await trigger.press('Enter');
    await w.waitForFunction(()=>!document.querySelector('[aria-label=客户端称呼]')?.disabled);
    assert.ok(await app.evaluate(()=>!globalThis.cancelAssistantDialog && !globalThis.testConfig));
    await focused(trigger);
  };
  await label.waitFor();
  assert.ok(await one.isChecked());
  assert.equal(await panel.locator('input[type=checkbox]:checked').count(),0);
  assert.ok(await launch.isDisabled());
  assert.ok(await panel.getByRole('checkbox',{name:'游戏分组'}).isDisabled());
  await shot('assistant-start');
  await layout('assistant-start');
  const help = test('assistant-page').getByRole('button',{name:'使用教程'});
  await help.press('Enter');
  const guide = w.getByRole('dialog',{name:'AI 助手使用教程'});
  await guide.waitFor();
  await shot('assistant-guide');
  await layout('assistant-guide');
  // Replace the OS clipboard in both renderer paths before the first copy.
  await w.evaluate(()=>{
    Object.defineProperty(navigator,'clipboard',{configurable:true,value:{
      writeText:async value=>{window.fixtureCopy=value;},
    }});
    document.execCommand=()=>{throw Error('Do not write to the OS clipboard');};
  });
  for (const title of ['打开游戏','搜索评价','找无剧透攻略','动态分组','临时卡池','帮我选游戏']) {
    await guide.getByRole('button',{name:title,exact:true}).click();
    if (title==='搜索评价') {
      await guide.getByRole('region',{name:title}).waitFor();
      await w.waitForFunction(()=>!document.getAnimations().some(a=>a instanceof CSSTransition &&
        a.effect.target.closest('.assistant-guide')));
      await shot('assistant-reviews');
    }
    const btn = guide.getByRole('button',{name:'复制例句 · '+title});
    await btn.click();
    await guide.getByRole('status').filter({hasText:'已复制「'+title+'」'}).waitFor();
    const prompt = await w.evaluate(()=>window.fixtureCopy);
    assert.ok(prompt?.length>12 && !/STEAM_PICKER|mcpServers|7656119|合成游戏|private fixture/.test(prompt));
  }
  // Verify Chromium's selection fallback while the native modal makes
  // document.body inert. Neither path may reach the system clipboard.
  await w.evaluate(()=>{
    navigator.clipboard.writeText = async()=>{throw Error('Permission denied');};
    document.execCommand=cmd=>{
      const field=document.activeElement;
      window.fallbackSelected = cmd==='copy' && field instanceof HTMLTextAreaElement &&
        !!field.closest('dialog:modal') && field.selectionStart===0 &&
        field.selectionEnd===field.value.length && field.value===window.fixtureCopy;
      return window.fallbackSelected;
    };
  });
  const fallback = guide.getByRole('button',{name:'复制例句 · 帮我选游戏'});
  await fallback.press('Enter');
  await w.waitForFunction(()=>window.fallbackSelected!==undefined);
  assert.equal(await w.evaluate(()=>window.fallbackSelected),true,'Copy fallback must select inside the open dialog');
  await focused(fallback);
  assert.equal(await w.locator('textarea[readonly]').count(),0);
  await w.keyboard.press('Escape');
  await guide.waitFor({state:'detached'});
  await focused(help);
  await label.fill('基础测试');
  assert.ok(await grantButton.isDisabled());
  await all.check();
  await personal.check();
  await cancelDialog(grantButton);
  assert.deepEqual(await manage(id,{op:'status'}),{clients:[],log:[]});
  assert.equal(await label.inputValue(),'基础测试');
  assert.ok(await personal.isChecked());
  await personal.uncheck();
  await grantButton.press('Enter');
  await copyButton.waitFor();
  await focused(panel.locator('.assistant-client .grow'));
  await w.keyboard.press('Tab');
  await focused(copyButton);
  await cancelDialog(copyButton);
  await cancelDialog(button('复制 DSH 配置'));
  await copyButton.focus();
  assert.equal((await manage(id,{op:'status'})).clients.length,1);
  await w.keyboard.press('Enter');
  await panel.getByRole('status').filter({hasText:'配置已复制'}).waitFor();
  await focused(copyButton);
  console.log('PASS keyboard grant and copy, cancellation leaves no new client or clipboard data');
  const first = await takeConfig();
  await assert.rejects(connect({...first,env:{...first.env,STEAM_PICKER_GRANT:'0'.repeat(64)}}));
  const basic = await connect(first);
  assert.equal((await basic.listTools()).tools.length,4);
  await assert.rejects(connect(first));
  assert.equal((await call(basic,'inventory_summary')).games,1024);
  assert.equal((await call(basic,'search_games',{query:'合成游戏 1000'})).rows[0].appid,1000);
  const seen = new Set();
  let offset = 0, pages = 0;
  do {
    const page = await call(basic,'filter_games',{offset,limit:50,fields:['appid']});
    assert(page.rows.length<=50 && ++pages<=21);
    for (const row of page.rows) {
      assert.deepEqual(Object.keys(row),['appid']);
      seen.add(row.appid);
    }
    offset = page.next;
  } while (offset!==null);
  assert.equal(seen.size,1024);
  await call(basic,'propose_dynamic_group',{name:'越权',rules:['owned']},true);
  await call(basic,'propose_draw_pool',{appids:[1000]},true);
  await call(basic,'request_game_launch',{appid:1000},true);
  await call(basic,'disk_usage',{},true);
  await call(basic,'game_detail',{appid:1000,fields:['minutes']},true);
  await call(basic,'filter_games',{profile:id},true);
  await call(basic,'file_read',{path:'private fixture'},true);
  console.log('PASS SDK client, 1024 games, 21 pages, wrong credentials, concurrent login and scope denials');
  const before = await load(id);
  const grant = await manage(id,{op:'grant',label:'个人测试',target:'library',rights:['activity','installation','groups','draw']});
  assert.equal(grant.clients.length,2);
  const secondId = grant.clients[1].id;
  await manage(id,{op:'copy',id:secondId});
  const second = await takeConfig();
  const extended = await connect(second);
  assert.equal((await extended.listTools()).tools.length,8);
  const list = await call(extended,'list_groups');
  assert.deepEqual(list.rows.find(g=>g.id===group),{id:group,count:2});
  assert.equal((await call(extended,'filter_games',{group})).total,2);
  assert.equal((await call(extended,'disk_usage')).installed,null);
  await call(extended,'library_insights');
  const pick = await call(extended,'simulate_draw',{count:3,seed:42});
  assert.equal(pick.historyWritten,false);
  assert.equal(pick.rows.length,3);
  assert.deepEqual(await load(id),before);
  await button('刷新状态').click();
  await panel.getByText('已授权 2 个客户端').waitFor();
  await focused(button('刷新状态'));
  const state = await manage(id,{op:'status'});
  assert(state.clients.every(c=>c.connected));
  assert(state.log.some(e=>e.status==='denied') && state.log.some(e=>e.status==='invalid'));
  assert(!/private fixture|STEAM_PICKER_|合成游戏|file_read|7656119|[a-f0-9]{64}/i.test(JSON.stringify(state)));
  await shot('assistant');
  await panel.locator('summary').filter({hasText:'本次调用记录'}).click();
  await layout('assistant-granted');
  await button('清空调用记录').click();
  await panel.getByText('本次调用记录 · 0 条').waitFor();
  await focused(panel.locator('summary'));
  const endBasic = closed(basic);
  await button('撤销授权').first().click();
  await endBasic;
  await panel.getByRole('status').filter({hasText:'旧配置已失效'}).waitFor();
  await focused(test('assistant-count'));
  await assert.rejects(connect(first));
  await extended.ping();
  console.log('PASS personal scope, groups, unknown install, non-mutating draw, log privacy, per-client revoke');
  const endExtended = closed(extended);
  await button('关闭全部连接').click();
  await panel.getByRole('status').filter({hasText:'配置均已失效'}).waitFor();
  await focused(test('assistant-count'));
  await endExtended;
  await assert.rejects(connect(second));
  const steamRootOverride = path.join(home,'synthetic-steam');
  const apps = path.join(steamRootOverride,'steamapps');
  fs.mkdirSync(apps,{recursive:true});
  for (const appid of [1000,1001]) fs.writeFileSync(path.join(apps,'appmanifest_'+appid+'.acf'),
    '"AppState" { "appid" "'+appid+'" "StateFlags" "4" "SizeOnDisk" "10000" "buildid" "12345678" "LastOwner" "76561197960265729" }');
  assert.ok(await w.evaluate(async steamRootOverride=>{
    const api = window.steamPicker;
    await api.updateSettings({steamRootOverride});
    return (await api.scanInstall()).install.ok;
  },steamRootOverride));
  await w.reload();
  await test('nav-assistant').click();
  await label.fill('启动测试');
  await panel.getByLabel('搜索要授权的游戏').fill('1000');
  await panel.getByLabel('选择要授权的游戏').selectOption('1000');
  await launch.check();
  await all.check();
  assert.equal(await launch.isChecked(),false);
  await one.check();
  assert.ok(await grantButton.isDisabled());
  await panel.getByLabel('搜索要授权的游戏').fill('合成游戏 1000');
  await panel.getByLabel('选择要授权的游戏').selectOption('1000');
  await launch.check();
  await shot('assistant-launch');
  await layout('assistant-launch');
  await grantButton.press('Enter');
  await copyButton.click();
  const single = await connect(await takeConfig());
  const permission = (await manage(id,{op:'status'})).clients[0];
  assert.deepEqual([permission.target,permission.rights,permission.games],[1000,['launch'],1]);
  const tools = (await single.listTools()).tools;
  assert.equal(tools.length,5);
  assert.equal(tools.find(t=>t.name==='request_game_launch').annotations.readOnlyHint,false);
  assert.equal((await call(single,'inventory_summary')).games,1);
  assert.equal((await call(single,'search_games',{query:'1001'})).total,0);
  await call(single,'game_detail',{appid:1001},true);
  await call(single,'game_detail',{appid:1000,fields:['installed']},true);
  await call(single,'request_game_launch',{appid:1001},true);
  await call(single,'request_game_launch',{appid:1000,mode:'install'},true);
  await call(single,'request_game_launch',{appid:1000,path:'private fixture'},true);
  assert.deepEqual(await app.evaluate(()=>[globalThis.launchDialogs??0,globalThis.assistantUrls]),[0,[]]);
  const requestLaunch = (deny=false)=>call(single,'request_game_launch',{appid:1000},deny);
  await app.evaluate(()=>{globalThis.cancelAssistantDialog=true;});
  assert.equal((await requestLaunch(true)).status,'cancelled');
  assert.deepEqual(await app.evaluate(()=>globalThis.assistantUrls),[]);
  assert.equal((await requestLaunch()).status,'ok');
  const result = await manage(id,{op:'status'});
  assert.deepEqual(result.log.slice(0,2).map(e=>e.status),['ok','cancelled']);
  for (const item of result.log) assert.deepEqual(Object.keys(item).sort(),['at','label','status','tool']);
  const ended = closed(single);
  await app.evaluate(()=>{globalThis.holdLaunch=true;});
  const stale = requestLaunch(true).catch(()=>null);
  await app.evaluate(async()=>{
    const end = Date.now()+5000;
    while (globalThis.launchDialogs!==3 && Date.now()<end) await new Promise(resolve=>setTimeout(resolve,20));
    if (globalThis.launchDialogs!==3) throw Error('No pending launch');
  });
  await manage(id,{op:'revoke',id:permission.id});
  await ended;
  await stale;
  assert.deepEqual(await app.evaluate(()=>[globalThis.sawAbort,globalThis.assistantUrls]),[true,['steam://rungameid/1000']]);
  assert.deepEqual(await load(id),before);
  console.log('PASS AI tutorial, scope reset, single game, launch denied/cancel/approved/revoked, intercepted URI only');
  // A proposal is inert until the user reviews this client's current ticket locally.
  await assert.rejects(manage(id,{op:'grant',label:'单款',target:1000,rights:['proposePool']}));
  await button('刷新状态').click();
  await panel.getByText('已关闭',{exact:true}).waitFor();
  await label.fill('今晚玩什么');
  await all.check();
  await panel.locator('.assistant-advanced summary').click();
  for (const name of ['提议动态分组','提议临时卡池']) {
    const box = panel.getByRole('checkbox',{name});
    assert.equal(await box.isChecked(),false);
    await box.check();
  }
  await one.check();
  await all.check();
  await panel.locator('.assistant-advanced summary').click();
  assert.equal(await panel.locator('input:checked[type=checkbox]').count(),0);
  for (const name of ['提议动态分组','提议临时卡池','安装与磁盘'])
    await panel.getByRole('checkbox',{name}).check();
  await shot('assistant-advanced');
  await layout('assistant-advanced');
  await grantButton.click();
  await copyButton.click();
  const advancedConfig = await takeConfig();
  const ai = await connect(advancedConfig);
  const proposed = (await ai.listTools()).tools.map(t=>t.name);
  assert(proposed.includes('propose_dynamic_group') && proposed.includes('propose_draw_pool'));
  assert(!proposed.includes('simulate_draw') && !proposed.includes('list_groups'));
  const openReview = async()=>{
    await button('刷新状态').click();
    await button('查看提案').click();
    await w.locator('.assistant-review').waitFor();
  };
  const review = w.locator('.assistant-review');
  const groupPlan = {name:'本机已安装',rules:['installed']};
  const poolPlan = {appids:[1000,1001,1002]};
  await call(ai,'propose_dynamic_group',{name:'其他',rules:['owned']},true);
  await call(ai,'propose_draw_pool',{appids:[999]},true);
  await call(ai,'propose_dynamic_group',groupPlan);
  await call(ai,'propose_draw_pool',poolPlan,true);
  const pending = (await manage(id,{op:'status'})).clients[0];
  const ticket = {id:pending.id,ticket:pending.pending.ticket};
  await openReview();
  assert.equal(await review.locator('li').count(),2);
  await shot('assistant-review-group');
  await layout('assistant-review');
  assert.deepEqual(await load(id),before);
  await review.getByText('保存分组').click();
  await panel.getByRole('status').filter({hasText:'已新建'}).waitFor();
  const saved = (await load(id)).groups.find(g=>g.name===groupPlan.name);
  assert.equal(saved.mode,'auto');
  assert.deepEqual(saved.libraryRules,['installed']);
  assert.match((await manage(id,{op:'accept',...ticket})).message,/失效/);
  assert.equal((await load(id)).groups.length,before.groups.length+1);
  await call(ai,'propose_dynamic_group',groupPlan);
  await openReview();
  assert.ok(await review.getByText('保存分组').isDisabled());
  await review.getByText('放弃提案').click();
  await review.waitFor({state:'detached'});
  await call(ai,'propose_dynamic_group',{name:'尚未安装',rules:['uninstalled']});
  await openReview();
  await review.getByText(/1022 款/).waitFor();
  assert.equal(await review.locator('li').count(),30);
  await review.getByText('下一页').click();
  await review.getByText(/合成游戏 1032/).waitFor();
  await review.getByText('上一页').click();
  await review.getByText(/合成游戏 1002/).waitFor();
  await review.getByText('放弃提案').click();
  await review.waitFor({state:'detached'});
  await call(ai,'propose_draw_pool',poolPlan);
  await openReview();
  assert.equal(await review.locator('li').count(),3);
  await w.evaluate(id=>window.steamPicker.batchCommand(id,{op:'personal',ids:[1002],
    value:{until:Math.floor(Date.now()/1000)+600}}),id);
  await review.getByText('立即抽卡').click();
  await review.getByRole('alert').filter({hasText:'重新核对'}).waitFor();
  await review.getByText(/已排除/).click();
  await review.getByText(/暂停推荐/).waitFor();
  await w.evaluate(()=>new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(done))));
  await shot('assistant-review-pool');
  assert.equal((await load(id)).state.history.length,before.state.history.length);
  await review.getByText('立即抽卡').click();
  await test('return-library').waitFor();
  await w.waitForFunction(async id=>(await window.steamPicker.batchCommand(id,{op:'load'})).history.length>0,id);
  const after = await load(id);
  assert.equal(after.state.history.length,before.state.history.length+1);
  assert(after.state.history[0].items.every(item=>[1000,1001].includes(item.id)));
  await test('return-library').click();
  await panel.waitFor();
  await call(ai,'propose_draw_pool',poolPlan);
  await openReview();
  const oldTicket = (await manage(id,{op:'status'})).clients[0].pending.ticket;
  await ai.close();
  const again = await connect(advancedConfig);
  assert.equal((await manage(id,{op:'status'})).clients[0].pending,undefined);
  await call(again,'propose_draw_pool',{appids:[1010]});
  await review.getByText('立即抽卡').click();
  await panel.getByRole('status').filter({hasText:'提案已失效'}).waitFor();
  assert.deepEqual(await load(id),after);
  const current = (await manage(id,{op:'status'})).clients[0];
  assert.notEqual(current.pending.ticket,oldTicket);
  const unopened = await manage(id,{op:'accept',id:current.id,ticket:current.pending.ticket});
  assert.equal(unopened.drawIds,undefined);
  assert.deepEqual(unopened.review.ids,[1010]);
  const endAgain = closed(again);
  await button('关闭全部连接').click();
  await endAgain;
  assert.match((await manage(id,{op:'accept',id:current.id,ticket:current.pending.ticket})).message,/失效/);
  await panel.getByText('已关闭',{exact:true}).waitFor();
  console.log('PASS advanced opt-in, dynamic group, duplicate, revalidation, exclusions, real scoped draw, disconnect');
  // Expire the previous three launch prompts' rolling budget in the test host.
  await app.evaluate(()=>{
    const now = performance.now.bind(performance);
    Object.defineProperty(performance,'now',{configurable:true,value:()=>now()+61_000});
    globalThis.holdLaunch=false;
  });
  for (const rights of [['full'],['modInfo']])
    await assert.rejects(manage(id,{op:'grant',label:'无效',target:'library',rights}));
  await assert.rejects(manage(id,{op:'grant',label:'冲突',target:1000,rights:['full','launch']}));
  const infoGrant = await manage(id,{op:'grant',label:'资料',target:1000,rights:['modInfo']});
  await manage(id,{op:'copy',id:infoGrant.clients[0].id});
  const infoClient = await connect(await takeConfig());
  assert.equal((await call(infoClient,'game_mod_info',{appid:1000})).buildId,'12345678');
  await call(infoClient,'game_mod_info',{appid:1001},true);
  await call(infoClient,'game_mod_info',{appid:1000,path:'private fixture'},true);
  await call(infoClient,'request_game_launch',{appid:1000},true);
  await manage(id,{op:'disable'});
  await infoClient.close();
  await label.fill('单机模组助手');
  await panel.getByLabel('搜索要授权的游戏').fill('1000');
  await panel.getByLabel('选择要授权的游戏').selectOption('1000');
  await panel.locator('.assistant-advanced summary').click();
  const full = panel.getByRole('checkbox',{name:'完全权限（实验性）'});
  assert.equal(await full.isChecked(),false);
  await launch.check();
  await full.check();
  assert.equal(await launch.isChecked(),false);
  assert.ok(await launch.isDisabled());
  await shot('assistant-full');
  await layout('assistant-full');
  await cancelDialog(grantButton);
  assert.equal((await manage(id,{op:'status'})).clients.length,0);
  await grantButton.click();
  await copyButton.click();
  const directConfig = await takeConfig();
  const direct = await connect(directConfig);
  const directGrant = (await manage(id,{op:'status'})).clients[0];
  assert.deepEqual(directGrant.rights,['full']);
  assert.equal(directGrant.expires,undefined);
  await app.evaluate(()=>{
    globalThis.savedNow=Date.now;
    Date.now=()=>globalThis.savedNow()+86_400_000;
  });
  assert.equal((await call(direct,'game_mod_info',{appid:1000})).buildId,'12345678');
  await call(direct,'request_game_launch',{appid:1001},true);
  await call(direct,'request_game_launch',{appid:1000,args:'x'},true);
  assert.equal((await call(direct,'request_game_launch',{appid:1000})).status,'ok');
  assert.deepEqual(await app.evaluate(()=>[globalThis.launchDialogs,globalThis.assistantUrls]),
    [3,['steam://rungameid/1000','steam://rungameid/1000']]);
  await direct.close();
  await assert.rejects(connect(directConfig));
  await button('刷新状态').click();
  await panel.getByText('已关闭',{exact:true}).waitFor();
  await app.evaluate(()=>{delete performance.now;Date.now=globalThis.savedNow;delete globalThis.savedNow;});
  console.log('PASS mod info scope, single-game direct launch without extra dialog, intercepted Steam and no reconnect');
  // Revocation also clears a draft grant, even while no client exists.
  await label.fill('未确认');
  await personal.check();
  await importGames(snapshot('76561197960265729',1024));
  await w.waitForFunction(()=>document.querySelector('[aria-label="客户端称呼"]')?.value==='');
  assert.equal(await personal.isChecked(),false);
  const fresh = await manage(id,{op:'grant',label:'重新授权',target:'library',rights:[]});
  await manage(id,{op:'copy',id:fresh.clients[0].id});
  const renewed = await takeConfig();
  const endRenewed = closed(await connect(renewed));
  await button('刷新状态').click();
  await panel.getByText('已授权 1 个客户端').waitFor();
  await importGames(snapshot('76561197960265729',1025));
  await endRenewed;
  assert.equal(await active(),id);
  await panel.getByText('已关闭',{exact:true}).waitFor();
  assert.deepEqual(await manage(id,{op:'status'}),{clients:[],log:[]});
  await assert.rejects(connect(renewed));
  const last = await manage(id,{op:'grant',label:'原档案',target:'library',rights:[]});
  await manage(id,{op:'copy',id:last.clients[0].id});
  const old = await takeConfig();
  const endOld = closed(await connect(old));
  const withFactorio=JSON.parse(snapshot('76561197960265730',5));
  Object.assign(withFactorio.apps[3],{appid:413150,name:'Stardew Valley'});
  Object.assign(withFactorio.apps[4],{appid:427520,name:'Factorio'});
  await importGames(JSON.stringify(withFactorio));
  await endOld;
  const other = await active();
  assert(other && other!==id);
  await assert.rejects(manage(id,{op:'status'}));
  assert.deepEqual(await manage(other,{op:'status'}),{clients:[],log:[]});
  await assert.rejects(connect(old));
  const mods=path.join(home,'mods');
  fs.mkdirSync(mods);
  const output=path.join(mods,'pickdeck-helper_1.0.0','data.lua');
  await app.evaluate(({dialog},mods)=>{
    dialog.showOpenDialog=async()=>({filePaths:[mods],canceled:false});
    if (process.platform==='win32') {
      const cp=process.getBuiltinModule('child_process');
      const original=cp.execFileSync;
      cp.execFileSync=(command,args,options)=>['427520','413150'].some(id=>args?.[1]?.endsWith('Apps'+String.fromCharCode(92)+id))
        ? 'Running REG_DWORD 0x0' : original(command,args,options);
    }
  },mods);
  await w.reload();
  await test('nav-assistant').click();
  await label.fill('单机模组测试');
  await panel.getByLabel('搜索要授权的游戏').fill('427520');
  await panel.getByLabel('选择要授权的游戏').selectOption('427520');
  await panel.locator('.assistant-advanced summary').click();
  const autoBox=panel.getByRole('checkbox',{name:'自动制作并安装'});
  const manualBox=panel.getByRole('checkbox',{name:'AI 单机模组助手'});
  assert.equal(await autoBox.isChecked(),false);
  await manualBox.check();
  await autoBox.check();
  const impliedInfo=panel.getByRole('checkbox',{name:'模组开发资料'});
  assert.ok(await impliedInfo.isChecked() && await impliedInfo.isDisabled());
  assert.match(await grantButton.innerText(),/核对免确认授权/);
  assert.equal(await manualBox.isChecked(),false);
  await shot('assistant-mod');
  await layout('assistant-mod');
  await manualBox.check();
  assert.equal(await autoBox.isChecked(),false);
  await grantButton.click();
  await copyButton.click();
  const manual=await connect(await takeConfig());
  await call(manual,'install_single_player_mod',{extraSlots:30},true);
  await call(manual,'propose_mod_settings',{extraSlots:20});
  assert.equal(fs.existsSync(output),false);
  await button('刷新状态').click();
  await button('核对修改').click();
  await button('还原上次修改').waitFor();
  assert.match(fs.readFileSync(output,'utf8'),/inventory_size \+ 20/);
  await button('还原上次修改').click();
  await button('还原上次修改').waitFor({state:'detached'});
  assert.equal(fs.existsSync(output),false);
  await button('撤销授权').click();
  await panel.getByText('已关闭',{exact:true}).waitFor();
  await assert.rejects(manage(other,{op:'grant',label:'无效',target:1000,rights:['autoMod']}));
  await assert.rejects(manage(other,{op:'grant',label:'无效',target:427520,rights:['autoMod','modAssistant']}));
  const autoGrant=await manage(other,{op:'grant',label:'自动',target:427520,rights:['autoMod']});
  await manage(other,{op:'copy-dsh',id:autoGrant.clients[0].id});
  const modConfig=await takeConfig();
  assert.equal(modConfig.transport,'stdio');
  assert.equal(modConfig.serverName,'steam-picker');
  const auto=await connect(modConfig);
  const modTools=(await auto.listTools()).tools.map(t=>t.name);
  assert(modTools.includes('install_single_player_mod') && !modTools.includes('request_game_launch'));
  assert.deepEqual((await call(auto,'get_mod_settings')).settings,{speedPercent:100,extraSlots:0});
  await call(auto,'install_single_player_mod',{delete:true},true);
  await call(auto,'propose_mod_settings',{extraSlots:4},true);
  await call(auto,'install_single_player_mod',{extraSlots:24,speedPercent:140},linux);
  if (linux) assert.equal(fs.existsSync(output),false);
  else {
    assert.match(fs.readFileSync(output,'utf8'),/inventory_size \+ 24/);
    await call(auto,'install_single_player_mod',{extraSlots:16});
    await call(auto,'install_single_player_mod',{remove:true},true);
    assert.match(fs.readFileSync(output,'utf8'),/inventory_size \+ 16/);
  }
  await auto.close();
  await assert.rejects(connect(modConfig));
  assert.equal((await manage(other,{op:'status'})).clients.length,0);
  console.log('PASS Factorio proposal, local undo, write-only scope and disconnect',linux?'unknown state denied':'mock stopped auto-install and update');
  const farmRoot=path.join(home,'farm');
  const farmMods=path.join(farmRoot,'Mods');
  const cpDir=path.join(farmMods,'ContentPatcher');
  fs.mkdirSync(cpDir,{recursive:true});
  fs.writeFileSync(path.join(farmRoot,'Stardew Valley.deps.json'),JSON.stringify({libraries:{'Stardew Valley/1.6.15.1':{}}}));
  fs.writeFileSync(path.join(farmRoot,'StardewModdingAPI.exe'),'fixture');
  fs.writeFileSync(path.join(cpDir,'ContentPatcher.dll'),'fixture');
  fs.writeFileSync(path.join(cpDir,'manifest.json'),JSON.stringify({
    UniqueID:'Pathoschild.ContentPatcher',Version:'2.9.1',EntryDll:'ContentPatcher.dll'}));
  await app.evaluate(({dialog},dir)=>{
    dialog.showOpenDialog=async()=>({filePaths:[dir],canceled:false});
  },farmMods);
  const farmGrant=await manage(other,{op:'grant',label:'农场',target:413150,rights:['modAssistant']});
  const farmId=farmGrant.clients[0].id;
  await manage(other,{op:'copy',id:farmId});
  const farm=await connect(await takeConfig());
  assert.equal((await call(farm,'get_mod_settings')).settings.pumpkinPrice,320);
  await call(farm,'propose_mod_settings',{extraSlots:4},true);
  await call(farm,'propose_mod_settings',{parsnipPrice:50,pumpkinPrice:410});
  const farmTicket=(await manage(other,{op:'status'})).clients[0].mod.ticket;
  await manage(other,{op:'mod-apply',id:farmId,ticket:farmTicket});
  assert.equal((await call(farm,'get_mod_settings')).settings.parsnipPrice,50);
  assert.equal((await call(farm,'get_mod_settings')).settings.pumpkinPrice,410);
  await manage(other,{op:'revoke',id:farmId});
  await manage(other,{op:'mod-local-restore',appid:413150});
  assert(!fs.existsSync(path.join(farmMods,'PickDeck.Parsnip')));
  console.log('PASS Stardew scoped proposal, readback, offline restore');
  const stackDir=path.join(farmMods,'StackMoreThings');
  fs.mkdirSync(stackDir);
  const stackFile=path.join(stackDir,'config.json');
  fs.writeFileSync(path.join(stackDir,'manifest.json'),JSON.stringify({
    Name:'Stack More Things',Version:'1.0.0',UpdateKeys:['Nexus:32562']}));
  fs.writeFileSync(stackFile,'{"MaxStackSize":9999,"Other":true}');
  await app.evaluate(({dialog},file)=>{
    const normal=dialog.showMessageBox;
    dialog.showMessageBox=async(win,options)=>options.buttons?.[2]==='堆叠上限'?{response:2}:normal(win,options);
    dialog.showOpenDialog=async()=>({filePaths:[file],canceled:false});
  },stackFile);
  const stackGrant=await manage(other,{op:'grant',label:'堆叠',target:413150,rights:['modAssistant']});
  const stackId=stackGrant.clients[0].id;
  await manage(other,{op:'copy',id:stackId});
  const stackClient=await connect(await takeConfig());
  assert.deepEqual((await call(stackClient,'get_mod_settings')).settings,{maxStackSize:9999});
  await call(stackClient,'install_single_player_mod',{maxStackSize:3000},true);
  await call(stackClient,'propose_mod_settings',{pumpkinPrice:300},true);
  await call(stackClient,'propose_mod_settings',{maxStackSize:3000});
  const stackTicket=(await manage(other,{op:'status'})).clients[0].mod.ticket;
  await manage(other,{op:'mod-apply',id:stackId,ticket:stackTicket});
  assert.equal(fs.readFileSync(stackFile,'utf8'),'{"MaxStackSize":3000,"Other":true}');
  await manage(other,{op:'revoke',id:stackId});
  await manage(other,{op:'mod-local-restore',appid:413150});
  assert.equal(fs.readFileSync(stackFile,'utf8'),'{"MaxStackSize":9999,"Other":true}');
  console.log('PASS stack configuration proposal only, scoped read and offline restore');
  async function grantOther() {
    const state = await manage(other,{op:'grant',target:'library',rights:[],label:'新档案'});
    await manage(other,{op:'copy',id:state.clients[0].id});
    const client = await connect(await takeConfig());
    assert.equal((await call(client,'inventory_summary')).games,5);
    return client;
  }
  const reloaded = closed(await grantOther());
  await w.reload();
  await reloaded;
  assert.deepEqual(await manage(other,{op:'status'}),{clients:[],log:[]});
  console.log('PASS draft permission reset, window reload closes active assistant');
  const switched = closed(await grantOther());
  await w.evaluate(id=>window.steamPicker.switchProfile(id),id);
  await switched;
  assert.deepEqual(await manage(id,{op:'status'}),{clients:[],log:[]});
  await w.evaluate(id=>window.steamPicker.switchProfile(id),other);
  const endLast = closed(await grantOther());
  await app.close();
  app = null;
  await endLast;
  console.log('PASS same-profile reset and UI, library import, profile switch and app exit terminate stdio connections');
} finally {
  await Promise.allSettled(clients.map(client=>client.close()));
  if (app) await app.close();
  fs.rmSync(home,{recursive:true,force:true,maxRetries:5,retryDelay:100});
}
