/** Electron 内嵌 Steam 登录窗口与同源家庭库同步。 */
import { BrowserWindow, app, session, shell, type Session } from 'electron';
import { validateAndNormalizeSnapshot, maskSteamId, SnapshotUpdateCancelled } from '../core/snapshot';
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
  networkIssue?: () => string;
  cleanupPending?: boolean;
  temporaryLogin?: boolean;
  setCleanupPending?: (pending: boolean) => void;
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
  private readonly partition:string;
  private status: SteamStatus = { state: 'idle', windowOpen: false, pendingAccount: null };
  private pendingReport: FamilySnapshot | null = null;
  private pendingAccount: PendingAccount | null = null;
  private currentSteamId: string | null = null;
  private pageScriptInjected = false;
  private checkingLogin = false;
  private pollTimer: NodeJS.Timeout | null = null;
  private statusMessage: string | undefined;
  private disposed = false;
  private sessionRevision = 0;
  private readonly backgroundWindows = new Set<BrowserWindow>();
  private cleanupTask: Promise<SteamStatus> | null = null;
  private get cleanupRequired() {
    return this.status.state === 'clearing' || this.status.state === 'clear_failed';
  }

  private cancelled(): SteamSyncResult {
    return { ok: false, code: 'cancelled', message: this.cleanupRequired
      ? '请先完成 Steam 登录数据清理，再重新同步。' : '登录状态已变化，本次同步已取消。' };
  }
  private lastDetectedCountry: string | null = null;

  constructor(private readonly deps: SteamSessionDeps) {
    this.partition = deps.temporaryLogin ? 'steam-login-volatile' : PARTITION;
    this.ses = session.fromPartition(this.partition);
    this.configureSession(this.ses);
    if (deps.cleanupPending) {
      this.status = {state:'clear_failed', windowOpen:false, message:'上次未完成登录数据清理，请重试。'};
    }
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
    if (this.cleanupRequired || this.disposed) return this.getStatus();
    const issue = this.deps.networkIssue?.();
    if (issue) throw Error(issue);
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
        partition: this.partition,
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
      if (this.disposed || this.win !== win) return;
      this.statusMessage = `无法打开 Steam 页面（${errorDescription || `错误 ${errorCode}`}）。请检查网络或代理后点击“重新加载登录窗口”。`;
      this.emitStatus({ state: 'error', windowOpen: true, message: this.statusMessage });
    });
    wc.on('render-process-gone', () => {
      if (this.disposed || this.win !== win) return;
      this.statusMessage = 'Steam 登录窗口进程异常退出，请关闭后重新打开登录窗口。';
      this.emitStatus({ state: 'error', windowOpen: true, message: this.statusMessage });
    });

    win.on('closed', () => {
      if (this.win !== win) return;
      this.win = null;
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
    const win = this.win;
    await win.webContents.executeJavaScript(this.deps.pageScript, true);
    if (this.win !== win || win.isDestroyed()) throw new Error('登录窗口已关闭');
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
    const revision = this.sessionRevision;
    try {
      await this.ensurePageScript();
      const detected = (await wc.executeJavaScript(
        'window.__steamPickerDetectPage ? window.__steamPickerDetectPage() : null',
        true,
      )) as { steamId?: string | null } | null;
      if (this.sessionRevision !== revision || this.win?.webContents !== wc) return;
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
    if (mode === 'custom') await this.ses.setProxy({mode:'fixed_servers', proxyRules:proxyUrl});
    else await this.ses.setProxy({mode});
  }

  /** 后台静默复用已保存的持久化会话拉取游戏库；未登录或会话过期时不主动打扰弹窗。 */
  async syncSilent(): Promise<SteamSyncResult> {
    if (this.cleanupRequired || this.disposed) return this.cancelled();
    const issue = this.deps.networkIssue?.();
    if (issue) return { ok:false, code:'cancelled', message:issue };
    const revision = this.sessionRevision;
    // 若登录窗口已经打开，直接复用现有窗口同步
    if (this.win && !this.win.isDestroyed()) {
      return this.syncEmbedded();
    }

    // 先检查持久化分区是否已有登录 Cookie，避免首次空会话白建窗口
    try {
      const cookies = await this.ses.cookies.get({ domain: 'steampowered.com' });
      if (revision !== this.sessionRevision) return this.cancelled();
      const hasAuth = cookies.some((c) => c.name === 'steamLoginSecure' && c.value && c.value !== 'deleted');
      if (!hasAuth) {
        return {
          ok: false,
          code: 'not_logged_in',
          message: '尚未保存内嵌 Steam 登录会话（可先点「打开 Steam 登录窗口」登录一次，之后就能后台自动同步）。',
        };
      }
    } catch {
      /* ignore cookie read failure, fall through */
    }

    if (revision !== this.sessionRevision) return this.cancelled();
    const hiddenWin = new BrowserWindow({
      width: 1024,
      height: 720,
      show: false,
      webPreferences: {
        partition: this.partition,
        sandbox: true,
        contextIsolation: true,
        nodeIntegration: false,
        nodeIntegrationInWorker: false,
        webSecurity: true,
        allowRunningInsecureContent: false,
        spellcheck: false,
      },
    });
    this.backgroundWindows.add(hiddenWin);
    this.configureSession(hiddenWin.webContents.session);

    try {
      this.emitStatus({
        state: 'syncing',
        windowOpen: false,
        message: '正在用保存的登录状态后台同步游戏库……',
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

      if (revision !== this.sessionRevision) return this.cancelled();
      if (!loaded || hiddenWin.isDestroyed()) {
        this.restoreStatusAfterSync();
        return {
          ok: false,
          code: 'network',
          message: '后台连接 Steam 商店超时，请检查网络或代理设置。',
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
      if (revision !== this.sessionRevision) return this.cancelled();
      const result = (await hiddenWin.webContents.executeJavaScript(
        'window.__steamPickerRunFamilySync()',
        true,
      )) as PageScriptResult | null;
      if (revision !== this.sessionRevision) return this.cancelled();

      if (!result || typeof result !== 'object') {
        this.restoreStatusAfterSync();
        return { ok: false, code: 'invalid', message: '后台同步未返回有效数据。' };
      }
      if (!result.ok) {
        const code = asSyncCode(result.code);
        this.restoreStatusAfterSync();
        return { ok: false, code, message: result.message || '后台同步失败' };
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
      return this.applySnapshotInternal(snapshot, false, result.countryCode);
    } catch (error) {
      if (revision !== this.sessionRevision) return this.cancelled();
      this.restoreStatusAfterSync();
      return {
        ok: false,
        code: 'unknown',
        message: `后台同步异常：${error instanceof Error ? error.message : String(error)}`,
      };
    } finally {
      this.backgroundWindows.delete(hiddenWin);
      if (!hiddenWin.isDestroyed()) hiddenWin.destroy();
    }
  }

  async syncEmbedded(): Promise<SteamSyncResult> {
    if (this.cleanupRequired || this.disposed) return this.cancelled();
    const issue = this.deps.networkIssue?.();
    if (issue) return { ok:false, code:'cancelled', message:issue };
    const revision = this.sessionRevision;
    const win = this.win;
    if (!win || win.isDestroyed()) {
      this.openLogin();
      return {
        ok: false,
        code: 'not_logged_in',
        message: '已打开 Steam 登录窗口：请先完成登录（含 Steam Guard / 验证码），再点击「从已打开窗口同步」。',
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
      message: '正在读取 Steam 家庭与共享游戏库……',
    });

    let result: PageScriptResult | null = null;
    try {
      await this.ensurePageScript();
      if (revision !== this.sessionRevision) return this.cancelled();
      result = (await wc.executeJavaScript('window.__steamPickerRunFamilySync()', true)) as PageScriptResult | null;
      if (revision !== this.sessionRevision) return this.cancelled();
    } catch (error) {
      if (revision !== this.sessionRevision) return this.cancelled();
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

    const validation = validateAndNormalizeSnapshot(result.report);
    if (!validation.ok) {
      this.restoreStatusAfterSync();
      return { ok: false, code: 'invalid', message: `游戏库数据校验失败：${validation.errors.join('；')}` };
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
    return this.applySnapshotInternal(snapshot, false, result.countryCode);
  }

  private applySnapshotInternal(snapshot: FamilySnapshot, switched: boolean, country?: string | null): SteamSyncResult {
    try {
      const applied = this.deps.applySnapshot(snapshot, 'embedded');
      if (country && /^[A-Z]{2}$/.test(country)) {
        this.lastDetectedCountry = country;
        try { this.deps.onCountryDetected?.(country); } catch { /* 游戏库已保存 */ }
      }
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
      if (error instanceof SnapshotUpdateCancelled) {
        this.discardPendingReport();
        this.restoreStatusAfterSync();
        return { ok: false, code: 'cancelled', message: error.message };
      }
      this.restoreStatusAfterSync();
      return {
        ok: false,
        code: 'save_failed',
        message: `保存游戏库文件失败：${error instanceof Error ? error.message : String(error)}`,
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

  logout(): Promise<SteamStatus> {
    if (!this.cleanupTask) {
      this.cleanupTask = this.clearLoginData().finally(() => { this.cleanupTask = null; });
    }
    return this.cleanupTask;
  }

  private closeLoginWindows(): void {
    this.sessionRevision++;
    this.stopPolling();
    const win = this.win;
    this.win = null;
    if (win && !win.isDestroyed()) win.destroy();
    for (const background of this.backgroundWindows) {
      if (!background.isDestroyed()) background.destroy();
    }
    this.backgroundWindows.clear();
  }

  private async clearLoginData(): Promise<SteamStatus> {
    this.closeLoginWindows();
    this.pendingReport = null;
    this.pendingAccount = null;
    this.currentSteamId = null;
    this.pageScriptInjected = false;
    this.statusMessage = undefined;
    this.lastDetectedCountry = null;
    this.emitStatus({state:'clearing', steamid:undefined, steamidMasked:undefined, message:'正在清除登录数据…'});
    // 上次中途退出或清理失败时，重启后也不能静默使用残留的登录状态。
    const failed: string[] = [];
    try { this.deps.setCleanupPending?.(true); } catch { failed.push('清理状态'); }
    const sessions = new Set([this.ses]);
    if (this.partition !== PARTITION) {
      // An explicit sign-out also removes a previous keyring-backed login.
      // Never open that partition for sync when secure storage is unavailable.
      try { sessions.add(session.fromPartition(PARTITION)); }
      catch { failed.push('旧登录数据'); }
    }
    for (const target of sessions) {
      try { await target.clearStorageData(); } catch { failed.push('Cookie 和本地存储'); }
      try { await target.clearCache(); } catch { failed.push('网页缓存'); }
    }
    if (!failed.length) {
      try { this.deps.setCleanupPending?.(false); } catch { failed.push('清理状态'); }
    }
    if (failed.length) {
      this.statusMessage = `未能清除${failed.join('、')}。已暂停使用内嵌登录，请重试。`;
      this.emitStatus({state:'clear_failed', message:this.statusMessage});
    } else {
      this.emitStatus({state:'idle', message:undefined});
    }
    return this.getStatus();
  }

  dispose(): void {
    this.disposed = true;
    this.closeLoginWindows();
  }
}
