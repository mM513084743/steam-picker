/** Electron 内嵌 Steam 登录窗口与同源家庭库同步。 */
import { BrowserWindow, app, session, shell, type Session } from 'electron';
import { validateAndNormalizeSnapshot, maskSteamId } from '../core/snapshot';
import type {
  FamilySnapshot,
  PendingAccount,
  SnapshotDiff,
  SteamStatus,
  SteamSyncResult,
} from '../shared/types';

export interface ApplySnapshotResult {
  profileId: number;
  created: boolean;
  switchedProfile?: boolean;
  diff: SnapshotDiff;
}

export interface SteamSessionDeps {
  /** 注入的页面脚本（src/page/familyPageApi.ts 的 IIFE bundle） */
  pageScript: string;
  getActiveProfile: () => { id: number; steamid: string } | null;
  applySnapshot: (snapshot: FamilySnapshot, source: string) => ApplySnapshotResult;
  onStatus: (status: SteamStatus) => void;
  onCountryDetected?: (country: string) => void;
  getParentWindow?: () => BrowserWindow | null;
  /** 测试/调试可覆盖起始页 */
  startUrl?: string;
}

const PARTITION = 'persist:steam-login';
const DEFAULT_START_URL = 'https://store.steampowered.com/';
const ALLOWED_HOSTS = new Set([
  'store.steampowered.com',
  'login.steampowered.com',
  'help.steampowered.com',
  'steamcommunity.com',
  'www.steamcommunity.com',
]);
const POLL_MS = 2500;

interface PageScriptResult {
  ok: boolean;
  code?: string;
  message?: string;
  report?: FamilySnapshot;
  countryCode?: string | null;
  pageSteamId?: string | null;
}

const SYNC_ERROR_CODES: NonNullable<SteamSyncResult['code']>[] = [
  'account_mismatch',
  'not_logged_in',
  'network',
  'session_expired',
  'no_family_group',
  'empty_library',
  'invalid',
  'login_failed',
  'unknown',
];

function asSyncCode(code: string | undefined): NonNullable<SteamSyncResult['code']> {
  return SYNC_ERROR_CODES.includes(code as NonNullable<SteamSyncResult['code']>)
    ? (code as NonNullable<SteamSyncResult['code']>)
    : 'unknown';
}

export class SteamSession {
  private win: BrowserWindow | null = null;
  private ses: Session;
  private status: SteamStatus = { state: 'idle', windowOpen: false, pendingAccount: null };
  private pendingReport: FamilySnapshot | null = null;
  private pendingAccount: PendingAccount | null = null;
  private currentSteamId: string | null = null;
  private pageScriptInjected = false;
  private checkingLogin = false;
  private pollTimer: NodeJS.Timeout | null = null;
  private statusMessage: string | undefined;
  private disposed = false;
  private lastDetectedCountry: string | null = null;

  constructor(private readonly deps: SteamSessionDeps) {
    this.ses = session.fromPartition(PARTITION);
    this.configureSession(this.ses);
  }

  private configureSession(ses: Session): void {
    // 使用标准 Chrome UA，去掉 Electron 标识，提升 Steam 登录页兼容性（不绕过任何风控）。
    try {
      const ua = app.userAgentFallback
        .replace(/\s+\S*Electron\/[\d.]+\s*/g, ' ')
        .replace(/\ssteam-picker\/[\d.]+\s*/g, ' ')
        .replace(/\s{2,}/g, ' ')
        .trim();
      if (ua) ses.setUserAgent(ua);
    } catch {
      /* ignore */
    }
    ses.setPermissionRequestHandler((_wc, _permission, callback) => callback(false));
    ses.setPermissionCheckHandler(() => false);
  }

  getStatus(): SteamStatus {
    return { ...this.status, pendingAccount: this.pendingAccount ? { ...this.pendingAccount } : null };
  }

  getPendingAccount(): PendingAccount | null {
    return this.pendingAccount ? { ...this.pendingAccount } : null;
  }

  /** 取走最近一次页面检测到的商店地区（仅消费一次）。 */
  consumeDetectedCountry(): string | null {
    const value = this.lastDetectedCountry;
    this.lastDetectedCountry = null;
    return value;
  }

