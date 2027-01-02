/** 极简 Valve KeyValues (VDF/ACF) 文本解析器，用于 libraryfolders.vdf 与 appmanifest_*.acf。 */

export type VdfValue = string | VdfObject;
export interface VdfObject {
  [key: string]: VdfValue;
}

interface Token {
  type: 'string' | 'open' | 'close';
  value?: string;
}

function tokenize(text: string): Token[] {
  const tokens: Token[] = [];
  let i = 0;
  const n = text.length;
  // 去掉 UTF-8 BOM
  if (n > 0 && text.charCodeAt(0) === 0xfeff) i = 1;
  while (i < n) {
    const ch = text[i];
    if (ch === ' ' || ch === '\t' || ch === '\r' || ch === '\n') {
      i++;
      continue;
    }
    if (ch === '/' && text[i + 1] === '/') {
      while (i < n && text[i] !== '\n') i++;
      continue;
    }
    if (ch === '{') {
      tokens.push({ type: 'open' });
      i++;
      continue;
    }
    if (ch === '}') {
      tokens.push({ type: 'close' });
      i++;
      continue;
    }
    if (ch === '"') {
      i++;
      let value = '';
      while (i < n) {
        const c = text[i];
        if (c === '\\' && i + 1 < n) {
          const next = text[i + 1];
          if (next === '\\') value += '\\';
          else if (next === '"') value += '"';
          else if (next === 'n') value += '\n';
          else if (next === 't') value += '\t';
          else value += next;
          i += 2;
          continue;
        }
        if (c === '"') {
          i++;
          break;
        }
        value += c;
        i++;
      }
      tokens.push({ type: 'string', value });
      continue;
    }
    // 未加引号的 token（Steam 的 VDF 偶尔出现，如 #base 或数字）
    let value = '';
    while (i < n && !/[\s{}]/.test(text[i])) {
      value += text[i++];
    }
    if (value) tokens.push({ type: 'string', value });
  }
  return tokens;
}

export function parseVdf(text: string): VdfObject {
  const tokens = tokenize(text);
  let pos = 0;

  function parseObject(expectClose: boolean): VdfObject {
    const obj: VdfObject = {};
    while (pos < tokens.length) {
      const keyTok = tokens[pos];
      if (keyTok.type === 'close') {
        pos++;
        if (expectClose) return obj;
        // 多余的 }：忽略
        continue;
      }
      if (keyTok.type !== 'string') {
        pos++;
        continue;
      }
      const key = keyTok.value ?? '';
      pos++;
      const valTok = tokens[pos];
      if (!valTok) {
        // 没有值的孤立键
        obj[key] = '';
        break;
      }
      if (valTok.type === 'open') {
        pos++;
        obj[key] = parseObject(true);
      } else if (valTok.type === 'string') {
        obj[key] = valTok.value ?? '';
        pos++;
      } else {
        // close：键没有值
        obj[key] = '';
      }
    }
    return obj;
  }

  return parseObject(false);
}

function getObject(obj: VdfObject | undefined, key: string): VdfObject | undefined {
  if (!obj) return undefined;
  // 大小写不敏感匹配（不同 Steam 版本键名大小写可能变化）
  const exact = obj[key];
  if (exact && typeof exact === 'object') return exact;
  const lower = key.toLowerCase();
  for (const k of Object.keys(obj)) {
    if (k.toLowerCase() === lower && typeof obj[k] === 'object') return obj[k] as VdfObject;
  }
  return undefined;
}

function getString(obj: VdfObject | undefined, key: string, fallback = ''): string {
  if (!obj) return fallback;
  const exact = obj[key];
  if (typeof exact === 'string') return exact;
  const lower = key.toLowerCase();
  for (const k of Object.keys(obj)) {
    if (k.toLowerCase() === lower && typeof obj[k] === 'string') return obj[k] as string;
  }
  return fallback;
}

/** 从 libraryfolders.vdf 解析所有库目录（未规范化的原始路径）。 */
export function parseLibraryFolders(text: string): string[] {
  let root: VdfObject;
  try {
    root = parseVdf(text);
  } catch {
    return [];
  }
  const folders = getObject(root, 'libraryfolders');
  if (!folders) return [];
  const paths: string[] = [];
  for (const [key, value] of Object.entries(folders)) {
    if (typeof value === 'object') {
      const p = getString(value, 'path');
      if (p) paths.push(p);
    } else if (/^\d+$/.test(key) && typeof value === 'string' && value) {
      // 旧版 libraryfolders.vdf： "1" "D:\\SteamLibrary"
      paths.push(value);
    }
  }
  return paths;
}

export interface AppManifestFields {
  buildId?:string;
  appid: number;
  name: string;
  stateFlags: number;
  installDir: string;
  sizeOnDisk: number;
  lastUpdated: number;
  bytesDownloaded: number;
  bytesToDownload: number;
}

export function parseAppManifest(text: string): AppManifestFields | null {
  let root: VdfObject;
  try {
    root = parseVdf(text);
  } catch {
    return null;
  }
  const state = getObject(root, 'AppState') ?? root;
  const appid = Number(getString(state, 'appid', ''));
  if (!Number.isInteger(appid) || appid <= 0) return null;
  const buildId = getString(state, 'buildid', '');
  const int = (key: string) => {
    const n = Number(getString(state, key, '0'));
    return Number.isFinite(n) ? Math.trunc(n) : 0;
  };
  return {
    appid,
    name: getString(state, 'name', ''),
    ...(/^[1-9]\d{0,9}$/.test(buildId) ? {buildId} : {}),
    stateFlags: int('StateFlags'),
    installDir: getString(state, 'installdir', ''),
    sizeOnDisk: /^\d+$/.test(getString(state, 'SizeOnDisk', '')) && Number.isSafeInteger(int('SizeOnDisk'))
      ? int('SizeOnDisk') : 0,
    lastUpdated: Math.max(0, int('LastUpdated')),
    bytesDownloaded: Math.max(0, int('BytesDownloaded')),
    bytesToDownload: Math.max(0, int('BytesToDownload')),
  };
}

