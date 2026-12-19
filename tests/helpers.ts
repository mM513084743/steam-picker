/** 测试共享构造器。 */
import type { FamilySnapshot, GameView, PickerFilters, ProbeApp } from '../src/shared/types';

export const ME = '76561190000000001';
export const OTHER = '76561190000000002';
export const OTHER2 = '76561190000000003';

export function makeGame(overrides: Partial<GameView> & { appid: number }): GameView {
  const base: GameView = {
    appid: overrides.appid,
    name: `Game ${overrides.appid}`,
    nameOriginal: `Game ${overrides.appid}`,
    nameSchinese: null,
    nameFamily: `Game ${overrides.appid}`,
    displayAlias: null,
    ownedByMe: true,
    ownerCount: 1,
    familyOnly: false,
    both: false,
    excludeReason: 0,
    playable: true,
    sharingExcluded: false,
    appType: 0,
    storeType: 'game',
    storeVisible: 1,
    installed: false,
    fullyInstalled: false,
    stateFlags: null,
    libraryPath: null,
    installDir: null,
    playtimeMinutes: 0,
    playtimeSource: 'family',
    rtPlaytimeRaw: 0,
    lastPlayed: null,
    rtTimeAcquired: null,
    tags: [],
    tagsSyncedAt: null,
    storeSyncedAt: null,
    blacklisted: false,
    completed: false,
    customTags: '',
    note: '',
    hasChineseName: false,
    steamNameHasCjk: false,
    familyNameHasCjk: false,
  };
  return { ...base, ...overrides };
}

export function familyGame(overrides: Partial<GameView> & { appid: number }): GameView {
  return makeGame({
    ownedByMe: false,
    familyOnly: true,
    ownerCount: 1,
    playtimeMinutes: null,
    playtimeSource: 'unknown',
    ...overrides,
  });
}

export function makeFilters(overrides: Partial<PickerFilters> = {}): PickerFilters {
  return {
    mode: 'and',
    tagIds: [],
    excludeTagIds: [],
    source: 'all',
    install: 'all',
    play: 'all',
    includeCompleted: false,
    ...overrides,
  };
}

export function makeApp(overrides: Partial<ProbeApp> & { appid: number }): ProbeApp {
  const { appid, ...rest } = overrides;
  return {
    appid,
    name: `Game ${appid}`,
    sort_as: '',
    owner_steamids: [ME],
    owned_by_me: true,
    exclude_reason: 0,
    rt_time_acquired: 0,
    rt_last_played: 0,
    rt_playtime_raw: 0,
    app_type: 0,
    ...rest,
  };
}

export function makeSnapshot(
  steamid: string,
  apps: ProbeApp[],
  extra: Partial<FamilySnapshot> = {},
): FamilySnapshot {
  return {
    export_kind: 'steam-picker-family-v1',
    generated_at: '2026-12-01T00:00:00.000Z',
    steamid,
    family_groupid: '900001',
    family_name: '',
    members: [{ steamid, role: 1, time_joined: 1700000000 }],
    apps,
    ...extra,
  };
}
