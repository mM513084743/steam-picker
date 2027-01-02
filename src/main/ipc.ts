import { createHash, randomUUID } from 'node:crypto';
import { ToolSession } from './toolSession';
import { registerAssistantIpc } from './assistant/ipc';
import { registerPartyIpc } from './partyIpc';
import { registerPriceIpc } from './priceIpc';
import { registerSaveIpc } from './saves/ipc';
import { registerDiagnosticIpc } from './diagnosticIpc';
import { unlinkDiagnosticKey } from './diagnosticProfiles';
import { exceptionCode, failedResult, stageFor } from './diagnosticCodes';
import { browserLibrary } from './browserLibrary';
import { checkUpdate } from './checkUpdate';
import { createInsights, requestInsight } from './insights';
import { readCollections, applyCollections } from './steamCollections';
import { groupCommand } from './groups';
import { pickerCommand } from './pickerStore';
import { storeCloud } from '../core/cloud';
import { readActivityReport, readExploration } from './activityReport';
/** 主进程 IPC 处理器：所有入参都在这里校验/归一化。 */
import { app, dialog, ipcMain, shell } from 'electron';
import path from 'node:path';
import { buildAliasCsv, buildAliasJson, parseAliasImport } from '../core/aliases';
import type { FetchLike } from '../core/familyGateway';
import { NAME_SOURCE_IDS } from '../core/nameCandidates';
import { resolvePresets } from '../core/presets';
import { maskSteamId, previewCounts, validateAndNormalizeSnapshot } from '../core/snapshot';
import { EVENTS, IPC } from '../shared/channels';
import {
  AliasExportResult,
  AliasImportPreview,
  AliasImportResult,
  AliasMutationResult,
  BackupResult,
  BootstrapData,
  CoverCacheStats,
  DrawHistoryItem,
  DrawResult,
  GameDetail,
  HiddenSyncResult,
  LaunchGameResult,
  LibraryResponse,
  LocalQuickSyncResult,
  LocalSteamAccount,
  NameAcceptResult,
  NameCandidateStatus,
  NameProbeProgress,
  NameProbeRunResult,
  NameQueueResponse,
  NameSettingsResult,
  NameSourceId,
  NetworkDiagnosticResult,
  OneClickSyncProgress,
  OneClickSyncResult,
  OwnedSyncSummary,
  PickerFilters,
  PickerInstall,
  PickerMeta,
  PickerMode,
  PickerOptions,
  PickerPlay,
  PickerPreview,
  PickerSource,
  Profile,
  ScanInstallResult,
  SettingsPatch,
  SnapshotImportResult,
  SnapshotPreview,
  SteamStatus,
  SteamSyncResult,
  TagSyncSummary,
  UserStatePatch,
} from '../shared/types';
import type { AppContext } from './context';
import type { ImportSnapshotResult } from './db';
import { buildSteamLaunchUrl, steamClientAvailable } from './installScanner';
import { discoverLocalSteamAccounts, runLocalQuickSync, syncHiddenGamesForProfile } from './localSteam';
import { runNameProbe } from './nameProbe';
import { syncOwnedGames } from './ownedSync';
import { syncStoreData } from './storeSync';

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

const NAME_SOURCES_META = 'nameProbeSources';

function sanitizeNameSources(raw: unknown): NameSourceId[] {
  if (!Array.isArray(raw)) return [...NAME_SOURCE_IDS];
  const set = new Set<NameSourceId>();
  for (const v of raw) {
    if (typeof v === 'string' && (NAME_SOURCE_IDS as string[]).includes(v)) set.add(v as NameSourceId);
  }
  return NAME_SOURCE_IDS.filter((id) => set.has(id));
}

function readNameSources(ctx: AppContext): NameSourceId[] {
  const raw = ctx.db.getMeta(NAME_SOURCES_META);
  if (!raw) return [...NAME_SOURCE_IDS];
  try {
    return sanitizeNameSources(JSON.parse(raw));
  } catch {
    return [...NAME_SOURCE_IDS];
  }
}

function asInt(value: unknown, fallback = 0): number {
  const n = Number(value);
  return Number.isInteger(n) ? n : fallback;
}

function asIntArray(value: unknown): number[] {
  if (!Array.isArray(value)) return [];
  const out: number[] = [];
  const seen = new Set<number>();
  for (const v of value) {
    const n = Number(v);
    if (Number.isInteger(n) && n > 0 && !seen.has(n)) {
      seen.add(n);
      out.push(n);
    }
  }
  return out;
}

function sanitizeFilters(raw: unknown): PickerFilters {
  const rec = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const mode: PickerMode = rec.mode === 'or' ? 'or' : 'and';
  const source: PickerSource = rec.source === 'owned' || rec.source === 'family' ? rec.source : 'all';
  const install: PickerInstall =
    rec.install === 'installed' || rec.install === 'uninstalled' ? rec.install : 'all';
  const play: PickerPlay =
    rec.play === 'unplayed' || rec.play === 'lt2h' || rec.play === 'not30d' ? rec.play : 'all';
  return {
    mode,
    tagIds: asIntArray(rec.tagIds).slice(0, 60),
    excludeTagIds: asIntArray(rec.excludeTagIds).slice(0, 60),
    source,
    install,
    play,
    includeCompleted: rec.includeCompleted === true,
  };
}

function sanitizeOptions(raw: unknown): PickerOptions {
  const rec = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const exclude = rec.excludeAppid === null || rec.excludeAppid === undefined ? null : asInt(rec.excludeAppid, 0);
  return {
    excludeAppid: exclude && exclude > 0 ? exclude : null,
    fullyRandom: rec.fullyRandom === true,
    unplayedBonus: rec.unplayedBonus === true,
    cooldown: rec.cooldown === true,
  };
}

function sanitizeUserState(raw: unknown): UserStatePatch {
  const rec = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const patch: UserStatePatch = {};
  if (typeof rec.blacklisted === 'boolean') patch.blacklisted = rec.blacklisted;
  if (typeof rec.completed === 'boolean') patch.completed = rec.completed;
  if (typeof rec.customTags === 'string') patch.customTags = rec.customTags.slice(0, 200);
  if (typeof rec.note === 'string') patch.note = rec.note.slice(0, 500);
  return patch;
}

