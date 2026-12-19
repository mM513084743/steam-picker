/** 应用设置与可选 API Key 的加密保存（Electron safeStorage）。 */
import { safeStorage } from 'electron';
import type { AppDatabase } from './db';
import type { AppSettings } from '../shared/types';

const DEFAULT_COUNTRY = 'US';
const DEFAULT_COVER_LIMIT_MB = 150;
const API_KEY_META = 'apiKeyEncrypted';

export class SettingsService {
  private sessionApiKey: string | null = null;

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

  getCoverCacheLimitMb(): number {
    const n = Number(this.db.getMeta('coverCacheLimitMb') ?? '');
    if (!Number.isFinite(n) || n <= 0) return DEFAULT_COVER_LIMIT_MB;
    return Math.min(1000, Math.max(20, Math.round(n)));
  }

  setCoverCacheLimitMb(mb: number): number {
    const value = Math.min(1000, Math.max(20, Math.round(Number(mb) || DEFAULT_COVER_LIMIT_MB)));
    this.db.setMeta('coverCacheLimitMb', String(value));
    return value;
  }

  hasStoredApiKey(): boolean {
    return !!this.db.getMeta(API_KEY_META);
  }

  hasUsableApiKey(): boolean {
    if (this.sessionApiKey) return true;
    if (this.hasStoredApiKey() && this.decryptStored()) return true;
    return false;
  }

  private encrypt(apiKey: string): string {
    if (!safeStorage.isEncryptionAvailable()) {
      throw new Error('当前系统无法使用安全加密存储（safeStorage 不可用），请取消“记住 API Key”仅本次使用。');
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
  storeApiKey(apiKey: string): void {
    this.db.setMeta(API_KEY_META, this.encrypt(apiKey));
    this.sessionApiKey = null;
  }

  useApiKeyThisSession(apiKey: string): void {
    this.sessionApiKey = apiKey;
  }

  clearApiKey(): void {
    this.db.deleteMeta(API_KEY_META);
    this.sessionApiKey = null;
  }

  resolveApiKey(provided?: string): string | null {
    const trimmed = (provided ?? '').trim();
    if (trimmed) return trimmed;
    if (this.sessionApiKey) return this.sessionApiKey;
    return this.decryptStored();
  }

  getSettings(): AppSettings {
    return {
      storeCountry: this.getStoreCountry(),
      steamRootOverride: this.getSteamRootOverride(),
      hasApiKey: this.hasStoredApiKey(),
      coverCacheLimitMb: this.getCoverCacheLimitMb(),
    };
  }
}