  private emitStatus(next: Partial<SteamStatus>): void {
    const merged: SteamStatus = {
      ...this.status,
      ...next,
      pendingAccount: this.pendingAccount ? { ...this.pendingAccount } : null,
      windowOpen: !!this.win && !this.win.isDestroyed(),
    };
    if (!('message' in next)) merged.message = this.statusMessage;
    this.status = merged;
    try {
      this.deps.onStatus(this.getStatus());
    } catch {
      /* ignore */
    }
  }

  private allowedUrl(rawUrl: string): boolean {
    try {
      const url = new URL(rawUrl);
      return url.protocol === 'https:' && ALLOWED_HOSTS.has(url.hostname.toLowerCase());
    } catch {
      return false;
    }
  }

  private isStorePage(rawUrl: string): boolean {
    try {
      const url = new URL(rawUrl);
      if (url.protocol !== 'https:' || url.hostname.toLowerCase() !== 'store.steampowered.com') return false;
      const p = url.pathname.toLowerCase();
      if (p.startsWith('/login') || p.startsWith('/logout') || p.startsWith('/openid')) return false;
      return true;
    } catch {
      return false;
    }
  }

  private handleExternal(rawUrl: string): void {
    try {
      const url = new URL(rawUrl);
      if (url.protocol === 'https:' || url.protocol === 'http:') {
        void shell.openExternal(url.toString());
      }
    } catch {
      /* ignore */
    }
  }

  openLogin(): SteamStatus {
    if (this.win && !this.win.isDestroyed()) {
      this.win.show();
      this.win.focus();
      if (this.status.state === 'error') {
        void this.loadStartUrl();
      }
      return this.getStatus();
    }

    this.pageScriptInjected = false;
    this.currentSteamId = null;
    this.statusMessage = undefined;
    const parent = this.deps.getParentWindow?.() ?? undefined;
    const win = new BrowserWindow({
      width: 1180,
      height: 820,
      minWidth: 900,
      minHeight: 640,
      parent: parent && !parent.isDestroyed() ? parent : undefined,
      modal: false,
      show: false,
      title: 'Steam 登录与同步',
      backgroundColor: '#1b2838',
      autoHideMenuBar: true,
      webPreferences: {
        partition: PARTITION,
        sandbox: true,
        contextIsolation: true,
        nodeIntegration: false,
        nodeIntegrationInWorker: false,
        webSecurity: true,
        allowRunningInsecureContent: false,
        spellcheck: false,
        devTools: !app.isPackaged,
      },
    });
    this.win = win;
    this.configureSession(win.webContents.session);

    win.once('ready-to-show', () => {
      if (!win.isDestroyed()) win.show();
    });

    const wc = win.webContents;
    wc.setWindowOpenHandler(({ url }) => {
      // 登录窗口不允许弹窗；外部链接交给系统浏览器
      if (!this.allowedUrl(url)) this.handleExternal(url);
      return { action: 'deny' };
    });
    wc.on('will-attach-webview', (event) => event.preventDefault());
    wc.on('will-navigate', (event, url) => {
      if (!this.allowedUrl(url)) {
        event.preventDefault();
        this.handleExternal(url);
      }
    });
    wc.on('will-redirect', (event, url) => {
      if (!this.allowedUrl(url)) {
        event.preventDefault();
        this.handleExternal(url);
      }
    });
    wc.on('did-start-navigation', (_event, _url, isInPlace, isMainFrame) => {
      if (isMainFrame && !isInPlace) {
        this.pageScriptInjected = false;
        this.checkingLogin = false;
      }
    });
    wc.on('did-finish-load', () => {
      void this.checkLogin();
    });
    wc.on('did-navigate-in-page', () => {
      void this.checkLogin();
    });
    wc.on('did-fail-load', (_event, errorCode, errorDescription, validatedUrl, isMainFrame) => {
      if (!isMainFrame || errorCode === -3) return; // -3: 用户主动中止导航
      if (this.disposed) return;
      this.statusMessage = `无法打开 Steam 页面（${errorDescription || `错误 ${errorCode}`}）。请检查网络或代理后点击“重新加载登录窗口”。`;
      this.emitStatus({ state: 'error', windowOpen: true, message: this.statusMessage });
    });
    wc.on('render-process-gone', () => {
      if (this.disposed) return;
      this.statusMessage = 'Steam 登录窗口进程异常退出，请关闭后重新打开登录窗口。';
      this.emitStatus({ state: 'error', windowOpen: true, message: this.statusMessage });
    });

    win.on('closed', () => {
      if (this.win === win) {
        this.win = null;
      }
      this.stopPolling();
      if (this.disposed) return;
      if (this.status.state === 'logged_in' || this.status.state === 'syncing') {
        this.emitStatus({ state: 'logged_in', windowOpen: false });
      } else {
        this.emitStatus({ state: 'idle', windowOpen: false });
      }
    });

    this.emitStatus({ state: 'window_open', windowOpen: true, steamid: undefined, steamidMasked: undefined });
    void this.loadStartUrl();
    this.startPolling();
    return this.getStatus();
  }