export interface LoginUserEntry {
  steamid: string;
  personaName: string;
  mostRecent: boolean;
  timestamp: number;
}

/** 解析 <SteamRoot>/config/loginusers.vdf 中记录的本机登录账号。 */
export function parseLoginUsers(text: string): LoginUserEntry[] {
  let root: VdfObject;
  try {
    root = parseVdf(text);
  } catch {
    return [];
  }
  const users = getObject(root, 'users') ?? root;
  const out: LoginUserEntry[] = [];
  for (const [steamid, val] of Object.entries(users)) {
    if (!/^7656\d{13}$/.test(steamid) || !val || typeof val !== 'object') continue;
    const obj = val as VdfObject;
    const nickname = getString(obj, 'PersonaName', '').trim();
    const login = getString(obj, 'AccountName', '').trim().toLowerCase();
    const mr = getString(obj, 'MostRecent', '0').trim().toLowerCase();
    const ts = Number(getString(obj, 'Timestamp', '0'));
    out.push({
      steamid,
      personaName: nickname && nickname.toLowerCase() !== login && !/7656\d{13}/.test(nickname)
        ? nickname : '本机账号',
      mostRecent: mr === '1' || mr === 'true',
      timestamp: Number.isFinite(ts) && ts > 0 ? Math.trunc(ts) : 0,
    });
  }
  return out.sort((a, b) => Number(b.mostRecent) - Number(a.mostRecent) || b.timestamp - a.timestamp);
}

export interface LocalConfigAppEntry {
  appid: number;
  playtimeMinutes: number;
  lastPlayed: number;
  hidden: boolean;
}

/** 解析 userdata/<id32>/config/localconfig.vdf 中的本机应用时长、最近游玩与旧版 Hidden 标记。 */
export function parseLocalConfigApps(text: string): LocalConfigAppEntry[] {
  let root: VdfObject;
  try {
    root = parseVdf(text);
  } catch {
    return [];
  }
  const store = getObject(root, 'UserLocalConfigStore') ?? root;
  const software = getObject(store, 'Software');
  const valve = getObject(software, 'Valve');
  const steam = getObject(valve, 'Steam');
  const apps = getObject(steam, 'apps') ?? getObject(store, 'apps');
  if (!apps) return [];

  const out: LocalConfigAppEntry[] = [];
  for (const [key, val] of Object.entries(apps)) {
    const appid = Number(key);
    if (!Number.isInteger(appid) || appid <= 0 || !val || typeof val !== 'object') continue;
    const obj = val as VdfObject;
    const pt = Number(getString(obj, 'Playtime', '') || getString(obj, 'playtime', '0'));
    const lp = Number(getString(obj, 'LastPlayed', '') || getString(obj, 'lastplayed', '0'));
    const hidRaw = getString(obj, 'Hidden', '') || getString(obj, 'hidden', '0');
    const hidden = hidRaw === '1' || hidRaw.toLowerCase() === 'true';
    out.push({
      appid,
      playtimeMinutes: Number.isFinite(pt) && pt > 0 ? Math.trunc(pt) : 0,
      lastPlayed: Number.isFinite(lp) && lp > 0 ? Math.trunc(lp) : 0,
      hidden,
    });
  }
  return out;
}

/** 从 cloud-storage-namespace-1.json 提取新版 Steam 客户端的隐藏游戏（hidden）与收藏夹包含的全部 AppID。 */
export function parseCloudHiddenAndCollectionApps(text: string): {
  hiddenAppids: number[];
  collectionAppids: number[];
} {
  const hidden = new Set<number>();
  const all = new Set<number>();
  try {
    const entries = JSON.parse(text.replace(/^\uFEFF/, ''));
    if (!Array.isArray(entries)) return { hiddenAppids: [], collectionAppids: [] };
    for (const pair of entries) {
      if (!Array.isArray(pair) || typeof pair[0] !== 'string') continue;
      const [key, entry] = pair;
      if (!key.startsWith('user-collections.') || entry?.is_deleted === true || typeof entry?.value !== 'string') {
        continue;
      }
      let data: Record<string, unknown>;
      try {
        data = JSON.parse(entry.value) as Record<string, unknown>;
      } catch {
        continue;
      }
      const added = Array.isArray(data.added) ? data.added : [];
      const removed = new Set(
        (Array.isArray(data.removed) ? data.removed : []).filter((n): n is number => Number.isInteger(n) && n > 0),
      );
      const isHiddenBucket = key === 'user-collections.hidden' || data.id === 'hidden';
      for (const rawId of added) {
        const id = Number(rawId);
        if (!Number.isInteger(id) || id <= 0 || removed.has(id)) continue;
        if (isHiddenBucket) hidden.add(id);
        else all.add(id);
      }
    }
  } catch {
    /* ignore invalid json */
  }
  return {
    hiddenAppids: [...hidden],
    collectionAppids: [...all],
  };
}
