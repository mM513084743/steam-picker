/** 注入到 Electron 内嵌 Steam 商店页面的脚本入口（由 esbuild 打成 IIFE）。 */
import { GatewayError, describeGatewayError, runFamilyExport } from '../core/familyGateway';
import type { FamilySnapshot } from '../shared/types';
import { detectCountryFromCookie, detectSteamIdOnPage, refreshSteamSession } from './browserHelpers';

export interface PageSyncSuccess {
  ok: true;
  report: FamilySnapshot;
  countryCode: string | null;
  pageSteamId: string;
  encoding: string;
  transport: string;
  warnings: string[];
}

export interface PageSyncFailure {
  ok: false;
  code: string;
  message: string;
  diagnostics?: unknown;
  pageSteamId?: string | null;
}

export type PageSyncResult = PageSyncSuccess | PageSyncFailure;

declare global {
  interface Window {
    __steamPickerRunFamilySync?: (steamIdOverride?: string) => Promise<PageSyncResult>;
    __steamPickerDetectPage?: () => Promise<{ steamId: string | null; countryCode: string | null; href: string }>;
  }
}

async function detectPage(): Promise<{ steamId: string | null; countryCode: string | null; href: string }> {
  const f = window.fetch.bind(window);
  const steamId = await detectSteamIdOnPage(f, document, window as unknown as { g_steamID?: string });
  return { steamId, countryCode: detectCountryFromCookie(document.cookie), href: location.href };
}

async function fetchSoloOwnedSnapshot(
  fetchImpl: typeof window.fetch,
  steamId: string,
  baseUrl: string,
): Promise<FamilySnapshot | null> {
  const res = await fetchImpl(`${baseUrl}/dynamicstore/userdata/?t=${Date.now()}`, {
    method: 'GET',
    credentials: 'include',
    headers: { Accept: 'application/json, text/plain, */*' },
  });
  if (!res.ok) return null;
  const data = (await res.json()) as { rgOwnedApps?: unknown };
  if (!data || !Array.isArray(data.rgOwnedApps)) return null;
  const appids = [...new Set(data.rgOwnedApps.map((v) => Number(v)).filter((n) => Number.isInteger(n) && n > 0))];
  if (appids.length === 0) return null;
  return {
    export_kind: 'store_dynamicstore',
    generated_at: new Date().toISOString(),
    steamid: steamId,
    family_groupid: '',
    family_name: '',
    members: [{ steamid: steamId, role: 1, time_joined: 0 }],
    apps: appids.map((appid) => ({
      appid,
      name: `App ${appid}`,
      sort_as: '',
      owner_steamids: [steamId],
      owned_by_me: true,
      exclude_reason: 0,
      rt_time_acquired: 0,
      rt_last_played: 0,
      rt_playtime_raw: 0,
      app_type: 1,
    })),
  };
}

async function runFamilySync(steamIdOverride?: string): Promise<PageSyncResult> {
  const f = window.fetch.bind(window);
  const detected = await detectSteamIdOnPage(f, document, window as unknown as { g_steamID?: string });
  const steamId = steamIdOverride || detected || '';
  if (!steamId) {
    return {
      ok: false,
      code: 'not_logged_in',
      message: '尚未在商店页面检测到已登录的 Steam 账号，请先在登录窗口完成登录。',
      pageSteamId: null,
    };
  }
  try {
    const result = await runFamilyExport({
      fetchImpl: f,
      steamId,
      baseUrl: location.origin,
      refreshSession: () => refreshSteamSession(f),
      onProgress: (msg) => console.log('[steam-picker]', msg),
    });
    return {
      ok: true,
      report: result.report,
      countryCode: detectCountryFromCookie(document.cookie),
      pageSteamId: steamId,
      encoding: result.encoding,
      transport: result.transport,
      warnings: result.warnings,
    };
  } catch (error) {
    const described = describeGatewayError(error);
    if (described.code === 'no_family_group') {
      try {
        const soloReport = await fetchSoloOwnedSnapshot(f, steamId, location.origin);
        if (soloReport && soloReport.apps.length > 0) {
          return {
            ok: true,
            report: soloReport,
            countryCode: detectCountryFromCookie(document.cookie),
            pageSteamId: steamId,
            encoding: 'json',
            transport: 'dynamicstore',
            warnings: ['当前账号未加入 Steam 家庭组，已自动通过商店同源接口同步个人自有游戏库（可继续执行标签同步补齐游戏名称）'],
          };
        }
      } catch {
        /* fallback failed, surface original error below */
      }
    }
    return {
      ok: false,
      code: described.code,
      message: described.message,
      diagnostics: error instanceof GatewayError ? error.diagnostics : undefined,
      pageSteamId: steamId,
    };
  }
}

window.__steamPickerDetectPage = detectPage;
window.__steamPickerRunFamilySync = runFamilySync;