  private async loadStartUrl(): Promise<void> {
    if (!this.win || this.win.isDestroyed()) return;
    try {
      await this.win.loadURL(this.deps.startUrl ?? DEFAULT_START_URL);
    } catch (error) {
      if (this.disposed || !this.win || this.win.isDestroyed()) return;
      // did-fail-load 通常已设置更具体的错误；这里兜底
      if (this.status.state !== 'error') {
        this.statusMessage = `无法打开 Steam 商店登录页：${error instanceof Error ? error.message : String(error)}`;
        this.emitStatus({ state: 'error', windowOpen: true, message: this.statusMessage });
      }
    }
  }

  private startPolling(): void {
    this.stopPolling();
    this.pollTimer = setInterval(() => {
      void this.checkLogin();
    }, POLL_MS);
  }

  private stopPolling(): void {
    if (this.pollTimer) {
      clearInterval(this.pollTimer);
      this.pollTimer = null;
    }
  }

  private async ensurePageScript(): Promise<void> {
    if (!this.win || this.win.isDestroyed()) throw new Error('登录窗口已关闭');
    if (this.pageScriptInjected) return;
    await this.win.webContents.executeJavaScript(this.deps.pageScript, true);
    this.pageScriptInjected = true;
  }

  private async checkLogin(): Promise<void> {
    if (this.disposed || this.checkingLogin || !this.win || this.win.isDestroyed()) return;
    if (this.status.state === 'syncing' || this.status.state === 'error') return;
    const wc = this.win.webContents;
    if (wc.isLoading()) return;
    const url = wc.getURL();
    if (!this.isStorePage(url)) return;
    this.checkingLogin = true;
    try {
      await this.ensurePageScript();
      const detected = (await wc.executeJavaScript(
        'window.__steamPickerDetectPage ? window.__steamPickerDetectPage() : null',
        true,
      )) as { steamId?: string | null } | null;
      const steamid = detected?.steamId ?? null;
      if (!steamid || !/^7656\d{13}$/.test(steamid)) return;
      if (this.currentSteamId !== steamid) {
        this.currentSteamId = steamid;
        // 登录窗口切换到另一个账号：丢弃上一个账号的待确认报告
        if (this.pendingAccount && this.pendingAccount.steamid !== steamid) {
          this.pendingAccount = null;
          this.pendingReport = null;
        }
      }
      if (this.status.state === 'logged_in' && this.status.steamid === steamid) return;
      this.statusMessage = undefined;
      this.emitStatus({
        state: 'logged_in',
        windowOpen: true,
        steamid,
        steamidMasked: maskSteamId(steamid),
        message: undefined,
      });
    } catch {
      // 页面还在跳转/加载时 executeJavaScript 可能失败，下次轮询重试
    } finally {
      this.checkingLogin = false;
    }
  }

