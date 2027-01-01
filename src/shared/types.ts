/** 跨进程共享的数据类型（主进程、preload、渲染进程、测试）。 */

export interface ProbeMember {
  steamid: string;
  role: number;
  time_joined: number;
}

export interface ProbeApp {
  appid: number;
  name: string;
  sort_as: string;
  owner_steamids: string[];
  /** No owner IDs were supplied. The API may still identify the license. */
  owner_unknown?: boolean;
  family_shared?: boolean;
  playtime_unknown?: boolean;
  /** Database exports only. Never substitute this for the raw family clock. */
  api_playtime_minutes?: number;
  owned_by_me: boolean;
  exclude_reason: number;
  rt_time_acquired: number;
  rt_last_played: number;
  rt_playtime_raw: number;
  app_type: number;
}

export interface FamilySnapshot {
  export_kind?: string;
  generated_at: string;
  steamid: string;
  family_groupid: string;
  family_name?: string;
  members: ProbeMember[];
  summary?: Record<string, unknown>;
  apps: ProbeApp[];
  diagnostics?: unknown[];
}

export interface Profile {
  id: number;
  steamid: string;
  familyGroupId: string;
  familyName: string;
  isActive: boolean;
  playtimeTrusted: boolean;
  familyExportedAt: string | null;
  lastSyncedAt: number | null;
  lastSyncSource: string | null;
  createdAt: number;
}

export interface ProfileSummary extends Profile {
  gameCount: number;
  playableCount: number;
}

export type ProxyMode = 'system' | 'direct' | 'custom';

export interface AppSettings {
  storeCountry: string;
  steamRootOverride: string;
  /** 只有当前档案可以直接使用的密钥才为 true。 */
  hasApiKey: boolean;
  /** Whether the settings store still holds an encrypted key, regardless of which profile can use it. */
  hasStoredApiKey: boolean;
  canRememberKey?: boolean;
  temporaryLogin?: boolean;
  apiKeyState: 'none' | 'session' | 'stored' | 'other' | 'legacy' | 'unavailable';
  proxyMode?: ProxyMode;
  proxyUrl?: string;
  proxyError?: string;
  syncHiddenGames?: boolean;
}

export interface GameTagView {
  tagid: number;
  name: string;
  rank: number;
  weight: number;
}

export type PlaytimeSource = 'api' | 'family' | 'unknown';

export type BadgeMode='total'|'recent'|'mc'|'index'|'hidden';
export type InsightKind='total'|'recent'|'mc';
export interface Insight {
 metadata?:StoreMetadata; recent?:number; count?:number; mc?:number; description?:string;
 released?:string; chinese?:boolean; screenshots?:string[]; updated?:number; stale?:boolean;
}
export interface StoreMetadata {
  insightUpdatedMs?: number;
  zhPositive?:number;
  zhCount?:number;
  description?:string;
  artwork?: { library_600x900?: string; capsule_616x353?: string };
  developers?: string[];
  publishers?: string[];
  positive?: number;
  reviews?: number;
  label?: string;
  features?: string[];
  updated?: number;
}
export interface GameView {
  cloudCheck?: { value: 'yes' | 'no'; checkedAt: number };
  metadata?: StoreMetadata;
  appid: number;
  /** 最终显示名：手动/导入别名 > Steam 简中名 > 家庭网关名 */
  name: string;
  nameOriginal: string;
  nameSchinese: string | null;
  nameFamily: string | null;
  displayAlias: { id: number; nameZh: string; source: string } | null;
  ownedByMe: boolean;
  ownerCount: number;
  /** 仅他人拥有或 API 明确标注共享。归属未知时与 ownedByMe 均为 false。 */
  familyOnly: boolean;
  /** 自己拥有且也有家庭成员拥有 */
  both: boolean;
  excludeReason: number;
  /** 自己拥有，或共享未排除（exclude_reason === 0） */
  playable: boolean;
  /** 因家庭共享排除（exclude_reason != 0） */
  sharingExcluded: boolean;
  appType: number;
  storeType: string | null;
  storeVisible: number | null;
  installed: boolean;
  fullyInstalled: boolean;
  stateFlags: number | null;
  /** 完整安装清单的字节数，缺失或旧清单占位值为 null。 */
  sizeOnDisk?: number | null;
  libraryPath: string | null;
  installDir: string | null;
  playtimeMinutes: number | null;
  playtimeSource: PlaytimeSource;
  rtPlaytimeRaw: number;
  lastPlayed: number | null;
  rtTimeAcquired: number | null;
  tags: GameTagView[];
  tagsSyncedAt: number | null;
  storeSyncedAt: number | null;
  blacklisted: boolean;
  completed: boolean;
  customTags: string;
  note: string;
  /** 有效显示名是否包含中日韩统一表意文字（中文名覆盖口径） */
  hasChineseName: boolean;
  steamNameHasCjk: boolean;
  familyNameHasCjk: boolean;
}

