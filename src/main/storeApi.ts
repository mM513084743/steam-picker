/** Steam 商店公开 Web API：标签字典、GetItems 标签/简中名、可选 GetOwnedGames。 */
import { artworkPath } from './artworkPaths';
import type { FetchLike } from '../core/familyGateway';

export class StoreApiError extends Error {
  readonly status: number | null;
  readonly urlHost: string;
  constructor(message: string, status: number | null = null, urlHost = 'api.steampowered.com') {
    super(message);
    this.name = 'StoreApiError';
    this.status = status;
    this.urlHost = urlHost;
  }
}

export interface StoreTag {
  tagid: number;
  name: string;
}

export interface StoreTagList {
  tags: StoreTag[];
  versionHash: string | null;
}

type Metadata = import('../shared/types').StoreMetadata;
export function parseMetadata(rec: Record<string, unknown>): Metadata {
  const m: Metadata = {};
  const assets = rec.assets as Record<string, unknown> | undefined;
  if (assets) m.artwork = {
    library_600x900: artworkPath('library_600x900',assets.library_capsule) ?? artworkPath('library_600x900',assets.library_capsule_2x),
    capsule_616x353: artworkPath('capsule_616x353',assets.main_capsule),
  };
  const info = rec.basic_info as Record<string, unknown> | undefined;
  for (const field of ['developers','publishers'] as const){
    const rows=info?.[field];
    if(Array.isArray(rows))m[field]=[...new Set(rows.flatMap(row=>typeof row?.name==='string' && row.name.trim() ? [String(row.name).trim()] : []))];
  }
  if(typeof info?.short_description==='string')m.description=info.short_description.slice(0,1200);
  const zh=(rec.reviews as {summary_language_specific?:Record<string,unknown>})?.summary_language_specific;
  if(zh&&typeof zh.percent_positive==='number'&&zh.percent_positive>=0&&zh.percent_positive<=100&&typeof zh.review_count==='number'&&Number.isSafeInteger(zh.review_count)&&zh.review_count>0){
    m.zhPositive=zh.percent_positive;m.zhCount=zh.review_count;
  }
  const r = (rec.reviews as {summary_filtered?: Record<string,unknown>})?.summary_filtered;
  if (r && typeof r.review_count === 'number' && Number.isSafeInteger(r.review_count) && r.review_count > 0 &&
      typeof r.percent_positive === 'number' && r.percent_positive >= 0 && r.percent_positive <= 100) {
    m.positive = r.percent_positive;
    m.reviews = r.review_count;
    if (typeof r.review_score_label === 'string') m.label = r.review_score_label;
  }
  const cats = rec.categories as Record<string,unknown>;
  if (cats && typeof cats === 'object' && !Array.isArray(cats)) {
    const ids = new Set([cats.feature_categoryids,cats.controller_categoryids,cats.supported_player_categoryids].flatMap(v=>Array.isArray(v)?v:[]));
    m.features = [[30,'创意工坊'],[28,'完全支持手柄'],[18,'部分支持手柄'],[23,'云存档'],[22,'成就'],[1,'多人'],[9,'合作'],[36,'在线对战'],[37,'本地对战'],[38,'在线合作'],[39,'本地合作'],[24,'本地多人'],[44,'远程同乐']].filter(([id])=>ids.has(id)).map(([,name])=>String(name));
  }
  return m;
}
export interface StoreItem {
  metadata?: Metadata;
  appid: number;
  name: string;
  tagids: number[];
  type: string | null;
  visible: number | null;
}

export interface StoreFetchOptions {
  timeoutMs?: number;
  retries?: number;
  retryDelayMs?: number;
  /** 测试注入；默认 setTimeout */
  sleep?: (ms: number) => Promise<void>;
}

const defaultSleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/**
 * Steam 商店 GetItems 接口会对非浏览器 User-Agent（如 curl、node）长时间不响应；
 * 这里使用常规桌面浏览器 UA，避免同步被卡住（不带任何 Cookie 或账号信息）。
 */
