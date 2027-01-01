/**
 * Steam 家庭组浏览器网关（/um/FamilyGroups/...）。
 * 纯函数 + 可注入 fetch，既能在 Electron 商店页面里执行，也能被单元测试覆盖。
 */
import type { FamilySnapshot, ProbeApp, ProbeMember } from '../shared/types';
import {
  boolField,
  bytesToBase64,
  decodeMessage,
  firstString,
  firstVarint,
  fixed64Field,
  repeatedIds,
  stringField,
  varintField,
} from './protobuf';

export type FetchLike = (input: string, init?: RequestInit) => Promise<Response>;

export type GatewayErrorCode =
  | 'network'
  | 'session_expired'
  | 'no_family_group'
  | 'empty_library'
  | 'http'
  | 'invalid_response'
  | 'parse';

export interface GatewayDiagnostic {
  attempt: string;
  status?: number;
  contentType?: string;
  bytes?: number;
  redirected?: boolean;
  finalUrl?: string;
  preview?: string;
  error?: string;
  service?: string;
  method?: string;
}

export class GatewayError extends Error {
  readonly code: GatewayErrorCode;
  readonly diagnostics: GatewayDiagnostic[];

  constructor(code: GatewayErrorCode, message: string, diagnostics: GatewayDiagnostic[] = []) {
    super(message);
    this.name = 'GatewayError';
    this.code = code;
    this.diagnostics = diagnostics;
  }
}

export interface UmCallResult {
  bytes: Uint8Array;
  attempt: string;
  diagnostics: GatewayDiagnostic[];
}

export interface FamilyGroupInfo {
  familyGroupId: string;
  isNotMember: boolean;
  members: ProbeMember[];
  rawFieldNumbers: number[];
}

export type IdEncoding = 'varint' | 'fixed64';

export interface FamilyVariantDiagnostic {
  encoding: IdEncoding;
  transport?: string;
  error?: string;
  diagnostics: GatewayDiagnostic[];
}

const textDecoder = new TextDecoder('utf-8', { fatal: false });

export function encodeGroupRequest(steamId: string): Uint8Array {
  return new Uint8Array([...varintField(1, steamId), ...boolField(2, true)]);
}

export function encodeSharedAppsRequest(
  familyGroupId: string,
  steamId: string,
  encoding: IdEncoding,
): Uint8Array {
  const idField = encoding === 'fixed64' ? fixed64Field : varintField;
  return new Uint8Array([
    ...idField(1, familyGroupId), // family_groupid
    ...boolField(2, true), // include_own
    ...boolField(3, true), // include_excluded
    ...boolField(4, true), // include_free
    ...stringField(5, 'schinese'), // language
    ...varintField(6, 10000), // max_apps
    ...boolField(7, false), // include_non_games
    ...idField(8, steamId), // steamid
  ]);
}

export function parseFamilyGroup(bytes: Uint8Array): FamilyGroupInfo {
  const fields = decodeMessage(bytes);
  const familyGroupId = firstVarint(fields, 1);
  const isNotMember = firstVarint(fields, 2, 0n) !== 0n;
  const members: ProbeMember[] = [];
  const groupEntry = (fields.get(8) ?? []).find((e) => e.wire === 2);
  if (groupEntry?.bytes) {
    const group = decodeMessage(groupEntry.bytes);
    for (const memberEntry of group.get(2) ?? []) {
      if (memberEntry.wire !== 2 || !memberEntry.bytes) continue;
      const member = decodeMessage(memberEntry.bytes);
      const steamid = firstVarint(member, 1);
      if (steamid) {
        members.push({
          steamid: steamid.toString(),
          role: Number(firstVarint(member, 2, 0n)),
          time_joined: Number(firstVarint(member, 3, 0n)),
        });
      }
    }
  }
  return {
    familyGroupId: familyGroupId?.toString() ?? '',
    isNotMember,
    members,
    rawFieldNumbers: [...fields.keys()].sort((a, b) => a - b),
  };
}