export interface LibraryStats {
  total: number;
  owned: number;
  familyOnly: number;
  ownerUnknown: number;
  both: number;
  playable: number;
  familyPlayable: number;
  excludedOwned: number;
  excludedFamilyOnly: number;
  installed: number;
  installedPlayable: number;
  notInstalledPlayable: number;
  zhName: number;
  zhNameSteam: number;
  zhNameAliasOnly: number;
  missingZhName: number;
  tagsSynced: number;
  tagsMissing: number;
  gamesWithTags: number;
  gamesWithoutTags: number;
  unknownTagRefs: number;
  nonGame: number;
  storeSynced: number;
  familyPlaytimeTrusted: boolean;
  familyPlaytimeUnknown: number;
}

export interface InstallSummary {
  ok: boolean;
  error?: string;
  steamRoot: string | null;
  steamExe: string | null;
  libraries: { path: string; exists: boolean; manifestCount: number }[];
  manifestCount: number;
  fullyInstalledCount: number;
  incompleteCount: number;
  matchedProfileGames: number;
  manifestOnlyCount: number;
  scannedAt: number;
}

export interface LibraryResponse {
  profile: Profile;
  games: GameView[];
  stats: LibraryStats;
  install: InstallSummary | null;
}

export interface TagOption {
  tagid: number;
  name: string;
  fallback: string;
  count: number;
  avgRank: number;
}

export interface TagDictionaryInfo {
  count: number;
  versionHash: string | null;
  updatedAt: number | null;
}

export interface SnapshotPreview {
  changes?: { before: number; added: number; removed: number };
  ok: boolean;
  errors: string[];
  steamid?: string;
  steamidMasked?: string;
  familyGroupId?: string;
  appCount?: number;
  ownedByMe?: number;
  familyOnly?: number;
  ownerUnknown?: number;
  familyPlayable?: number;
  sharingExcluded?: number;
  generatedAt?: string;
  exportKind?: string;
  targetProfileId?: number | null;
  targetExists?: boolean;
  sameAsActive?: boolean;
  activeSteamidMasked?: string;
}

export interface SnapshotDiff {
  added: number;
  removed: number;
  ownersChanged: number;
  excludedChanged: number;
  totalBefore: number;
  totalAfter: number;
  ownedBefore: number;
  ownedAfter: number;
  familyPlayableAfter: number;
  exportedAtChanged: boolean;
}

export interface SnapshotImportResult {
  ok: boolean;
  errors?: string[];
  profileId?: number;
  created?: boolean;
  switchedProfile?: boolean;
  diff?: SnapshotDiff;
  preview?: SnapshotPreview;
}

export type PickerMode = 'and' | 'or';
export type PickerSource = 'all' | 'owned' | 'family';
export type PickerInstall = 'all' | 'installed' | 'uninstalled';
export type PickerPlay = 'all' | 'unplayed' | 'lt2h' | 'not30d';

export interface PickerFilters {
  mode: PickerMode;
  tagIds: number[];
  excludeTagIds: number[];
  source: PickerSource;
  install: PickerInstall;
  play: PickerPlay;
  includeCompleted: boolean;
}

export interface PickerOptions {
  excludeAppid?: number | null;
  fullyRandom: boolean;
  unplayedBonus: boolean;
  cooldown: boolean;
}

export interface PickerPreview {
  count: number;
  /** 未加来源/安装/游玩/标签筛选，仅去掉黑名单、不可用、非游戏后的基础池 */
  basePool: number;
  /** 因为时长未知被“未玩过/少于2小时”筛掉的候选数 */
  unknownPlaytimeExcluded: number;
  /** 因家庭共享排除而不在抽选池中的数量 */
  familyExcludedFromPool: number;
  /** 7 天内抽中过的候选数 */
  recentDrawn: number;
}

export interface DrawResult {
  ok: boolean;
  reason?: 'no_candidates' | 'only_one' | 'profile_missing';
  game?: GameView;
  candidateCount: number;
  weight?: number;
  totalWeight?: number;
  drawnAt?: number;
  historyId?: number;
}

export interface DrawHistoryItem {
  id: number;
  appid: number;
  name: string;
  drawnAt: number;
  weight: number;
  fullyRandom: boolean;
}

export interface PresetView {
  id: string;
  label: string;
  description: string;
  mode: PickerMode;
  tagIds: number[];
  tagNames: string[];
  missingTags: string[];
  play: PickerPlay;
  source: PickerSource;
  install: PickerInstall;
}

export interface TagSyncProgress {
  phase: 'dictionary' | 'items' | 'done';
  done: number;
  total: number;
  ok: number;
  failed: number;
  message?: string;
}

