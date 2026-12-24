/** 本机零登录 Steam 账号发现、离线快启快照生成与隐藏游戏同步。 */
import fs from 'node:fs';
import path from 'node:path';
import {
  parseCloudHiddenAndCollectionApps,
  parseLocalConfigApps,
  parseLoginUsers,
} from '../core/vdf';
import { maskSteamId } from '../core/snapshot';
import type {
  FamilySnapshot,
  HiddenSyncResult,
  LocalQuickSyncResult,
  LocalSteamAccount,
  ProbeApp,
} from '../shared/types';
import type { AppDatabase } from './db';
import { scanInstalledGames } from './installScanner';

function steamIdToAccount32(steamid: string): string | null {
  if (!/^7656\d{13}$/.test(steamid)) return null;
  const id32 = BigInt(steamid) - 76561197960265728n;
  if (id32 <= 0n || id32 > 4294967295n) return null;
  return String(id32);
}

function readTextIfExists(filePath: string): string {
  try {
    if (fs.existsSync(filePath) && fs.statSync(filePath).isFile()) {
      return fs.readFileSync(filePath, 'utf8');
    }
  } catch {
    /* ignore */
  }
  return '';
}

export interface LocalAccountData {
  localApps: Map<number, { playtimeMinutes: number; lastPlayed: number }>;
  hiddenAppids: Set<number>;
  collectionAppids: Set<number>;
}

export function readLocalAccountData(steamRoot: string | null, steamid: string): LocalAccountData {
  const localApps = new Map<number, { playtimeMinutes: number; lastPlayed: number }>();
  const hiddenAppids = new Set<number>();
  const collectionAppids = new Set<number>();
  if (!steamRoot) return { localApps, hiddenAppids, collectionAppids };

  const id32 = steamIdToAccount32(steamid);
  if (!id32) return { localApps, hiddenAppids, collectionAppids };

  const configDir = path.join(steamRoot, 'userdata', id32, 'config');
  const localVdf = readTextIfExists(path.join(configDir, 'localconfig.vdf'));
  if (localVdf) {
    for (const entry of parseLocalConfigApps(localVdf)) {
      localApps.set(entry.appid, {
        playtimeMinutes: entry.playtimeMinutes,
        lastPlayed: entry.lastPlayed,
      });
      if (entry.hidden) hiddenAppids.add(entry.appid);
    }
  }

  const cloudJson = readTextIfExists(path.join(configDir, 'cloudstorage', 'cloud-storage-namespace-1.json'));
  if (cloudJson) {
    const parsed = parseCloudHiddenAndCollectionApps(cloudJson);
    for (const id of parsed.hiddenAppids) hiddenAppids.add(id);
    for (const id of parsed.collectionAppids) collectionAppids.add(id);
  }

  return { localApps, hiddenAppids, collectionAppids };
}

/** 扫描本机 <SteamRoot>/config/loginusers.vdf 与 userdata 目录，自动发现登录过的 Steam 账号。 */
export function discoverLocalSteamAccounts(
  steamRoot: string | null,
  db: AppDatabase,
  steamRootOverride = '',
): LocalSteamAccount[] {
  if (!steamRoot) return [];
  const loginText = readTextIfExists(path.join(steamRoot, 'config', 'loginusers.vdf'));
  const users = parseLoginUsers(loginText);

  // 若 loginusers.vdf 缺失，尝试从 userdata/<id32> 反推 SteamID64
  if (users.length === 0) {
    try {
      const userdataDir = path.join(steamRoot, 'userdata');
      if (fs.existsSync(userdataDir) && fs.statSync(userdataDir).isDirectory()) {
        for (const entry of fs.readdirSync(userdataDir, { withFileTypes: true })) {
          if (!entry.isDirectory() || !/^\d{1,10}$/.test(entry.name)) continue;
          const id32 = BigInt(entry.name);
          if (id32 <= 0n || id32 > 4294967295n) continue;
          const steamid = String(76561197960265728n + id32);
          users.push({
            steamid,
            accountName: '',
            personaName: `本机账号 ${entry.name}`,
            mostRecent: false,
            timestamp: 0,
          });
        }
      }
    } catch {
      /* ignore */
    }
  }

  const scan = scanInstalledGames({ steamRootOverride: steamRootOverride || steamRoot });
  const installedCount = scan.entries.length;

  return users.map((u) => {
    const data = readLocalAccountData(steamRoot, u.steamid);
    const uniqueAppIds = new Set<number>([
      ...scan.entries.map((e) => e.appid),
      ...data.localApps.keys(),
      ...data.collectionAppids,
    ]);
    return {
      steamid: u.steamid,
      steamidMasked: maskSteamId(u.steamid),
      accountName: u.accountName,
      personaName: u.personaName,
      mostRecent: u.mostRecent,
      lastLoginAt: u.timestamp,
      localAppCount: Math.max(installedCount, uniqueAppIds.size),
      hiddenCount: data.hiddenAppids.size,
      hasExistingProfile: !!db.getProfileBySteamid(u.steamid),
    };
  });
}

