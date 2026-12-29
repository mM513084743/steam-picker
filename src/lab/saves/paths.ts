import { posix } from 'node:path';
import { validId, type Platform, type SaveGame } from './manifest';

// All paths below are virtual device-relative paths inside a fresh sandbox.
// Nothing resolves HOME, environment variables, Steam credentials or real drives.
export type Device = {
  name: string;
  platform: Platform;
  account: number;
  osUser: string;
  installDir: string;
  // Explicit fixture directories under this game's manual root.
  manual?: string[];
};
export type Location = { anchor: string; folder: string; pattern: string; windows: boolean };
export type Plan = {
  appid: number;
  device: Device;
  locations: Location[];
  skipped: string[];
};

export function safePart(part: string, allowGlob = false) {
  if (
    !part ||
    part.length > 180 ||
    part === '.' ||
    part === '..' ||
    /[. ]$/.test(part) ||
    /[\x00-\x1f\x7f:<>"/\\|]/.test(part) ||
    /^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(part) ||
    (allowGlob ? /[[\]{}()!+@]/.test(part) : /[?*]/.test(part))
  )
    throw Error('路径分量不安全');
  return part;
}
export function segments(relative: string, allowGlob = false) {
  const parts = relative.split('/');
  if (parts.length > 24 || relative.length > 1024) throw Error('路径过长');
  return parts.map((part) => safePart(part, allowGlob));
}

export function planLocations(game: SaveGame, device: Device): Plan {
  const { platform, name, installDir, osUser, account } = device;
  if (!validId(account) || !validId(game.appid) || !['windows', 'linux', 'proton'].includes(platform))
    throw Error('设备参数无效');
  const win = platform !== 'linux';
  const root = 'devices/' + safePart(name);
  const library = root + '/SteamLibrary/steamapps';
  const username = platform === 'proton' ? 'steamuser' : safePart(osUser);
  const home =
    platform === 'linux'
      ? root + '/home/' + username
      : (platform === 'windows' ? root : library + '/compatdata/' + game.appid + '/pfx') +
        '/drive_c/users/' +
        username;
  const anchors: Record<string, string> = {
    base: library + '/common/' + safePart(installDir),
    home,
    userdata: root + '/Steam/userdata/' + account + '/' + game.appid,
  };
  if (win)
    Object.assign(anchors, {
      winAppData: home + '/AppData/Roaming',
      winDocuments: home + '/Documents',
      winLocalAppData: home + '/AppData/Local',
      winLocalAppDataLow: home + '/AppData/LocalLow',
    });
  else Object.assign(anchors, { xdgData: home + '/.local/share', xdgConfig: home + '/.config' });
  const locations: Location[] = [],
    skipped: string[] = [];
  for (const rule of game.rules) {
    if (!(win ? rule.windows : rule.linux)) continue;
    let path = rule.pattern.replaceAll('\\', '/').replace(/\/+$/, '');
    path = path
      .replaceAll('<storeGameId>', String(game.appid))
      .replaceAll('<storeUserId>', String(account))
      .replaceAll('<osUserName>', username)
      .replaceAll('<game>', installDir);
    const userPrefix = '<root>/userdata/' + account + '/' + game.appid + '/';
    if (path.startsWith(userPrefix)) path = '<userdata>/' + path.slice(userPrefix.length);
    const basePrefix = '<root>/steamapps/common/' + installDir + '/';
    if (path.startsWith(basePrefix)) path = '<base>/' + path.slice(basePrefix.length);
    const match = /^<([a-zA-Z]+)>\/(.+)$/.exec(path);
    if (!match || !Object.hasOwn(anchors, match[1])) {
      skipped.push(rule.pattern);
      continue;
    }
    const [, anchor, pattern] = match;
    try {
      const parts = segments(pattern, true);
      // Never enumerate a whole profile, Documents or AppData tree.
      if (!['base', 'userdata'].includes(anchor) && (parts.length < 2 || /[?*]/.test(parts[0])))
        throw Error('范围过宽');
      if (anchor === 'home') {
        const first = parts[0].toLowerCase();
        const offset = first === 'appdata' || first === '.local' ? 2 : 1;
        if (
          !['.config', '.local', 'appdata', 'documents', 'saved games'].includes(first) ||
          (first === '.local' && parts[1] !== 'share') ||
          (first === 'appdata' && !/^(local|locallow|roaming)$/i.test(parts[1])) ||
          !parts[offset] ||
          /[?*]/.test(parts[offset])
        )
          throw Error('范围过宽');
      }
      if (parts.every((p) => /^[*?]+$/.test(p))) throw Error('范围过宽');
      locations.push({ anchor, folder: anchors[anchor], pattern, windows: win });
    } catch {
      skipped.push(rule.pattern);
    }
  }
  for (const dir of device.manual ?? []) {
    const folder = safePart(dir);
    locations.push({
      anchor: 'manual',
      folder: root + '/manual/' + account + '/' + game.appid,
      pattern: folder,
      windows: win,
    });
  }
  return { appid: game.appid, device, locations, skipped };
}

export function matches(location: Location, relative: string) {
  const normalize = (s: string) => (location.windows ? s.toLowerCase() : s);
  // A directory selected by a rule includes its descendants.
  let name = normalize(relative);
  const pattern = normalize(location.pattern);
  do {
    if (posix.matchesGlob(name, pattern)) return true;
    name = posix.dirname(name);
  } while (name !== '.' && name !== '/');
  return false;
}

// Never trust a saved absolute path. Re-evaluate the relative name against
// the *destination's* current accepted rules on every restore.
export function resolveKey(plan: Plan, key: string) {
  const [anchor, ...parts] = segments(key);
  if (!parts.length) throw Error('存档文件名无效');
  const relative = parts.join('/');
  const match = plan.locations.find((l) => l.anchor === anchor && matches(l, relative));
  if (!match) throw Error('目标不在该游戏的存档规则内');
  return match.folder + '/' + relative;
}
