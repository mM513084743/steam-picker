/** IPC 通道名（主进程 / preload 共用）。 */

export const IPC = {
  batchCommand:'picker:command',
  bootstrap: 'app:bootstrap',
  library: 'app:library',
  collections: 'app:collections',
  groups: 'app:groups',
  scanInstall: 'app:scan-install',
  updateSettings: 'app:update-settings',
  launchGame: 'app:launch-game',
  backupDatabase: 'app:backup-database',
  fallbackScripts: 'app:fallback-scripts',
  coverStats: 'app:cover-stats',
  images: 'app:images',
  clearCoverCache: 'app:clear-cover-cache',

  switchProfile: 'profile:switch',
  deleteProfile: 'profile:delete',
  setPlaytimeTrusted: 'profile:set-playtime-trusted',
  previewSnapshot: 'snapshot:preview',
  importSnapshot: 'snapshot:import',

  pickerMeta: 'picker:meta',
  pickerPreview: 'picker:preview',
  pickerDraw: 'picker:draw',
  pickerHistory: 'picker:history',

  setUserState: 'game:set-user-state',
  insight: 'game:insight',
  gameDetail: 'game:detail',
  setAlias: 'alias:set',
  deleteAlias: 'alias:delete',
  previewAliasImport: 'alias:preview-import',
  importAliases: 'alias:import',
  exportAliases: 'alias:export',

  syncTags: 'sync:tags',
  syncOwned: 'sync:owned',
  clearApiKey: 'sync:clear-api-key',
  oneClickSync: 'sync:one-click',
  testNetwork: 'app:test-network',

  steamOpenLogin: 'steam:open-login',
  steamSync: 'steam:sync',
  steamSyncSilent: 'steam:sync-silent',
  steamLogout: 'steam:logout',
  steamStatus: 'steam:status',
  steamApplyPending: 'steam:apply-pending',
  steamDiscardPending: 'steam:discard-pending',
  localAccounts: 'steam:local-accounts',
  localQuickSync: 'steam:local-quick-sync',
  syncHidden: 'steam:sync-hidden',

  nameQueue: 'name:queue',
  nameProbe: 'name:probe',
  nameProbeCancel: 'name:probe-cancel',
  nameAccept: 'name:accept',
  nameSetStatus: 'name:set-status',
  nameClear: 'name:clear',
  nameSettings: 'name:settings',
} as const;

export const EVENTS = {
  tagSyncProgress: 'event:tag-sync-progress',
  steamStatus: 'event:steam-status',
  nameProbeProgress: 'event:name-probe-progress',
  oneClickProgress: 'event:one-click-progress',
} as const;
