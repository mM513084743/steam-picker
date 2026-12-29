/** 应用设置与可选 API Key 的加密保存（Electron safeStorage）。 */
import { safeStorage } from 'electron';
import type { AppDatabase } from './db';
import type { AppSettings, ProxyMode } from '../shared/types';

const DEFAULT_COUNTRY = 'US';
const API_KEY_META = 'apiKeyEncrypted';
const API_PROFILE_META = 'apiKeyProfileId';

export class SettingsService {
  private sessionApiKey: { value: string; profileId: number } | null = null;
  private keyVersion = 0;
  get keyRevision(): number { return this.keyVersion; }

  constructor(private readonly db: AppDatabase) {}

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

  setProxyMode(mode: ProxyMode): ProxyMode {
    const valid: ProxyMode = mode === 'direct' || mode === 'custom' ? mode : 'system';
    this.db.setMeta('proxyMode', valid);
    return valid;
  }

  getProxyUrl(): string {
    return (this.db.getMeta('proxyUrl') ?? '').trim();
  }

  setProxyUrl(rawUrl: string): string {
    const value = rawUrl.trim();
    if (value.length > 260) throw new Error('代理地址过长');
    if (value && !/^(https?|socks5h?|socks4):\/\/[^\s/]+$/i.test(value)) {
      throw new Error('代理地址格式应如 http://127.0.0.1:7890 或 socks5://127.0.0.1:10808');
    }
    if (value) this.db.setMeta('proxyUrl', value);
    else this.db.deleteMeta('proxyUrl');
    return value;
  }

  getSyncHiddenGames(): boolean {
    return (this.db.getMeta('syncHiddenGames') ?? '1') !== '0';
  }

  setSyncHiddenGames(enabled: boolean): boolean {
    this.db.setMeta('syncHiddenGames', enabled ? '1' : '0');
    return enabled;
  }

  private savedProfileId(): number | null {
    const value = Number(this.db.getMeta(API_PROFILE_META));
    return Number.isSafeInteger(value) && value > 0 ? value : null;
  }

  private keyState(profileId: number | undefined): AppSettings['apiKeyState'] {
    if (profileId && this.sessionApiKey?.profileId === profileId) return 'session';
    if (this.db.getMeta(API_KEY_META)) {
      const id = this.savedProfileId();
      if (id === null) return 'legacy';
      if (id === profileId) return this.decryptStored() ? 'stored' : 'unavailable';
      return 'other';
    }
    return this.sessionApiKey ? 'other' : 'none';
  }

  private encrypt(apiKey: string): string {
    if (!safeStorage.isEncryptionAvailable()) {
      throw new Error('当前系统无法使用安全加密存储，请取消勾选「记住 API Key」，仅本次使用。');
    }
    return safeStorage.encryptString(apiKey).toString('base64');
  }

  private decryptStored(): string | null {
    const enc = this.db.getMeta(API_KEY_META);
    if (!enc) return null;
    try {
      if (!safeStorage.isEncryptionAvailable()) return null;
      const value = safeStorage.decryptString(Buffer.from(enc, 'base64'));
      return value || null;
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
    this.keyVersion++;
  }

  useApiKeyThisSession(apiKey: string, profileId: number): void {
    this.sessionApiKey = { value: apiKey, profileId };
    this.keyVersion++;
  }

  clearApiKey(onlyProfile?: number): void {
    this.keyVersion++;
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
      hasApiKey: apiKeyState === 'session' || apiKeyState === 'stored',
      proxyMode: this.getProxyMode(),
      proxyUrl: this.getProxyUrl(),
      syncHiddenGames: this.getSyncHiddenGames(),
    };
  }
}
