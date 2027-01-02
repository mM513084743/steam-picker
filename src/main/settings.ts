import { normalizeProxy, removeUnsafeProxy } from './proxy';
/** 应用设置与可选 API Key 的加密保存（Electron safeStorage）。 */
import { canPersistSecrets } from './secureStore';
import { safeStorage } from 'electron';
import type { AppDatabase } from './db';
import type { AppSettings, ProxyMode } from '../shared/types';

const DEFAULT_COUNTRY = 'US';
const API_KEY_META = 'apiKeyEncrypted';
const API_PROFILE_META = 'apiKeyProfileId';

export class SettingsService {
  // Select a stable login partition once while creating the session. A
  // keyring becoming available later must not silently persist this login.
  readonly temporaryLogin = process.platform === 'linux' && !canPersistSecrets(safeStorage);
  private sessionApiKey: { value: string; profileId: number } | null = null;
  private authorization = new AbortController();
  get keyAuthorization(): AbortSignal { return this.authorization.signal; }
  private invalidateKey() {
    const previous = this.authorization;
    this.authorization = new AbortController();
    previous.abort();
  }

  private proxyChanging = false;
  private proxyIssue = '';

  constructor(private readonly db: AppDatabase) {
    removeUnsafeProxy(db.raw());
  }

  get networkIssue(): string {
    return this.proxyChanging ? '正在切换网络设置，请稍后重试。' : this.proxyIssue;
  }

  getStoreCountry(): string {
    const value = (this.db.getMeta('storeCountry') ?? '').trim().toUpperCase();
    return /^[A-Z]{2}$/.test(value) ? value : DEFAULT_COUNTRY;
  }

  setStoreCountry(country: string): string {
    const value = country.trim().toUpperCase();
    if (!/^[A-Z]{2}$/.test(value)) throw new Error('商店地区应为两位国家/地区代码（如 HK、US、CN）');
    this.db.setMeta('storeCountry', value);
    return value;
  }

  getSteamRootOverride(): string {
    return this.db.getMeta('steamRootOverride') ?? '';
  }

  setSteamRootOverride(dir: string): string {
    const value = dir.trim();
    if (value.length > 500) throw new Error('Steam 目录路径过长');
    if (value) this.db.setMeta('steamRootOverride', value);
    else this.db.deleteMeta('steamRootOverride');
    return value;
  }

  getProxyMode(): ProxyMode {
    const raw = (this.db.getMeta('proxyMode') ?? 'system').trim();
    return raw === 'direct' || raw === 'custom' ? raw : 'system';
  }

  getProxyUrl(): string {
    return normalizeProxy(this.db.getMeta('proxyUrl') ?? '');
  }

  async configureProxy(
    apply: (mode: ProxyMode, url: string) => Promise<void>,
    mode = this.getProxyMode(), raw = this.getProxyUrl(), startup = false,
  ): Promise<void> {
    if (this.proxyChanging) throw Error(this.networkIssue);
    const previous = this.getProxyMode();
    const oldUrl = this.getProxyUrl();
    const url = normalizeProxy(raw);
    if (mode === 'custom' && !url) {
      const msg = '自定义代理地址缺失或不安全。请在网络设置中重新填写，联网请求已暂停。';
      if (startup) this.proxyIssue = msg;
      throw Error(msg);
    }
    this.proxyChanging = true;
    try {
      await apply(mode, url);
      if (!startup) this.db.raw().transaction(() => {
        this.db.setMeta('proxyMode', mode);
        if (url) this.db.setMeta('proxyUrl', url);
        else this.db.deleteMeta('proxyUrl');
      })();
      this.proxyIssue = '';
    } catch {
      let restored = false;
      if (!startup && (previous !== 'custom' || oldUrl)) {
        try { await apply(previous, oldUrl); restored = true; } catch { /* 禁止静默直连 */ }
      }
      this.proxyIssue = restored ? '' : '网络设置未能生效，已暂停联网请求。请重新设置代理。';
      throw Error(this.proxyIssue || '代理设置未能生效，已恢复原来的网络设置。');
    } finally {
      this.proxyChanging = false;
    }
  }

