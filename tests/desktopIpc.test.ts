/** 用真实 IPC 注册、SQLite 和 SteamSession 验证跨层边界。只替换 Electron 与网络。 */
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { SaveController } from '../src/main/saves/controller';
import { ToolSession } from '../src/main/toolSession';
import { LaunchGate } from '../src/main/assistant/launch';
import { scanInstalledGames } from '../src/main/installScanner';
import type { AppContext } from '../src/main/context';
import type { FetchLike } from '../src/core/familyGateway';
import { AppDatabase } from '../src/main/db';
import { DiagnosticJournal } from '../src/main/diagnostics';
import { diagnosticIndex } from '../src/main/diagnosticProfiles';
import { offerStartupReport, watchWindowStartup } from '../src/main/diagnosticIpc';
import { EventEmitter } from 'node:events';
import { shareSelected } from '../src/core/party';
import { localDay } from '../src/core/cardRarity';
import { registerIpc } from '../src/main/ipc';
import { canPersistSecrets } from '../src/main/secureStore';
import { SettingsService } from '../src/main/settings';
import { SteamSession } from '../src/main/steamSession';
import { EVENTS, IPC } from '../src/shared/channels';
import { makeApp, makeSnapshot, ME, OTHER } from './helpers';

const mock = vi.hoisted(() => ({
  copy:vi.fn(),
  open:vi.fn(),
  backend:vi.fn(),
  partitions:vi.fn(),
  quit: vi.fn(),
  dialog: { showOpenDialog:vi.fn(), showMessageBox:vi.fn(), showErrorBox:vi.fn(), showSaveDialog:vi.fn() },
  handlers: new Map<string, (event: unknown, ...args: unknown[]) => Promise<any>>(),
  partition: {
    setPermissionRequestHandler: vi.fn(), setPermissionCheckHandler: vi.fn(),
    clearStorageData: vi.fn(), clearCache: vi.fn(), setProxy: vi.fn(),
    cookies: { get: vi.fn() },
  },
  script: vi.fn(),
}));
vi.mock('electron', () => ({
  clipboard: {writeText: mock.copy},
  shell:{openExternal:mock.open},
  dialog: mock.dialog,
  app: { userAgentFallback: '', quit:mock.quit, getAppPath:() => process.cwd(), getPath:() => os.tmpdir() },
  ipcMain: { handle: (key: string, fn: any) => mock.handlers.set(key, fn) },
  session: { fromPartition: (name:string) => mock.partitions(name) ?? mock.partition },
  safeStorage: {
    isEncryptionAvailable: () => true,
    getSelectedStorageBackend: () => mock.backend(),
    encryptString: (v: string) => Buffer.from(v),
    decryptString: (value: Buffer) => value.toString(),
  },
  BrowserWindow: class {
    closed = false;
    webContents = {
      session: mock.partition,
      getURL: () => 'https://store.steampowered.com/',
      once: (name: string, done: () => void) => { if (name === 'did-finish-load') queueMicrotask(done); },
      executeJavaScript: (code: string) => code === 'fixture' ? Promise.resolve() : mock.script(),
    };
    async loadURL() {}
    isDestroyed() { return this.closed; }
    destroy() { this.closed = true; }
  },
}));

function deferred<T>() {
  let resolve!: (v: T) => void;
  let reject!: (reason: unknown) => void;
  const promise = new Promise<T>((ok, fail) => { resolve = ok; reject = fail; });
  return { promise, resolve, reject };
}

function call(channel: string, ...args: unknown[]) { return mock.handlers.get(channel)!(null, ...args); }
const snapshot = (id: string, ...ids: number[]) =>
  makeSnapshot(id, ids.map(appid => makeApp({ appid, owner_steamids: [id] })));
const apiKey = 'a'.repeat(32);
let ctx: AppContext;
let db: AppDatabase;
let settings: SettingsService;
let steam: SteamSession;
let fetchImpl: ReturnType<typeof vi.fn<FetchLike>>;
let profileId: number;

beforeEach(() => {
  vi.resetAllMocks();
  mock.backend.mockReturnValue("gnome_libsecret");
  mock.handlers.clear();
  mock.partition.cookies.get.mockResolvedValue([{ name: 'steamLoginSecure', value: 'fixture' }]);
  db = new AppDatabase(':memory:', () => false);
  profileId = db.importSnapshot(snapshot(ME, 100, 101), {source:'embedded'}).profileId;
  settings = new SettingsService(db);
  settings.setSyncHiddenGames(false);
  steam = new SteamSession({
    pageScript: 'fixture', getActiveProfile: () => db.getActiveProfile(),
    applySnapshot: (s, source) => db.importSnapshot(s, {source}),
    onStatus: vi.fn(), onCountryDetected: country => settings.setStoreCountry(country),
  });
  fetchImpl = vi.fn<FetchLike>(async url => {
    if (url.includes('GetOwnedGames')) return Response.json({ response: { games: [{appid:200, playtime_forever:90}] } });
    if (url.includes('GetTagList')) return Response.json({ response: { tags: [{tagid:1, name:'Test'}] } });
    const input = new URL(url).searchParams.get('input_json');
    if (!input) throw Error('Unexpected network call');
    const ids = JSON.parse(input).ids;
    return Response.json({ response: {store_items: ids.map(({appid}: {appid:number}) => ({appid, success:1, tagids:[1]}))} });
  });
  ctx = {
    db, settings, steam, fetchImpl, tagSyncRunning: false, locateSteam: () => null,
    scanAndStoreInstall: vi.fn(() => ({ install: {} })), emit: vi.fn(),
    applyNetworkProxy: vi.fn(), coverCache: {command: vi.fn(async () => ({}))},
  } as unknown as AppContext;
  registerIpc(ctx);
});
afterEach(() => {
  vi.useRealTimers();
  steam.dispose();
  db.close();
});

function mainEvent() {
  const sender = Object.assign(new EventEmitter(),{mainFrame:{},send:vi.fn(),isDestroyed:()=>false});
  const win = {webContents:sender,isDestroyed:()=>false};
  ctx.getMainWindow = () => win as any;
  return {sender,senderFrame:sender.mainFrame};
}

it('Linux 只接受可用的系统密钥环，其他平台延续系统加密检查',()=>{
  const storage = {isEncryptionAvailable:()=>true,getSelectedStorageBackend:mock.backend};
  for (const name of ['basic_text','unknown','unrecognized']) {
    mock.backend.mockReturnValue(name);
    expect(canPersistSecrets(storage,'linux')).toBe(false);
    expect(canPersistSecrets(storage,'win32')).toBe(true);
  }
  for (const name of ['gnome_libsecret','kwallet','kwallet5','kwallet6']) {
    mock.backend.mockReturnValue(name);
    expect(canPersistSecrets(storage,'linux')).toBe(true);
  }
  mock.backend.mockImplementation(()=>{throw Error('unavailable');});
  expect(canPersistSecrets(storage,'linux')).toBe(false);
  expect(canPersistSecrets({...storage,isEncryptionAvailable:()=>false},'win32')).toBe(false);
});

it.skipIf(process.platform!=='linux')('basic_text 不读取旧密钥、不持久化新密钥，用户仍可仅本次授权',()=>{
  mock.backend.mockReturnValue('basic_text');
  const service = new SettingsService(db);
  expect(service.getSettings()).toMatchObject({canRememberKey:false,temporaryLogin:true});
  expect(()=>service.storeApiKey(apiKey,profileId)).toThrow(/本次/);
  expect(service.getSettings().hasStoredApiKey).toBe(false);
  mock.backend.mockReturnValue('kwallet6');
  settings.storeApiKey(apiKey,profileId);
  mock.backend.mockReturnValue('basic_text');
  expect(service.resolveApiKey(ME)).toBeNull();
  service.useApiKeyThisSession('fixture',profileId);
  expect(service.resolveApiKey(ME)).toBe('fixture');
  service.clearApiKey();
  expect(service.getSettings().hasStoredApiKey).toBe(false);
});

it('临时登录不复用磁盘分区，主动退出时也清理原登录分区',async()=>{
  const memory = {...mock.partition,clearCache:vi.fn(),clearStorageData:vi.fn()};
  mock.partitions.mockReset().mockImplementation(name=>name==='steam-login-volatile' ? memory : mock.partition);
  const temp = new SteamSession({pageScript:'fixture',temporaryLogin:true,getActiveProfile:()=>null,
    applySnapshot:vi.fn(),onStatus:vi.fn()});
  try {
    expect(mock.partitions.mock.calls).toEqual([['steam-login-volatile']]);
    expect((await temp.logout()).state).toBe('idle');
    expect(mock.partitions).toHaveBeenCalledWith('persist:steam-login');
    for (const target of [memory,mock.partition]) {
      expect(target.clearCache).toHaveBeenCalledTimes(1);
      expect(target.clearStorageData).toHaveBeenCalledTimes(1);
    }
  } finally {temp.dispose();}
});

it('联机导出在两次确认后重新核对内容，禁止未授权字段、换档和覆盖已有文件',async()=>{
  const event = mainEvent();
  const run = (cmd:object, from:unknown=event)=>mock.handlers.get(IPC.party)!(from,profileId,cmd);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(),'sp-party-export-'));
  const file = path.join(dir,'联机.json');
  try {
    const preview = shareSelected(db.getLibrary(profileId).games,[101],localDay(new Date()));
    const cmd = {op:'export',preview,minutes:false,installed:false};
    await expect(run(cmd,{...event,senderFrame:{}})).rejects.toThrow(/主窗口/);
    for (const games of [[{appid:101,minutes:200}],[{appid:101,note:'private'}],[{appid:201}],[]])
      await expect(run({...cmd,preview:{...preview,games}})).rejects.toThrow();
    await expect(run({...cmd,installed:true})).rejects.toThrow(/扫描/);
    expect(mock.dialog.showMessageBox).not.toHaveBeenCalled();
    mock.dialog.showMessageBox.mockResolvedValueOnce({response:0}).mockResolvedValue({response:1});
    await run(cmd);
    expect(mock.dialog.showSaveDialog).not.toHaveBeenCalled();
    mock.dialog.showSaveDialog.mockResolvedValue({canceled:false,filePath:file});
    expect(await run(cmd)).toEqual({exported:true});
    expect(JSON.parse(fs.readFileSync(file,'utf8'))).toEqual({format:'pickdeck-party-1',date:preview.date,games:[{appid:101}]});
    fs.writeFileSync(file,'unchanged');
    await expect(run(cmd)).rejects.toThrow(/已存在/);
    expect(fs.readFileSync(file,'utf8')).toBe('unchanged');
    mock.dialog.showSaveDialog.mockImplementationOnce(async()=>{
      db.importSnapshot(snapshot(OTHER,101),{source:'test'}); db.setActiveProfile(profileId);
      return {canceled:false,filePath:path.join(dir,'other.json')};
    });
    await expect(run(cmd)).rejects.toThrow(/档案/);
    expect(fs.readdirSync(dir)).toEqual(['联机.json']);
    expect(fetchImpl).not.toHaveBeenCalled();
  } finally { fs.rmSync(dir,{recursive:true,force:true}); }
});