export function parseSharedApps(bytes: Uint8Array, mySteamId: string): ProbeApp[] {
  const fields = decodeMessage(bytes);
  const apps: ProbeApp[] = [];
  for (const entry of fields.get(1) ?? []) {
    if (entry.wire !== 2 || !entry.bytes) continue;
    const app = decodeMessage(entry.bytes);
    const appid = Number(firstVarint(app, 1, 0n));
    if (!Number.isInteger(appid) || appid <= 0) continue;
    const ownerSteamIds = repeatedIds(app, 2);
    apps.push({
      appid,
      name: firstString(app, 6),
      sort_as: firstString(app, 7),
      owner_steamids: ownerSteamIds,
      ...(ownerSteamIds.length ? {} : { owner_unknown: true }),
      owned_by_me: ownerSteamIds.includes(mySteamId),
      exclude_reason: Number(firstVarint(app, 10, 0n)),
      rt_time_acquired: Number(firstVarint(app, 11, 0n)),
      rt_last_played: Number(firstVarint(app, 12, 0n)),
      rt_playtime_raw: Number(firstVarint(app, 13, 0n)),
      app_type: Number(firstVarint(app, 14, 0n)),
    });
  }
  return apps;
}

function looksLikeHtml(contentType: string, bytes: Uint8Array): boolean {
  if (contentType.includes('text/html') || contentType.includes('application/xhtml')) return true;
  const head = textDecoder.decode(bytes.subarray(0, 64)).trimStart().toLowerCase();
  return head.startsWith('<!doctype html') || head.startsWith('<html') || head.startsWith('<');
}

function combineUrl(baseUrl: string, path: string): string {
  if (!baseUrl) return path;
  return new URL(path, baseUrl.endsWith('/') ? baseUrl : `${baseUrl}/`).toString();
}

