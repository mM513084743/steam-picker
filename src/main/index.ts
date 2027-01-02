/** Electron 主进程入口。 */
import { app, BrowserWindow, dialog, Menu, net, protocol, session, shell } from 'electron';
import fs from 'node:fs';
import path from 'node:path';
import pageScript from 'virtual:page-script';
import { EVENTS } from '../shared/channels';
import type { FallbackScripts, FamilySnapshot, ScanInstallResult } from '../shared/types';
import type { AppContext } from './context';
import { DiagnosticJournal } from './diagnostics';
import { diagnosticIndex } from './diagnosticProfiles';
import { offerStartupReport, watchWindowStartup } from './diagnosticIpc';
import { exceptionCode } from './diagnosticCodes';
import { CoverCache } from './coverCache';
import { AppDatabase, type ImportSnapshotResult } from './db';
import { buildBootstrap, registerIpc } from './ipc';
import { findSteamRoot, scanInstalledGames } from './installScanner';
import { SettingsService } from './settings';
import { SteamSession } from './steamSession';

// 自定义封面缓存协议必须在 app ready 之前注册。
protocol.registerSchemesAsPrivileged([
  {
    scheme: 'steamcover',
    privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true, stream: true },
  },
]);

const userDataOverride = (process.env.STEAM_PICKER_USER_DATA ?? '').trim();
app.setName('steam-picker');
if (process.platform === 'linux') app.setDesktopName('steam-picker.desktop');
if (userDataOverride) {
  fs.mkdirSync(userDataOverride, { recursive: true });
  app.setPath('userData', userDataOverride);
}

const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
}

let mainWindow: BrowserWindow | null = null;
let quitting = false;
let imageCache: CoverCache | undefined;
let db: AppDatabase | null = null;
let steam: SteamSession | null = null;
const diagnostics = new DiagnosticJournal(app.getPath('userData'), app.getVersion(), diagnosticIndex(() => db));

// Full stacks can contain URLs, credentials, game titles and local paths.
process.on('unhandledRejection', () => {
  diagnostics.record('MAIN', 'REJECTION');
  console.error('[steam-picker] unhandledRejection');
});
process.on('uncaughtException', error => {
  diagnostics.record('MAIN', exceptionCode(error));
  console.error('[steam-picker] uncaughtException');
});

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
      additionalArguments: app.isPackaged ? [] : ['--picker-development-prices'],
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
  const handleFailure = watchWindowStartup(win, diagnostics, () => quitting);
  void win.loadFile(path.join(__dirname, '..', 'renderer', 'index.html')).catch(handleFailure);
  return win;
}

function readFallbackScripts(): FallbackScripts {
  const dir = path.join(__dirname, '..', 'page');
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

  app.whenReady().then(async () => {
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
    diagnostics.cleanup();
    const settings = new SettingsService(database);
    const initialGlobalFetch = globalThis.fetch;
    const fetchLike = async (input: string, init?: RequestInit) => {
      if (settings.networkIssue) throw Error(settings.networkIssue);
      // 若测试中覆写了 globalThis.fetch（如 picker-smoke.mjs），优先走测试桩；
      // 正式桌面环境使用 Electron net.fetch 自动继承系统代理与自定义代理。
      if ((userDataOverride && globalThis.fetch !== initialGlobalFetch) || settings.getProxyMode() === 'direct') {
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
      temporaryLogin:settings.temporaryLogin,
      networkIssue: () => settings.networkIssue,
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
      if (mode === 'custom') await defaultSession.setProxy({ mode: 'fixed_servers', proxyRules: proxyUrl });
      else await defaultSession.setProxy({ mode });
      await steamSession.applyProxy(mode, proxyUrl);
    };
    try { await settings.configureProxy(applyNetworkProxy, undefined, undefined, true); }
    catch {
      diagnostics.record('NETWORK');
      console.warn('[steam-picker] 代理未生效，已暂停联网请求。');
    }

    const ctx: AppContext = {
      db: database,
      diagnostics,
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
      diagnostics.record('LOCAL', exceptionCode(error));
    }

    registerIpc(ctx);
    createMainWindow();

    app.on('activate', () => {
      if (BrowserWindow.getAllWindows().length === 0) createMainWindow();
    });
  }).catch(async (error: unknown) => {
    try {
      if (app.isReady()) await offerStartupReport(diagnostics, error);
      else diagnostics.record('START', exceptionCode(error));
    } catch { /* Even the native dialog may be unavailable. Do not leak the original error. */ }
    finally { app.quit(); }
  });

  app.on('window-all-closed', () => {
    app.quit();
  });

  app.on('before-quit', () => {
    quitting = true;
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