it('联机导出中途失败，清空本次新建文件的残余内容，不回显原生错误',async()=>{
  const event = mainEvent();
  const dir = fs.mkdtempSync(path.join(os.tmpdir(),'sp-party-write-'));
  const file = path.join(dir,'share.json');
  const write = fs.writeFileSync;
  const stub = vi.spyOn(fs,'writeFileSync').mockImplementationOnce((fd,data)=>{
    write(fd,String(data).slice(0,-1));
    throw Error('private '+file);
  });
  try {
    const preview = shareSelected(db.getLibrary(profileId).games,[101],localDay(new Date()));
    const run = ()=>mock.handlers.get(IPC.party)!(event,profileId,{op:'export',preview,minutes:false,installed:false});
    mock.dialog.showMessageBox.mockResolvedValue({response:1});
    mock.dialog.showSaveDialog.mockResolvedValue({canceled:false,filePath:file});
    await expect(run()).rejects.toThrow(/^写入失败，只留下一个空的新文件，原有文件未改动。请检查剩余空间，换个文件名重试。$/);
    expect(stub).toHaveBeenCalledOnce();
    expect(fs.statSync(file).size).toBe(0);
    const second = path.join(dir,'other.json');
    mock.dialog.showSaveDialog.mockResolvedValueOnce({canceled:false,filePath:second});
    stub.mockImplementationOnce(fd=>{ write(fd,'fixture'); throw Error('private '+second); });
    const truncate = vi.spyOn(fs,'ftruncateSync').mockImplementationOnce(()=>{ throw Error('private '+second); });
    try {
      await expect(run()).rejects.toThrow(/^写入失败，新文件可能留有清单内容。请勿分享，确认文件名后删除这个新文件再导出。$/);
      expect(fs.readFileSync(second,'utf8')).toBe('fixture');
    } finally { truncate.mockRestore(); }
    mock.dialog.showSaveDialog.mockRejectedValueOnce(Error('private '+file));
    await expect(run()).rejects.toThrow(/^无法打开文件保存窗口$/);
  } finally { stub.mockRestore(); fs.rmSync(dir,{recursive:true,force:true}); }
});

it('联机导出选择位置时重载主窗口，即使复用原框架也不再写文件',async()=>{
  const event = mainEvent();
  const dir = fs.mkdtempSync(path.join(os.tmpdir(),'sp-party-navigation-'));
  try {
    const preview = shareSelected(db.getLibrary(profileId).games,[101],localDay(new Date()));
    mock.dialog.showMessageBox.mockResolvedValue({response:1});
    mock.dialog.showSaveDialog.mockImplementationOnce(async()=>{
      event.sender.emit('did-navigate');
      return {canceled:false,filePath:path.join(dir,'share.json')};
    });
    await expect(mock.handlers.get(IPC.party)!(event,profileId,{op:'export',preview,minutes:false,installed:false}))
      .rejects.toThrow(/档案或窗口/);
    expect(fs.readdirSync(dir)).toEqual([]);
  } finally { fs.rmSync(dir,{recursive:true,force:true}); }
});

it.each([IPC.party,IPC.prices])('%s · 选择文件期间档案重建，返回后不访问选中的文件',async channel=>{
  const event = mainEvent();
  const file = path.join(os.tmpdir(),'sp-test-stale-choice.json');
  mock.dialog.showOpenDialog.mockImplementationOnce(async()=>{
    db.importSnapshot(snapshot(ME,100,101),{source:'test'});
    return {canceled:false,filePaths:[file]};
  });
  const stat = vi.spyOn(fs.promises,'lstat').mockRejectedValue(Error('fixture'));
  try {
    const cmd = channel===IPC.party ? {op:'import'} : {op:'file',region:'CN'};
    await expect(mock.handlers.get(channel)!(event,profileId,cmd)).rejects.toThrow(/档案|变更/);
    expect(stat).not.toHaveBeenCalledWith(file);
    expect(fetchImpl).not.toHaveBeenCalled();
  } finally { stat.mockRestore(); }
});

it('好友清单隔离于库存和其他档案，只有确认后才持久化或清空，删档时级联移除',async()=>{
  const event = mainEvent();
  const run = (op:string,extra:object={},profile=profileId)=>mock.handlers.get(IPC.party)!(event,profile,{op,...extra});
  const dir = fs.mkdtempSync(path.join(os.tmpdir(),'sp-party-import-'));
  const file = path.join(dir,'联机.json');
  const list = {format:'pickdeck-party-1',date:'2026-12-31',games:[{appid:100},{appid:900,minutes:60}]};
  const member = {label:'队友甲',list,active:true};
  const squad = {mode:'coop',ownership:'all',members:[member]};
  try {
    mock.dialog.showOpenDialog.mockResolvedValue({canceled:false,filePaths:[file]});
    fs.writeFileSync(file,JSON.stringify({...list,steamid:ME}));
    await expect(run('import')).rejects.toThrow(/字段/);
    const withRecent = {...list,games:[{appid:100},{appid:900,minutes:60,recent:12}]};
    fs.writeFileSync(file,JSON.stringify(withRecent));
    expect(await run('import')).toEqual({list});
    expect(JSON.parse(fs.readFileSync(file,'utf8'))).toEqual(withRecent);
    expect(await run('load')).toEqual({});
    expect(db.getLibrary(profileId).games.map(g=>g.appid)).toEqual([100,101]);
    await expect(run('save',{squad:{...squad,members:[{...member,path:'private'}]}})).rejects.toThrow();
    mock.dialog.showMessageBox.mockResolvedValueOnce({response:0}).mockResolvedValue({response:1});
    expect(await run('save',{squad})).toEqual({});
    expect(mock.dialog.showMessageBox.mock.calls.at(-1)?.[1]).toMatchObject({
      defaultId:0,cancelId:0,buttons:['取消','保存小队'],detail:expect.stringMatching(/替换原小队.*备份/),
    });
    expect(await run('load')).toEqual({});
    const inbound = {...squad,members:[{...member,list:withRecent}]};
    expect(await run('save',{squad:inbound})).toEqual({saved:true});
    const record = db.raw().prepare('SELECT payload FROM party_squads WHERE profile_id=?').get(profileId) as {payload:string};
    expect(JSON.parse(record.payload)).toEqual(squad);
    expect(record.payload).not.toContain('recent');
    const other = db.importSnapshot(snapshot(OTHER,102),{source:'test'}).profileId;
    await expect(run('load')).rejects.toThrow(/档案/);
    expect(await run('load',{},other)).toEqual({});
    db.setActiveProfile(profileId);
    expect(await run('load')).toEqual({squad,saved:true});
    mock.dialog.showMessageBox.mockResolvedValueOnce({response:0});
    expect(await run('clear')).toEqual({});
    expect(mock.dialog.showMessageBox.mock.calls.at(-1)?.[1]).toMatchObject({
      defaultId:0,cancelId:0,buttons:['取消','清空小队'],detail:expect.stringMatching(/原文件.*备份不受影响/),
    });
    expect(await run('load')).toEqual({squad,saved:true});
    expect(await run('clear')).toEqual({saved:false});
    expect(await run('load')).toEqual({});
    await run('save',{squad});
    db.deleteProfile(profileId);
    expect(db.raw().prepare('SELECT * FROM party_squads').all()).toEqual([]);
    expect(fetchImpl).not.toHaveBeenCalled();
    expect(fs.readFileSync(file,'utf8')).toBe(JSON.stringify(withRecent));
  } finally { fs.rmSync(dir,{recursive:true,force:true}); }
});

it('估值限制主窗口、本人编号和确认范围，取消、缺价或错误保留旧结果，换档清空缓存', async () => {
  const event = mainEvent();
  const run = (cmd:object, from:unknown = event) => mock.handlers.get(IPC.prices)!(from,profileId,cmd);
  const read = {op:'read',region:'CN'};
  const query = {...read,op:'query',source:'steam',scope:'owned',ids:[100,101]};
  expect(await run(read)).toBeNull();
  await expect(run(query,{...event,senderFrame:{}})).rejects.toThrow(/主窗口/);
  for (const ids of [[100],[100,999],[100,100]]) await expect(run({...query,ids})).rejects.toThrow(/范围/);
  await expect(run({...query,key:apiKey})).rejects.toThrow(/无效/);
  expect(mock.dialog.showMessageBox).not.toHaveBeenCalled();
  mock.dialog.showMessageBox.mockResolvedValueOnce({response:0}).mockResolvedValue({response:1});
  expect(await run(query)).toBeNull();
  expect(fetchImpl).not.toHaveBeenCalled();
  fetchImpl.mockResolvedValueOnce(Response.json({response:{store_items:[
    {appid:101,success:1,visible:true,type:0,is_free:true}]}}));
  const first = await run(query);
  expect(first.owned.current).toEqual({minor:0,count:1,missing:1});
  expect(await run({...read,region:'HK'})).toBeNull();
  expect(event.sender.send).toHaveBeenCalled();
  expect(mock.dialog.showMessageBox.mock.calls[1][1]).toMatchObject({defaultId:0,cancelId:0});
  await expect(run(query)).rejects.toThrow(/可用的报价/);
  expect(await run(read)).toEqual(first);
  const wait = deferred<{response:number}>();
  mock.dialog.showMessageBox.mockReturnValueOnce(wait.promise);
  const outstanding = run(query);
  await expect(run(query)).rejects.toThrow(/进行/);
  await run({op:'cancel'});
  wait.resolve({response:1});
  await expect(outstanding).rejects.toThrow(/停止/);
  expect(await run(read)).toEqual(first);
  mock.dialog.showMessageBox.mockImplementationOnce(async()=>{
    db.importSnapshot(snapshot(OTHER,500),{source:'embedded'});
    db.setActiveProfile(profileId);
    return {response:1};
  });
  await expect(run(query)).rejects.toThrow(/已变更/);
  expect(fetchImpl).toHaveBeenCalledTimes(2);
  expect(await run(read)).toBeNull();
});

