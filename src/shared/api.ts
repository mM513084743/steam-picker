/** preload 暴露到 window.steamPicker 的 API 类型。 */
import type { DiagnosticApi } from './diagnostics';
import type { BrowserPreview } from '../core/browserLibrary';
import type {
  AliasExportResult,
  AliasImportPreview,
  AliasImportResult,
  AliasMutationResult,
  AppSettings,
  BackupResult,
  BootstrapData,
  CoverCacheStats,
  DrawHistoryItem,
  DrawResult,
  FallbackScripts,
  GameDetail,
  HiddenSyncResult,
  LaunchGameResult,
  LibraryResponse,
  LocalQuickSyncResult,
  LocalSteamAccount,
  NameAcceptResult,
  NameCandidateStatus,
  NameProbeProgress,
  NameProbeRequest,
  NameProbeRunResult,
  NameQueueResponse,
  NameSettings,
  NameSettingsResult,
  NetworkDiagnosticResult,
  OneClickSyncProgress,
  OneClickSyncResult,
  OwnedSyncSummary,
  PickerFilters,
  PickerMeta,
  PickerOptions,
  PickerPreview,
  ScanInstallResult,
  SettingsPatch,
  SnapshotImportResult,
  SnapshotPreview,
  SteamStatus,
  SteamSyncResult,
  SyncOwnedRequest,
  TagSyncProgress,
  TagSyncSummary,
  UserStatePatch,
} from './types';

export interface SteamPickerApi extends DiagnosticApi {
  readonly onlinePrices?: boolean;
  readonly isLinux: boolean;
  exploration(profileId: number): Promise<import('../core/exploration').ExplorationActivity[]>;
  activityReport(profileId:number, day:string, unit:import('../core/reportPeriod').ReportUnit):
    ReturnType<typeof import('../main/activityReport').readActivityReport>;
  gameAlmanac(day:string):Promise<ReturnType<typeof import('../core/gameAlmanac').gameAlmanac>>;
  batchCommand(profileId:number, command:import('../core/batch').Command):Promise<import('../core/batch').PickState|null>;
  getBootstrap(): Promise<BootstrapData>;
  checkUpdate(): Promise<string | null>;
  collections(profileId:number, cmd:import('../core/groups').CollectionCommand): Promise<import('../core/groups').CollectionResult>;
  groups(profileId:number,cmd:import('../core/groups').GroupCommand): Promise<import('../core/groups').Group[]>;
  getLibrary(): Promise<LibraryResponse | null>;
  scanInstall(): Promise<ScanInstallResult>;
  updateSettings(patch: SettingsPatch): Promise<BootstrapData>;
  launchGame(appid: number, mode: 'run' | 'install', profileId?: number): Promise<LaunchGameResult>;
  backupDatabase(): Promise<BackupResult>;
  getFallbackScripts(): Promise<FallbackScripts>;
  images(action: import('./images').ImageAction, value?: boolean): Promise<import('./images').ImageStatus>;
  getCoverStats(): Promise<CoverCacheStats>;
  clearCoverCache(): Promise<CoverCacheStats>;

  switchProfile(profileId: number): Promise<BootstrapData>;
  deleteProfile(profileId: number): Promise<BootstrapData & { diagnosticCleanupFailed?: true }>;
  setPlaytimeTrusted(profileId: number, trusted: boolean): Promise<BootstrapData>;
  previewSnapshot(text: string): Promise<SnapshotPreview>;
  importSnapshot(text: string): Promise<SnapshotImportResult>;

  getPickerMeta(): Promise<PickerMeta>;
  previewPicker(filters: PickerFilters): Promise<PickerPreview>;
  draw(filters: PickerFilters, options: PickerOptions): Promise<DrawResult>;
  getHistory(): Promise<DrawHistoryItem[]>;

  onProfileReset(listener: () => void): () => void;
  assistant(profile: number, action: import('./assistant').AssistantAction): Promise<import('./assistant').AssistantStatus>;
  party(profile: number, action: import('./party').PartyAction): Promise<import('./party').PartyResult>;
  prices(profile: number, action: import('./value').PriceAction): Promise<import('./value').PriceReport|null>;
  onPriceProgress(listener: (progress: import('./value').PriceProgress) => void): () => void;
  saves(profile: number, command: import('./saves').SaveCommand): Promise<import('./saves').SaveReply>;
  setCloudCheck(profile: number, appid: number, value: import('../core/cloud').CloudSupport): Promise<void>;
  setUserState(appid: number, patch: UserStatePatch): Promise<GameDetail | null>;
  insight(appid:number,kind:import('./types').InsightKind,refresh:boolean):Promise<import('./types').Insight>;
  getGameDetail(appid: number): Promise<GameDetail | null>;
  setAlias(appid: number, nameZh: string): Promise<AliasMutationResult>;
  deleteAlias(aliasId: number): Promise<AliasMutationResult>;
  previewAliasImport(profileId: number, format: 'csv' | 'json', text: string): Promise<AliasImportPreview>;
  importAliases(profileId: number, format: 'csv' | 'json', text: string, token: string): Promise<AliasImportResult>;
  exportAliases(profileId: number, format: 'csv' | 'json'): Promise<AliasExportResult>;

  syncTags(force: boolean, steamid?: string): Promise<TagSyncSummary>;
  browserLibrary(steamid: string, ids: number[], confirm?: BrowserPreview): Promise<BrowserPreview>;
  syncOwned(request: SyncOwnedRequest): Promise<OwnedSyncSummary>;
  clearApiKey(): Promise<BootstrapData>;
  oneClickSync(): Promise<OneClickSyncResult>;
  testNetwork(): Promise<NetworkDiagnosticResult>;

  steamOpenLogin(): Promise<SteamStatus>;
  steamSync(): Promise<SteamSyncResult>;
  steamSyncSilent(): Promise<SteamSyncResult>;
  steamLogout(): Promise<SteamStatus>;
  steamGetStatus(): Promise<SteamStatus>;
  steamApplyPending(): Promise<SteamSyncResult>;
  steamDiscardPending(): Promise<SteamStatus>;
  listLocalAccounts(): Promise<LocalSteamAccount[]>;
  resolveLocalAccount(token: string): Promise<string>;
  localQuickSync(token: string, syncHidden?: boolean): Promise<LocalQuickSyncResult>;
  syncHiddenGames(): Promise<HiddenSyncResult>;

  getNameQueue(): Promise<NameQueueResponse>;
  probeNames(request: NameProbeRequest): Promise<NameProbeRunResult>;
  cancelNameProbe(): Promise<{ ok: boolean }>;
  acceptNameCandidates(ids: number[]): Promise<NameAcceptResult>;
  setNameCandidateStatus(ids: number[], status: NameCandidateStatus): Promise<NameAcceptResult>;
  clearNameCandidates(): Promise<{ ok: boolean; removed: number }>;
  getNameSettings(): Promise<NameSettingsResult>;
  updateNameSettings(patch: NameSettings): Promise<NameSettingsResult>;

  onTagSyncProgress(listener: (progress: TagSyncProgress) => void): () => void;
  onSteamStatus(listener: (status: SteamStatus) => void): () => void;
  onNameProbeProgress(listener: (progress: NameProbeProgress) => void): () => void;
  onOneClickProgress(listener: (progress: OneClickSyncProgress) => void): () => void;
}