export const STORE_BROWSER_USER_AGENT =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

/** EStoreAppType 枚举（steammessages_storebrowse.proto）：0 = Game，其余为 Demo/DLC/原声/软件等。 */
const STORE_APP_TYPES = [
  'game',
  'demo',
  'mod',
  'movie',
  'dlc',
  'guide',
  'software',
  'video',
  'series',
  'episode',
  'hardware',
  'music',
  'beta',
  'tool',
  'advertising',
] as const;

/**
 * GetItems 返回的 type 是枚举数字（0=game，4=dlc，11=music，13=tool…），
 * 也有极少数情况返回字符串。统一归一化为字符串；未知数字保留为 `type_<n>`（视作非游戏）。
 */
export function normalizeStoreType(raw: unknown): string | null {
  if (typeof raw === 'number') {
    if (!Number.isInteger(raw) || raw < 0) return null;
    return STORE_APP_TYPES[raw] ?? `type_${raw}`;
  }
  if (typeof raw === 'string') {
    const trimmed = raw.trim().toLowerCase();
    if (!trimmed) return null;
    if (/^\d+$/.test(trimmed)) {
      const n = Number(trimmed);
      return STORE_APP_TYPES[n] ?? `type_${n}`;
    }
    return trimmed;
  }
  return null;
}

/** 判断 GetItems 条目是否成功（线上实测成功为 success=1，失败为 success=15 且 appid=0）。 */
function isStoreItemSuccess(raw: unknown): boolean {
  if (raw === undefined || raw === null) return true;
  if (raw === false) return false;
  if (typeof raw === 'number') return raw === 1;
  if (typeof raw === 'string') return raw === '1' || raw.toLowerCase() === 'true';
  return true;
}

function isRetryableStatus(status: number): boolean {
  return status === 429 || status === 408 || status >= 500;
}

async function fetchJson(
  fetchImpl: FetchLike,
  url: string,
  opts: StoreFetchOptions & { label: string; sensitive?: boolean; signal?: AbortSignal },
): Promise<{ json: unknown; status: number }> {
  const timeoutMs = opts.timeoutMs ?? 20000;
  const retries = opts.retries ?? 3;
  const retryDelayMs = opts.retryDelayMs ?? 1200;
  const sleep = opts.sleep ?? defaultSleep;
  let lastError: StoreApiError | null = null;

  for (let attempt = 0; attempt <= retries; attempt++) {
    opts.signal?.throwIfAborted();
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout>;
    let cancel: () => void;
    // Electron 收到响应头后，正文仍可能卡住。信号通知连接终止，独立的截止时间保证调用方也能退出。
    const deadline = new Promise<never>((_, reject) => {
      cancel = () => {
        controller.abort();
        reject(new DOMException('请求已停止', 'AbortError'));
      };
      opts.signal?.addEventListener('abort', cancel, { once: true });
      timer = setTimeout(cancel, timeoutMs);
    });
    try {
      const request = async () => {
        const response = await fetchImpl(url, {
          method: 'GET',
          // GetOwnedGames includes the SteamID and key in the URL.
          ...(opts.sensitive && {
            credentials: 'omit', redirect: 'error', cache: 'no-store', referrerPolicy: 'no-referrer',
          }),
          headers: {
            Accept: 'application/json, text/plain, */*',
            'Accept-Language': 'zh-CN,zh;q=0.9,en;q=0.8',
            'User-Agent': STORE_BROWSER_USER_AGENT,
          },
          signal: controller.signal,
        });
        return { response, text: await response.text() };
      };
      const { response, text } = await Promise.race([request(), deadline]);
      if (!response.ok) {
        throw new StoreApiError(`${opts.label} 返回 HTTP ${response.status}`, response.status);
      }
      try {
        return { json: JSON.parse(text) as unknown, status: response.status };
      } catch {
        lastError = new StoreApiError(`${opts.label} 返回了非 JSON 内容`, response.status);
      }
    } catch (error) {
      opts.signal?.throwIfAborted();
      if (error instanceof StoreApiError) {
        if (error.status !== null && !isRetryableStatus(error.status)) throw error;
        lastError = error;
      } else {
        const reason = controller.signal.aborted ? `请求超时（${timeoutMs}ms）` : '未能读取 Steam 响应';
        lastError = new StoreApiError(`${opts.label} 网络失败：${reason}`);
      }
    } finally {
      opts.signal?.removeEventListener('abort', cancel!);
      clearTimeout(timer!);
    }
    if (attempt < retries) await sleep(retryDelayMs * (attempt + 1));
  }
  throw lastError ?? new StoreApiError(`${opts.label} 请求失败`);
}