it.each(['resync','did-navigate','render-process-gone','destroyed'])('估值 %s 后立即取消在途密钥请求，丢弃迟到响应',async reason=>{
  const event = mainEvent();
  const run = (cmd:object)=>mock.handlers.get(IPC.prices)!(event,profileId,cmd);
  mock.dialog.showMessageBox.mockResolvedValue({response:1});
  const reply = deferred<Response>();
  const sent = deferred<AbortSignal>();
  fetchImpl.mockImplementationOnce((_,options)=>{
    sent.resolve(options!.signal!);
    return reply.promise;
  });
  const task = run({op:'query',source:'itad',scope:'owned',region:'CN',ids:[100,101],key:'fixture-key'});
  const signal = await sent.promise;
  if (reason==='resync') db.importSnapshot(snapshot(ME,100,101),{source:'test'});
  else event.sender.emit(reason);
  const aborted = signal.aborted;
  reply.resolve(Response.json({}));
  await expect(task).rejects.toThrow(/停止|变更/);
  expect(aborted).toBe(true);
  expect(fetchImpl).toHaveBeenCalledOnce();
  expect(await run({op:'read',region:'CN'})).toBeNull();
});

it('仅查没玩过的报价仍说明全库自有游戏中有多少时长未知',async()=>{
  profileId = db.importSnapshot(snapshot(ME,100,101,102),{source:'test'}).profileId;
  db.raw().prepare("UPDATE games SET playtime_minutes=CASE WHEN appid=100 THEN 0 WHEN appid=101 THEN 12 END, "+
    "playtime_source=CASE WHEN appid=102 THEN 'unknown' ELSE 'api' END WHERE profile_id=?").run(profileId);
  const event = mainEvent();
  mock.dialog.showMessageBox.mockResolvedValue({response:1});
  fetchImpl.mockResolvedValueOnce(Response.json({response:{store_items:[
    {appid:100,success:1,visible:true,type:0,is_free:true}]}}));
  const result = await mock.handlers.get(IPC.prices)!(event,profileId,
    {op:'query',source:'steam',scope:'untouched',region:'CN',ids:[100]});
  expect(result).toMatchObject({unknownTime:1,untouched:{games:1},rows:[{appid:100}]});
  expect(JSON.parse(new URL(fetchImpl.mock.calls[0][0]).searchParams.get('input_json')!).ids).toEqual([{appid:100}]);
});

it('估值按实际分钟复核查询范围，修改上限只重算本地缓存并保留上次发送范围',async()=>{
  profileId = db.importSnapshot(snapshot(ME,100,101,102,103),{source:'test'}).profileId;
  db.raw().prepare("UPDATE games SET playtime_minutes=CASE appid WHEN 100 THEN 0 WHEN 101 THEN 149 WHEN 102 THEN 150 END, "+
    "playtime_source=CASE WHEN appid=103 THEN 'unknown' ELSE 'api' END WHERE profile_id=?").run(profileId);
  const event = mainEvent();
  const run = (cmd:object) => mock.handlers.get(IPC.prices)!(event,profileId,{region:'CN',...cmd});
  const query = {op:'query',source:'steam',scope:'untouched',ids:[100,101],belowHours:2.5};
  for (const belowHours of [-1,NaN,null,Infinity,'2.5',0.001,1_000_001]) {
    await expect(run({...query,belowHours})).rejects.toThrow(/时长/);
    await expect(run({op:'read',belowHours})).rejects.toThrow(/时长/);
  }
  for (const ids of [[100],[100,102],[100,101,102],[100,101,103]]) await expect(run({...query,ids})).rejects.toThrow(/范围/);
  expect(mock.dialog.showMessageBox).not.toHaveBeenCalled();
  mock.dialog.showMessageBox.mockResolvedValue({response:1});
  fetchImpl.mockResolvedValueOnce(Response.json({response:{store_items:[100,101].map(appid=>
    ({appid,success:1,visible:true,type:0,is_free:true}))}}));
  const first = await run(query);
  expect(first).toMatchObject({unknownTime:1,queriedBelowHours:2.5,untouched:{games:2,current:{count:2,missing:0}}});
  expect(mock.dialog.showMessageBox.mock.calls[0][1].detail).toContain('低于 2.5 小时');
  const sent = JSON.parse(new URL(fetchImpl.mock.calls[0][0]).searchParams.get('input_json')!);
  expect(sent.ids).toEqual([{appid:100},{appid:101}]);
  expect(JSON.stringify(sent)).not.toMatch(/belowHours|playtime|2\.5|149|150/i);
  expect(await run({op:'read',belowHours:3})).toMatchObject({
    queriedBelowHours:2.5,untouched:{games:3,current:{count:2,missing:1}},
    rows:[{appid:100},{appid:101},{appid:102,current:null,low:null}],
  });
  expect(await run({op:'read'})).toMatchObject({queriedBelowHours:2.5,untouched:{games:1}});
  expect(await run({op:'read',belowHours:2.5})).toEqual(first);
  expect(mock.dialog.showMessageBox).toHaveBeenCalledOnce();
  mock.dialog.showMessageBox.mockImplementationOnce(async()=>{
    db.raw().prepare("UPDATE games SET playtime_minutes=150 WHERE profile_id=? AND appid=101").run(profileId);
    return {response:1};
  });
  await expect(run(query)).rejects.toThrow(/变更/);
  expect(fetchImpl).toHaveBeenCalledOnce();
});

it('本机清单和报价拒绝网络路径、文件流、多选和虚拟归档，不回显原生错误',async()=>{
  const event = mainEvent();
  const run = (filePaths:string[])=>{
    mock.dialog.showOpenDialog.mockResolvedValueOnce({canceled:false,filePaths});
    return mock.handlers.get(IPC.party)!(event,profileId,{op:'import'});
  };
  const file = path.join(os.tmpdir(),'fixture.json');
  const stat = vi.spyOn(fs.promises,'lstat').mockRejectedValue(Error('private fixture'));
  try {
    for (const files of [['//fixture/demo.json'],[file+':data.json'],[file,file],[path.join(os.tmpdir(),'file.asar','demo.json')]])
      await expect(run(files)).rejects.toThrow(/^请选择本机 JSON 文件$/);
    expect(stat).not.toHaveBeenCalled();
    mock.dialog.showOpenDialog.mockRejectedValueOnce(Error('private fixture'));
    await expect(mock.handlers.get(IPC.prices)!(event,profileId,{op:'file',region:'CN'}))
      .rejects.toThrow(/^无法打开文件选择窗口$/);
  } finally { stat.mockRestore(); }
});

it('本机报价只打开对话框选中的 JSON，不触发网络，取消不会丢失已有报价', async()=>{
  const event = mainEvent();
  const run = (op:string,belowHours?:number) => mock.handlers.get(IPC.prices)!(event,profileId,{op,region:'CN',belowHours});
  db.raw().prepare("UPDATE games SET playtime_minutes=CASE appid WHEN 100 THEN 149 ELSE 150 END, "+
    "playtime_source='family' WHERE profile_id=?").run(profileId);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(),'sp-local-price-'));
  try {
    const file = path.join(dir,'测试价格.json');
    const prices = [{appid:100,current:7,low:1.1},{appid:999,current:123}];
    fs.writeFileSync(file,JSON.stringify({format:'steam-picker-prices-v1',source:'本地记录',country:'CN',
      currency:'CNY',collectedAt:new Date().toISOString(),prices}));
    mock.dialog.showOpenDialog.mockResolvedValueOnce({canceled:false,filePaths:[file]})
      .mockResolvedValueOnce({canceled:true}).mockResolvedValue({canceled:false,filePaths:[file]});
    const adjusted = await run('file',2.5);
    expect(adjusted.owned).toMatchObject({games:2,current:{minor:700,count:1},low:{minor:110}});
    expect(adjusted.untouched).toMatchObject({games:1,current:{minor:700,count:1},low:{minor:110}});
    expect(adjusted.queriedBelowHours).toBeUndefined();
    expect(await run('file',2.5)).toEqual(adjusted);
    const saved = await run('read');
    expect(saved.untouched.games).toBe(0);
    expect(saved.owned).toEqual(adjusted.owned);
    expect(await run('read',2.5)).toEqual(adjusted);
    fs.writeFileSync(file,'not-json');
    await expect(run('file')).rejects.toThrow(/^无法读取文件/);
    expect(await run('read')).toEqual(saved);
    expect(await run('clear')).toBeNull();
    expect(await run('read')).toBeNull();
    expect(fetchImpl).not.toHaveBeenCalled();
  } finally { fs.rmSync(dir,{recursive:true,force:true}); }
});

