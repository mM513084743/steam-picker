/** Electron 主进程入口。 */
import { app, BrowserWindow, dialog, Menu, net, protocol, session, shell } from 'electron';
import fs from 'node:fs';
import path from 'node:path';
import pageScript from 'virtual:page-script';
import { EVENTS } from '../shared/channels';
import type { FallbackScripts, FamilySnapshot, ScanInstallResult } from '../shared/types';
import type { AppContext } from './context';
import { CoverCache } from './coverCache';
import { AppDatabase, type ImportSnapshotResult } from './db';
import { buildBootstrap, registerIpc } from './ipc';
import { findSteamRoot, scanInstalledGames } from './installScanner';
import { SettingsService } from './settings';
import { SteamSession } from './steamSession';

// 主进程兜底：未捕获异常 / 未处理的 Promise 拒绝默认会让进程直接退出（窗口闪一下就关）。
// 这里改为记录完整堆栈并保持应用存活，避免“打开完自己就关了”却看不到任何原因。
process.on('unhandledRejection', (reason) => {
  console.error('[steam-picker] unhandledRejection:', reason instanceof Error ? (reason.stack ?? reason.message) : reason);
});
process.on('uncaughtException', (error) => {
  console.error('[steam-picker] uncaughtException:', error instanceof Error ? (error.stack ?? error.message) : error);
});

// 自定义封面缓存协议必须在 app ready 之前注册。
protocol.registerSchemesAsPrivileged([
  {
    scheme: 'steamcover',
    privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true, stream: true },
  },
]);

const userDataOverride = (process.env.STEAM_PICKER_USER_DATA ?? '').trim();
app.setName('steam-picker');
if (userDataOverride) {
  fs.mkdirSync(userDataOverride, { recursive: true });
  app.setPath('userData', userDataOverride);
}

const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
}

let mainWindow: BrowserWindow | null = null;
let imageCache: CoverCache | undefined;
let db: AppDatabase | null = null;
let steam: SteamSession | null = null;

function openExternalSafe(rawUrl: string): void {
  try {
    const url = new URL(rawUrl);
    if (url.protocol === 'https:' || url.protocol === 'http:') void shell.openExternal(url.toString());
  } catch {
    /* ignore */
  }
}

function emitToMain(channel: string, payload: unknown): void {
  if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send(channel, payload);
}

function createMainWindow(): BrowserWindow {
  const hiddenTest = !!userDataOverride && process.env.STEAM_PICKER_TEST_ART === '1' &&
    process.env.PICKER_HEADLESS === '1';
  const win = new BrowserWindow({
    width: 1280,
    height: 760,
    minWidth: 1080,
    minHeight: 680,
    show: false,
    backgroundColor: '#0a121b',
    title: 'Steam 游戏抽选器',
    icon: path.join(__dirname, '..', 'renderer', 'pickdeck.png'),
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, '..', 'preload', 'index.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      spellcheck: false,
      webSecurity: true,
      // A hidden native window can be throttled to ~3 fps on Windows even
      // with background throttling disabled. Keep test animation clocks live.
      ...(hiddenTest ? { offscreen: true, backgroundThrottling: false } : {}),
      devTools: !app.isPackaged || process.env.STEAM_PICKER_DEVTOOLS === '1',
    },
  });
  mainWindow = win;
  if (hiddenTest) win.webContents.setFrameRate(60);
  win.once('ready-to-show', () => {
    if (!hiddenTest && !win.isDestroyed()) win.show();
  });
  win.on('closed', () => {
    if (mainWindow === win) mainWindow = null;
  });
  win.webContents.setWindowOpenHandler(({ url }) => {
    openExternalSafe(url);
    return { action: 'deny' };
  });
  win.webContents.on('will-navigate', (event, url) => {
    // 单页应用，不允许主窗口离开本地页面
    if (!url.startsWith('file://')) {
      event.preventDefault();
      openExternalSafe(url);
    }
  });
  win.webContents.on('did-fail-load', (_event, errorCode, errorDescription, validatedUrl) => {
    console.error(`[steam-picker] 主窗口加载失败：${errorCode} ${errorDescription} ${validatedUrl}`);
  });
  win.webContents.on('render-process-gone', (_event, details) => {
    console.error(`[steam-picker] 渲染进程异常退出：${details.reason}（exitCode ${details.exitCode}）`);
  });
  void win.loadFile(path.join(__dirname, '..', 'renderer', 'index.html')).catch((error: unknown) => {
    console.error('[steam-picker] 加载 renderer/index.html 失败：', error instanceof Error ? (error.stack ?? error.message) : error);
  });
  return win;
}

function readFallbackScripts(): FallbackScripts {
  const dir = path.join(app.getAppPath(), 'resources');
  const read = (name: string): string => {
    try {
      return fs.readFileSync(path.join(dir, name), 'utf8').trim();
    } catch {
      return '';
    }
  };
  let generatedAt = new Date().toISOString();
  try {
    generatedAt = fs.statSync(path.join(dir, 'family-bookmarklet.txt')).mtime.toISOString();
  } catch {
    /* ignore */
  }
  return {
    bookmarklet: read('family-bookmarklet.txt'),
    userscript: read('family-userscript.user.js'),
    consoleScript: read('family-console.js'),
    generatedAt,
  };
}