export async function fetchTagList(
  fetchImpl: FetchLike,
  language: 'schinese' | 'english',
  opts: StoreFetchOptions = {},
): Promise<StoreTagList> {
  const url = `https://api.steampowered.com/IStoreService/GetTagList/v1/?language=${encodeURIComponent(language)}`;
  const { json } = await fetchJson(fetchImpl, url, { ...opts, label: `GetTagList(${language})` });
  const response = (json as { response?: { tags?: unknown; version_hash?: unknown } })?.response;
  if (!response || !Array.isArray(response.tags)) {
    throw new StoreApiError(`GetTagList(${language}) 响应缺少 tags`);
  }
  const tags: StoreTag[] = [];
  for (const raw of response.tags) {
    if (!raw || typeof raw !== 'object') continue;
    const rec = raw as Record<string, unknown>;
    const tagid = Number(rec.tagid);
    const name = typeof rec.name === 'string' ? rec.name : '';
    if (Number.isInteger(tagid) && tagid >= 0 && name) tags.push({ tagid, name });
  }
  if (tags.length === 0) throw new StoreApiError(`GetTagList(${language}) 返回了空标签字典`);
  return {
    tags,
    versionHash: response.version_hash !== undefined && response.version_hash !== null ? String(response.version_hash) : null,
  };
}

export interface StoreItemsOptions extends StoreFetchOptions {
  language?: string;
  countryCode?: string;
  tagCount?: number;
}

export interface StoreItemsBatchResult {
  items: StoreItem[];
  /**
   * 商店明确返回 success≠1（不可用）的 AppID：测试服、地区限制、已下架等。
   * 这类条目不是网络失败，不应计入同步失败或触发整批重试告警。
   */
  unavailableAppids: number[];
}

/** 批量获取商店条目（名称、类型、可见性与前 N 个用户标签）。每批建议 ≤ 50 个 AppID。 */
export async function fetchStoreItemsBatch(
  fetchImpl: FetchLike,
  appids: number[],
  opts: StoreItemsOptions = {},
): Promise<StoreItemsBatchResult> {
  if (appids.length === 0) return { items: [], unavailableAppids: [] };
  const input = {
    ids: appids.map((appid) => ({ appid })),
    context: { language: opts.language ?? 'schinese', country_code: (opts.countryCode ?? 'US').toUpperCase() },
    data_request: { include_tag_count: opts.tagCount ?? 20, include_assets: true, include_basic_info: true, include_reviews: true, include_categories: true },
  };
  const url = `https://api.steampowered.com/IStoreBrowseService/GetItems/v1/?input_json=${encodeURIComponent(JSON.stringify(input))}`;
  const { json } = await fetchJson(fetchImpl, url, { ...opts, label: `GetItems(${appids.length} 个应用)` });
  const response = (json as { response?: { store_items?: unknown } })?.response;
  if (!response || !Array.isArray(response.store_items)) {
    throw new StoreApiError('GetItems 响应缺少 store_items');
  }
  const requested = new Set(appids);
  const items: StoreItem[] = [];
  const unavailable = new Set<number>();
  for (const raw of response.store_items) {
    if (!raw || typeof raw !== 'object') continue;
    const rec = raw as Record<string, unknown>;
    const appid = Number(rec.appid);
    const sourceId = Number(rec.id);
    if (!isStoreItemSuccess(rec.success)) {
      // 线上实测失败条目为 { id: <请求的 appid>, appid: 0, success: 15 }，也可能带 appid
      const key = Number.isInteger(appid) && appid > 0 ? appid : Number.isInteger(sourceId) && sourceId > 0 ? sourceId : 0;
      if (requested.has(key)) unavailable.add(key);
      continue;
    }
    if (!Number.isInteger(appid) || appid <= 0) continue;
    const tagids: number[] = [];
    if (Array.isArray(rec.tagids)) {
      for (const t of rec.tagids) {
        const id = Number(t);
        if (Number.isInteger(id) && id >= 0) tagids.push(id);
      }
    }
    const metadata = parseMetadata(rec);
    if(opts.language&&opts.language!=='schinese'){delete metadata.zhPositive;delete metadata.zhCount;}
    items.push({
      ...(Object.keys(metadata).length ? {metadata} : {}),
      appid,
      name: typeof rec.name === 'string' ? rec.name : '',
      tagids,
      type: normalizeStoreType(rec.type),
      visible: typeof rec.visible === 'boolean' ? (rec.visible ? 1 : 0) : null,
    });
  }
  return { items, unavailableAppids: [...unavailable] };
}