it('启动失败时先显示完整的单条预览，默认退出且不会写入文件或带出旧记录和错误原文', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sp-startup-'));
  try {
    const journal = new DiagnosticJournal(dir, '0.6.1', diagnosticIndex(() => null));
    journal.record('STEAM');
    const cause = Object.assign(Error('private-value ' + ME), { code:'SQLITE_CANTOPEN' });
    const { showMessageBox, showErrorBox, showSaveDialog } = mock.dialog;
    showMessageBox.mockResolvedValueOnce({ response:0 }).mockResolvedValue({ response:1 });
    await offerStartupReport(journal, cause);
    expect(showSaveDialog).not.toHaveBeenCalled();
    expect(showMessageBox.mock.calls[0][0]).toMatchObject({ defaultId:0, cancelId:0 });
    const dest = path.join(dir, '故障报告.txt');
    showSaveDialog.mockResolvedValueOnce({ canceled:true }).mockResolvedValue({ canceled:false, filePath:dest });
    await offerStartupReport(journal, cause);
    expect(fs.existsSync(dest)).toBe(false);
    await offerStartupReport(journal, cause);
    const actual = fs.readFileSync(dest, 'utf8');
    const preview = showMessageBox.mock.calls[2][0].detail;
    expect(preview).toContain('抽选器不会自动上传');
    expect(preview).toContain('密码、验证码');
    expect(preview).not.toContain('private-value');
    expect(preview).not.toContain(ME);
    expect(preview.endsWith(actual)).toBe(true);
    expect(actual).toContain('START/SQLITE_CANTOPEN');
    expect(actual).not.toContain('STEAM/FAILED');
    expect(showErrorBox).not.toHaveBeenCalled();
    expect(showSaveDialog.mock.calls[0][0].properties).toContain('dontAddToRecent');
    showMessageBox.mockResolvedValueOnce({ response:1 }).mockResolvedValueOnce({ response:0 });
    await offerStartupReport(journal, cause);
    expect(showErrorBox).not.toHaveBeenCalled();
    expect(showMessageBox.mock.calls.at(-1)?.[0].message).toContain('未保存诊断报告');
    expect(fs.readFileSync(dest, 'utf8')).toBe(actual);
    expect(fetchImpl).not.toHaveBeenCalled();
  } finally { fs.rmSync(dir, { recursive:true, force:true }); }
});

it.each(['WINDOW','RENDER'])('启动窗口 %s 失败只提供一次原生预览，正常关闭、已加载和非主框架不触发', async stage => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sp-window-'));
  try {
    const journal = new DiagnosticJournal(dir, '0.6.1', diagnosticIndex(() => db));
    const watch = (events: EventEmitter, quitting = false) => watchWindowStartup({
      webContents:events, isDestroyed:() => false,
    } as any, journal, () => quitting);
    const exiting = new EventEmitter();
    watch(exiting, true);
    exiting.emit('render-process-gone');
    const loaded = new EventEmitter();
    watch(loaded);
    loaded.emit('did-finish-load');
    loaded.emit('render-process-gone');
    expect(journal.preview().text).toContain('RENDER/EXIT');
    const current = new EventEmitter();
    const onReject = watch(current);
    current.emit('did-fail-load', null, -3, '', '', true);
    current.emit('did-fail-load', null, -2, '', '', false);
    onReject({ errno:-3 });
    expect(mock.dialog.showMessageBox).not.toHaveBeenCalled();
    mock.dialog.showMessageBox.mockResolvedValue({ response:0 });
    if (stage === 'RENDER') current.emit('render-process-gone');
    else current.emit('did-fail-load', null, -2, ME, 'file:///private-value', true);
    onReject(Error('private-value'));
    current.emit('render-process-gone');
    await new Promise(resolve => setImmediate(resolve));
    expect(mock.quit).toHaveBeenCalledOnce();
    expect(mock.dialog.showMessageBox).toHaveBeenCalledOnce();
    const detail = mock.dialog.showMessageBox.mock.calls[0][0].detail;
    expect(detail).toContain(stage + '/');
    expect(detail).not.toContain('private-value');
    expect(detail).not.toContain(ME);
    expect(mock.dialog.showSaveDialog).not.toHaveBeenCalled();
  } finally { fs.rmSync(dir, { recursive:true, force:true }); }
});

it('诊断只允许主窗口主框架访问，格式错误不回显输入，档案切换和删除都会使旧预览失效', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sp-ipc-report-'));
  const mainFrame = {}, sender = { mainFrame };
  const owner = { sender, senderFrame:mainFrame };
  ctx.getMainWindow = () => ({ isDestroyed:() => false, webContents:sender } as any);
  ctx.diagnostics = new DiagnosticJournal(dir, '0.6.1', diagnosticIndex(() => db));
  const invoke = (channel: string, event: unknown = owner, ...args: unknown[]) =>
    mock.handlers.get(channel)!(event, ...args);
  try {
    for (const channel of [IPC.previewDiagnostics, IPC.saveDiagnostics, IPC.clearDiagnostics, IPC.reportInterfaceError]) {
      expect(() => invoke(channel, { ...owner, sender:{} })).toThrow(/主窗口/);
      expect(() => invoke(channel, { ...owner, senderFrame:{} })).toThrow(/主窗口/);
    }
    const canary = 'not-a-key-or-password';
    await invoke(IPC.reportInterfaceError, owner, canary);
    expect((await invoke(IPC.previewDiagnostics)).count).toBe(0);
    const failure = await call(IPC.previewSnapshot, canary + ME);
    expect(failure.ok).toBe(false);
    expect(failure.errors.join('')).not.toContain(canary);
    expect(failure.errors.join('')).not.toContain(ME);
    await invoke(IPC.reportInterfaceError, owner, 'promise', canary);
    await expect(call(IPC.activityReport, -1, 'bad-date', 'invalid')).rejects.toThrow();
    const first = await invoke(IPC.previewDiagnostics);
    expect(first.text).toContain('IMPORT/FAILED');
    expect(first.text).toContain('UI/REJECTION');
    expect(first.text).toContain('REPORT/EXCEPTION');
    expect(first.text).not.toContain(canary);
    expect(first.text).not.toContain(ME);
    expect(fetchImpl).not.toHaveBeenCalled();
    const secondId = db.importSnapshot(snapshot(OTHER, 500), { source:'embedded' }).profileId;
    expect((await invoke(IPC.saveDiagnostics, owner, first.token)).status).toBe('expired');
    expect((await invoke(IPC.previewDiagnostics)).count).toBe(0);
    await call(IPC.deleteProfile, profileId);
    expect(db.getActiveProfile()?.id).toBe(secondId);
    expect(fs.readdirSync(dir)).toEqual([]);
  } finally { fs.rmSync(dir, { recursive:true, force:true }); }
});

it('档案已删除但诊断文件无法清除时明确告知，保留无关文件', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sp-ipc-forget-'));
  const index = diagnosticIndex(() => db);
  const file = path.join(dir, 'diagnostics-' + index.key(profileId, true) + '.json');
  try {
    fs.mkdirSync(file);
    ctx.diagnostics = new DiagnosticJournal(dir, '0.6.1', index);
    const result = await call(IPC.deleteProfile, profileId);
    expect(result.diagnosticCleanupFailed).toBe(true);
    expect(db.getProfile(profileId)).toBe(null);
    expect(fs.statSync(file).isDirectory()).toBe(true);
    expect(index.key(profileId, false)).toBeNull();
    expect(ctx.diagnostics.preview().cleanupPending).toBe(true);
    fs.rmdirSync(file);
    fs.writeFileSync(file, '[]');
    const restarted = new DiagnosticJournal(dir, '0.6.1', diagnosticIndex(() => db));
    expect(restarted.cleanup()).toBe(true);
    expect(fs.existsSync(file)).toBe(false);
    expect(restarted.preview().cleanupPending).toBe(false);
  } finally { fs.rmSync(dir, { recursive:true, force:true }); }
});

it('从旧备份恢复后复用档案序号，保留原有档案的记录，新档案不会看到其他账号的记录', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sp-ipc-restore-'));
  const backup = path.join(dir, 'earlier.db');
  const index = diagnosticIndex(() => db);
  const journal = new DiagnosticJournal(dir, '0.6.1', index);
  let restored: AppDatabase | null = null;
  try {
    expect(journal.preview().count).toBe(0);
    expect(index.key(profileId, false)).toBeNull();
    journal.record('GROUP');
    await db.backupTo(backup);
    const oldId = db.importSnapshot(snapshot(OTHER, 501), { source:'embedded' }).profileId;
    journal.record('DRAW');
    const firstKey = index.key(oldId, false)!;
    expect(firstKey).toBeTruthy();
    const oldFile = path.join(dir, 'diagnostics-' + firstKey + '.json');
    expect(fs.existsSync(oldFile)).toBe(true);
    restored = new AppDatabase(backup);
    const renewed = diagnosticIndex(() => restored);
    const next = new DiagnosticJournal(dir, '0.6.1', renewed);
    expect(next.preview().text).toContain('GROUP/FAILED');
    expect(fs.existsSync(oldFile)).toBe(false);
    const newId = restored.importSnapshot(snapshot('76561197960265731', 502), { source:'embedded' }).profileId;
    expect(newId).toBe(oldId);
    next.record('SYNC');
    expect(renewed.key(newId, false)).not.toBe(firstKey);
    expect(next.preview().text).not.toContain('DRAW/');
    expect(next.preview().count).toBe(1);
    expect(next.preview().text).toContain('SYNC/FAILED');
    expect(next.preview().text).not.toContain(firstKey);
  } finally {
    restored?.close();
    fs.rmSync(dir, { recursive:true, force:true });
  }
});

it('外部请求返回时档案已变化，失败不会记入新档案', async () => {
  const gate = deferred<Response>();
  fetchImpl.mockImplementation(() => gate.promise);
  const record = vi.fn();
  ctx.diagnostics = { record } as unknown as DiagnosticJournal;
  const result = call(IPC.testNetwork);
  db.importSnapshot(snapshot(OTHER, 600), { source:'embedded' });
  gate.resolve(new Response(null, { status:503 }));
  expect((await result).ok).toBe(false);
  expect(record).not.toHaveBeenCalled();
});

it('D2 · 拒绝移除立即停止整个一键同步，无回退、写入、安装扫描或更新地区', async () => {
  settings.useApiKeyThisSession(apiKey, profileId);
  mock.script.mockResolvedValue({ok:true, countryCode:'CN', report:snapshot(ME, 100)});
  const before = db.raw().prepare('SELECT total_changes() AS n').get();
  const result = await call(IPC.oneClickSync);
  expect(result).toMatchObject({ok:false, librarySource:'none', addedGames:0, error:expect.stringContaining('取消')});
  expect(fetchImpl).not.toHaveBeenCalled();
  expect(ctx.scanAndStoreInstall).not.toHaveBeenCalled();
  expect(ctx.coverCache.command).not.toHaveBeenCalled();
  expect(settings.getStoreCountry()).toBe('US');
  expect(db.raw().prepare('SELECT total_changes() AS n').get()).toEqual(before);
  expect(db.getGameAppIds(profileId).sort()).toEqual([100,101]);
});

