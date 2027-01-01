/** 主进程共享上下文：IPC、Steam 会话与启动流程共用。 */
import type { BrowserWindow } from 'electron';
import type { FetchLike } from '../core/familyGateway';
import type { FamilySnapshot, FallbackScripts, ProxyMode, ScanInstallResult } from '../shared/types';
import type { AppDatabase, ImportSnapshotResult } from './db';
import type { CoverCache } from './coverCache';
import type { DiagnosticJournal } from './diagnostics';
import type { SettingsService } from './settings';
import type { SteamSession } from './steamSession';

export interface AppContext {
  db: AppDatabase;
  diagnostics: DiagnosticJournal;
  settings: SettingsService;
  locateSteam: () => string | null;
  fetchImpl: FetchLike;
  applyNetworkProxy: (mode: ProxyMode, proxyUrl: string) => Promise<void>;
  coverCache: CoverCache;
  steam: SteamSession;
  tagSyncRunning: boolean;
  /** P2-4 补名抓取：防重入 + 取消句柄。 */
  nameProbeAbort: AbortController | null;
  getMainWindow: () => BrowserWindow | null;
  emit: (channel: string, payload: unknown) => void;
  scanAndStoreInstall: () => ScanInstallResult;
  applySnapshot: (snapshot: FamilySnapshot, source: string) => ImportSnapshotResult;
  getFallbackScripts: () => FallbackScripts;
  appVersion: string;
  dbPath: string;
}