  private restoreStatusAfterSync(message?: string): void {
    this.statusMessage = message;
    const windowOpen = !!this.win && !this.win.isDestroyed();
    if (this.currentSteamId) {
      this.emitStatus({
        state: windowOpen ? 'logged_in' : 'logged_in',
        windowOpen,
        steamid: this.currentSteamId,
        steamidMasked: maskSteamId(this.currentSteamId),
      });
    } else {
      this.emitStatus({ state: windowOpen ? 'window_open' : 'idle', windowOpen, message });
    }
  }

  async applyProxy(mode: 'system' | 'direct' | 'custom', proxyUrl: string): Promise<void> {
    try {
      if (mode === 'direct') {
        await this.ses.setProxy({ mode: 'direct' });
      } else if (mode === 'custom' && proxyUrl.trim()) {
        await this.ses.setProxy({ mode: 'fixed_servers', proxyRules: proxyUrl.trim() });
      } else {
        await this.ses.setProxy({ mode: 'system' });
      }
    } catch {
      /* ignore */
    }
  }

  /** 后台静默复用已保存的持久化会话拉取游戏库；未登录或会话过期时不主动打扰弹窗。 */
  async syncSilent(): Promise<SteamSyncResult> {
    // 若登录窗口已经打开，直接复用现有窗口同步
    if (this.win && !this.win.isDestroyed()) {
      return this.syncEmbedded();
    }

    // 先检查持久化分区是否已有登录 Cookie，避免首次空会话白建窗口
    try {
      const cookies = await this.ses.cookies.get({ domain: 'steampowered.com' });
      const hasAuth = cookies.some((c) => c.name === 'steamLoginSecure' && c.value && c.value !== 'deleted');
      if (!hasAuth) {
        return {
          ok: false,
          code: 'not_logged_in',
          message: '尚未保存内嵌 Steam 登录会话（可先点“打开 Steam 登录窗口”登录一次，后续即可后台静默同步）。',
        };
      }
    } catch {
      /* ignore cookie read failure, fall through */
    }

    const hiddenWin = new BrowserWindow({
      width: 1024,
      height: 720,
      show: false,
      webPreferences: {
        partition: PARTITION,
        sandbox: true,
        contextIsolation: true,
        nodeIntegration: false,
        nodeIntegrationInWorker: false,
        webSecurity: true,
        allowRunningInsecureContent: false,
        spellcheck: false,
      },
    });
    this.configureSession(hiddenWin.webContents.session);

    try {
      this.emitStatus({
        state: 'syncing',
        windowOpen: false,
        message: '正在后台静默复用已保存的 Steam 会话同步游戏库…',
      });

      const loaded = await new Promise<boolean>((resolve) => {
        const timer = setTimeout(() => resolve(false), 15000);
        hiddenWin.webContents.once('did-finish-load', () => {
          clearTimeout(timer);
          resolve(true);
        });
        hiddenWin.webContents.once('did-fail-load', (_e, code) => {
          if (code === -3) return;
          clearTimeout(timer);
          resolve(false);
        });
        void hiddenWin.loadURL(this.deps.startUrl ?? DEFAULT_START_URL).catch(() => {
          clearTimeout(timer);
          resolve(false);
        });
      });

      if (!loaded || hiddenWin.isDestroyed()) {
        this.restoreStatusAfterSync();
        return {
          ok: false,
          code: 'network',
          message: '后台静默连接 Steam 商店超时，请检查网络或代理设置。',
        };
      }

      if (!this.isStorePage(hiddenWin.webContents.getURL())) {
        this.restoreStatusAfterSync();
        return {
          ok: false,
          code: 'session_expired',
          message: '保存的 Steam 登录态已过期，请打开登录窗口重新登录。',
        };
      }

      await hiddenWin.webContents.executeJavaScript(this.deps.pageScript, true);
      const result = (await hiddenWin.webContents.executeJavaScript(
        'window.__steamPickerRunFamilySync()',
        true,
      )) as PageScriptResult | null;

      if (!result || typeof result !== 'object') {
        this.restoreStatusAfterSync();
        return { ok: false, code: 'invalid', message: '后台同步未返回有效数据。' };
      }
      if (!result.ok) {
        const code = asSyncCode(result.code);
        this.restoreStatusAfterSync();
        return { ok: false, code, message: result.message || '后台静默同步失败' };
      }

      if (result.countryCode && /^[A-Z]{2}$/.test(result.countryCode)) {
        this.lastDetectedCountry = result.countryCode;
        try {
          this.deps.onCountryDetected?.(result.countryCode);
        } catch {
          /* ignore */
        }
      }

      const validation = validateAndNormalizeSnapshot(result.report);
      if (!validation.ok) {
        this.restoreStatusAfterSync();
        return { ok: false, code: 'invalid', message: `数据校验失败：${validation.errors.join('；')}` };
      }
      const snapshot = validation.snapshot;
      const detectedSteamId = snapshot.steamid;
      this.currentSteamId = detectedSteamId;
      const active = this.deps.getActiveProfile();
      if (active && active.steamid !== detectedSteamId) {
        this.pendingReport = snapshot;
        this.pendingAccount = { steamid: detectedSteamId, steamidMasked: maskSteamId(detectedSteamId) };
        this.emitStatus({
          state: 'logged_in',
          windowOpen: false,
          steamid: detectedSteamId,
          steamidMasked: maskSteamId(detectedSteamId),
        });
        return {
          ok: false,
          code: 'account_mismatch',
          steamid: detectedSteamId,
          steamidMasked: maskSteamId(detectedSteamId),
          pendingAccount: this.getPendingAccount(),
          message: `后台登录会话属于 ${maskSteamId(detectedSteamId)}，与当前档案 ${maskSteamId(active.steamid)} 不同，请确认是否切换档案。`,
        };
      }
      return this.applySnapshotInternal(snapshot, false);
    } catch (error) {
      this.restoreStatusAfterSync();
      return {
        ok: false,
        code: 'unknown',
        message: `后台静默同步异常：${error instanceof Error ? error.message : String(error)}`,
      };
    } finally {
      if (!hiddenWin.isDestroyed()) hiddenWin.destroy();
    }
  }