it('D2 · 网络异常仍可按授权回退并报告真实新增数', async () => {
  settings.useApiKeyThisSession(apiKey, profileId);
  mock.script.mockResolvedValue({ok:false, code:'network'});
  const result = await call(IPC.oneClickSync);
  expect(result).toMatchObject({ ok:true, librarySource:'web_api', addedGames:1 });
  expect(db.getGameAppIds(profileId).sort()).toEqual([100,101,200]);
});

it('一键同步回退到 API 时清除密钥，正文即使一直未返回也能退出且不继续处理',async()=>{
  settings.useApiKeyThisSession(apiKey, profileId);
  mock.script.mockResolvedValue({ok:false, code:'network'});
  const started = deferred<AbortSignal>();
  const body = deferred<string>();
  fetchImpl.mockImplementationOnce(async (_,options)=>{
    const response = new Response();
    response.text = () => {
      started.resolve(options!.signal!);
      return body.promise;
    };
    return response;
  });
  const task = call(IPC.oneClickSync);
  const signal = await started.promise;
  await call(IPC.clearApiKey);
  try {
    expect(signal.aborted).toBe(true);
    expect(await task).toMatchObject({ok:false,librarySource:'none',error:expect.stringContaining('取消')});
    expect(fetchImpl).toHaveBeenCalledOnce();
    expect(ctx.scanAndStoreInstall).not.toHaveBeenCalled();
    expect(ctx.coverCache.command).not.toHaveBeenCalled();
  } finally { body.resolve('{}'); }
});

it('D3 · 201 款中单批正文卡住，有界重试后释放同步状态，下轮能继续', async () => {
  vi.useFakeTimers();
  db.importSnapshot(snapshot(ME, ...Array.from({length:201}, (_, i) => 100 + i)), {source:'embedded'});
  const respond = fetchImpl.getMockImplementation()!;
  const signals: AbortSignal[] = [];
  fetchImpl.mockImplementation(async (url, init) => {
    if (url.includes('GetItems') && decodeURIComponent(url).includes('"appid":100}')) {
      signals.push(init!.signal!);
      return Object.assign(new Response(), { text: () => new Promise<never>(() => {}) });
    }
    return respond(url, init);
  });
  const run = call(IPC.syncTags, true);
  await vi.advanceTimersByTimeAsync(200000);
  const result = await run;
  expect(signals.length).toBeGreaterThan(0);
  expect(signals.length).toBeLessThanOrEqual(4);
  expect(signals.every(s => s.aborted)).toBe(true);
  expect(result).toMatchObject({failed:50, succeeded:151});
  expect(ctx.tagSyncRunning).toBe(false);
  fetchImpl.mockImplementation(respond);
  const retry = call(IPC.syncTags, true);
  await vi.advanceTimersByTimeAsync(20000);
  expect(await retry).toMatchObject({failed:0, succeeded:201});
  expect(ctx.tagSyncRunning).toBe(false);
});

it.each(['clearStorageData', 'clearCache'] as const)('S1 · %s 清理失败时报告失败，仍清理另一项，允许重试', async failed => {
  mock.partition[failed].mockRejectedValueOnce(new Error('simulated'));
  const result = await call(IPC.steamLogout);
  expect(result.state).toBe('clear_failed');
  expect(result.message).toContain(failed === 'clearCache' ? '网页缓存' : 'Cookie');
  expect(mock.partition.clearStorageData).toHaveBeenCalledOnce();
  expect(mock.partition.clearCache).toHaveBeenCalledOnce();
  expect(await call(IPC.steamSyncSilent)).toMatchObject({ok:false, code:'cancelled'});
  expect(mock.partition.cookies.get).not.toHaveBeenCalled();
  expect(await call(IPC.steamLogout)).toMatchObject({state:'idle'});
  expect(mock.partition.clearStorageData).toHaveBeenCalledTimes(2);
  expect(mock.partition.clearCache).toHaveBeenCalledTimes(2);
});

it('S1 · 新启动时可直接清理旧会话，清理未完成时不会复用旧 Cookie', async () => {
  const store = vi.fn();
  const restarted = new SteamSession({
    pageScript:'fixture', getActiveProfile: () => null, applySnapshot:vi.fn(), onStatus:vi.fn(),
    cleanupPending:true, setCleanupPending:store,
  });
  expect(restarted.getStatus().state).toBe('clear_failed');
  expect(await restarted.syncSilent()).toMatchObject({ok:false, code:'cancelled'});
  expect((await restarted.logout()).state).toBe('idle');
  expect(store.mock.calls).toEqual([[true], [false]]);
  restarted.dispose();
});

it('S1 · 后台同步尚在读取时退出，迟到的结果不能重新登录、写库或触发备用同步', async () => {
  const ready = deferred<void>();
  const pending = deferred<unknown>();
  mock.script.mockImplementation(() => { ready.resolve(); return pending.promise; });
  const syncing = call(IPC.oneClickSync);
  await ready.promise;
  expect((await call(IPC.steamLogout)).state).toBe('idle');
  pending.resolve({ok:true, countryCode:'JP', report:snapshot(ME, 100, 101, 102)});
  expect(await syncing).toMatchObject({ok:false, librarySource:'none'});
  expect(steam.getStatus()).toMatchObject({state:'idle', pendingAccount:null});
  expect(db.getGameAppIds(profileId)).toHaveLength(2);
  expect(settings.getStoreCountry()).toBe('US');
  expect(fetchImpl).not.toHaveBeenCalled();
});

it.each([false, true])('S2 · 授权状态可见且只供当前档案复用（持久化 %s）', async remember => {
  const opts = {expectedProfileId: profileId, steamid:ME, apiKey, remember, createProfile:true};
  expect(await call(IPC.syncOwned, opts)).toMatchObject({ok:true});
  expect(settings.getSettings()).toMatchObject({apiKeyState:remember?'stored':'session', hasApiKey:true, hasStoredApiKey:remember});
  expect(JSON.stringify(await call(IPC.bootstrap))).not.toContain(apiKey);
  expect(settings.resolveApiKey(ME)).toBe(apiKey);
  const id = db.importSnapshot(snapshot(OTHER, 100), {source:'embedded'}).profileId;
  expect(settings.resolveApiKey(OTHER)).toBeNull();
  expect(settings.resolveApiKey(ME)).toBeNull();
  expect(settings.getSettings()).toMatchObject({apiKeyState:'other', hasApiKey:false, hasStoredApiKey:remember});
  fetchImpl.mockClear();
  expect((await call(IPC.syncOwned, {expectedProfileId:id, steamid:OTHER})).ok).toBe(false);
  expect((await call(IPC.syncOwned, opts)).ok).toBe(false);
  mock.script.mockResolvedValue({ok:false,code:'network'});
  await call(IPC.oneClickSync);
  expect(fetchImpl.mock.calls.filter(([url]) => url.includes('GetOwnedGames'))).toHaveLength(0);
  await call(IPC.switchProfile, profileId);
  expect(settings.resolveApiKey(ME)).toBe(apiKey);
  await call(IPC.deleteProfile, profileId);
  expect(settings.getSettings().apiKeyState).toBe('none');
  expect(db.getMeta('apiKeyEncrypted')).toBeNull();
});

it('S2 · 旧版未绑定密钥不复用，清除同时撤销两种授权', async () => {
  db.setMeta('apiKeyEncrypted', Buffer.from(apiKey).toString('base64'));
  expect(settings.getSettings()).toMatchObject({apiKeyState:'legacy', hasApiKey:false});
  expect(settings.resolveApiKey(ME)).toBeNull();
  settings.useApiKeyThisSession(apiKey, profileId);
  expect(settings.getSettings()).toMatchObject({ apiKeyState:'session', hasStoredApiKey:true });
  await call(IPC.clearApiKey);
  expect(settings.getSettings()).toMatchObject({ apiKeyState:'none', hasStoredApiKey:false });
  expect(settings.resolveApiKey(ME)).toBeNull();
  expect(db.getMeta('apiKeyEncrypted')).toBeNull();
});

it.each(['clear', 'switch', 'delete'])('S2 · 授权变化 %s 后不继续请求、不写入迟到的结果', async action => {
  const second = db.importSnapshot(snapshot(OTHER, 100), {source:'embedded'}).profileId;
  db.setActiveProfile(profileId);
  const wait = deferred<Response>();
  fetchImpl.mockImplementationOnce(() => wait.promise);
  const task = call(IPC.syncOwned, {apiKey, remember:true, steamid:ME, createProfile:true, expectedProfileId:profileId});
  if (action === 'clear') await call(IPC.clearApiKey);
  else if (action === 'delete') await call(IPC.deleteProfile,profileId);
  else {
    await call(IPC.switchProfile,second);
    await call(IPC.switchProfile,profileId);
  }
  const aborted = fetchImpl.mock.calls[0][1]?.signal?.aborted;
  wait.resolve(Response.json({response:{games:[{appid:200, playtime_forever:10}]}}));
  expect(await task).toMatchObject({ok:false, cancelled:true});
  expect(aborted).toBe(true);
  expect(fetchImpl).toHaveBeenCalledOnce();
  expect(db.getGameAppIds(profileId)).not.toContain(200);
  expect(settings.getSettings().apiKeyState).toBe('none');
});

it('Steam 密钥查询只访问官方接口，拒绝重定向、缓存、Cookie 和来源信息',async()=>{
  const result = await call(IPC.syncOwned,{apiKey,steamid:ME,expectedProfileId:profileId});
  expect(result.ok).toBe(true);
  expect(fetchImpl).toHaveBeenCalledTimes(2);
  for (const [url,options] of fetchImpl.mock.calls) {
    expect(new URL(url).origin).toBe('https://api.steampowered.com');
    expect(options).toMatchObject({redirect:'error',credentials:'omit',cache:'no-store',referrerPolicy:'no-referrer'});
  }
});

it('损坏的旧授权不可用',()=>{
  db.setMeta('apiKeyEncrypted', Buffer.from('invalid').toString('base64'));
  db.setMeta('apiKeyProfileId', String(profileId));
  expect(settings.getSettings()).toMatchObject({apiKeyState:'unavailable',hasApiKey:false});
  expect(settings.resolveApiKey(ME)).toBeNull();
});