if (gotLock) {
  app.on('second-instance', () => {
    if (mainWindow) {
      if (mainWindow.isMinimized()) mainWindow.restore();
      mainWindow.show();
      mainWindow.focus();
    }
  });

  app.whenReady().then(() => {
    app.setAppUserModelId('com.steampicker.app');
    Menu.setApplicationMenu(null);

    const userData = app.getPath('userData');
    const dataDir = path.join(userData, 'data');
    const coversDir = path.join(userData, 'covers');
    fs.mkdirSync(dataDir, { recursive: true });
    fs.mkdirSync(coversDir, { recursive: true });

    db = new AppDatabase(path.join(dataDir, 'steam-picker.db'), ({ before, added, removed }, steamid) =>
      dialog.showMessageBoxSync({
        type: 'warning',
        title: '确认更新游戏库',
        message: '将从本地档案移除 ' + removed + ' 款游戏',
        detail: '账号尾号 ' + steamid.slice(-4) + '，原有 ' + before + ' 款，新增 ' + added +
          ' 款。若快照不完整，请取消并重新获取。继续前会自动备份，不影响 Steam 账号中的游戏。',
        buttons: ['取消', '备份并继续'],
        defaultId: 0,
        cancelId: 0,
      }) === 1
    );
    const database = db;
    const settings = new SettingsService(database);
    const initialGlobalFetch = globalThis.fetch;
    const fetchLike = (input: string, init?: RequestInit) => {
      // 若测试中覆写了 globalThis.fetch（如 picker-smoke.mjs），优先走测试桩；
      // 正式桌面环境使用 Electron net.fetch 自动继承系统代理与自定义代理。
      if (globalThis.fetch !== initialGlobalFetch || settings.getProxyMode() === 'direct') {
        return fetch(input, init);
      }
      return net.fetch(input, init as Parameters<typeof net.fetch>[1]);
    };
    // The synthetic desktop suite must not discover a real installation on startup.
    const fixtureRoot = userDataOverride && process.env.STEAM_PICKER_TEST_ART === '1'
      ? path.join(userDataOverride, 'test-steam') : null;
    const locateSteam = () => fixtureRoot ?? findSteamRoot(settings.getSteamRootOverride()).root;
    const coverCache = new CoverCache(coversDir, fetchLike, database, undefined, locateSteam);
    imageCache = coverCache;

    // 默认会话：拒绝摄像头/麦克风/通知等一切权限请求（本应用不需要）。
    const defaultSession = session.defaultSession;
    defaultSession.setPermissionRequestHandler((_wc, _permission, callback) => callback(false));
    defaultSession.setPermissionCheckHandler(() => false);

    protocol.handle('steamcover', (request) => coverCache.handle(request));

    const steamSession = new SteamSession({
      cleanupPending: database.getMeta('steamCleanupPending') === '1',
      setCleanupPending: pending => pending
        ? database.setMeta('steamCleanupPending', '1') : database.deleteMeta('steamCleanupPending'),
      pageScript,
      getActiveProfile: () => {
        const profile = database.getActiveProfile();
        return profile ? { id: profile.id, steamid: profile.steamid } : null;
      },
      applySnapshot: (snapshot: FamilySnapshot, source: string): ImportSnapshotResult =>
        database.importSnapshot(snapshot, { source }),
      onStatus: (status) => emitToMain(EVENTS.steamStatus, status),
      onCountryDetected: (country) => {
        try {
          settings.setStoreCountry(country);
        } catch {
          /* ignore */
        }
      },
      getParentWindow: () => mainWindow,
    });
    steam = steamSession;

    const applyNetworkProxy = async (mode: 'system' | 'direct' | 'custom', proxyUrl: string) => {
      try {
        if (mode === 'direct') {
          await defaultSession.setProxy({ mode: 'direct' });
        } else if (mode === 'custom' && proxyUrl.trim()) {
          await defaultSession.setProxy({ mode: 'fixed_servers', proxyRules: proxyUrl.trim() });
        } else {
          await defaultSession.setProxy({ mode: 'system' });
        }
      } catch {
        /* ignore */
      }
      await steamSession.applyProxy(mode, proxyUrl);
    };
    void applyNetworkProxy(settings.getProxyMode(), settings.getProxyUrl());

    const ctx: AppContext = {
      db: database,
      settings,
      locateSteam,
      fetchImpl: fetchLike,
      applyNetworkProxy,
      coverCache,
      steam: steamSession,
      tagSyncRunning: false,
      nameProbeAbort: null,
      getMainWindow: () => mainWindow,
      emit: emitToMain,
      scanAndStoreInstall: (): ScanInstallResult => {
        const scan = scanInstalledGames({ steamRootOverride: settings.getSteamRootOverride() || fixtureRoot });
        database.storeInstallScan(scan);
        const active = database.getActiveProfile();
        const install = database.getInstallSummary(active?.id ?? null) ?? scan.summary;
        return {
          install,
          library: active ? database.getLibrary(active.id) : null,
          bootstrap: buildBootstrap(ctx),
        };
      },
      applySnapshot: (snapshot, source) => database.importSnapshot(snapshot, { source }),
      getFallbackScripts: readFallbackScripts,
      appVersion: app.getVersion(),
      dbPath: path.join(dataDir, 'steam-picker.db'),
    };

    // 启动时自动扫描一次本机安装状态（失败不影响启动）。
    try {
      ctx.scanAndStoreInstall();
    } catch (error) {
      console.error('[steam-picker] 启动扫描 Steam 安装状态失败：', error instanceof Error ? error.message : error);
    }

    registerIpc(ctx);
    createMainWindow();

    app.on('activate', () => {
      if (BrowserWindow.getAllWindows().length === 0) createMainWindow();
    });
  });

  app.on('window-all-closed', () => {
    app.quit();
  });

  app.on('before-quit', () => {
    try {
      steam?.dispose();
    } catch {
      /* ignore */
    }
    try {
      imageCache?.close();
      db?.close();
    } catch {
      /* ignore */
    }
  });
}
