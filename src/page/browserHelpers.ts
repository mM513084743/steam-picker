/** 在 Steam 商店页面里运行的小工具：识别当前账号、商店地区、会话刷新。 */
import type { FetchLike } from '../core/familyGateway';

const STEAM_ID_RE = /^7656\d{13}$/;

export interface PageWindowLike {
  g_steamID?: string | number;
  SteamUser?: { accountid?: number; steamid?: string };
}

export interface PageDocumentLike {
  documentElement?: { innerHTML?: string };
}

/** 从已登录的商店页 DOM / 全局变量 / /account/ 页面识别 SteamID64。 */
export async function detectSteamIdOnPage(
  fetchImpl: FetchLike,
  doc: PageDocumentLike = typeof document !== 'undefined' ? (document as unknown as PageDocumentLike) : {},
  win: PageWindowLike = typeof window !== 'undefined' ? (window as unknown as PageWindowLike) : {},
): Promise<string | null> {
  const fromGlobal = win.g_steamID ? String(win.g_steamID).trim() : '';
  if (STEAM_ID_RE.test(fromGlobal)) return fromGlobal;

  const html = doc.documentElement?.innerHTML ?? '';
  const domPatterns = [
    /\/profiles\/(7656\d{13})/,
    /g_steamID\s*[=:]\s*["'](7656\d{13})["']/,
    /"steamid"\s*:\s*"?(7656\d{13})"?/,
    /data-steamid=["'](7656\d{13})["']/,
  ];
  for (const pattern of domPatterns) {
    const m = html.match(pattern);
    if (m) return m[1];
  }

  try {
    const response = await fetchImpl('/account/', { credentials: 'include', cache: 'no-store' });
    if (response.ok) {
      const text = await response.text();
      const accountPatterns = [
        /g_steamID\s*=\s*["'](7656\d{13})["']/,
        /data-userinfo-steamid=["'](7656\d{13})["']/,
        /\/profiles\/(7656\d{13})/,
        /"(7656\d{13})"/,
        /\b(7656\d{13})\b/,
      ];
      for (const pattern of accountPatterns) {
        const m = text.match(pattern);
        if (m) return m[1];
      }
    }
  } catch {
    // 识别失败时返回 null，由调用方提示重新登录
  }
  return null;
}

export function detectCountryFromCookie(cookie: string): string | null {
  const m = cookie.match(/(?:^|;\s*)steamCountry=([A-Za-z]{2})(?:%7C|\|)/);
  return m ? m[1].toUpperCase() : null;
}

/**
 * 尝试刷新商店登录会话。接口/参数未公开，失败时返回 false，由页面脚本提示重新登录。
 */
export async function refreshSteamSession(fetchImpl: FetchLike): Promise<boolean> {
  try {
    const response = await fetchImpl('https://login.steampowered.com/jwt/ajaxrefresh', {
      method: 'POST',
      credentials: 'include',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8' },
      body: '',
    });
    return response.ok;
  } catch {
    return false;
  }
}