it.each([true,false])('新密钥未能加密保存时，按是否已有密钥 %s 提示，保留旧授权直至清除',async saved=>{
  const previous = 'b'.repeat(32);
  if (saved) settings.storeApiKey(previous,profileId);
  vi.spyOn(settings,'storeApiKey').mockImplementationOnce(()=>{ throw Error('private '+apiKey); });
  const result = await call(IPC.syncOwned,{apiKey,remember:true,steamid:ME,expectedProfileId:profileId});
  expect(result).toMatchObject({ok:true,message:expect.stringContaining('仅本次运行可用')});
  expect(result.message.includes('以前保存的密钥仍在本机')).toBe(saved);
  for (const value of [apiKey,previous,'private']) expect(JSON.stringify(result)).not.toContain(value);
  expect(settings.resolveApiKey(ME)).toBe(apiKey);
  expect(new SettingsService(db).resolveApiKey(ME)).toBe(saved ? previous : null);
  expect(settings.getSettings().apiKeyState).toBe('session');
  await call(IPC.clearApiKey);
  expect(settings.getSettings().apiKeyState).toBe('none');
});

it('本机代理暂停时手动同步和一键回退保留固定指引，既不发密钥也不回显原始错误',async()=>{
  settings.useApiKeyThisSession(apiKey,profileId);
  await expect(settings.configureProxy(async()=>{throw Error('private '+apiKey);},'direct','',true))
    .rejects.toThrow(/暂停/);
  const direct = await call(IPC.syncOwned,{steamid:ME,expectedProfileId:profileId});
  expect(direct).toMatchObject({ok:false,error:settings.networkIssue});
  expect(direct.error).toContain('请重新设置代理');
  mock.script.mockResolvedValue({ok:false,code:'network'});
  ctx.tagSyncRunning = true;
  const fallback = await call(IPC.oneClickSync);
  expect(fallback.librarySource).toBe('existing');
  expect(fallback.warnings).toContain(settings.networkIssue);
  expect(fetchImpl).not.toHaveBeenCalled();
  for (const value of ['private',apiKey]) expect(JSON.stringify([direct,fallback])).not.toContain(value);
});

it('Steam 网络错误即使带有完整请求，也不会把密钥、账号或地址传给页面和本机同步记录',async()=>{
  fetchImpl.mockImplementation(async url=>{throw Error('private fixture '+url);});
  const result = await call(IPC.syncOwned,{steamid:ME,apiKey,expectedProfileId:profileId});
  expect(result).toMatchObject({ok:false,error:'无法连接 Steam Web API，请检查网络或代理后重试。'});
  const records = db.raw().prepare("SELECT summary_json FROM sync_log WHERE profile_id=? AND kind='owned_api'")
    .pluck().all(profileId);
  expect(records).toHaveLength(1);
  expect(JSON.parse(String(records[0]))).toEqual({error:result.error});
  for (const value of [apiKey,ME,'https://','private fixture']) {
    expect(JSON.stringify([result,records])).not.toContain(value);
  }
});

it.each(['clear','resync'])('S2 · 重试退避中 %s 立即返回取消，不等待一秒或发送旧密钥', async action => {
  vi.useFakeTimers();
  settings.useApiKeyThisSession(apiKey, profileId);
  fetchImpl.mockResolvedValueOnce(new Response(null, {status:503}));
  const result = vi.fn();
  const task = call(IPC.syncOwned, {steamid:ME, createProfile:true, expectedProfileId:profileId}).then(result);
  await vi.advanceTimersByTimeAsync(0);
  expect(fetchImpl).toHaveBeenCalledTimes(1);
  expect(result).not.toHaveBeenCalled();
  if (action==='clear') await call(IPC.clearApiKey);
  else db.importSnapshot(snapshot(ME,100,101),{source:'test'});
  await vi.advanceTimersByTimeAsync(0);
  expect(result).toHaveBeenCalledWith(expect.objectContaining({ok:false,cancelled:true}));
  await task;
  expect(fetchImpl).toHaveBeenCalledTimes(1);
  expect(vi.getTimerCount()).toBe(0);
});

it('S3 · 预览绑定档案、内容、格式和本次选择，切回原档案也要求重新校验', async () => {
  const csv = 'appid,name_zh\n100,档案甲译名';
  const otherId = db.importSnapshot(snapshot(OTHER,100),{source:'embedded'}).profileId;
  await call(IPC.switchProfile,profileId);
  const preview = await call(IPC.previewAliasImport,profileId,'csv',csv);
  expect(preview.ok).toBe(true);
  const save = (id:number, text=csv, format='csv') => call(IPC.importAliases,id,format,text,preview.token);
  await expect(save(profileId,csv+'二')).rejects.toThrow(/预览/);
  await expect(save(profileId,csv,'json')).rejects.toThrow(/预览/);
  await call(IPC.switchProfile,otherId);
  await expect(save(profileId)).rejects.toThrow(/档案/);
  await expect(save(otherId)).rejects.toThrow(/档案/);
  await expect(call(IPC.previewAliasImport,profileId,'csv',csv)).rejects.toThrow(/档案/);
  await expect(call(IPC.exportAliases,profileId,'csv')).rejects.toThrow(/档案/);
  expect((await call(IPC.exportAliases,otherId,'csv')).content).not.toContain('档案甲译名');
  await call(IPC.switchProfile,profileId);
  await expect(save(profileId)).rejects.toThrow(/预览/);
  const fresh = await call(IPC.previewAliasImport,profileId,'csv',csv);
  const apply = () => call(IPC.importAliases,profileId,'csv',csv,fresh.token);
  expect(await apply()).toMatchObject({ok:true, imported:1});
  await expect(apply()).rejects.toThrow(/预览/);
  expect((await call(IPC.exportAliases,profileId,'csv')).content).toContain('档案甲译名');
});

it.each(['direct','system','custom'])('S4 · %s 模式的三类评价都走应用网络层', async mode => {
  const url = mode === 'custom' ? 'http://127.0.0.1:7890' : '';
  await call(IPC.updateSettings, {proxyMode:mode, proxyUrl:url});
  expect(ctx.applyNetworkProxy).toHaveBeenCalledWith(mode, url);
  const outside = vi.fn(() => { throw Error('Unexpected global fetch'); });
  vi.stubGlobal('fetch', outside);
  try {
    fetchImpl.mockImplementation(async input => {
      if (input.includes('GetItems')) return Response.json({response:{store_items:[{
        success:1, appid:100, reviews:{summary_filtered:{review_count:400,percent_positive:88}},
      }]}});
      if (input.includes('/app/100/')) return new Response('95% of the 500 user reviews in the last 30 days are positive');
      return Response.json({'100':{success:true, data:{steam_appid:100,metacritic:{score:84}}}});
    });
    expect(await call(IPC.insight, 100,'total',true)).toMatchObject({metadata:{positive:88}});
    expect(await call(IPC.insight, 100,'recent',true)).toMatchObject({recent:95});
    expect(await call(IPC.insight, 100,'mc',true)).toMatchObject({mc:84});
    expect(fetchImpl).toHaveBeenCalledTimes(3);
    expect(outside).not.toHaveBeenCalled();
  } finally { vi.unstubAllGlobals(); }
});

it('S4 · 代理不接受用户信息、路径或规则，历史配置不回显也不会复制到新备份', async () => {
  const unsafe = 'https://sample:placeholder@localhost:8080';
  for (const proxyUrl of [unsafe, 'http://user@localhost', 'socks5://host:12/path', 'http://host:90000',
    'http://one;https=two', 'http://host?token=test', 'http://user%40host', '']) {
    await expect(call(IPC.updateSettings,{proxyMode:'custom', proxyUrl})).rejects.toThrow(/代理/);
    expect(settings.getProxyMode()).toBe('system');
    expect(db.getMeta('proxyUrl')).toBeNull();
  }
  expect(ctx.applyNetworkProxy).not.toHaveBeenCalled();
  db.setMeta('proxyMode','custom');
  db.setMeta('proxyUrl',unsafe);
  const legacy = new SettingsService(db);
  expect(legacy.getSettings().proxyUrl).toBe('');
  expect(db.getMeta('proxyUrl')).toBeNull();
  await expect(legacy.configureProxy(ctx.applyNetworkProxy,undefined,undefined,true)).rejects.toThrow(/暂停/);
  expect(legacy.networkIssue).toContain('暂停');
  expect(ctx.applyNetworkProxy).not.toHaveBeenCalled();
  expect(db.raw().serialize().includes(Buffer.from(unsafe))).toBe(false);
  await legacy.configureProxy(ctx.applyNetworkProxy,'direct','');
  expect(legacy.networkIssue).toBe('');
});

it('S4 · 应用代理失败保留原设置，回退也失败时暂停联网', async () => {
  const apply = vi.mocked(ctx.applyNetworkProxy);
  apply.mockRejectedValueOnce(new Error('test'));
  await expect(call(IPC.updateSettings,{proxyMode:'custom',proxyUrl:'socks5://localhost:1080'})).rejects.toThrow(/恢复/);
  expect(apply.mock.calls.at(-1)).toEqual(['system','']);
  expect(settings.getProxyMode()).toBe('system');
  expect(settings.networkIssue).toBe('');
  apply.mockRejectedValue(new Error('test'));
  await expect(call(IPC.updateSettings,{proxyMode:'direct'})).rejects.toThrow(/暂停/);
  expect(settings.getSettings().proxyError).toContain('暂停');
});

