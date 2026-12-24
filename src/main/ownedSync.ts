/** 可选：通过 Steam Web API Key 补充自有游戏时长，并交叉验证 rt_playtime 语义。 */
import type { FetchLike } from '../core/familyGateway';
import type { OwnedSyncSummary } from '../shared/types';
import type { AppDatabase } from './db';
import { fetchOwnedGames, StoreApiError } from './storeApi';

export interface OwnedSyncDeps {
  db: AppDatabase;
  profileId: number | null;
  fetchImpl: FetchLike;
  apiKey: string;
  steamid: string;
  /** 允许直接新建或更新自有库档案（无需先有家庭组快照） */
  allowDirectBuild?: boolean;
  sleep?: (ms: number) => Promise<void>;
  nowSec?: () => number;
}

export async function syncOwnedGames(deps: OwnedSyncDeps): Promise<OwnedSyncSummary> {
  const { db, profileId, fetchImpl, apiKey, steamid, sleep } = deps;
  const nowSec = deps.nowSec ?? (() => Math.floor(Date.now() / 1000));
  const base: OwnedSyncSummary = {
    ok: false,
    standardReturned: 0,
    familyReturned: 0,
    extraCount: 0,
    extraPlaytimeChecked: 0,
    extraPlaytimeMatched: 0,
    trustVerified: false,
    updatedOwn: 0,
    updatedShared: 0,
    playtimeTrusted: profileId ? (db.getProfile(profileId)?.playtimeTrusted ?? false) : false,
  };

  if (!/^7656\d{13}$/.test(steamid)) {
    return { ...base, error: '请填写有效的 17 位 SteamID64（以 7656 开头），或选择本机已检测到的 Steam 账号。' };
  }

  if (!/^[0-9A-Fa-f]{32}$/.test(apiKey)) {
    return { ...base, error: 'API Key 格式不对：应为 32 位十六进制字符（不要带空格、域名或其它文字）。' };
  }

  const startedSec = nowSec();
  let standard;
  let withFamily;
  try {
    standard = await fetchOwnedGames(fetchImpl, apiKey, steamid, false, { sleep, retries: 1, timeoutMs: 25000, retryDelayMs: 1000 });
    withFamily = await fetchOwnedGames(fetchImpl, apiKey, steamid, true, { sleep, retries: 1, timeoutMs: 25000, retryDelayMs: 1000 });
  } catch (error) {
    let message: string;
    if (error instanceof StoreApiError) {
      if (error.status === 401 || error.status === 403) message = error.message;
      else if (/网络失败|请求超时/.test(error.message)) message = '无法连接 Steam Web API，请检查网络或代理后重试。';
      else message = `Steam Web API 调用失败：${error.message}`;
    } else {
      message = `Steam Web API 调用失败：${error instanceof Error ? error.message : String(error)}`;
    }
    if (profileId) db.addSyncLog(profileId, 'owned_api', startedSec, nowSec(), false, { error: message });
    return { ...base, error: message, message };
  }

  const standardSet = new Set(standard.games.map((g) => g.appid));
  const extras = withFamily.games.filter((g) => !standardSet.has(g.appid));

  if (standard.games.length === 0) {
    const message = 'Steam Web API 返回了 0 个自有游戏：请确认 API Key 与该 SteamID 匹配，或将 Steam 个人资料中的“游戏详情”临时设为公开。';
    if (profileId) db.addSyncLog(profileId, 'owned_api', startedSec, nowSec(), false, { error: message });
    return { ...base, error: message, message };
  }

  let targetProfileId = profileId;
  let createdProfile = false;
  let totalImported: number | undefined;

  // 若允许 Web API 直连建库（无现成档案，或用户显式选择直连建库/更新自有库）
  if (!targetProfileId || deps.allowDirectBuild) {
    const existing = db.getProfileBySteamid(steamid);
    const existingGames = existing ? new Map(db.getLibrary(existing.id).games.map((g) => [g.appid, g])) : new Map();
    const allApiGames = [...standard.games, ...extras];
    const mergedApps = new Map<number, import('../shared/types').ProbeApp>();

    for (const [appid, prev] of existingGames) {
      mergedApps.set(appid, {
        appid,
        name: prev.nameOriginal || prev.name,
        sort_as: '',
        owner_steamids: [steamid],
        owned_by_me: prev.ownedByMe,
        exclude_reason: prev.excludeReason,
        rt_time_acquired: prev.rtTimeAcquired ?? 0,
        rt_last_played: prev.lastPlayed ?? 0,
        rt_playtime_raw: prev.rtPlaytimeRaw ?? 0,
        app_type: prev.appType || 1,
      });
    }
    for (const g of allApiGames) {
      const isOwn = standardSet.has(g.appid);
      const prev = mergedApps.get(g.appid);
      mergedApps.set(g.appid, {
        appid: g.appid,
        name: g.name || prev?.name || `App ${g.appid}`,
        sort_as: '',
        owner_steamids: [steamid],
        owned_by_me: isOwn || Boolean(prev?.owned_by_me),
        exclude_reason: prev?.exclude_reason ?? 0,
        rt_time_acquired: prev?.rt_time_acquired ?? 0,
        rt_last_played: Math.max(prev?.rt_last_played ?? 0, g.rtime_last_played ?? 0),
        rt_playtime_raw: Math.max(prev?.rt_playtime_raw ?? 0, g.playtime_forever),
        app_type: prev?.app_type ?? 1,
      });
    }

    const imported = db.importSnapshot(
      {
        export_kind: 'web_api',
        generated_at: new Date().toISOString(),
        steamid,
        family_groupid: existing?.familyGroupId ?? '',
        family_name: existing?.familyName ?? '',
        members: [{ steamid, role: 1, time_joined: 0 }],
        apps: [...mergedApps.values()],
      },
      { source: 'web_api', playtimeTrusted: true },
    );
    targetProfileId = imported.profileId;
    createdProfile = imported.created;
    totalImported = mergedApps.size;
  }

  const rawMap = db.getRawPlaytimeMap(targetProfileId);
  // 防止 API Key 属于其它账号：仅在未开启直连建库时拦截未知游戏过多
  const unknownStandard = standard.games.filter((g) => !rawMap.has(g.appid)).length;
  if (!deps.allowDirectBuild && unknownStandard >= 5 && unknownStandard / standard.games.length > 0.2) {
    const message = `API 返回的自有游戏有 ${unknownStandard} 个不在当前家庭库快照中，可能 API Key 属于其它 Steam 账号或快照过旧（若想将新增自有游戏一并入库，请勾选“同时将新增自有游戏写入当前库”）。`;
    db.addSyncLog(targetProfileId, 'owned_api', startedSec, nowSec(), false, {
      error: message,
      standardReturned: standard.games.length,
      unknownStandard,
    });
    return { ...base, error: message, message, standardReturned: standard.games.length };
  }

  let matched = 0;
  for (const extra of extras) {
    const info = rawMap.get(extra.appid);
    // 额外返回的共享游戏应是“我玩过的”：网关 rt_playtime_raw 应 > 0，且与 API 时长同量级。
    if (info && info.rtRaw > 0 && extra.playtime_forever >= info.rtRaw - 60) matched++;
  }
  const checked = extras.length;
  const trustDecision: 'verify' | 'reject' | 'inconclusive' =
    checked === 0 ? 'inconclusive' : matched === checked ? 'verify' : 'reject';

  const applied = db.applyOwnedApiSync(targetProfileId, {
    standard: standard.games.map((g) => ({ appid: g.appid, playtime_forever: g.playtime_forever })),
    extras: extras.map((g) => ({ appid: g.appid, playtime_forever: g.playtime_forever })),
    trustDecision,
    syncedAt: nowSec(),
  });

  let message: string;
  if (deps.allowDirectBuild) {
    message = `${createdProfile ? '已通过 Steam Web API 新建账号档案' : '已通过 Steam Web API 同步自有游戏库'}：共 ${totalImported ?? standard.games.length} 款游戏（自有 ${standard.games.length} 款${extras.length ? `，玩过的家庭共享 ${extras.length} 款` : ''}），时长已精确同步。`;
  } else if (trustDecision === 'verify') {
    message = `交叉验证通过：额外返回的 ${checked} 个共享游戏全部与家庭网关时长吻合，已启用家庭共享时长。`;
  } else if (trustDecision === 'reject') {
    message = `交叉验证未通过：${checked} 个共享游戏中仅 ${matched} 个与网关时长吻合，已关闭家庭共享时长（保留为未知；自有游戏仍使用 API 时长）。`;
  } else {
    message = 'API 未返回额外的家庭共享游戏（可能尚未玩过共享游戏），无法交叉验证 rt_playtime；自有游戏时长已更新。';
  }

  const summary: OwnedSyncSummary = {
    ok: true,
    standardReturned: standard.games.length,
    familyReturned: withFamily.games.length,
    extraCount: extras.length,
    extraPlaytimeChecked: checked,
    extraPlaytimeMatched: matched,
    trustVerified: trustDecision === 'verify',
    updatedOwn: applied.updatedOwn,
    updatedShared: applied.updatedShared,
    playtimeTrusted: applied.playtimeTrusted,
    createdProfile,
    profileId: targetProfileId,
    totalImported,
    message,
  };
  db.addSyncLog(targetProfileId, 'owned_api', startedSec, nowSec(), true, {
    standardReturned: summary.standardReturned,
    familyReturned: summary.familyReturned,
    extraCount: extras.length,
    extraPlaytimeChecked: checked,
    extraPlaytimeMatched: matched,
    trustDecision,
    updatedOwn: applied.updatedOwn,
    updatedShared: applied.updatedShared,
    playtimeTrusted: applied.playtimeTrusted,
  });
  return summary;
}