function requireActiveProfile(ctx: AppContext): Profile {
  const profile = ctx.db.getActiveProfile();
  if (!profile) throw new Error('还没有账号档案，请先导入游戏库文件或登录 Steam 同步。');
  return profile;
}

function parseSnapshotText(text: unknown):
  | { ok: true; snapshot: import('../shared/types').FamilySnapshot }
  | { ok: false; errors: string[] } {
  if (typeof text !== 'string' || !text.trim()) return { ok: false, errors: ['文件内容为空'] };
  if (text.length > 40 * 1024 * 1024) return { ok: false, errors: ['文件过大（上限 40 MB）'] };
  let raw: unknown;
  try {
    raw = JSON.parse(text.replace(/^\uFEFF/, ''));
  } catch {
    // V8 syntax errors can quote a password or token pasted into the wrong field.
    return { ok: false, errors: ['不是有效的 JSON。请选择自己导出的游戏库文件，或粘贴完整的 JSON 内容。'] };
  }
  const validation = validateAndNormalizeSnapshot(raw);
  if (!validation.ok) return { ok: false, errors: validation.errors };
  return { ok: true, snapshot: validation.snapshot };
}

function buildPreview(ctx: AppContext, snapshot: import('../shared/types').FamilySnapshot): SnapshotPreview {
  const counts = previewCounts(snapshot.apps, snapshot.steamid);
  const existing = ctx.db.getProfileBySteamid(snapshot.steamid);
  const active = ctx.db.getActiveProfile();
  return {
    ok: true,
    errors: [],
    steamid: snapshot.steamid,
    steamidMasked: maskSteamId(snapshot.steamid),
    familyGroupId: snapshot.family_groupid,
    appCount: counts.total,
    ownedByMe: counts.owned,
    familyOnly: counts.familyOnly,
    ownerUnknown: counts.ownerUnknown,
    familyPlayable: counts.familyPlayable,
    sharingExcluded: counts.sharingExcluded,
    generatedAt: snapshot.generated_at,
    exportKind: snapshot.export_kind,
    targetProfileId: existing?.id ?? null,
    targetExists: !!existing,
    changes: existing ? ctx.db.snapshotChanges(existing.id, snapshot) : undefined,
    sameAsActive: !!active && active.steamid === snapshot.steamid,
    activeSteamidMasked: active ? maskSteamId(active.steamid) : undefined,
  };
}

function buildBootstrap(ctx: AppContext): BootstrapData {
  const profiles = ctx.db.listProfiles();
  const active = ctx.db.getActiveProfile();
  const install = ctx.db.getInstallSummary(active?.id ?? null);
  const status = ctx.steam.getStatus();
  const steamExe = install?.steamExe ?? null;
  return {
    profiles,
    activeProfileId: active?.id ?? null,
    settings: ctx.settings.getSettings(),
    steamStatus: status,
    install,
    steamAvailable: steamClientAvailable(steamExe),
    steamExe,
    dbPath: ctx.dbPath,
    appVersion: ctx.appVersion,
    tagDictionary: ctx.db.getTagDictionaryInfo(),
    playtimeTrusted: active?.playtimeTrusted ?? false,
    activeProfile: active,
  };
}

function emptyOwnedSummary(error: string): OwnedSyncSummary {
  return {
    ok: false,
    error,
    standardReturned: 0,
    familyReturned: 0,
    extraCount: 0,
    extraPlaytimeChecked: 0,
    extraPlaytimeMatched: 0,
    trustVerified: false,
    updatedOwn: 0,
    updatedShared: 0,
    playtimeTrusted: false,
  };
}