it('S5 · 本机账号先脱敏，只有用户选定的账号能读取个人记录，目录变化后旧选择失效', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'picker-accounts-'));
  const first = '76561197960265729', second = '76561197960265730';
  try {
    ctx.locateSteam = () => root;
    fs.mkdirSync(path.join(root, 'config'));
    const file = path.join(root, 'config', 'loginusers.vdf');
    fs.writeFileSync(file, `"users" {
      "${first}" {"AccountName" "secret-one" "Timestamp" "111"}
      "${second}" {"AccountName" "secret-two" "PersonaName" "SECRET-TWO" "Timestamp" "100"}
    }`);
    for (const id of ['1', '2']) {
      const folder = path.join(root, 'userdata', id, 'config');
      fs.mkdirSync(path.join(folder, 'cloudstorage'), { recursive:true });
      fs.writeFileSync(path.join(folder, 'localconfig.vdf'),
        '"UserLocalConfigStore" {"Software" {"Valve" {"Steam" {"apps" {"413150" {"Playtime" "45"}}}}}}');
      fs.writeFileSync(path.join(folder, 'cloudstorage', 'cloud-storage-namespace-1.json'), '[]');
    }
    const reads = vi.spyOn(fs, 'readFileSync');
    const records = () => reads.mock.calls.map(([f]) => String(f)).filter(f => f.includes(path.join(root, 'userdata')));
    try {
      const entries = await call(IPC.localAccounts);
      expect(entries).toEqual([first, second].map(id => ({
        token: expect.any(String), steamidMasked: '76561…' + id.slice(-4), personaName: '本机账号',
      })));
      expect(entries[0].token).not.toBe(entries[1].token);
      expect(JSON.stringify(entries)).not.toMatch(/7656\d{13}|secret-/i);
      expect(await call(IPC.localAccounts)).toEqual(entries);
      await expect(call(IPC.localQuickSync, first)).rejects.toThrow('重新选择');
      expect(await call(IPC.resolveLocalAccount, entries[1].token)).toBe(second);
      expect(records()).toEqual([]);
      expect((await call(IPC.localQuickSync, entries[1].token, false)).ok).toBe(true);
      expect(records().length).toBeGreaterThanOrEqual(2);
      expect(records().every(file => file.includes(path.join('userdata', '2', 'config')))).toBe(true);
      ctx.locateSteam = () => null;
      await expect(call(IPC.resolveLocalAccount, entries[0].token)).rejects.toThrow('重新选择');
      ctx.locateSteam = () => root;
      fs.writeFileSync(file, `"users" {"${first}" {"PersonaName" "Lin"}}`);
      await expect(call(IPC.localQuickSync, entries[1].token)).rejects.toThrow('重新选择');
      fs.unlinkSync(file);
      const fallback = await call(IPC.localAccounts);
      expect(fallback.map((u: {personaName: string}) => u.personaName)).toEqual(['本机账号','本机账号']);
      expect(JSON.stringify(fallback)).not.toMatch(/7656\d{13}/);
    } finally { reads.mockRestore(); }
  } finally { fs.rmSync(root, { force:true, recursive:true }); }
});

it('returns current picker metadata, single-game details and cloud changes without rebuilding the library', async () => {
  db.upsertTagDictionary([{tagid: 11, name: '探索'}], []);
  db.applyStoreItems(profileId, [{appid:100, name:'游戏', type:'game', tagids:[11], visible:1}], 123);
  db.setPlaytimeTrusted(profileId, true);
  db.setManualAlias(profileId, 100, '自定译名');
  const insert = db.raw().prepare('INSERT INTO draw_history(profile_id,appid,drawn_at,filters_json) VALUES(?,?,?,?)');
  insert.run(profileId, 100, 123, '{"weight":4}');
  insert.run(profileId, 777, 456, 'damaged');
  insert.run(profileId, 100, 456, '{}');
  const full = vi.spyOn(db, 'getLibrary');
  const meta = await call(IPC.pickerMeta);
  expect(meta).toMatchObject({activeProfileId:profileId, playtimeTrusted:true, tags:[{tagid:11,count:1}],
    history:[{appid:100,name:'自定译名'}, {appid:777,name:'App 777',weight:1}, {appid:100,name:'自定译名',weight:4}]});
  expect(db.getDrawHistory(profileId,1)).toEqual([meta.history[0]]);
  await call(IPC.setCloudCheck,profileId,100,'no');
  expect((await call(IPC.gameDetail,100)).game.cloudCheck.value).toBe('no');
  const other = db.importSnapshot(snapshot(OTHER,200), {source:'test', playtimeTrusted:false}).profileId;
  expect(await call(IPC.pickerMeta)).toMatchObject({activeProfileId:other, playtimeTrusted:false, tags:[]});
  expect(await call(IPC.gameDetail,100)).toBeNull();
  expect(full).not.toHaveBeenCalled();
});

it('routes only valid exploration and cloud operations for the active game and profile', async () => {
  expect(await call(IPC.exploration,profileId)).toEqual([]);
  await call(IPC.setCloudCheck,profileId,100,'no');
  expect(db.getLibrary(profileId).games.find(g => g.appid === 100)?.cloudCheck?.value).toBe('no');
  db.raw().prepare("UPDATE games SET store_type='dlc' WHERE appid=101").run();
  for (const [id,value] of [[480,'no'],[101,'no'],[102,'yes'],[100,1],['100','yes']])
    await expect(call(IPC.setCloudCheck,profileId,id,value)).rejects.toThrow();
  db.applyStoreItems(profileId,[{appid:100,type:'game',name:'fixture',tagids:[],visible:1,metadata:{features:['云存档']}}],10);
  await expect(call(IPC.setCloudCheck,profileId,100,'no')).rejects.toThrow('商店');
  db.importSnapshot(snapshot(OTHER,100), {source:'test'});
  await expect(call(IPC.setCloudCheck,profileId,100,'yes')).rejects.toThrow('切换');
  await expect(call(IPC.exploration,profileId)).rejects.toThrow('切换');
});

it('存档确认随主框架重载而失效，不接受旧窗口的目录选择',async()=>{
  const event = mainEvent();
  // The platform gate remains in place. Use a list to exercise the same frame check on Linux.
  const run = (op:string)=>mock.handlers.get(IPC.saves)!(event,profileId,{op,appid:100});
  mock.dialog.showOpenDialog.mockResolvedValue({canceled:true,filePaths:[]});
  const task = run(process.platform==='linux' ? 'list' : 'pick');
  event.sender.emit('did-navigate');
  await expect(task).rejects.toThrow(/切换/);
  expect(await run('list')).toEqual({rows:[]});
});

it('keeps save grants on the trusted main frame', async () => {
  const {sender,senderFrame:mainFrame} = mainEvent();
  const run = (frame: unknown) => mock.handlers.get(IPC.saves)!({sender,senderFrame:frame},profileId,{op:'list'});
  await expect(run({})).rejects.toThrow('主窗口');
  await expect(run(mainFrame)).resolves.toEqual({rows:[]});
  if (process.platform==='linux') {
    for (const op of ['pick','locate','scan','backup','preview','restore']) {
      const invoke = mock.handlers.get(IPC.saves)!;
      await expect(invoke({sender,senderFrame:mainFrame},profileId,{op,appid:100})).rejects.toThrow('Linux');
    }
    expect(mock.dialog.showOpenDialog).not.toHaveBeenCalled();
    expect(mock.dialog.showMessageBox).not.toHaveBeenCalled();
  }
});

it('本机助手只接受活动档案的主框架，授权和复制需各自确认，状态不带凭据',async()=>{
  const event = mainEvent();
  const invoke = mock.handlers.get(IPC.assistant)!;
  const run = (cmd:unknown)=>invoke(event,profileId,cmd);
  const grant = {op:'grant',label:'本机测试',target:'library',rights:[]};
  const blank = {clients:[],log:[]};
  expect(await run({op:'status'})).toEqual(blank);
  await expect(invoke({...event,senderFrame:{}},profileId,grant)).rejects.toThrow(/主窗口/);
  await expect(invoke({...event,sender:{}},profileId,grant)).rejects.toThrow(/主窗口/);
  await expect(invoke(event,profileId+1,grant)).rejects.toThrow(/档案/);
  for (const cmd of [null,[],{op:'unknown'},{...grant,personal:1},{...grant,label:'\u202e欺骗'},
    {...grant,label:' '},{...grant,label:'x'.repeat(29)}])
    await expect(run(cmd)).rejects.toThrow(/无效/);
  expect(mock.dialog.showMessageBox).not.toHaveBeenCalled();
  mock.dialog.showMessageBox.mockResolvedValueOnce({response:0}).mockResolvedValue({response:1});
  expect(await run(grant)).toEqual(blank);
  const changes = ()=>db.raw().prepare('SELECT total_changes()').pluck().get();
  const original = changes();
  const data = await run(grant);
  expect(data.clients).toEqual([{id:expect.any(String),label:'本机测试',target:'library',rights:[],
    connected:false,created:expect.any(Number),games:2}]);
  expect(mock.dialog.showMessageBox.mock.calls[0][1]).toMatchObject({
    defaultId:0,cancelId:0,detail:expect.stringMatching(/外部 AI.*云端/),
  });
  const id = data.clients[0].id;
  const copy = {op:'copy',id};
  await expect(run(grant)).rejects.toThrow(/不同/);
  mock.dialog.showMessageBox.mockResolvedValueOnce({response:0});
  await run(copy);
  expect(mock.copy).not.toHaveBeenCalled();
  const result = await run(copy);
  expect(mock.copy).toHaveBeenCalledTimes(1);
  expect(JSON.stringify(result)).not.toMatch(/STEAM_PICKER_|query\.sock|mcp-stdio|[a-f0-9]{64}|7656119/);
  const settings = JSON.parse(mock.copy.mock.calls[0][0]).mcpServers['steam-picker'];
  expect(settings.command===process.execPath && settings.env.STEAM_PICKER_GRANT.length===64).toBe(true);
  expect(settings.args[0].endsWith('mcp-stdio.cjs')).toBe(true);
  mock.copy.mockImplementationOnce(()=>{throw Error('private fixture');});
  await expect(run(copy)).rejects.toThrow(/^复制失败，请检查系统剪贴板$/);
  expect(await run({op:'revoke',id})).toEqual({...blank,message:expect.stringContaining('旧配置已失效')});
  await expect(run(copy)).rejects.toThrow(/已失效/);
  for (let i=0;i<4;i++) await run({...grant,label:'测试'+i});
  await expect(run(grant)).rejects.toThrow(/最多/);
  expect(await run({op:'disable'})).toEqual({...blank,message:expect.stringContaining('均已失效')});
  await run({...grant,target:'library',rights:['activity','groups','draw','installation']});
  await run({op:'disable'});
  expect(changes()).toBe(original);
});

