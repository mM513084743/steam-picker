/** 预加载脚本：通过 contextBridge 暴露受控 API；不向页面暴露 Node 或 ipcRenderer。 */
import { contextBridge, ipcRenderer } from 'electron';
import { EVENTS, IPC } from '../shared/channels';
import type { SteamPickerApi } from '../shared/api';
import type { NameProbeProgress, OneClickSyncProgress, SteamStatus, TagSyncProgress } from '../shared/types';

function subscribe<T>(channel: string, listener: (payload: T) => void): () => void {
  const wrapped = (_event: unknown, payload: T) => listener(payload);
  ipcRenderer.on(channel, wrapped);
  return () => {
    ipcRenderer.removeListener(channel, wrapped);
  };
}

const api: SteamPickerApi = {
  onlinePrices: process.argv.includes('--picker-development-prices'),
  isLinux: process.platform === 'linux',
  previewDiagnostics: () => ipcRenderer.invoke(IPC.previewDiagnostics),
  saveDiagnostics: token => ipcRenderer.invoke(IPC.saveDiagnostics, token),
  clearDiagnostics: token => ipcRenderer.invoke(IPC.clearDiagnostics, token),
  reportInterfaceError: kind => ipcRenderer.invoke(IPC.reportInterfaceError, kind),
  exploration:id=>ipcRenderer.invoke(IPC.exploration,id),
  activityReport:(id,day,unit)=>ipcRenderer.invoke(IPC.activityReport,id,day,unit),
  gameAlmanac:(day)=>ipcRenderer.invoke(IPC.gameAlmanac,day),
  batchCommand:(id,cmd)=>ipcRenderer.invoke(IPC.batchCommand,id,cmd),
  getBootstrap: () => ipcRenderer.invoke(IPC.bootstrap),
  checkUpdate: () => ipcRenderer.invoke(IPC.checkUpdate),
  collections: (id,cmd) => ipcRenderer.invoke(IPC.collections,id,cmd),
  groups: (id,cmd)=>ipcRenderer.invoke(IPC.groups,id,cmd),
  getLibrary: () => ipcRenderer.invoke(IPC.library),
  scanInstall: () => ipcRenderer.invoke(IPC.scanInstall),
  updateSettings: (patch) => ipcRenderer.invoke(IPC.updateSettings, patch),
  launchGame: (appid, mode, profileId) => ipcRenderer.invoke(IPC.launchGame, appid, mode, profileId),
  backupDatabase: () => ipcRenderer.invoke(IPC.backupDatabase),
  getFallbackScripts: () => ipcRenderer.invoke(IPC.fallbackScripts),
  images: (action, value) => ipcRenderer.invoke(IPC.images, action, value),
  getCoverStats: () => ipcRenderer.invoke(IPC.coverStats),
  clearCoverCache: () => ipcRenderer.invoke(IPC.clearCoverCache),

  switchProfile: (profileId) => ipcRenderer.invoke(IPC.switchProfile, profileId),
  deleteProfile: (profileId) => ipcRenderer.invoke(IPC.deleteProfile, profileId),
  setPlaytimeTrusted: (profileId, trusted) => ipcRenderer.invoke(IPC.setPlaytimeTrusted, profileId, trusted),
  previewSnapshot: (text) => ipcRenderer.invoke(IPC.previewSnapshot, text),
  importSnapshot: (text) => ipcRenderer.invoke(IPC.importSnapshot, text),

  getPickerMeta: () => ipcRenderer.invoke(IPC.pickerMeta),
  previewPicker: (filters) => ipcRenderer.invoke(IPC.pickerPreview, filters),
  draw: (filters, options) => ipcRenderer.invoke(IPC.pickerDraw, filters, options),
  getHistory: () => ipcRenderer.invoke(IPC.pickerHistory),

  onProfileReset: listener => subscribe(EVENTS.profileReset, () => listener()),
  assistant: (id, cmd) => ipcRenderer.invoke(IPC.assistant, id, cmd),
  party: (id, cmd) => ipcRenderer.invoke(IPC.party,id,cmd),
  prices: (id, cmd) => ipcRenderer.invoke(IPC.prices, id, cmd),
  onPriceProgress: listener => subscribe(EVENTS.priceProgress, listener),
  saves: (id, cmd) => ipcRenderer.invoke(IPC.saves, id, cmd),
  setCloudCheck: (id, appid, value) => ipcRenderer.invoke(IPC.setCloudCheck, id, appid, value),
  setUserState: (appid, patch) => ipcRenderer.invoke(IPC.setUserState, appid, patch),
  insight:(id,kind,refresh)=>ipcRenderer.invoke(IPC.insight,id,kind,refresh),
  getGameDetail: (appid) => ipcRenderer.invoke(IPC.gameDetail, appid),
  setAlias: (appid, nameZh) => ipcRenderer.invoke(IPC.setAlias, appid, nameZh),
  deleteAlias: (aliasId) => ipcRenderer.invoke(IPC.deleteAlias, aliasId),
  previewAliasImport: (id, format, text) => ipcRenderer.invoke(IPC.previewAliasImport, id, format, text),
  importAliases: (id, format, text, token) => ipcRenderer.invoke(IPC.importAliases, id, format, text, token),
  exportAliases: (id, format) => ipcRenderer.invoke(IPC.exportAliases, id, format),

  syncTags: (force, steamid) => ipcRenderer.invoke(IPC.syncTags, force, steamid),
  browserLibrary: (id, ids, confirm) => ipcRenderer.invoke(IPC.browserLibrary, id, ids, confirm),
  syncOwned: (request) => ipcRenderer.invoke(IPC.syncOwned, request),
  clearApiKey: () => ipcRenderer.invoke(IPC.clearApiKey),
  oneClickSync: () => ipcRenderer.invoke(IPC.oneClickSync),
  testNetwork: () => ipcRenderer.invoke(IPC.testNetwork),

  steamOpenLogin: () => ipcRenderer.invoke(IPC.steamOpenLogin),
  steamSync: () => ipcRenderer.invoke(IPC.steamSync),
  steamSyncSilent: () => ipcRenderer.invoke(IPC.steamSyncSilent),
  steamLogout: () => ipcRenderer.invoke(IPC.steamLogout),
  steamGetStatus: () => ipcRenderer.invoke(IPC.steamStatus),
  steamApplyPending: () => ipcRenderer.invoke(IPC.steamApplyPending),
  steamDiscardPending: () => ipcRenderer.invoke(IPC.steamDiscardPending),
  listLocalAccounts: () => ipcRenderer.invoke(IPC.localAccounts),
  resolveLocalAccount: token => ipcRenderer.invoke(IPC.resolveLocalAccount, token),
  localQuickSync: (token, syncHidden) => ipcRenderer.invoke(IPC.localQuickSync, token, syncHidden),
  syncHiddenGames: () => ipcRenderer.invoke(IPC.syncHidden),

  getNameQueue: () => ipcRenderer.invoke(IPC.nameQueue),
  probeNames: (request) => ipcRenderer.invoke(IPC.nameProbe, request),
  cancelNameProbe: () => ipcRenderer.invoke(IPC.nameProbeCancel),
  acceptNameCandidates: (ids) => ipcRenderer.invoke(IPC.nameAccept, ids),
  setNameCandidateStatus: (ids, status) => ipcRenderer.invoke(IPC.nameSetStatus, ids, status),
  clearNameCandidates: () => ipcRenderer.invoke(IPC.nameClear),
  getNameSettings: () => ipcRenderer.invoke(IPC.nameSettings),
  updateNameSettings: (patch) => ipcRenderer.invoke(IPC.nameSettings, patch),

  onTagSyncProgress: (listener) => subscribe<TagSyncProgress>(EVENTS.tagSyncProgress, listener),
  onSteamStatus: (listener) => subscribe<SteamStatus>(EVENTS.steamStatus, listener),
  onNameProbeProgress: (listener) => subscribe<NameProbeProgress>(EVENTS.nameProbeProgress, listener),
  onOneClickProgress: (listener) => subscribe<OneClickSyncProgress>(EVENTS.oneClickProgress, listener),
};

contextBridge.exposeInMainWorld('steamPicker', api);