export interface TagSyncSummary {
  ok: boolean;
  error?: string;
  totalGames: number;
  processed: number;
  succeeded: number;
  failed: number;
  failedAppids: number[];
  /** 商店在当前地区明确返回不可用（success≠1：测试服、地区限制、已下架）的数量，不计入 failed */
  unavailable: number;
  unavailableAppids: number[];
  dictionaryCount: number;
  dictionaryFallbackCount: number;
  unknownTagIds: number[];
  storeTypes: Record<string, number>;
  partial: boolean;
  durationMs: number;
  message?: string;
  /** 同步结束后按库重新统计的覆盖率 */
  withTags: number;
  withoutTags: number;
  tagsMissing: number;
  zhNameAvailable: number;
  missingZhName: number;
}

export interface OwnedSyncSummary {
  ok: boolean;
  cancelled?: boolean;
  error?: string;
  standardReturned: number;
  familyReturned: number;
  extraCount: number;
  extraPlaytimeChecked: number;
  extraPlaytimeMatched: number;
  trustVerified: boolean;
  updatedOwn: number;
  updatedShared: number;
  playtimeTrusted: boolean;
  message?: string;
  createdProfile?: boolean;
  profileId?: number;
  totalImported?: number;
  addedGames?: number;
}

export type SteamLoginState = 'idle' | 'window_open' | 'logged_in' | 'syncing' | 'error' | 'clearing' | 'clear_failed';

export interface PendingAccount {
  steamid: string;
  steamidMasked: string;
}

export interface SteamStatus {
  state: SteamLoginState;
  steamid?: string;
  steamidMasked?: string;
  message?: string;
  pendingAccount?: PendingAccount | null;
  windowOpen: boolean;
}

export interface SteamSyncResult {
  ok: boolean;
  code?:
    | 'cancelled'
    | 'save_failed'
    | 'account_mismatch'
    | 'not_logged_in'
    | 'network'
    | 'session_expired'
    | 'no_family_group'
    | 'empty_library'
    | 'invalid'
    | 'login_failed'
    | 'unknown';
  message?: string;
  steamid?: string;
  steamidMasked?: string;
  pendingAccount?: PendingAccount | null;
  profileId?: number;
  created?: boolean;
  switchedProfile?: boolean;
  diff?: SnapshotDiff;
  detectedCountry?: string | null;
}

export interface UserStatePatch {
  blacklisted?: boolean;
  completed?: boolean;
  customTags?: string;
  note?: string;
}

export interface AliasRow {
  id: number;
  appid: number;
  nameZh: string;
  source: 'manual' | 'import' | 'community' | string;
  confirmed: boolean;
  isDisplay: boolean;
  updatedAt: number;
}

export interface AliasImportResult {
  ok: boolean;
  errors: string[];
  imported: number;
  updated: number;
  skipped: number;
  keptManual: number;
  totalRows: number;
}

export interface GameDetail {
  game: GameView;
  aliases: AliasRow[];
  ownership: { ownerSteamid: string; isMe: boolean }[];
}

export interface FallbackScripts {
  bookmarklet: string;
  userscript: string;
  consoleScript: string;
  generatedAt: string;
}

export interface ExportAliasRow {
  appid: number;
  name_zh: string;
  source: string;
  confirmed: number;
  is_display: number;
  name_original: string;
}

export type BackupResult = { ok: boolean; path?: string; error?: string; canceled?: boolean };

export interface BootstrapData {
  profiles: ProfileSummary[];
  activeProfileId: number | null;
  settings: AppSettings;
  steamStatus: SteamStatus;
  install: InstallSummary | null;
  steamAvailable: boolean;
  steamExe: string | null;
  dbPath: string;
  appVersion: string;
  tagDictionary: TagDictionaryInfo;
  playtimeTrusted: boolean;
  activeProfile: Profile | null;
}

// ---------------------------------------------------------------- IPC 辅助类型

export interface ScanInstallResult {
  install: InstallSummary;
  library: LibraryResponse | null;
  bootstrap: BootstrapData;
}

export interface PickerMeta {
  tags: TagOption[];
  presets: PresetView[];
  history: DrawHistoryItem[];
  familyPlaytimeUnknown: number;
  playtimeTrusted: boolean;
  activeProfileId: number | null;
}

export interface AliasMutationResult {
  ok: boolean;
  error?: string;
  detail?: GameDetail | null;
}

export interface AliasImportPreview {
  token?: string;
  ok: boolean;
  totalRows: number;
  validRows: number;
  errors: string[];
  sample: { appid: number; nameZh: string }[];
}

export interface AliasExportResult {
  ok: boolean;
  content?: string;
  fileName?: string;
  count?: number;
  error?: string;
}

