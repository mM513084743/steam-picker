/** 用真实 IPC 注册、SQLite 和 SteamSession 验证跨层边界。只替换 Electron 与网络。 */
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { AppContext } from '../src/main/context';
import type { FetchLike } from '../src/core/familyGateway';
import { AppDatabase } from '../src/main/db';
import { registerIpc } from '../src/main/ipc';
import { SettingsService } from '../src/main/settings';
import { SteamSession } from '../src/main/steamSession';
import { IPC } from '../src/shared/channels';
import { makeApp, makeSnapshot, ME, OTHER } from './helpers';

const mock = vi.hoisted(() => ({
  handlers: new Map<string, (event: unknown, ...args: unknown[]) => Promise<any>>(),
  partition: {
    setPermissionRequestHandler: vi.fn(), setPermissionCheckHandler: vi.fn(),
    clearStorageData: vi.fn(), clearCache: vi.fn(), setProxy: vi.fn(),
    cookies: { get: vi.fn() },
  },
  script: vi.fn(),
}));
vi.mock('electron', () => ({
  app: { userAgentFallback: '' },
  ipcMain: { handle: (key: string, fn: any) => mock.handlers.set(key, fn) },
  session: { fromPartition: () => mock.partition },
  safeStorage: {
    isEncryptionAvailable: () => true,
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
  const promise = new Promise<T>(ok => { resolve = ok; });
  return { promise, resolve };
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
  expect(settings.getSettings()).toMatchObject({apiKeyState:remember?'stored':'session', hasApiKey:true});
  expect(JSON.stringify(await call(IPC.bootstrap))).not.toContain(apiKey);
  expect(settings.resolveApiKey(ME)).toBe(apiKey);
  const id = db.importSnapshot(snapshot(OTHER, 100), {source:'embedded'}).profileId;
  expect(settings.resolveApiKey(OTHER)).toBeNull();
  expect(settings.resolveApiKey(ME)).toBeNull();
  expect(settings.getSettings()).toMatchObject({apiKeyState:'other', hasApiKey:false});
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
  expect(settings.getSettings().apiKeyState).toBe('session');
  await call(IPC.clearApiKey);
  expect(settings.getSettings().apiKeyState).toBe('none');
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
  wait.resolve(Response.json({response:{games:[{appid:200, playtime_forever:10}]}}));
  expect(await task).toMatchObject({ok:false, cancelled:true});
  expect(fetchImpl).toHaveBeenCalledOnce();
  expect(db.getGameAppIds(profileId)).not.toContain(200);
  expect(settings.getSettings().apiKeyState).toBe('none');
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
