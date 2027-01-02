/** 可选：通过 Steam Web API Key 补充自有游戏时长，并交叉验证 rt_playtime 语义。 */
import { setTimeout as delay } from 'node:timers/promises';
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
  /** Fixed local state from SettingsService, never a transport error or proxy URL. */
  networkIssue?: () => string;
  nowSec?: () => number;
  authorization?: AbortSignal;
}

export async function syncOwnedGames(deps: OwnedSyncDeps): Promise<OwnedSyncSummary> {
  const { db, profileId, fetchImpl, apiKey, steamid } = deps;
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
    return { ...base, error: 'API Key 格式不对：应为 32 位十六进制字符（不要带空格、域名或其他文字）。' };
  }

  const paused = deps.networkIssue?.();
  if (paused) return { ...base, error: paused, message: paused };

  // Changing profile (including a round trip) or revoking the key stops
  // both requests and their retries, even while waiting for a response body.
  const profile = new AbortController();
  const unsubscribe = db.onProfileInvalidated(() => profile.abort());
  const signal = deps.authorization ? AbortSignal.any([profile.signal, deps.authorization]) : profile.signal;
  const sleep = (ms: number) => delay(ms, undefined, { signal });
  const options = { sleep, retries: 1, timeoutMs: 25000, retryDelayMs: 1000, signal };
  const cancelled = () => ({ ...base, cancelled: true, error: '档案或授权已变化，本次同步已取消。' });
  const startedSec = nowSec();
  let standard;
  let withFamily;
  try {
    standard = await fetchOwnedGames(fetchImpl, apiKey, steamid, false, options);
    if (signal.aborted) return cancelled();
    withFamily = await fetchOwnedGames(fetchImpl, apiKey, steamid, true, options);
  } catch (error) {
    if (signal.aborted) return cancelled();
    let message: string;
    const issue = deps.networkIssue?.();
    if (issue) message = issue;
    else if (error instanceof StoreApiError) {
      if (error.status === 401 || error.status === 403) message = error.message;
      else if (/网络失败|请求超时/.test(error.message)) message = '无法连接 Steam Web API，请检查网络或代理后重试。';
      else message = `Steam Web API 调用失败：${error.message}`;
    } else {
      message = 'Steam Web API 调用失败，请稍后重试。';
    }
    if (profileId) db.addSyncLog(profileId, 'owned_api', startedSec, nowSec(), false, { error: message });
    return { ...base, error: message, message };
  } finally {
    unsubscribe();
  }

  if (signal.aborted) return cancelled();
  const standardSet = new Set(standard.games.map((g) => g.appid));
  const extras = withFamily.games.filter((g) => !standardSet.has(g.appid));

  if (standard.games.length === 0) {
    const message = 'Steam Web API 返回了 0 款游戏：请确认 API Key 与该 SteamID 匹配，或把 Steam 个人资料中的「游戏详情」临时设为公开。';
    if (profileId) db.addSyncLog(profileId, 'owned_api', startedSec, nowSec(), false, { error: message });
    return { ...base, error: message, message };
  }

  const existing = db.getProfileBySteamid(steamid);
  if (profileId && existing?.id !== profileId) {
    return { ...base, error: '账号档案已变化，请重新选择账号。' };
  }
  // 对照组只取本次写入前的家庭快照。直连、浏览器及本机合并结果不能作独立证据。
  const before = existing ? db.getRawPlaytimeMap(existing.id) : null;
  const fromFamily = existing?.lastSyncSource === 'embedded' || existing?.lastSyncSource === 'import';
  let targetProfileId = profileId;
  let addedGames = 0;
  let createdProfile = false;
  let totalImported: number | undefined;

  // 若允许 Web API 直连建库（无现成档案，或用户显式选择直连建库/更新自有库）
  if (!targetProfileId || deps.allowDirectBuild) {
    const snapshot = existing ? db.exportSnapshot(existing.id) : null;
    const mergedApps = new Map(snapshot?.apps.map(app => [app.appid, app]));
    const allApiGames = [...standard.games, ...extras];
    for (const g of allApiGames) {
      const isOwn = standardSet.has(g.appid);
      const prev = mergedApps.get(g.appid);
      const owners = new Set(prev?.owner_steamids);
      if (isOwn) owners.add(steamid);
      mergedApps.set(g.appid, {
        appid: g.appid,
        name: g.name || prev?.name || `App ${g.appid}`,
        sort_as: '',
        owner_steamids: [...owners],
        owner_unknown: owners.size === 0,
        family_shared: !owners.size && (g.family_shared || prev?.family_shared === true),
        owned_by_me: isOwn || Boolean(prev?.owned_by_me),
        exclude_reason: prev?.exclude_reason ?? 0,
        rt_time_acquired: prev?.rt_time_acquired ?? 0,
        rt_last_played: Math.max(prev?.rt_last_played ?? 0, g.rtime_last_played ?? 0),
        // 保留原始家庭库样本，精确时长由 applyOwnedApiSync 单独保存。
        rt_playtime_raw: prev?.rt_playtime_raw ?? (isOwn ? g.playtime_forever : 0),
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
      { source: 'web_api' },
    );
    targetProfileId = imported.profileId;
    createdProfile = imported.created;
    totalImported = mergedApps.size;
    addedGames = imported.diff.added;
  }

  // 防止 API Key 属于其它账号：仅在未开启直连建库时拦截未知游戏过多
  const unknownStandard = standard.games.filter((g) => !before?.has(g.appid)).length;
  if (profileId && !deps.allowDirectBuild && unknownStandard >= 5 && unknownStandard / standard.games.length > 0.2) {
    const message = `API 返回的游戏有 ${unknownStandard} 款不在当前游戏库里，可能 API Key 属于其他 Steam 账号，或游戏库文件过旧（如果想把这些新增游戏一并入库，请勾选「同时把新增游戏写入当前库」）。`;
    db.addSyncLog(targetProfileId, 'owned_api', startedSec, nowSec(), false, {
      error: message,
      standardReturned: standard.games.length,
      unknownStandard,
    });
    return { ...base, error: message, message, standardReturned: standard.games.length };
  }

  let checked = 0;
  let matched = 0;
  if (fromFamily) {
    for (const extra of extras) {
      const info = before?.get(extra.appid);
      if (!info || info.ownedByMe || !info.hasOwner || info.rtRaw <= 0) continue;
      checked++;
      if (extra.playtime_forever > 0 && extra.playtime_forever >= info.rtRaw - 60) matched++;
    }
  }
  const trustDecision = matched < checked ? 'reject'
    : checked > 0 && checked === extras.length ? 'verify' : 'inconclusive';

  const applied = db.applyOwnedApiSync(targetProfileId, {
    standard: standard.games,
    extras,
    trustDecision,
    syncedAt: nowSec(),
  });

  let message: string;
  if (deps.allowDirectBuild) {
    message = `${createdProfile ? '已通过 Steam Web API 新建账号档案' : '已通过 Steam Web API 同步自己的游戏库'}：共 ${totalImported ?? standard.games.length} 款游戏（自己拥有 ${standard.games.length} 款${extras.length ? `，额外返回 ${extras.length} 款` : ''}），时长已精确同步。`;
  } else if (trustDecision === 'verify') {
    message = `交叉验证通过：额外返回的 ${checked} 款共享游戏全部与家庭共享时长吻合，已开启「把家庭共享时长算作我的」。`;
  } else if (trustDecision === 'reject') {
    message = `交叉验证未通过：${checked} 款共享游戏中只有 ${matched} 款与家庭共享时长吻合，已关闭「把家庭共享时长算作我的」（保留为未知；自己拥有的游戏仍使用 API 时长）。`;
  } else {
    message = '缺少可供交叉验证的家庭库记录，已更新 API 返回的时长，其他游戏的时长设置保持不变。';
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
    addedGames,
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