export function registerIpc(ctx: AppContext): void {
  registerDiagnosticIpc(ctx);
  const tools = new ToolSession(ctx);
  registerSaveIpc(ctx, tools);
  registerPriceIpc(ctx, tools);
  registerPartyIpc(ctx, tools);
  registerAssistantIpc(ctx, tools);
  const handle = (channel: string, fn: (...args: unknown[]) => unknown): void => {
    const stage = stageFor(channel);
    ipcMain.handle(channel, async (_event, ...args) => {
      const revision = ctx.db.profileRevision;
      try {
        const result = await fn(...args);
        if (stage && ctx.db.profileRevision === revision && failedResult(result)) {
          ctx.diagnostics?.record(stage);
        }
        return result;
      } catch (error) {
        if (stage && ctx.db.profileRevision === revision) ctx.diagnostics?.record(stage, exceptionCode(error));
        throw error;
      }
    });
  };

  // ------------------------------------------------------------ bootstrap
  handle(IPC.bootstrap, () => buildBootstrap(ctx));
  handle(IPC.checkUpdate, () => checkUpdate(ctx.appVersion, ctx.fetchImpl));
  handle(IPC.collections, async (id, cmd) => {
    const profile = requireActiveProfile(ctx);
    if (id !== profile.id) throw Error('档案已切换，请重新打开游戏库');
    const rows = await readCollections(ctx.locateSteam(), profile.steamid);
    if (ctx.db.getActiveProfile()?.id !== id) throw Error('档案已切换，请重新打开游戏库');
    return applyCollections(ctx.db, id, cmd as import('../core/groups').CollectionCommand, rows);
  });
  handle(IPC.groups,(id,cmd)=>{
    const profile=ctx.db.getActiveProfile();
    if(!profile || profile.id!==id)throw Error('档案已切换，请重新打开游戏库');
    return groupCommand(ctx.db,profile.id,cmd as import('../core/groups').GroupCommand);
  });
  handle(IPC.library, (): LibraryResponse | null => {
    const active = ctx.db.getActiveProfile();
    if (!active) return null;
    const library = ctx.db.getLibrary(active.id);
    try { ctx.db.recordLibraryDay(library); }
    catch { console.warn('游戏库历史记录写入失败，仍可正常浏览'); }
    return library;
  });
  handle(IPC.scanInstall, (): ScanInstallResult => ctx.scanAndStoreInstall());
  handle(IPC.updateSettings, async (raw): Promise<BootstrapData> => {
    const patch = (raw && typeof raw === 'object' ? raw : {}) as SettingsPatch;
    if (typeof patch.storeCountry === 'string') ctx.settings.setStoreCountry(patch.storeCountry);
    if (typeof patch.steamRootOverride === 'string') {
      ctx.settings.setSteamRootOverride(patch.steamRootOverride);
      await ctx.coverCache.command('scan');
    }
    if (patch.proxyMode !== undefined || patch.proxyUrl !== undefined) {
      const mode = patch.proxyMode ?? ctx.settings.getProxyMode();
      if (mode !== 'custom' && mode !== 'direct' && mode !== 'system') throw Error('代理模式不正确。');
      if (patch.proxyUrl !== undefined && typeof patch.proxyUrl !== 'string') throw Error('代理地址不正确。');
      await ctx.settings.configureProxy(ctx.applyNetworkProxy, mode, patch.proxyUrl);
    }
    if (typeof patch.syncHiddenGames === 'boolean') {
      ctx.settings.setSyncHiddenGames(patch.syncHiddenGames);
    }
    return buildBootstrap(ctx);
  });
  handle(IPC.launchGame, async (rawAppid, rawMode, profileId): Promise<LaunchGameResult> => {
    const appid = asInt(rawAppid, 0);
    const mode = rawMode === 'install' ? 'install' : 'run';
    if (appid <= 0) return { ok: false, error: 'AppID 无效' };
    if (profileId !== undefined && !ctx.db.canLaunchFromLibrary(asInt(profileId, 0), appid, mode)) {
      return { ok: false, stale: true, error: '账号或游戏状态已变化，请刷新后重新选择' };
    }
    if (mode === 'run' && !ctx.db.getActiveProfile()) return { ok: false, error: '请先导入游戏库文件' };
    try {
      await shell.openExternal(buildSteamLaunchUrl(appid, mode));
      return { ok: true };
    } catch (error) {
      return { ok: false, error: `调用 Steam 失败：${error instanceof Error ? error.message : String(error)}` };
    }
  });
  handle(IPC.backupDatabase, async (): Promise<BackupResult> => {
    try {
      const win = ctx.getMainWindow();
      const stamp = new Date().toISOString().slice(0, 10).replace(/-/g, '');
      const options = {
        title: '备份数据库',
        defaultPath: path.join(app.getPath('documents'), `steam-picker-backup-${stamp}.db`),
        filters: [{ name: 'SQLite 数据库', extensions: ['db'] }],
      };
      const result = win ? await dialog.showSaveDialog(win, options) : await dialog.showSaveDialog(options);
      if (result.canceled || !result.filePath) return { ok: false, canceled: true };
      await ctx.db.backupTo(result.filePath);
      return { ok: true, path: result.filePath };
    } catch (error) {
      return { ok: false, error: error instanceof Error ? error.message : String(error) };
    }
  });
  handle(IPC.fallbackScripts, () => ctx.getFallbackScripts());
  handle(IPC.images, (action, value) => ctx.coverCache.command(action as import('../shared/images').ImageAction, typeof value === 'boolean' ? value : undefined));
  handle(IPC.coverStats, async (): Promise<CoverCacheStats> => ctx.coverCache.stats());
  handle(IPC.clearCoverCache, async (): Promise<CoverCacheStats> => {
    await ctx.coverCache.clear();
    return ctx.coverCache.stats();
  });

  // ------------------------------------------------------------- profiles
  handle(IPC.switchProfile, (rawId): BootstrapData => {
    ctx.db.setActiveProfile(asInt(rawId, 0));
    return buildBootstrap(ctx);
  });
  handle(IPC.deleteProfile, (rawId): BootstrapData & { diagnosticCleanupFailed?: true } => {
    const deleting = asInt(rawId, 0);
    const key = ctx.db.raw().transaction(() => {
      ctx.db.deleteProfile(deleting);
      ctx.settings.clearApiKey(deleting);
      return unlinkDiagnosticKey(ctx.db, deleting);
    })();
    const cleanupFailed = ctx.diagnostics?.forget(deleting, key) === false;
    if (ctx.steam.getPendingAccount()) ctx.steam.discardPendingReport();
    const boot = buildBootstrap(ctx);
    return cleanupFailed ? { ...boot, diagnosticCleanupFailed:true } : boot;
  });
  handle(IPC.setPlaytimeTrusted, (rawId, rawTrusted): BootstrapData => {
    const profileId = asInt(rawId, 0);
    if (!ctx.db.getProfile(profileId)) throw new Error('账号档案不存在');
    ctx.db.setPlaytimeTrusted(profileId, rawTrusted === true);
    return buildBootstrap(ctx);
  });
  handle(IPC.previewSnapshot, (text): SnapshotPreview => {
    const parsed = parseSnapshotText(text);
    if (!parsed.ok) return { ok: false, errors: parsed.errors };
    return buildPreview(ctx, parsed.snapshot);
  });
  handle(IPC.importSnapshot, (text): SnapshotImportResult => {
    const parsed = parseSnapshotText(text);
    if (!parsed.ok) return { ok: false, errors: parsed.errors };
    const preview = buildPreview(ctx, parsed.snapshot);
    const beforeActive = ctx.db.getActiveProfile();
    try {
      const applied: ImportSnapshotResult = ctx.db.importSnapshot(parsed.snapshot, { source: 'import' });
      return {
        ok: true,
        profileId: applied.profileId,
        created: applied.created,
        switchedProfile: !beforeActive || beforeActive.id !== applied.profileId,
        diff: applied.diff,
        preview,
      };
    } catch (error) {
      return { ok: false, errors: [`导入失败：${error instanceof Error ? error.message : String(error)}`] };
    }
  });

  // --------------------------------------------------------------- picker
  handle(IPC.exploration, id => readExploration(ctx.db, id));
  handle(IPC.activityReport, (id, day, unit) => {
    if (typeof id !== 'number' || typeof day !== 'string' ||
        (unit !== 'week' && unit !== 'month' && unit !== 'year')) throw Error('统计参数无效');
    return readActivityReport(ctx.db,id,day,unit);
  });
  handle(IPC.gameAlmanac, async day => {
    if (typeof day !== 'string') throw Error('日期无效');
    const { gameAlmanac } = await import('../core/gameAlmanac');
    return gameAlmanac(day);
  });
  handle(IPC.batchCommand, (id, command) =>
    pickerCommand(ctx.db,asInt(id,0),command as import('../core/batch').Command));
  handle(IPC.pickerMeta, (): PickerMeta => {
    const active = ctx.db.getActiveProfile();
    if (!active) {
      return {
        tags: [],
        presets: resolvePresets(new Map()),
        history: [],
        familyPlaytimeUnknown: 0,
        playtimeTrusted: false,
        activeProfileId: null,
      };
    }
    const lib = ctx.db.getLibrary(active.id);
    return {
      tags: ctx.db.listTagsWithCounts(active.id),
      presets: resolvePresets(ctx.db.getPresetTagMap()),
      history: ctx.db.getDrawHistory(active.id),
      familyPlaytimeUnknown: lib.stats.familyPlaytimeUnknown,
      playtimeTrusted: lib.profile.playtimeTrusted,
      activeProfileId: active.id,
    };
  });
  handle(IPC.pickerPreview, (rawFilters): PickerPreview => {
    const active = ctx.db.getActiveProfile();
    if (!active) {
      return { count: 0, basePool: 0, unknownPlaytimeExcluded: 0, familyExcludedFromPool: 0, recentDrawn: 0 };
    }
    return ctx.db.previewPicker(active.id, sanitizeFilters(rawFilters));
  });
  handle(IPC.pickerDraw, (rawFilters, rawOptions): DrawResult => {
    const active = ctx.db.getActiveProfile();
    if (!active) return { ok: false, reason: 'profile_missing', candidateCount: 0 };
    return ctx.db.drawGame(active.id, sanitizeFilters(rawFilters), sanitizeOptions(rawOptions));
  });
  handle(IPC.pickerHistory, (): DrawHistoryItem[] => {
    const active = ctx.db.getActiveProfile();
    return active ? ctx.db.getDrawHistory(active.id) : [];
  });

  // -------------------------------------------------------- games / alias
  handle(IPC.setCloudCheck, (id, appid, value) => ctx.db.setCloudCheck(id, appid, value));
  handle(IPC.setUserState, (rawAppid, rawPatch): GameDetail | null => {
    const active = requireActiveProfile(ctx);
    const appid = asInt(rawAppid, 0);
    ctx.db.setUserState(active.id, appid, sanitizeUserState(rawPatch));
    return ctx.db.getGameDetail(active.id, appid);
  });
  const insights = createInsights(ctx.db.raw(), (id, kind) => requestInsight(ctx.fetchImpl, id, kind),
    (id, data, now) => {
      if (storeCloud(data.metadata)) ctx.db.raw().prepare(`DELETE FROM cloud_checks WHERE appid=?
        AND NOT EXISTS (SELECT 1 FROM store_metadata WHERE appid=? AND updated>=?)`).run(id,id,Math.floor(now/1000));
    });
  handle(IPC.insight,(id,kind,refresh)=>insights(requireActiveProfile(ctx).id,asInt(id),kind,refresh===true));
  handle(IPC.gameDetail, (rawAppid): GameDetail | null => {
    const active = requireActiveProfile(ctx);
    return ctx.db.getGameDetail(active.id, asInt(rawAppid, 0));
  });
  handle(IPC.setAlias, (rawAppid, rawName): AliasMutationResult => {
    try {
      const active = requireActiveProfile(ctx);
      const appid = asInt(rawAppid, 0);
      const res = ctx.db.setManualAlias(active.id, appid, typeof rawName === 'string' ? rawName : '');
      if (!res.ok) return { ok: false, error: res.error };
      return { ok: true, detail: ctx.db.getGameDetail(active.id, appid) };
    } catch (error) {
      return { ok: false, error: error instanceof Error ? error.message : String(error) };
    }
  });
  handle(IPC.deleteAlias, (rawAliasId): AliasMutationResult => {
    try {
      const active = requireActiveProfile(ctx);
      const res = ctx.db.deleteAlias(active.id, asInt(rawAliasId, 0));
      return res.ok ? { ok: true } : { ok: false, error: '别名不存在或已被删除' };
    } catch (error) {
      return { ok: false, error: error instanceof Error ? error.message : String(error) };
    }
  });
  // 只保留最近一次预览的指纹，档案切走再切回、修改内容或格式都必须重新预览。
  let aliasPreview: { token: string; revision: number; digest: string } | undefined;
  const aliasDigest = (format: string, content: string) => createHash('sha256').update(format).update(content).digest('hex');
  handle(IPC.previewAliasImport, (expectedId, rawFormat, rawText): AliasImportPreview => {
    const active = ctx.db.getActiveProfile();
    if (!active || active.id !== expectedId) throw Error('档案已变化，请重新选择文件并预览。');
    const format = rawFormat === 'json' ? 'json' : 'csv';
    const text = typeof rawText === 'string' ? rawText : '';
    const parsed = parseAliasImport(format, text);
    const existing = new Set(ctx.db.getGameAppIds(active.id));
    const valid = parsed.rows.filter((r) => existing.has(r.appid));
    aliasPreview = valid.length ? {
      token: randomUUID(), revision: ctx.db.profileRevision, digest: aliasDigest(format, text),
    } : undefined;
    const missing = parsed.rows.length - valid.length;
    const errors = [...parsed.errors];
    if (missing > 0) errors.push(`${missing} 行指向 AppID 不在当前账号档案中（导入时会跳过）`);
    return {
      ok: valid.length > 0,
      token: aliasPreview?.token,
      totalRows: parsed.rows.length,
      validRows: valid.length,
      errors,
      sample: valid.slice(0, 5).map((r) => ({ appid: r.appid, nameZh: r.nameZh })),
    };
  });
  handle(IPC.importAliases, (expectedId, rawFormat, rawText, token): AliasImportResult => {
    const active = requireActiveProfile(ctx);
    const format = rawFormat === 'json' ? 'json' : 'csv';
    const text = typeof rawText === 'string' ? rawText : '';
    if (!aliasPreview || expectedId !== active.id || token !== aliasPreview.token ||
        ctx.db.profileRevision !== aliasPreview.revision || aliasDigest(format, text) !== aliasPreview.digest) {
      throw Error('档案或别名内容已变化，请重新预览。');
    }
    aliasPreview = undefined;
    const parsed = parseAliasImport(format, text);
    if (parsed.rows.length === 0) {
      return {
        ok: false,
        errors: parsed.errors.length > 0 ? parsed.errors : ['没有可导入的别名记录'],
        imported: 0,
        updated: 0,
        skipped: 0,
        keptManual: 0,
        totalRows: 0,
      };
    }
    const applied = ctx.db.importAliases(active.id, parsed.rows);
    return {
      ...applied,
      ok: applied.imported + applied.updated > 0,
      errors: parsed.errors,
    };
  });
  handle(IPC.exportAliases, (expectedId, rawFormat): AliasExportResult => {
    const active = ctx.db.getActiveProfile();
    if (!active) return { ok: false, error: '请先导入游戏库文件' };
    const format = rawFormat === 'json' ? 'json' : 'csv';
    if (active.id !== expectedId) throw Error('档案已切换，请重新导出。');
    const rows = ctx.db.exportAliases(active.id);
    const stamp = new Date().toISOString().slice(0, 10).replace(/-/g, '');
    return {
      ok: true,
      content: format === 'json' ? buildAliasJson(rows) : buildAliasCsv(rows),
      fileName: `steam-aliases-${stamp}.${format}`,
      count: rows.length,
    };
  });

  // ----------------------------------------------------------------- sync
  handle(IPC.syncTags, async (rawForce, expectedSteamId): Promise<TagSyncSummary> => {
    const active = requireActiveProfile(ctx);
    if (expectedSteamId !== undefined && expectedSteamId !== active.steamid) throw Error('账号已切换，已取消补全');
    const force = rawForce === true;
    if (ctx.tagSyncRunning) {
      return {
        ok: false,
        error: '标签同步正在进行中，请稍候',
        totalGames: ctx.db.countGames(active.id),
        processed: 0,
        succeeded: 0,
        failed: 0,
        failedAppids: [],
        unavailable: 0,
        unavailableAppids: [],
        dictionaryCount: 0,
        dictionaryFallbackCount: 0,
        unknownTagIds: [],
        storeTypes: {},
        partial: false,
        durationMs: 0,
        withTags: 0,
        withoutTags: 0,
        tagsMissing: 0,
        zhNameAvailable: 0,
        missingZhName: 0,
      };
    }
    ctx.tagSyncRunning = true;
    try {
      return await syncStoreData({
        db: ctx.db,
        profileId: active.id,
        fetchImpl: ctx.fetchImpl,
        countryCode: ctx.settings.getStoreCountry(),
        force,
        sleep,
        onProgress: (progress) => ctx.emit(EVENTS.tagSyncProgress, progress),
      });
    } catch (error) {
      return {
        ok: false,
        error: error instanceof Error ? error.message : String(error),
        totalGames: ctx.db.countGames(active.id),
        processed: 0,
        succeeded: 0,
        failed: 0,
        failedAppids: [],
        unavailable: 0,
        unavailableAppids: [],
        dictionaryCount: 0,
        dictionaryFallbackCount: 0,
        unknownTagIds: [],
        storeTypes: {},
        partial: false,
        durationMs: 0,
        withTags: 0,
        withoutTags: 0,
        tagsMissing: 0,
        zhNameAvailable: 0,
        missingZhName: 0,
      };
    } finally {
      ctx.tagSyncRunning = false;
    }
  });
  handle(IPC.browserLibrary, (id, ids, confirm) => browserLibrary(ctx.db, id, ids, confirm));
  handle(IPC.syncOwned, async (rawRequest): Promise<OwnedSyncSummary> => {
    const rec = (rawRequest && typeof rawRequest === 'object' ? rawRequest : {}) as {
      apiKey?: unknown;
      remember?: unknown;
      steamid?: unknown;
      createProfile?: unknown;
      expectedProfileId?: unknown;
    };
    const active = ctx.db.getActiveProfile();
    if (rec.expectedProfileId !== (active?.id ?? null)) return emptyOwnedSummary('档案已切换，请重新打开同步页面。');
    const allowDirectBuild = rec.createProfile === true || !active;
    const requestedSteamId = typeof rec.steamid === 'string' ? rec.steamid.trim() : '';
    const targetSteamId = requestedSteamId || active?.steamid || '';
    if (!targetSteamId) {
      return emptyOwnedSummary('请先选择本机检测到的 Steam 账号，或输入 17 位 SteamID64。');
    }
    const providedKey = typeof rec.apiKey === 'string' ? rec.apiKey.trim() : '';
    if (active && active.steamid !== targetSteamId && !allowDirectBuild) {
      return emptyOwnedSummary('请切换到对应档案，或选择直接建立该账号的游戏库。');
    }
    const authorization = ctx.settings.keyAuthorization;
    const apiKey = providedKey || ctx.settings.resolveApiKey(targetSteamId);
    if (!apiKey) {
      return {
        ...emptyOwnedSummary('请先填写 Steam Web API Key（在 https://steamcommunity.com/dev/apikey 获取）。'),
        playtimeTrusted: active?.playtimeTrusted ?? false,
      };
    }
    const summary = await syncOwnedGames({
      db: ctx.db,
      profileId: active && active.steamid === targetSteamId ? active.id : null,
      fetchImpl: ctx.fetchImpl,
      apiKey,
      steamid: targetSteamId,
      allowDirectBuild,
      authorization,
      networkIssue: () => ctx.settings.networkIssue,
    });
    if (summary.ok && providedKey && summary.profileId && summary.profileId === ctx.db.getActiveProfile()?.id
        && !authorization.aborted) {
      if (rec.remember === true) {
        const hadSavedKey = ctx.settings.hasStoredApiKey;
        try {
          ctx.settings.storeApiKey(providedKey, summary.profileId);
        } catch {
          ctx.settings.useApiKeyThisSession(providedKey, summary.profileId);
          summary.message = (summary.message ?? '同步成功。') + '新 API Key 未能加密保存，仅本次运行可用。' +
            (hadSavedKey ? '以前保存的密钥仍在本机。' : '');
        }
      } else {
        ctx.settings.useApiKeyThisSession(providedKey, summary.profileId);
      }
    }
    return summary;
  });
  handle(IPC.clearApiKey, (): BootstrapData => {
    ctx.settings.clearApiKey();
    return buildBootstrap(ctx);
  });

  // ---------------------------------------------------------------- steam
  handle(IPC.steamOpenLogin, (): SteamStatus => ctx.steam.openLogin());
  handle(IPC.steamSync, async (): Promise<SteamSyncResult> => {
    const result = await ctx.steam.syncEmbedded();
    const country = ctx.steam.consumeDetectedCountry();
    if (country && /^[A-Z]{2}$/.test(country)) {
      try {
        ctx.settings.setStoreCountry(country);
      } catch {
        /* ignore */
      }
    }
    return { ...result, detectedCountry: country };
  });
  handle(IPC.steamSyncSilent, async (): Promise<SteamSyncResult> => {
    const result = await ctx.steam.syncSilent();
    const country = ctx.steam.consumeDetectedCountry();
    if (country && /^[A-Z]{2}$/.test(country)) {
      try {
        ctx.settings.setStoreCountry(country);
      } catch {
        /* ignore */
      }
    }
    return { ...result, detectedCountry: country };
  });
  // 不把未选择的本机账号编号送入渲染进程。条目在同一安装目录内可重复列举。
  let accountRoot: string | null = null;
  const accountTokens = new Map<string, string>();
  handle(IPC.localAccounts, (): LocalSteamAccount[] => {
    const root = ctx.locateSteam();
    if (root !== accountRoot) {
      accountRoot = root;
      accountTokens.clear();
    }
    const accounts = discoverLocalSteamAccounts(root);
    const ids = new Set(accounts.map(a => a.steamid));
    for (const id of accountTokens.keys()) if (!ids.has(id)) accountTokens.delete(id);
    return accounts.map(({ steamid, personaName, steamidMasked }) => {
      const token = accountTokens.get(steamid) ?? randomUUID();
      accountTokens.set(steamid, token);
      return { token, personaName, steamidMasked };
    });
  });
  function selectedAccount(token: unknown) {
    const root = ctx.locateSteam();
    const steamid = typeof token === 'string' && root && root === accountRoot
      ? discoverLocalSteamAccounts(root).find(a => accountTokens.get(a.steamid) === token)?.steamid
      : undefined;
    if (!steamid) throw Error('本机账号列表已变化，请重新选择。');
    return { steamid, steamRoot: root };
  }
  handle(IPC.resolveLocalAccount, token => selectedAccount(token).steamid);
  handle(IPC.localQuickSync, async (token, rawSyncHidden): Promise<LocalQuickSyncResult> => {
    const { steamid, steamRoot } = selectedAccount(token);
    const syncHidden = typeof rawSyncHidden === 'boolean' ? rawSyncHidden : ctx.settings.getSyncHiddenGames();
    const res = runLocalQuickSync({
      steamRoot,
      steamRootOverride: ctx.settings.getSteamRootOverride(),
      db: ctx.db,
      steamid,
      syncHidden,
    });
    if (res.ok) {
      try {
        await ctx.coverCache.command('scan');
      } catch {
        /* ignore */
      }
    }
    return res;
  });
  handle(IPC.syncHidden, (): HiddenSyncResult => {
    const active = requireActiveProfile(ctx);
    return syncHiddenGamesForProfile(ctx.locateSteam(), ctx.db, active.id, active.steamid);
  });
  handle(IPC.testNetwork, async (): Promise<NetworkDiagnosticResult> => {
    const probe = async (url: string): Promise<{ ok: boolean; ms: number | null; error?: string }> => {
      const t0 = Date.now();
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), 10000);
      try {
        const res = await ctx.fetchImpl(url, {
          method: 'GET',
          headers: { Accept: 'application/json, text/html, */*' },
          signal: ctrl.signal,
        });
        clearTimeout(timer);
        const ms = Date.now() - t0;
        if (res.status >= 500) return { ok: false, ms, error: `HTTP ${res.status}` };
        return { ok: true, ms };
      } catch (err) {
        clearTimeout(timer);
        return {
          ok: false,
          ms: null,
          error: err instanceof Error ? (err.name === 'AbortError' ? '连接超时（10s）' : err.message) : String(err),
        };
      }
    };
    const [storeRes, apiRes] = await Promise.all([
      probe('https://store.steampowered.com/about/'),
      probe('https://api.steampowered.com/ISteamWebAPIUtil/GetServerInfo/v1/'),
    ]);
    return {
      ok: storeRes.ok && apiRes.ok,
      proxyMode: ctx.settings.getProxyMode(),
      proxyUrl: ctx.settings.getProxyUrl(),
      storeOk: storeRes.ok,
      storeMs: storeRes.ms,
      storeError: storeRes.error,
      apiOk: apiRes.ok,
      apiMs: apiRes.ms,
      apiError: apiRes.error,
    };
  });
  handle(IPC.oneClickSync, async (): Promise<OneClickSyncResult> => {
    const emitStep = (step: OneClickSyncProgress['step'], stepIndex: number, message: string) => {
      ctx.emit(EVENTS.oneClickProgress, { step, stepIndex, totalSteps: 5, message });
    };
    const warnings: string[] = [];
    let librarySource: OneClickSyncResult['librarySource'] = 'none';
    let libraryMessage = '';
    let addedGames = 0;

    // Step 1: 尝试静默复用内嵌登录态 -> 退回 Web API 直连 -> 退回本机 VDF -> 沿用当前档案
    emitStep('library', 1, '第 1/5 步：正在检查并同步最新的 Steam 游戏清单……');
    const revision = ctx.db.profileRevision;
    const authorization = ctx.settings.keyAuthorization;
    const silent = await ctx.steam.syncSilent();
    // 取消或写入失败均为终止结果。不要再尝试其他来源，也不继续改标签、安装与隐藏记录。
    const stop = (message: string): OneClickSyncResult => {
      emitStep('done', 5, message);
      return {
        ok: false, error: message, libraryMessage: message, librarySource: 'none',
        addedGames: 0, installedMatched: 0, hiddenSynced: 0, tagsSucceeded: 0,
        tagsFailed: 0, localCoversReused: 0, warnings,
      };
    }
    if (silent.code === 'cancelled' || silent.code === 'save_failed') return stop(silent.message ?? '游戏库未更新。');
    if (!silent.ok && (ctx.db.profileRevision !== revision || authorization.aborted)) {
      return stop('档案或授权已变化，本次同步已取消。');
    }
    if (silent.ok) {
      librarySource = 'silent_steam';
      addedGames = silent.diff?.added ?? 0;
      libraryMessage = `已用保存的登录状态更新游戏库（当前共 ${silent.diff?.totalAfter ?? 0} 款，新增 ${addedGames} 款）`;
      const country = ctx.steam.consumeDetectedCountry();
      if (country && /^[A-Z]{2}$/.test(country)) {
        try {
          ctx.settings.setStoreCountry(country);
        } catch {
          /* ignore */
        }
      }
    } else if (silent.code === 'account_mismatch') {
      warnings.push(silent.message ?? '内嵌登录会话与当前档案账号不一致，未自动覆盖，请在下方确认切换。');
    } else {
      const activeBefore = ctx.db.getActiveProfile();
      const apiKey = activeBefore && ctx.settings.resolveApiKey(activeBefore.steamid);
      const fallbackSteamId = activeBefore?.steamid;
      if (apiKey && fallbackSteamId) {
        const owned = await syncOwnedGames({
          db: ctx.db,
          profileId: activeBefore?.id ?? null,
          fetchImpl: ctx.fetchImpl,
          apiKey,
          steamid: fallbackSteamId,
          allowDirectBuild: true,
          authorization,
          networkIssue: () => ctx.settings.networkIssue,
        });
        if (owned.cancelled) return stop(owned.error ?? '已取消同步。');
        if (owned.ok) {
          librarySource = 'web_api';
          addedGames = owned.addedGames ?? 0;
          libraryMessage = owned.message ?? '已通过 Steam Web API 更新自己购买的游戏与精确时长';
        } else if (owned.error) {
          warnings.push(owned.error);
        }
      }
      if (librarySource === 'none') {
        if (activeBefore) {
          // 若已有档案，顺手增量合并本机新安装的 .acf 游戏
          const localRes = runLocalQuickSync({
            steamRoot: ctx.locateSteam(),
            steamRootOverride: ctx.settings.getSteamRootOverride(),
            db: ctx.db,
            steamid: activeBefore.steamid,
            syncHidden: false,
          });
          if (localRes.ok && (localRes.diff?.added ?? 0) > 0) {
            librarySource = 'local_vdf';
            addedGames = localRes.diff?.added ?? 0;
            libraryMessage = `已从本机新安装记录补充 ${addedGames} 款游戏`;
          } else {
            librarySource = 'existing';
            libraryMessage = '沿用当前本地档案清单（登录一次内嵌 Steam 或配置 API Key 后即可自动拉取新购未安装游戏）';
          }
        }
      }
    }

    const active = ctx.db.getActiveProfile();
    if (!active) {
      emitStep('done', 5, '请先选择本机账号、登录 Steam 或导入游戏库文件。');
      return {
        ok: false,
        error: '尚未建立账号档案：请先通过本机免登录建库、内嵌登录、Web API 或游戏库文件建立档案。',
        librarySource: 'none',
        libraryMessage: '未找到可用账号',
        addedGames: 0,
        installedMatched: 0,
        hiddenSynced: 0,
        tagsSucceeded: 0,
        tagsFailed: 0,
        localCoversReused: 0,
        warnings,
      };
    }

    // Step 2: 扫描本机安装状态
    emitStep('install', 2, '第 2/5 步：正在扫描本机 Steam 安装状态……');
    const scanRes = ctx.scanAndStoreInstall();
    const installedMatched = scanRes.install.matchedProfileGames ?? 0;

    // Step 3: 同步本机隐藏游戏（按设置开关）
    let hiddenSynced = 0;
    emitStep('hidden', 3, '第 3/5 步：正在检查本机 Steam 隐藏游戏标记……');
    if (ctx.settings.getSyncHiddenGames()) {
      const hid = syncHiddenGamesForProfile(ctx.locateSteam(), ctx.db, active.id, active.steamid);
      if (hid.ok) hiddenSynced = hid.newlyBlacklisted;
    }

    // Step 4: 差量同步新增/缺失游戏的商店标签与简中名
    let tagsSucceeded = 0;
    let tagsFailed = 0;
    emitStep('tags', 4, '第 4/5 步：正在补齐缺失的商店标签与官方中文名……');
    if (!ctx.tagSyncRunning) {
      ctx.tagSyncRunning = true;
      try {
        const tagSummary = await syncStoreData({
          db: ctx.db,
          profileId: active.id,
          fetchImpl: ctx.fetchImpl,
          countryCode: ctx.settings.getStoreCountry(),
          force: false,
          sleep,
          onProgress: (p) => {
            ctx.emit(EVENTS.tagSyncProgress, p);
            if (p.total > 0) {
              emitStep('tags', 4, `第 4/5 步：同步商店标签与中文名（${p.done}/${p.total}）……`);
            }
          },
        });
        tagsSucceeded = tagSummary.succeeded;
        tagsFailed = tagSummary.failed;
        if (!tagSummary.ok && tagSummary.error) {
          warnings.push(`标签同步提示：${tagSummary.error}`);
        }
      } catch (err) {
        warnings.push(`标签同步异常：${err instanceof Error ? err.message : String(err)}`);
      } finally {
        ctx.tagSyncRunning = false;
      }
    }

    // Step 5: 扫描复用本机 Steam 客户端封面缓存
    let localCoversReused = 0;
    emitStep('images', 5, '第 5/5 步：正在扫描复用本机 Steam 客户端封面缓存……');
    try {
      const imgStatus = await ctx.coverCache.command('scan');
      localCoversReused = imgStatus.steamFiles ?? 0;
    } catch {
      /* ignore */
    }

    emitStep('done', 5, '一键同步完成');
    return {
      ok: true,
      librarySource,
      libraryMessage,
      addedGames,
      installedMatched,
      hiddenSynced,
      tagsSucceeded,
      tagsFailed,
      localCoversReused,
      warnings,
    };
  });
  handle(IPC.steamLogout, async (): Promise<SteamStatus> => ctx.steam.logout());
  handle(IPC.steamStatus, (): SteamStatus => ctx.steam.getStatus());
  handle(IPC.steamApplyPending, async (): Promise<SteamSyncResult> => {
    const result = ctx.steam.applyPendingReport();
    return result;
  });
  handle(IPC.steamDiscardPending, (): SteamStatus => {
    ctx.steam.discardPendingReport();
    return ctx.steam.getStatus();
  });

  // ------------------------------------------------- P2-4 中文名补全队列

  handle(IPC.nameQueue, (): NameQueueResponse => {
    const active = requireActiveProfile(ctx);
    return ctx.db.getNameQueue(active.id);
  });

  handle(IPC.nameSettings, (rawPatch): NameSettingsResult => {
    const current = readNameSources(ctx);
    if (rawPatch && typeof rawPatch === 'object') {
      const rec = rawPatch as { sources?: unknown };
      if (Array.isArray(rec.sources)) {
        const next = sanitizeNameSources(rec.sources);
        ctx.db.setMeta(NAME_SOURCES_META, JSON.stringify(next));
        return { ok: true, sources: next };
      }
    }
    return { ok: true, sources: current };
  });

  handle(IPC.nameProbe, async (rawRequest): Promise<NameProbeRunResult> => {
    const active = requireActiveProfile(ctx);
    if (ctx.nameProbeAbort) return { ok: false, probed: 0, hits: 0, blockedSources: [], error: '已有查询任务在运行' };

    const rec = (rawRequest && typeof rawRequest === 'object' ? rawRequest : {}) as {
      appids?: unknown;
      sources?: unknown;
      force?: unknown;
    };
    const configured = readNameSources(ctx);
    const sources = Array.isArray(rec.sources) && rec.sources.length > 0 ? sanitizeNameSources(rec.sources) : configured;
    if (sources.length === 0) return { ok: false, probed: 0, hits: 0, blockedSources: [], error: '没有启用任何来源' };

    const gap = ctx.db.listNameGapGames(active.id);
    const gapById = new Map(gap.map((g) => [g.appid, g]));
    const requested = asIntArray(rec.appids);
    const targets = (requested.length > 0 ? requested.map((id) => gapById.get(id)).filter((g): g is NonNullable<typeof g> => !!g) : gap).map(
      (g) => ({ appid: g.appid, nameOriginal: g.nameOriginal }),
    );
    if (targets.length === 0) return { ok: true, probed: 0, hits: 0, blockedSources: [] };

    const force = rec.force === true;
    let toProbe = targets;
    if (!force) {
      const cache = ctx.db.getNameProbeCache(targets.map((t) => t.appid));
      toProbe = targets.filter((t) => {
        const cached = cache.get(t.appid);
        if (!cached) return true;
        // 缓存里缺某个已启用来源的记录 → 仍需补抓。
        return sources.some((s) => !cached.some((c) => c.source === s));
      });
    }

    const controller = new AbortController();
    ctx.nameProbeAbort = controller;
    const emitProgress = (payload: NameProbeProgress): void => ctx.emit(EVENTS.nameProbeProgress, payload);

    let probed = 0;
    let hits = 0;
    let blockedSources: NameSourceId[] = [];
    try {
      emitProgress({
        running: true,
        total: toProbe.length,
        done: 0,
        currentAppid: null,
        hits: 0,
        blockedSources: [],
        message: toProbe.length === 0 ? '全部缺少中文名的游戏都已有缓存，无需重新查询' : `准备查询 ${toProbe.length} 款……`,
        finished: false,
        ok: true,
      });
      const batch = await runNameProbe(toProbe, {
        sources,
        fetchImpl: ctx.fetchImpl,
        signal: controller.signal,
        onProgress: (tick) => {
          probed = tick.done;
          hits = tick.hits;
          blockedSources = tick.blockedSources;
          emitProgress({
            running: true,
            total: tick.total,
            done: tick.done,
            currentAppid: tick.appid,
            hits: tick.hits,
            blockedSources: tick.blockedSources,
            message: `正在查询 ${tick.done}/${tick.total}`,
            finished: false,
            ok: true,
          });
        },
      });
      blockedSources = batch.blockedSources;
      for (const [appid, results] of batch.results) {
        ctx.db.saveNameProbe(active.id, appid, results);
      }
      probed = batch.results.size;
      hits = [...batch.results.values()].filter((list) => list.some((r) => r.outcome === 'hit')).length;
      const aborted = batch.aborted;
      emitProgress({
        running: false,
        total: toProbe.length,
        done: probed,
        currentAppid: null,
        hits,
        blockedSources,
        message: aborted ? '已取消' : `完成：查询 ${probed} 款，找到 ${hits} 款`,
        finished: true,
        ok: true,
      });
      return { ok: true, probed, hits, blockedSources };
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      emitProgress({
        running: false,
        total: toProbe.length,
        done: probed,
        currentAppid: null,
        hits,
        blockedSources,
        message: `查询失败：${message}`,
        finished: true,
        ok: false,
      });
      return { ok: false, probed, hits, blockedSources, error: message };
    } finally {
      ctx.nameProbeAbort = null;
    }
  });

  handle(IPC.nameProbeCancel, (): { ok: boolean } => {
    ctx.nameProbeAbort?.abort();
    return { ok: true };
  });

  handle(IPC.nameAccept, (rawIds): NameAcceptResult => {
    const active = requireActiveProfile(ctx);
    return ctx.db.acceptNameCandidates(active.id, asIntArray(rawIds));
  });

  handle(IPC.nameSetStatus, (rawIds, rawStatus): NameAcceptResult => {
    const active = requireActiveProfile(ctx);
    const status: NameCandidateStatus = rawStatus === 'ignored' ? 'ignored' : 'pending';
    return ctx.db.setNameCandidateStatus(active.id, asIntArray(rawIds), status);
  });

  handle(IPC.nameClear, (): { ok: boolean; removed: number } => {
    const active = requireActiveProfile(ctx);
    return ctx.db.clearNameCandidates(active.id);
  });
}

export { buildBootstrap };