  async syncEmbedded(): Promise<SteamSyncResult> {
    const win = this.win;
    if (!win || win.isDestroyed()) {
      this.openLogin();
      return {
        ok: false,
        code: 'not_logged_in',
        message: '已打开 Steam 登录窗口：请先完成登录（含 Steam Guard / 验证码），再点击“同步家庭库”。',
      };
    }
    const wc = win.webContents;
    if (!this.isStorePage(wc.getURL())) {
      return {
        ok: false,
        code: 'not_logged_in',
        message: '请先在登录窗口完成 Steam 登录；如果已经登录，请等待商店首页加载完成后再试。',
      };
    }
    const prevSteamId = this.currentSteamId ?? this.status.steamid ?? null;
    this.emitStatus({
      state: 'syncing',
      windowOpen: true,
      message: '正在通过商店同源网关读取家庭组与共享游戏库…',
    });

    let result: PageScriptResult | null = null;
    try {
      await this.ensurePageScript();
      result = (await wc.executeJavaScript('window.__steamPickerRunFamilySync()', true)) as PageScriptResult | null;
    } catch (error) {
      const message = `同步脚本执行失败：${error instanceof Error ? error.message : String(error)}`;
      this.restoreStatusAfterSync(undefined);
      return { ok: false, code: 'unknown', message };
    }

    if (!result || typeof result !== 'object') {
      this.restoreStatusAfterSync();
      return { ok: false, code: 'invalid', message: '页面脚本没有返回同步结果，请重试或重新登录。' };
    }
    if (!result.ok) {
      const code = asSyncCode(result.code);
      const message = result.message || '家庭库同步失败';
      if (code === 'session_expired' || code === 'not_logged_in') {
        this.pageScriptInjected = false;
        this.currentSteamId = null;
        this.statusMessage = message;
        this.emitStatus({ state: 'window_open', windowOpen: !win.isDestroyed(), steamid: undefined, steamidMasked: undefined });
      } else {
        this.restoreStatusAfterSync();
      }
      return { ok: false, code, message };
    }

    if (result.countryCode && /^[A-Z]{2}$/.test(result.countryCode)) {
      this.lastDetectedCountry = result.countryCode;
      try {
        this.deps.onCountryDetected?.(result.countryCode);
      } catch {
        /* ignore */
      }
    }

    const validation = validateAndNormalizeSnapshot(result.report);
    if (!validation.ok) {
      this.restoreStatusAfterSync();
      return { ok: false, code: 'invalid', message: `家庭库数据校验失败：${validation.errors.join('；')}` };
    }
    const snapshot = validation.snapshot;
    const detectedSteamId = snapshot.steamid;
    this.currentSteamId = detectedSteamId;
    const active = this.deps.getActiveProfile();
    if (active && active.steamid !== detectedSteamId) {
      this.pendingReport = snapshot;
      this.pendingAccount = { steamid: detectedSteamId, steamidMasked: maskSteamId(detectedSteamId) };
      this.statusMessage = undefined;
      this.emitStatus({
        state: 'logged_in',
        windowOpen: true,
        steamid: detectedSteamId,
        steamidMasked: maskSteamId(detectedSteamId),
        message: undefined,
      });
      return {
        ok: false,
        code: 'account_mismatch',
        steamid: detectedSteamId,
        steamidMasked: maskSteamId(detectedSteamId),
        pendingAccount: this.getPendingAccount(),
        message: `当前登录的是 ${maskSteamId(detectedSteamId)}，与当前档案 ${maskSteamId(active.steamid)} 不同。请确认是否切换到该账号；不会与当前档案合并。`,
      };
    }
    return this.applySnapshotInternal(snapshot, false);
  }