  getSyncHiddenGames(): boolean {
    return (this.db.getMeta('syncHiddenGames') ?? '1') !== '0';
  }

  setSyncHiddenGames(enabled: boolean): boolean {
    this.db.setMeta('syncHiddenGames', enabled ? '1' : '0');
    return enabled;
  }

  get hasStoredApiKey(): boolean { return !!this.db.getMeta(API_KEY_META); }

  private savedProfileId(): number | null {
    const value = Number(this.db.getMeta(API_PROFILE_META));
    return Number.isSafeInteger(value) && value > 0 ? value : null;
  }

  private keyState(profileId: number | undefined): AppSettings['apiKeyState'] {
    if (profileId && this.sessionApiKey?.profileId === profileId) return 'session';
    if (this.hasStoredApiKey) {
      const id = this.savedProfileId();
      if (id === null) return 'legacy';
      if (id === profileId) return this.decryptStored() ? 'stored' : 'unavailable';
      return 'other';
    }
    return this.sessionApiKey ? 'other' : 'none';
  }

  private encrypt(apiKey: string): string {
    if (!canPersistSecrets(safeStorage)) {
      throw new Error('当前系统无法使用安全加密存储，请取消勾选「记住 API Key」，仅本次使用。');
    }
    return safeStorage.encryptString(apiKey).toString('base64');
  }

  private decryptStored(): string | null {
    const enc = this.db.getMeta(API_KEY_META);
    if (!enc) return null;
    try {
      if (!canPersistSecrets(safeStorage)) return null;
      const value = safeStorage.decryptString(Buffer.from(enc, 'base64'));
      return /^[0-9a-f]{32}$/i.test(value) ? value : null;
    } catch {
      return null;
    }
  }

  /** 保存 API Key（仅当 remember=true）。调用前应先校验格式。 */
  storeApiKey(apiKey: string, profileId: number): void {
    const encrypted = this.encrypt(apiKey);
    this.db.raw().transaction(() => {
      this.db.setMeta(API_KEY_META, encrypted);
      this.db.setMeta(API_PROFILE_META, String(profileId));
    })();
    this.sessionApiKey = null;
    this.invalidateKey();
  }

  useApiKeyThisSession(apiKey: string, profileId: number): void {
    this.sessionApiKey = { value: apiKey, profileId };
    this.invalidateKey();
  }

  clearApiKey(onlyProfile?: number): void {
    this.invalidateKey();
    if (onlyProfile === undefined || this.sessionApiKey?.profileId === onlyProfile) this.sessionApiKey = null;
    if (onlyProfile !== undefined && this.savedProfileId() !== onlyProfile) return;
    this.db.raw().transaction(() => {
      this.db.deleteMeta(API_KEY_META);
      this.db.deleteMeta(API_PROFILE_META);
    })();
  }

  /** 只允许同一活动档案复用，旧版无归属的记录需重新输入授权。 */
  resolveApiKey(steamid: string): string | null {
    const active = this.db.getActiveProfile();
    if (!active || active.steamid !== steamid) return null;
    if (this.sessionApiKey?.profileId === active.id) return this.sessionApiKey.value;
    return this.savedProfileId() === active.id ? this.decryptStored() : null;
  }

  getSettings(): AppSettings {
    const apiKeyState = this.keyState(this.db.getActiveProfile()?.id);
    return {
      storeCountry: this.getStoreCountry(),
      steamRootOverride: this.getSteamRootOverride(),
      apiKeyState,
      canRememberKey:canPersistSecrets(safeStorage),
      temporaryLogin:this.temporaryLogin,
      hasApiKey: apiKeyState === 'session' || apiKeyState === 'stored',
      hasStoredApiKey: this.hasStoredApiKey,
      proxyMode: this.getProxyMode(),
      proxyError: this.proxyIssue || undefined,
      proxyUrl: this.getProxyUrl(),
      syncHiddenGames: this.getSyncHiddenGames(),
    };
  }
}
