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