it('新主窗口不能继承旧助手授权，旧窗口迟到的关闭事件也不影响新授权',async()=>{
  const first = mainEvent();
  const run = (event:ReturnType<typeof mainEvent>,op:string)=>
    mock.handlers.get(IPC.assistant)!(event,profileId,{op,target:'library',rights:[],label:'测试'});
  mock.dialog.showMessageBox.mockResolvedValue({response:1});
  await run(first,'grant');
  const second = mainEvent();
  expect(await run(second,'status')).toEqual({clients:[],log:[]});
  const current = await run(second,'grant');
  first.sender.emit('destroyed');
  expect((await run(second,'status')).clients).toEqual(current.clients);
  db.importSnapshot(snapshot(ME,100,101),{source:'test'});
  expect(ctx.emit).toHaveBeenCalledWith(EVENTS.profileReset,null);
  expect(await run(second,'status')).toEqual({clients:[],log:[]});
});

it('助手授权期间换档再切回、撤销或重载，不能迟到授权或复制旧配置',async()=>{
  const event = mainEvent();
  const run = (cmd:unknown)=>mock.handlers.get(IPC.assistant)!(event,profileId,cmd);
  const grant = {op:'grant',target:'library',rights:['activity','groups','draw','installation'],label:'测试'};
  const empty = {clients:[],log:[]};
  const approve = deferred<{response:number}>();
  mock.dialog.showMessageBox.mockReturnValueOnce(approve.promise).mockResolvedValue({response:1});
  const pending = run(grant);
  await expect(run(grant)).rejects.toThrow(/正在处理/);
  db.importSnapshot(snapshot(OTHER,999),{source:'test'});
  db.setActiveProfile(profileId);
  approve.resolve({response:1});
  await expect(pending).rejects.toThrow(/档案/);
  expect(await run({op:'status'})).toEqual(empty);
  for (const cancel of ['revoke','disable','reload','import','gone','destroy']) {
    const state = await run(grant);
    const id = state.clients[0].id;
    const dialog = deferred<{response:number}>();
    mock.dialog.showMessageBox.mockReturnValueOnce(dialog.promise);
    const copy = run({op:'copy',id});
    if (cancel==='reload') event.sender.emit('did-navigate');
    else if (cancel==='gone') event.sender.emit('render-process-gone');
    else if (cancel==='destroy') event.sender.emit('destroyed');
    else if (cancel==='import') db.importSnapshot(snapshot(ME,100,101,102),{source:'test'});
    else await run({op:cancel,id});
    dialog.resolve({response:1});
    await expect(copy).rejects.toThrow(/档案/);
    expect(await run({op:'status'})).toEqual(empty);
    expect(mock.copy).not.toHaveBeenCalled();
  }
});

it('AI 授权明确校验单款范围和权限，拒绝旧授权、越界、缺扫描和全库限定功能',async()=>{
  const event = mainEvent();
  const run = (cmd:unknown)=>mock.handlers.get(IPC.assistant)!(event,profileId,cmd);
  const single = {op:'grant',label:'单款',target:100,rights:['activity']};
  const bulk = vi.spyOn(db,'getLibrary');
  const limited = vi.spyOn(db,'getGamesById');
  for (const cmd of [{op:'grant',label:'旧版',personal:true},{...single,target:undefined},
    ...[-1,0,480,'100',1.2,2**32,999].map(target=>({...single,target})),
    ...[null,['groups'],['draw'],['install'],['activity','activity'],['launch'],['shell'],['launch',null]]
      .map(rights=>({...single,rights}))]) await expect(run(cmd)).rejects.toThrow();
  expect(mock.dialog.showMessageBox).not.toHaveBeenCalled();
  mock.dialog.showMessageBox.mockResolvedValue({response:1});
  try {
    const state = await run(single);
    expect(state.clients).toMatchObject([{label:'单款',games:1,target:100,rights:['activity']}]);
    const dialog = mock.dialog.showMessageBox.mock.calls[0][1];
    expect(bulk).not.toHaveBeenCalled();
    expect(limited).toHaveBeenLastCalledWith(profileId,[100]);
    expect(dialog.detail).toContain('AppID 100');
    expect(dialog.detail).toContain('游玩与归属');
    expect(dialog.detail).not.toMatch(/安装与磁盘|请求启动|试抽|7656119/);
  } finally { await run({op:'disable'}); }
});

it('备份确认期间重建同一档案，旧确认失效，等待旧窗口关闭才释放游戏操作锁', async()=>{
  const root = fs.mkdtempSync(path.join(fs.realpathSync.native(os.tmpdir()),'sp-save-lock-'));
  try {
    const dir = path.join(root,'fixture-game');
    const userData = path.join(root,'fixture-data');
    fs.mkdirSync(dir);
    fs.mkdirSync(userData);
    const file = path.join(dir,'one.sav');
    fs.writeFileSync(file,'original');
    const tools = new ToolSession(ctx);
    const opened = deferred<void>();
    const answer = deferred<boolean>();
    const create = () => new SaveController({
      db,userData,deviceId:'test',broad:[root],protected:[],steamRoot:()=>null,
      choose:async()=>dir, state:()=> 'stopped',reveal:vi.fn(),
      confirm:()=>{ opened.resolve(); return answer.promise; },
    });
    let saves = create();
    tools.onReset(()=>{ saves = create(); });
    const run = (cmd:unknown)=>tools.withGameLock(()=>saves.run(profileId,cmd));
    await run({op:'pick',appid:100});
    const {ticket} = await run({op:'scan',scope:'all'});
    const pending = run({op:'backup',ticket});
    await opened.promise;
    expect(tools.gameBusy).toBe(true);
    expect(db.importSnapshot(snapshot(ME,100,101),{source:'test'}).profileId).toBe(profileId);
    await expect(run({op:'list'})).rejects.toThrow(/存档或启动/);
    answer.resolve(true);
    await expect(pending).rejects.toThrow(/切换/);
    expect(tools.gameBusy).toBe(false);
    expect((await run({op:'list'})).rows).toEqual([]);
    expect(fs.readFileSync(file,'utf8')).toBe('original');
    expect(fs.readdirSync(userData,{recursive:true,encoding:'utf8'}).filter(f=>f.endsWith('.zip'))).toEqual([]);
  } finally { fs.rmSync(root,{recursive:true,force:true}); }
});

it.each(['accepted','cancel','client','revoke','uninstall','rescan','profile','timeout','timeout-error','dialog-error','error'] as const)(
  'AI 启动仅允许当前授权、当前档案、完整安装的一款游戏，一次确认一次交给 Steam · %s',async scenario=>{
    const dir = fs.mkdtempSync(path.join(os.tmpdir(),'picker-launch-'));
    const ac = new AbortController();
    try {
      fs.mkdirSync(path.join(dir,'steamapps'));
      const manifest = path.join(dir,'steamapps','appmanifest_100.acf');
      fs.writeFileSync(manifest,'"AppState" { "appid" "100" "StateFlags" "4" "SizeOnDisk" "12345" }');
      db.storeInstallScan(scanInstalledGames({steamRootOverride:dir}));
      const event = mainEvent();
      const tools = new ToolSession(ctx);
      const gate = new LaunchGate(db,tools);
      const win = ctx.getMainWindow()!;
      const action = gate.forClient({win,label:'桌面助手',profile:profileId,allowed:new Set([100])});
      const other = gate.forClient({win,label:'其他',profile:profileId,allowed:new Set([100])});
      let current = true;
      const send = (id=100)=>action(id,ac.signal,()=>current);
      for (const id of [0,101,480,100.5,2**32]) expect((await send(id)).status).toBe('denied');
      await tools.withGameLock(async()=>expect((await send()).status).toBe('denied'));
      expect(mock.dialog.showMessageBox).not.toHaveBeenCalled();
      const pending = deferred<{response:number}>();
      mock.dialog.showMessageBox.mockReturnValueOnce(pending.promise);
      const expiry = new AbortController();
      const timeout = vi.spyOn(AbortSignal,'timeout').mockReturnValueOnce(expiry.signal);
      const request = send();
      timeout.mockRestore();
      expect(mock.dialog.showMessageBox).toHaveBeenCalledTimes(1);
      const dialog = mock.dialog.showMessageBox.mock.calls[0][1];
      expect(dialog).toMatchObject({buttons:['取消','启动游戏'],defaultId:0,cancelId:0});
      expect(dialog.message).toContain('桌面助手');
      expect(dialog.detail).toMatch(/游戏原名.*\nAppID：100.*\n.*\n.*游玩时间/);
      expect(dialog.detail).not.toContain(dir);
      expect((await other(100,ac.signal,()=>true)).status).toBe('denied');
      await expect(tools.withGameLock(async()=>true)).rejects.toThrow(/启动/);
      if (scenario==='client') ac.abort();
      if (scenario==='revoke') current = false;
      if (scenario==='uninstall') fs.unlinkSync(manifest);
      if (scenario==='rescan') db.clearInstallState();
      if (scenario==='profile') db.importSnapshot(snapshot(OTHER,100),{source:'test'});
      if (scenario==='timeout' || scenario==='timeout-error') expiry.abort();
      if (scenario==='error') mock.open.mockRejectedValueOnce(Error('fixture'));
      if (scenario==='timeout-error' || scenario==='dialog-error') pending.reject(Error('fixture'));
      else pending.resolve({response:scenario==='cancel' ? 0 : 1});
      if (scenario==='error' || scenario==='dialog-error') await expect(request).rejects.toThrow('fixture');
      else {
        const result = await request;
        expect(result.status==='ok').toBe(scenario==='accepted');
        if (scenario==='timeout' || scenario==='timeout-error') {
          expect(result.status).toBe('cancelled');
          expect(result.message).toContain('请勿自动重试');
        }
        if (scenario==='accepted') expect(result.message).toContain('无法确认');
      }
      expect(mock.open).toHaveBeenCalledTimes(scenario==='accepted' || scenario==='error' ? 1 : 0);
      if (mock.open.mock.calls.length) expect(mock.open.mock.calls[0]).toEqual(['steam://rungameid/100']);
      expect(tools.gameBusy).toBe(false);
      if (scenario==='accepted') {
        mock.dialog.showMessageBox.mockResolvedValue({response:0});
        for (let i=0;i<2;i++) expect((await send()).status).toBe('cancelled');
        expect((await other(100,ac.signal,()=>true)).status).toBe('denied');
        expect(mock.dialog.showMessageBox).toHaveBeenCalledTimes(3);
        expect(mock.open).toHaveBeenCalledOnce();
      }
      event.sender.emit('destroyed');
    } finally {
      ac.abort();
      fs.rmSync(dir,{recursive:true,force:true});
    }
  });