  private applySnapshotInternal(snapshot: FamilySnapshot, switched: boolean): SteamSyncResult {
    try {
      const applied = this.deps.applySnapshot(snapshot, 'embedded');
      this.pendingReport = null;
      this.pendingAccount = null;
      this.currentSteamId = snapshot.steamid;
      this.statusMessage = undefined;
      this.emitStatus({
        state: 'logged_in',
        windowOpen: !!this.win && !this.win.isDestroyed(),
        steamid: snapshot.steamid,
        steamidMasked: maskSteamId(snapshot.steamid),
        message: undefined,
      });
      return {
        ok: true,
        steamid: snapshot.steamid,
        steamidMasked: maskSteamId(snapshot.steamid),
        profileId: applied.profileId,
        created: applied.created,
        switchedProfile: switched,
        diff: applied.diff,
      };
    } catch (error) {
      this.restoreStatusAfterSync();
      return {
        ok: false,
        code: 'unknown',
        message: `保存家庭库快照失败：${error instanceof Error ? error.message : String(error)}`,
      };
    }
  }

  /** 用户确认“切换到检测到的账号并导入本次同步”。 */
  applyPendingReport(): SteamSyncResult {
    if (!this.pendingReport || !this.pendingAccount) {
      return { ok: false, code: 'invalid', message: '没有待确认的同步结果。' };
    }
    const snapshot = this.pendingReport;
    return this.applySnapshotInternal(snapshot, true);
  }

  discardPendingReport(): void {
    this.pendingReport = null;
    this.pendingAccount = null;
    if (this.win && !this.win.isDestroyed()) {
      this.emitStatus({ state: this.currentSteamId ? 'logged_in' : 'window_open', windowOpen: true });
    }
  }

  async logout(): Promise<SteamStatus> {
    this.stopPolling();
    if (this.win && !this.win.isDestroyed()) {
      this.win.destroy();
    }
    this.win = null;
    this.pendingReport = null;
    this.pendingAccount = null;
    this.currentSteamId = null;
    this.pageScriptInjected = false;
    this.statusMessage = undefined;
    this.lastDetectedCountry = null;
    try {
      await this.ses.clearStorageData();
      await this.ses.clearCache();
    } catch {
      /* ignore */
    }
    this.status = { state: 'idle', windowOpen: false, pendingAccount: null };
    try {
      this.deps.onStatus(this.getStatus());
    } catch {
      /* ignore */
    }
    return this.getStatus();
  }

  dispose(): void {
    this.disposed = true;
    this.stopPolling();
    if (this.win && !this.win.isDestroyed()) {
      this.win.destroy();
    }
    this.win = null;
  }
}
