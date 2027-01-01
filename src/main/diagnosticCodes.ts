import { IPC } from '../shared/channels';

// Keep both codes and their descriptions in the app. Never derive labels from user input.
export const stages = {
  START: '应用启动', MAIN: '主进程', WINDOW: '窗口加载', RENDER: '界面进程',
  UI: '界面操作', LIBRARY: '读取游戏库', ACCOUNT: '切换或管理档案',
  LOCAL: '读取本机 Steam', STEAM: 'Steam 登录与同步', SYNC: '同步游戏库',
  IMPORT: '导入游戏库', ALIAS: '管理游戏别名', IMAGES: '图片缓存',
  SETTINGS: '设置', NETWORK: '网络连接', BACKUP: '备份数据库',
  DRAW: '抽卡与记录', REPORT: '日历与回顾', GAME: '游戏信息', GROUP: '管理分组',
  LAUNCH: '请求启动游戏', UPDATE: '检查更新',
} as const;
export type Stage = keyof typeof stages;
const channelGroups: Partial<Record<Stage, string[]>> = {
  START: [IPC.bootstrap], LIBRARY: [IPC.library],
  LOCAL: [IPC.scanInstall, IPC.localAccounts, IPC.resolveLocalAccount, IPC.localQuickSync, IPC.syncHidden],
  ACCOUNT: [IPC.switchProfile, IPC.deleteProfile, IPC.setPlaytimeTrusted],
  IMPORT: [IPC.previewSnapshot, IPC.importSnapshot, IPC.browserLibrary, IPC.fallbackScripts],
  SYNC: [IPC.oneClickSync, IPC.syncOwned, IPC.syncTags, IPC.clearApiKey],
  STEAM: [IPC.steamOpenLogin, IPC.steamSync, IPC.steamSyncSilent, IPC.steamLogout, IPC.steamApplyPending,
    IPC.steamDiscardPending, IPC.steamStatus],
  GROUP: [IPC.groups, IPC.collections], UPDATE: [IPC.checkUpdate],
  BACKUP: [IPC.backupDatabase], NETWORK: [IPC.testNetwork], SETTINGS: [IPC.updateSettings, IPC.nameSettings],
  LAUNCH: [IPC.launchGame], REPORT: [IPC.exploration, IPC.activityReport, IPC.gameAlmanac, IPC.pickerHistory],
  IMAGES: [IPC.images, IPC.coverStats, IPC.clearCoverCache],
  GAME: [IPC.setCloudCheck, IPC.gameDetail, IPC.insight, IPC.setUserState],
  DRAW: [IPC.pickerDraw, IPC.pickerPreview, IPC.batchCommand, IPC.pickerMeta],
  ALIAS: [IPC.setAlias, IPC.deleteAlias, IPC.previewAliasImport, IPC.importAliases, IPC.exportAliases,
    IPC.nameQueue, IPC.nameProbe, IPC.nameAccept, IPC.nameSetStatus, IPC.nameClear],
};
const byChannel = new Map<string, Stage>();
for (const stage of Object.keys(channelGroups) as Stage[]) {
  for (const channel of channelGroups[stage]!) byChannel.set(channel, stage);
}
export function stageFor(channel: string) { return byChannel.get(channel); }

export const reasons = [
  'FAILED', 'EXCEPTION', 'REJECTION', 'EXIT', 'NOTICE',
  'EACCES', 'EPERM', 'EBUSY', 'ENOENT', 'ENOSPC', 'ETIMEDOUT', 'ECONNRESET', 'ENOTFOUND',
  'SQLITE_BUSY', 'SQLITE_LOCKED', 'SQLITE_CANTOPEN', 'SQLITE_FULL', 'SQLITE_IOERR', 'SQLITE_CORRUPT',
] as const;
export type Reason = typeof reasons[number];

export function exceptionCode(error: unknown): Reason {
  try {
    const code = (error as { code?: Reason } | null)?.code;
    if (code && reasons.includes(code)) return code;
  } catch { /* Errors can be any value, including objects with throwing accessors. */ }
  return 'EXCEPTION';
}

export function failedResult(result: unknown) {
  if (!result || typeof result !== 'object') return false;
  const value = result as Record<string, unknown>;
  if (value.canceled || value.cancelled || value.code === 'cancelled' || value.stale) return false;
  return value.ok === false || value.state === 'error' || value.state === 'clear_failed';
}
