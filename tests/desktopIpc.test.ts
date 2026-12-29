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
  settings.useApiKeyThisSession(apiKey);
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
  settings.useApiKeyThisSession(apiKey);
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