export interface OwnedGame {
  appid: number;
  name: string;
  playtime_forever: number;
  rtime_last_played?: number;
  family_shared: boolean;
}

export interface OwnedGamesResult {
  games: OwnedGame[];
  gameCount: number | null;
}

/** 可选：Web API 获取自有游戏（可带 include_family_licenses=1）。API Key 不写入日志。 */
export async function fetchOwnedGames(
  fetchImpl: FetchLike,
  apiKey: string,
  steamid: string,
  includeFamilyLicenses: boolean,
  opts: StoreFetchOptions & { signal?: AbortSignal } = {},
): Promise<OwnedGamesResult> {
  const params = new URLSearchParams({
    key: apiKey,
    steamid,
    include_appinfo: '1',
    include_played_free_games: '1',
    format: 'json',
  });
  if (includeFamilyLicenses) params.set('include_family_licenses', '1');
  const url = `https://api.steampowered.com/IPlayerService/GetOwnedGames/v1/?${params.toString()}`;
  let json: unknown;
  try {
    ({ json } = await fetchJson(fetchImpl, url, { ...opts, timeoutMs: opts.timeoutMs ?? 25000, retries: opts.retries ?? 2, label: 'GetOwnedGames', sensitive: true }));
  } catch (error) {
    if (error instanceof StoreApiError && (error.status === 401 || error.status === 403)) {
      throw new StoreApiError('Steam 拒绝了 API Key（HTTP 401/403）。请确认 Key 是 32 位十六进制字符，且与当前账号匹配。', error.status);
    }
    throw error;
  }
  const response = (json as { response?: { games?: unknown; game_count?: unknown } })?.response;
  if (!response) throw new StoreApiError('GetOwnedGames 响应格式异常');
  const games: OwnedGame[] = [];
  if (Array.isArray(response.games)) {
    for (const raw of response.games) {
      if (!raw || typeof raw !== 'object') continue;
      const rec = raw as Record<string, unknown>;
      const appid = Number(rec.appid);
      if (!Number.isInteger(appid) || appid <= 0) continue;
      games.push({
        appid,
        name: typeof rec.name === 'string' ? rec.name : '',
        playtime_forever: Math.max(0, Math.trunc(Number(rec.playtime_forever) || 0)),
        rtime_last_played: Math.max(0, Math.trunc(Number(rec.rtime_last_played) || 0)),
        family_shared: rec.family_shared === true || rec.family_shared === 1 || rec.family_shared === '1',
      });
    }
  }
  return {
    games,
    gameCount: response.game_count !== undefined && response.game_count !== null ? Number(response.game_count) : null,
  };
}
