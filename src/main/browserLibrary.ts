import { ownedAppIds, profileNumber, type BrowserPreview } from '../core/browserLibrary';
import { MAX_APPS } from '../core/snapshot';
import type { ProbeApp } from '../shared/types';
import type { AppDatabase } from './db';

// The store file has no verified identity. Preview and commit target the explicitly chosen ID.
export function browserLibrary(db: AppDatabase, input: unknown, raw: unknown, confirm?: unknown): BrowserPreview {
  const steamid = typeof input === 'string' && profileNumber(input);
  if (!steamid) throw Error('请选择账号或填写有效的 SteamID64。');
  const ids = ownedAppIds(raw);
  const profile = db.getProfileBySteamid(steamid);
  const snapshot = profile ? db.exportSnapshot(profile.id) : null;
  const apps = new Map<number, ProbeApp>(snapshot?.apps.map(app => [app.appid, app]));
  const before = apps.size;
  let alsoOwned = 0;
  for (const appid of ids) {
    const previous = apps.get(appid);
    if (previous) {
      if (!previous.owned_by_me) {
        previous.owner_steamids.push(steamid);
        previous.owned_by_me = true;
        delete previous.owner_unknown;
        delete previous.family_shared;
        if (!profile?.playtimeTrusted) previous.playtime_unknown = true;
        alsoOwned++;
      }
      continue;
    }
    apps.set(appid, {
      appid, name: 'App ' + appid, sort_as: '', owner_steamids: [steamid], owned_by_me: true,
      exclude_reason: 0, rt_time_acquired: 0, rt_last_played: 0, rt_playtime_raw: 0,
      playtime_unknown: true, app_type: 0,
    });
  }
  if (apps.size > MAX_APPS) throw Error('合并后游戏数量超过上限，未导入。');
  const result = { steamid, before, added: apps.size - before, alsoOwned, total: apps.size };
  if (confirm === undefined) return result;
  const preview = confirm as BrowserPreview;
  if (!preview || Object.keys(result).some(key => {
    const k = key as keyof BrowserPreview;
    return result[k] !== preview[k];
  })) throw Error('游戏库已变化，请重新预览后确认。');
  db.importSnapshot({
    export_kind: 'browser_owned', steamid, generated_at: new Date().toISOString(),
    family_groupid: profile?.familyGroupId ?? '', family_name: profile?.familyName ?? '',
    members: [], apps: [...apps.values()],
  }, { source: 'browser_owned' });
  return result;
}