/** 将本机 Steam 客户端隐藏游戏同步到当前档案的抽选黑名单（只增不清手动黑名单）。 */
export function syncHiddenGamesForProfile(
  steamRoot: string | null,
  db: AppDatabase,
  profileId: number,
  steamid: string,
): HiddenSyncResult {
  if (!steamRoot) {
    return { ok: false, hiddenFound: 0, newlyBlacklisted: 0, error: '未找到本机 Steam 目录' };
  }
  const data = readLocalAccountData(steamRoot, steamid);
  if (data.hiddenAppids.size === 0) {
    return {
      ok: true,
      hiddenFound: 0,
      newlyBlacklisted: 0,
      message: '未在本机 Steam 配置中检测到已隐藏的游戏。',
    };
  }
  const lib = db.getLibrary(profileId);
  const byId = new Map(lib.games.map((g) => [g.appid, g]));
  let newlyBlacklisted = 0;
  for (const appid of data.hiddenAppids) {
    const game = byId.get(appid);
    if (game && !game.blacklisted) {
      db.setUserState(profileId, appid, { blacklisted: true });
      newlyBlacklisted++;
    }
  }
  return {
    ok: true,
    hiddenFound: data.hiddenAppids.size,
    newlyBlacklisted,
    message: `本机共检测到 ${data.hiddenAppids.size} 款 Steam 隐藏游戏，本次新加入抽选排除（黑名单）${newlyBlacklisted} 款。`,
  };
}