export interface SettingsPatch {
  storeCountry?: string;
  steamRootOverride?: string;
  proxyMode?: ProxyMode;
  proxyUrl?: string;
  syncHiddenGames?: boolean;
}

export interface SyncOwnedRequest {
  expectedProfileId: number | null;
  apiKey?: string;
  remember?: boolean;
  steamid?: string;
  createProfile?: boolean;
}

export interface LocalSteamAccount {
  token: string;
  steamidMasked: string;
  personaName: string;
}

export interface LocalQuickSyncResult {
  ok: boolean;
  error?: string;
  profileId?: number;
  created?: boolean;
  steamid?: string;
  steamidMasked?: string;
  appCount?: number;
  hiddenSynced?: number;
  diff?: SnapshotDiff;
  message?: string;
}

export interface HiddenSyncResult {
  ok: boolean;
  error?: string;
  hiddenFound: number;
  newlyBlacklisted: number;
  message?: string;
}

export interface NetworkDiagnosticResult {
  ok: boolean;
  proxyMode: ProxyMode;
  proxyUrl: string;
  storeOk: boolean;
  storeMs: number | null;
  storeError?: string;
  apiOk: boolean;
  apiMs: number | null;
  apiError?: string;
}

export interface OneClickSyncProgress {
  step: 'library' | 'install' | 'hidden' | 'tags' | 'images' | 'done';
  stepIndex: number;
  totalSteps: number;
  message: string;
}

export interface OneClickSyncResult {
  ok: boolean;
  error?: string;
  librarySource: 'silent_steam' | 'web_api' | 'local_vdf' | 'existing' | 'none';
  libraryMessage: string;
  addedGames: number;
  installedMatched: number;
  hiddenSynced: number;
  tagsSucceeded: number;
  tagsFailed: number;
  localCoversReused: number;
  warnings: string[];
}

export interface LaunchGameResult {
  ok: boolean;
  stale?: boolean;
  error?: string;
}

export interface CoverCacheStats {
  files: number;
  bytes: number;
}

// ---------------------------------------------------- P2-4 中文名补全队列

/** 应用内可抓取的公开译名来源（其乐需要登录态，应用内不抓）。 */
export type NameSourceId = 'xiaoheihe' | 'bangumi' | 'wikidata';

export type NameProbeOutcome =
  | 'hit'
  | 'no_result'
  | 'english_original'
  | 'wrong_translation'
  | 'api_error'
  | 'blocked';

export type NameCandidateStatus = 'pending' | 'accepted' | 'ignored';

export type NameDecision = 'consensus' | 'single' | 'conflict' | 'unresolved' | 'unprobed';

export interface NameCandidateView {
  id: number;
  appid: number;
  nameZh: string;
  normalized: string;
  source: NameSourceId;
  weight: number;
  /** 该译名是否被 ≥2 个独立来源给出 */
  consensus: boolean;
  /** 是否为按来源优先级选出的默认显示名 */
  isSuggested: boolean;
  status: NameCandidateStatus;
  probedAt: number;
  updatedAt: number;
}

export interface NameGapGame {
  appid: number;
  /** 当前显示名（通常是英文原名） */
  currentName: string;
  nameOriginal: string;
  nameSchinese: string | null;
  nameFamily: string | null;
  installed: boolean;
  playtimeMinutes: number | null;
  /** 已抓取到的候选条数（pending + accepted + ignored） */
  candidateCount: number;
  pendingCount: number;
  decision: NameDecision;
  probedAt: number | null;
}

export interface NameQueueSummary {
  /** 缺少中文显示名的游戏总数 */
  gapTotal: number;
  probed: number;
  pendingApps: number;
  consensusApps: number;
  conflictApps: number;
  unresolvedApps: number;
  acceptedTotal: number;
}

export interface NameQueueResponse {
  summary: NameQueueSummary;
  games: NameGapGame[];
  candidates: NameCandidateView[];
}

export interface NameProbeRequest {
  /** 只抓指定 AppID；缺省抓全部缺口 */
  appids?: number[];
  sources?: NameSourceId[];
  /** 忽略本地缓存强制重抓 */
  force?: boolean;
}

export interface NameProbeProgress {
  running: boolean;
  total: number;
  done: number;
  currentAppid: number | null;
  hits: number;
  /** 本轮因 403/429/登录墙被停用的来源 */
  blockedSources: NameSourceId[];
  message: string;
  finished: boolean;
  ok: boolean;
}

export interface NameProbeRunResult {
  ok: boolean;
  probed: number;
  hits: number;
  blockedSources: NameSourceId[];
  error?: string;
}

export interface NameAcceptResult {
  ok: boolean;
  accepted: number;
  skipped: number;
  error?: string;
}

export interface NameSettings {
  sources: NameSourceId[];
}

export interface NameSettingsResult extends NameSettings {
  ok: boolean;
}
