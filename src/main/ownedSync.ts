/** 可选：通过 Steam Web API Key 补充自有游戏时长，并交叉验证 rt_playtime 语义。 */
import type { FetchLike } from '../core/familyGateway';
import type { OwnedSyncSummary } from '../shared/types';
import type { AppDatabase } from './db';
import { fetchOwnedGames, StoreApiError } from './storeApi';

export interface OwnedSyncDeps {
  db: AppDatabase;
  profileId: number;
  fetchImpl: FetchLike;
  apiKey: string;
  steamid: string;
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
    playtimeTrusted: db.getProfile(profileId)?.playtimeTrusted ?? false,
  };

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
    db.addSyncLog(profileId, 'owned_api', startedSec, nowSec(), false, { error: message });
    return { ...base, error: message, message };
  }

  const standardSet = new Set(standard.games.map((g) => g.appid));
  const extras = withFamily.games.filter((g) => !standardSet.has(g.appid));
  const rawMap = db.getRawPlaytimeMap(profileId);

  if (standard.games.length === 0) {
    const message = 'Steam Web API 返回了 0 个自有游戏：请确认 API Key 与当前账号匹配、Steam 隐私设置允许读取游戏详情，且家庭库快照不是空的。';
    db.addSyncLog(profileId, 'owned_api', startedSec, nowSec(), false, { error: message });
    return { ...base, error: message, message };
  }
  // 防止 API Key 属于其它账号：返回的自有游戏应几乎都在当前家庭库快照中。
  const unknownStandard = standard.games.filter((g) => !rawMap.has(g.appid)).length;
  if (unknownStandard >= 5 && unknownStandard / standard.games.length > 0.2) {
    const message = `API 返回的自有游戏有 ${unknownStandard} 个不在当前家庭库快照中，可能 API Key 属于其它 Steam 账号或快照过旧。为避免混入其它账号的数据，本次未写入任何时长。`;
    db.addSyncLog(profileId, 'owned_api', startedSec, nowSec(), false, {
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

  const applied = db.applyOwnedApiSync(profileId, {
    standard: standard.games.map((g) => ({ appid: g.appid, playtime_forever: g.playtime_forever })),
    extras: extras.map((g) => ({ appid: g.appid, playtime_forever: g.playtime_forever })),
    trustDecision,
    syncedAt: nowSec(),
  });

  let message: string;
  if (trustDecision === 'verify') {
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
    message,
  };
  db.addSyncLog(profileId, 'owned_api', startedSec, nowSec(), true, {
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