/** 零登录离线快启：合并本机已安装 .acf + localconfig 游玩记录 + 收藏夹记录（若已有档案则无损增量合并）。 */
export function runLocalQuickSync(opts: {
  steamRoot: string | null;
  steamRootOverride?: string;
  db: AppDatabase;
  steamid: string;
  syncHidden?: boolean;
}): LocalQuickSyncResult {
  const { steamRoot, steamRootOverride = '', db, steamid, syncHidden = true } = opts;
  if (!/^7656\d{13}$/.test(steamid)) {
    return { ok: false, error: 'SteamID64 无效（应为 7656 开头的 17 位数字）' };
  }
  if (!steamRoot) {
    return { ok: false, error: '未找到本机 Steam 安装目录，请先在下方指定 Steam 目录。' };
  }

  const scan = scanInstalledGames({ steamRootOverride: steamRootOverride || steamRoot });
  const data = readLocalAccountData(steamRoot, steamid);
  const existingProfile = db.getProfileBySteamid(steamid);
  const existingLib = existingProfile ? db.getLibrary(existingProfile.id) : null;

  const appMap = new Map<number, ProbeApp>();

  // 1) 保留已有档案中的全部游戏（绝不因离线扫描而误删未安装云端游戏）
  if (existingLib) {
    for (const g of existingLib.games) {
      appMap.set(g.appid, {
        appid: g.appid,
        name: g.nameOriginal || g.name,
        sort_as: '',
        owner_steamids: g.ownedByMe ? [steamid] : [steamid],
        owned_by_me: g.ownedByMe,
        exclude_reason: g.excludeReason,
        rt_time_acquired: g.rtTimeAcquired ?? 0,
        rt_last_played: g.lastPlayed ?? 0,
        rt_playtime_raw: g.rtPlaytimeRaw ?? 0,
        app_type: g.appType || 1,
      });
    }
  }

  // 2) 合并本机已安装的 appmanifest_*.acf
  for (const m of scan.entries) {
    const local = data.localApps.get(m.appid);
    const prev = appMap.get(m.appid);
    appMap.set(m.appid, {
      appid: m.appid,
      name: m.name || prev?.name || `App ${m.appid}`,
      sort_as: prev?.sort_as ?? '',
      owner_steamids: prev?.owner_steamids ?? [steamid],
      owned_by_me: prev ? prev.owned_by_me : true,
      exclude_reason: prev?.exclude_reason ?? 0,
      rt_time_acquired: prev?.rt_time_acquired ?? 0,
      rt_last_played: Math.max(prev?.rt_last_played ?? 0, local?.lastPlayed ?? 0, m.lastUpdated ?? 0),
      rt_playtime_raw: Math.max(prev?.rt_playtime_raw ?? 0, local?.playtimeMinutes ?? 0),
      app_type: prev?.app_type ?? 1,
    });
  }

  // 3) 合并 localconfig.vdf 里有游玩记录或收藏夹里出现过的游戏
  const extraIds = new Set<number>([...data.localApps.keys(), ...data.collectionAppids]);
  for (const appid of extraIds) {
    const local = data.localApps.get(appid);
    const prev = appMap.get(appid);
    if (prev) {
      if (local) {
        prev.rt_last_played = Math.max(prev.rt_last_played, local.lastPlayed);
        prev.rt_playtime_raw = Math.max(prev.rt_playtime_raw, local.playtimeMinutes);
      }
      continue;
    }
    // 仅纳入玩过、收藏过或非隐藏的有效条目
    if ((local?.playtimeMinutes ?? 0) > 0 || (local?.lastPlayed ?? 0) > 0 || data.collectionAppids.has(appid)) {
      appMap.set(appid, {
        appid,
        name: `App ${appid}`,
        sort_as: '',
        owner_steamids: [steamid],
        owned_by_me: true,
        exclude_reason: 0,
        rt_time_acquired: 0,
        rt_last_played: local?.lastPlayed ?? 0,
        rt_playtime_raw: local?.playtimeMinutes ?? 0,
        app_type: 1,
      });
    }
  }

  if (appMap.size === 0) {
    return {
      ok: false,
      error: '本机未扫描到已安装或游玩过的 Steam 游戏记录；请使用内嵌登录、Web API 或快照导入。',
    };
  }

  const snapshot: FamilySnapshot = {
    export_kind: 'local_vdf',
    generated_at: new Date().toISOString(),
    steamid,
    family_groupid: existingProfile?.familyGroupId ?? '',
    family_name: existingProfile?.familyName ?? '',
    members: [{ steamid, role: 1, time_joined: 0 }],
    apps: [...appMap.values()],
  };

  const imported = db.importSnapshot(snapshot, {
    source: 'local_vdf',
    playtimeTrusted: true,
  });

  if (scan.summary.ok) {
    db.replaceInstallState(scan.entries, scan.summary.scannedAt);
    db.saveInstallSummary(scan.summary);
  }

  let hiddenSynced = 0;
  if (syncHidden) {
    const h = syncHiddenGamesForProfile(steamRoot, db, imported.profileId, steamid);
    hiddenSynced = h.newlyBlacklisted;
  }

  return {
    ok: true,
    profileId: imported.profileId,
    created: imported.created,
    steamid,
    steamidMasked: maskSteamId(steamid),
    appCount: appMap.size,
    hiddenSynced,
    diff: imported.diff,
    message: `本机离线同步完成：共收录 ${appMap.size} 款游戏（新增 ${imported.diff.added} 款${hiddenSynced ? `，自动排除隐藏游戏 ${hiddenSynced} 款` : ''}）。可点“一键同步”联网补齐游戏名与标签。`,
  };
}