async function fetchWithTimeout(
  fetchImpl: FetchLike,
  url: string,
  options: RequestInit,
  timeoutMs: number,
): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetchImpl(url, { ...options, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

/**
 * 调用 /um/{service}/{method}/：先 GET query，再 POST form。
 * 两者都失败时根据结果抛出 session_expired / network / http / invalid_response。
 */
export async function callUm(
  fetchImpl: FetchLike,
  baseUrl: string,
  service: string,
  method: string,
  requestBytes: Uint8Array,
  timeoutMs = 25000,
): Promise<UmCallResult> {
  const encoded = bytesToBase64(requestBytes);
  const path = `/um/${service}/${method}/`;
  const url = (suffix = '') => combineUrl(baseUrl, path) + suffix;
  const attempts: { label: string; url: string; init: RequestInit }[] = [
    {
      label: 'GET query',
      url: url(`?input_protobuf_encoded=${encodeURIComponent(encoded)}`),
      init: { method: 'GET', credentials: 'include', cache: 'no-store' },
    },
    {
      label: 'POST form',
      url: url(),
      init: {
        method: 'POST',
        credentials: 'include',
        cache: 'no-store',
        body: new URLSearchParams({ input_protobuf_encoded: encoded }),
      },
    },
  ];

  const diagnostics: GatewayDiagnostic[] = [];
  let sawAuthFailure = false;
  let sawNetworkFailure = false;

  for (const attempt of attempts) {
    try {
      const response = await fetchWithTimeout(
        fetchImpl,
        attempt.url,
        {
          ...attempt.init,
          headers: { Accept: 'application/octet-stream' },
        },
        timeoutMs,
      );
      const buffer = new Uint8Array(await response.arrayBuffer());
      const contentType = (response.headers.get('content-type') ?? '').toLowerCase();
      const html = looksLikeHtml(contentType, buffer);
      const diag: GatewayDiagnostic = {
        service,
        method,
        attempt: attempt.label,
        status: response.status,
        contentType,
        bytes: buffer.length,
        redirected: response.redirected,
        finalUrl: response.url ? response.url.slice(0, 200) : undefined,
      };
      if (html) {
        diag.preview = textDecoder.decode(buffer.subarray(0, 120)).replace(/\s+/g, ' ').slice(0, 120);
      }
      diagnostics.push(diag);

      if (response.status === 401 || response.status === 403) {
        sawAuthFailure = true;
        continue;
      }
      if (html) {
        // 商店页面未登录时通常会 302 到登录页并返回 HTML。
        sawAuthFailure = true;
        continue;
      }
      if (response.ok && buffer.length > 0) {
        return { bytes: buffer, attempt: attempt.label, diagnostics };
      }
    } catch (error) {
      sawNetworkFailure = true;
      diagnostics.push({
        service,
        method,
        attempt: attempt.label,
        error: error instanceof Error ? `${error.name}: ${error.message}` : String(error),
      });
    }
  }

  if (sawAuthFailure) {
    throw new GatewayError(
      'session_expired',
      `${service}/${method} 返回登录页面或 401，Steam 会话无效/已过期`,
      diagnostics,
    );
  }
  if (sawNetworkFailure) {
    throw new GatewayError('network', `请求 ${service}/${method} 失败：无法连接 Steam 商店`, diagnostics);
  }
  throw new GatewayError('invalid_response', `${service}/${method} 未返回 protobuf 数据`, diagnostics);
}

export interface FamilyExportDeps {
  fetchImpl: FetchLike;
  steamId: string;
  /** 默认 https://store.steampowered.com；浏览器内同源请求也使用该绝对地址 */
  baseUrl?: string;
  /** 会话过期时尝试刷新一次；返回 true 表示已刷新并允许重试 */
  refreshSession?: () => Promise<boolean>;
  onProgress?: (message: string) => void;
  now?: () => Date;
  timeoutMs?: number;
  /** 单元测试可传 0 关闭重试等待 */
  retryDelayMs?: number;
}

export interface FamilyExportResult {
  report: FamilySnapshot;
  encoding: IdEncoding;
  transport: string;
  diagnostics: FamilyVariantDiagnostic[];
  warnings: string[];
}

function defaultSleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function runOnce(deps: Required<Pick<FamilyExportDeps, 'fetchImpl' | 'steamId' | 'baseUrl' | 'timeoutMs' | 'now'>> & { onProgress?: (m: string) => void }): Promise<FamilyExportResult> {
  const { fetchImpl, steamId, baseUrl, timeoutMs, now, onProgress } = deps;
  if (!/^7656\d{13}$/.test(steamId)) {
    throw new GatewayError('parse', 'SteamID64 格式不正确');
  }

  onProgress?.('读取 Steam 家庭信息……');
  const groupResult = await callUm(
    fetchImpl,
    baseUrl,
    'FamilyGroups',
    'GetFamilyGroupForUser',
    encodeGroupRequest(steamId),
    timeoutMs,
  );
  let group: FamilyGroupInfo;
  try {
    group = parseFamilyGroup(groupResult.bytes);
  } catch (error) {
    throw new GatewayError('parse', `解析 Steam 家庭响应失败：${error instanceof Error ? error.message : String(error)}`, groupResult.diagnostics);
  }
  if (!group.familyGroupId || group.familyGroupId === '0' || group.isNotMember) {
    throw new GatewayError('no_family_group', '接口已响应，但当前账号没有 Steam 家庭，或未被识别为成员', groupResult.diagnostics);
  }

  const variants: { encoding: IdEncoding; transport: string; diagnostics: GatewayDiagnostic[]; apps: ProbeApp[] }[] = [];
  const variantErrors: FamilyVariantDiagnostic[] = [];
  const encodings: IdEncoding[] = ['fixed64', 'varint'];

  for (const encoding of encodings) {
    try {
      onProgress?.(`读取共享游戏库（${encoding}）…`);
      const request = encodeSharedAppsRequest(group.familyGroupId, steamId, encoding);
      const result = await callUm(fetchImpl, baseUrl, 'FamilyGroups', 'GetSharedLibraryApps', request, timeoutMs);
      const apps = parseSharedApps(result.bytes, steamId);
      variants.push({ encoding, transport: result.attempt, diagnostics: result.diagnostics, apps });
      if (apps.length > 0) break;
      variantErrors.push({ encoding, transport: result.attempt, diagnostics: result.diagnostics, error: '返回 0 个应用' });
    } catch (error) {
      if (error instanceof GatewayError && (error.code === 'session_expired' || error.code === 'network')) throw error;
      variantErrors.push({
        encoding,
        error: error instanceof Error ? error.message : String(error),
        diagnostics: error instanceof GatewayError ? error.diagnostics : [],
      });
    }
  }

  const best = variants
    .filter((v) => v.apps.length > 0)
    .sort((a, b) => b.apps.length - a.apps.length)[0];

  if (!best) {
    const networkOnly = variantErrors.length > 0 && variantErrors.every((v) => /失败/.test(v.error ?? '') && /连接|network|fetch|abort|timeout/i.test(v.error ?? ''));
    if (networkOnly) {
      throw new GatewayError('network', '读取共享游戏库失败：无法连接 Steam 商店', variantErrors.flatMap((v) => v.diagnostics));
    }
    throw new GatewayError('empty_library', 'Steam 家庭接口已调用，但没有读取到任何共享游戏', variantErrors.flatMap((v) => v.diagnostics));
  }

  const apps = best.apps;
  const own = apps.filter((a) => a.owned_by_me);
  const familyOnly = apps.filter((a) => !a.owned_by_me && a.owner_steamids.length > 0);
  const playableFamilyOnly = familyOnly.filter((a) => a.exclude_reason === 0);
  const excluded = apps.filter((a) => a.exclude_reason !== 0);
  const summary = {
    total_apps: apps.length,
    owned_by_me: own.length,
    family_only: familyOnly.length,
    owner_unknown: apps.length - own.length - familyOnly.length,
    playable_family_only: playableFamilyOnly.length,
    excluded_or_unavailable: excluded.length,
    member_count: group.members.length,
    id_encoding_used: best.encoding,
    transport_used: best.transport,
    sample_family_only: playableFamilyOnly.slice(0, 10).map((a) => ({ appid: a.appid, name: a.name })),
  };

  const diagnostics: FamilyVariantDiagnostic[] = [
    ...variants.map(({ apps: _apps, ...rest }) => rest),
    ...variantErrors,
  ];

  const report: FamilySnapshot = {
    export_kind: 'steam-picker-family-v1',
    generated_at: now().toISOString(),
    steamid: steamId,
    family_groupid: group.familyGroupId,
    family_name: '',
    members: group.members,
    summary,
    apps,
    diagnostics,
  };

  const warnings: string[] = [];
  if (best.encoding !== 'fixed64') warnings.push('固定 64 位编码未返回数据，已回退到 varint 编码');
  if (apps.some((a) => a.owner_steamids.length === 0)) warnings.push('部分应用没有所有者信息');
  if (summary.total_apps < 50) warnings.push(`共享库仅返回 ${summary.total_apps} 个应用，数量偏少，请核对`);

  return { report, encoding: best.encoding, transport: best.transport, diagnostics, warnings };
}

/**
 * 完整导出流程：家庭组信息 → 共享库（fixed64 优先，varint 兜底）→ 快照。
 * 会话过期时可调用 refreshSession 刷新后重试一次；网络错误退避重试一次。
 */
export async function runFamilyExport(deps: FamilyExportDeps): Promise<FamilyExportResult> {
  const normalized = {
    fetchImpl: deps.fetchImpl,
    steamId: deps.steamId,
    baseUrl: deps.baseUrl ?? 'https://store.steampowered.com',
    timeoutMs: deps.timeoutMs ?? 25000,
    now: deps.now ?? (() => new Date()),
    onProgress: deps.onProgress,
  };
  const retryDelayMs = deps.retryDelayMs ?? 1500;
  let refreshed = false;
  let networkRetried = false;

  for (;;) {
    try {
      return await runOnce(normalized);
    } catch (error) {
      if (error instanceof GatewayError && error.code === 'session_expired' && !refreshed && deps.refreshSession) {
        refreshed = true;
        deps.onProgress?.('会话已过期，尝试刷新登录状态…');
        let ok = false;
        try {
          ok = await deps.refreshSession();
        } catch {
          ok = false;
        }
        if (ok) continue;
        throw new GatewayError(
          'session_expired',
          'Steam 登录会话已过期，自动刷新失败，请重新登录 Steam 商店后再试',
          error.diagnostics,
        );
      }
      if (error instanceof GatewayError && error.code === 'network' && !networkRetried) {
        networkRetried = true;
        deps.onProgress?.('网络连接失败，正在重试…');
        if (retryDelayMs > 0) await defaultSleep(retryDelayMs);
        else await Promise.resolve();
        continue;
      }
      throw error;
    }
  }
}

export function describeGatewayError(error: unknown): { code: GatewayErrorCode | 'unknown'; message: string } {
  if (error instanceof GatewayError) {
    switch (error.code) {
      case 'network':
        return { code: error.code, message: '无法连接 Steam 商店（网络不可达、超时或被阻断）。请检查网络或代理设置后重试。' };
      case 'session_expired':
        return { code: error.code, message: 'Steam 登录会话无效或已过期，请在登录窗口重新登录后再试。' };
      case 'no_family_group':
        return { code: error.code, message: '当前账号没有 Steam 家庭，或未被识别为家庭成员。' };
      case 'empty_library':
        return { code: error.code, message: 'Steam 家庭接口已响应，但没有返回共享游戏。请稍后重试，或在 Steam 客户端确认家庭状态。' };
      case 'parse':
        return { code: error.code, message: `解析 Steam 返回数据失败：${error.message}` };
      default:
        return { code: error.code, message: 'Steam 网关返回了无法识别的数据，请稍后重试。' };
    }
  }
  const message = error instanceof Error ? error.message : String(error);
  return { code: 'unknown', message: `同步失败：${message}` };
}
