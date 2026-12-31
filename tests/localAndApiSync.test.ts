import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { makeApp, makeSnapshot, OTHER } from './helpers';
import { validateAndNormalizeSnapshot } from '../src/core/snapshot';
import { AppDatabase } from '../src/main/db';
import { discoverLocalSteamAccounts, runLocalQuickSync, syncHiddenGamesForProfile } from '../src/main/localSteam';
import { syncOwnedGames } from '../src/main/ownedSync';

const tempDirs: string[] = [];

function makeTempSteamRoot(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sp-local-steam-'));
  tempDirs.push(dir);
  fs.mkdirSync(path.join(dir, 'config'), { recursive: true });
  fs.mkdirSync(path.join(dir, 'steamapps'), { recursive: true });
  // Account32 for 76561197960265729 is 1
  const userConfig = path.join(dir, 'userdata', '1', 'config', 'cloudstorage');
  fs.mkdirSync(userConfig, { recursive: true });

  fs.writeFileSync(
    path.join(dir, 'config', 'loginusers.vdf'),
    `"users"
{
  "76561197960265729"
  {
    "AccountName" "lin_demo"
    "PersonaName" "Lin"
    "MostRecent" "1"
    "Timestamp" "1700000100"
  }
}`,
    'utf8',
  );

  fs.writeFileSync(
    path.join(dir, 'steamapps', 'libraryfolders.vdf'),
    `"libraryfolders"
{
  "0"
  {
    "path" "${dir.replace(/\\/g, '\\\\')}"
  }
}`,
    'utf8',
  );

  fs.writeFileSync(
    path.join(dir, 'steamapps', 'appmanifest_413150.acf'),
    `"AppState"
{
  "appid" "413150"
  "name" "Stardew Valley"
  "StateFlags" "4"
  "installdir" "Stardew Valley"
  "LastUpdated" "1700000050"
}`,
    'utf8',
  );

  fs.writeFileSync(
    path.join(dir, 'userdata', '1', 'config', 'localconfig.vdf'),
    `"UserLocalConfigStore"
{
  "Software"
  {
    "Valve"
    {
      "Steam"
      {
        "apps"
        {
          "413150"
          {
            "Playtime" "120"
            "LastPlayed" "1700000090"
          }
          "2379780"
          {
            "Playtime" "45"
            "LastPlayed" "1700000080"
          }
          "999999"
          {
            "Playtime" "5"
            "Hidden" "1"
          }
        }
      }
    }
  }
}`,
    'utf8',
  );

  fs.writeFileSync(
    path.join(userConfig, 'cloud-storage-namespace-1.json'),
    JSON.stringify([
      [
        'user-collections.hidden',
        {
          key: 'user-collections.hidden',
          value: JSON.stringify({ id: 'hidden', name: 'Hidden', added: [2379780], removed: [] }),
        },
      ],
    ]),
    'utf8',
  );

  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const d = tempDirs.pop()!;
    fs.rmSync(d, { recursive: true, force: true });
  }
});

describe('本机零登录快启与隐藏游戏同步', () => {
  it('自动发现 loginusers.vdf 账号并支持免登录建库与隐藏游戏黑名单排除', () => {
    const steamRoot = makeTempSteamRoot();
    const db = new AppDatabase(':memory:');

    const accounts = discoverLocalSteamAccounts(steamRoot);
    expect(accounts).toHaveLength(1);
    expect(accounts[0].steamid).toBe('76561197960265729');
    expect(accounts[0].personaName).toBe('Lin');
    expect(Object.keys(accounts[0]).sort()).toEqual(['personaName', 'steamid', 'steamidMasked']);

    const res = runLocalQuickSync({
      steamRoot,
      steamRootOverride: steamRoot,
      db,
      steamid: '76561197960265729',
      syncHidden: true,
    });
    expect(res.ok).toBe(true);
    expect(res.created).toBe(true);
    expect(res.appCount).toBe(3);
    expect(res.hiddenSynced).toBe(2);

    const lib = db.getLibrary(res.profileId!);
    const stardew = lib.games.find((g) => g.appid === 413150);
    const balatro = lib.games.find((g) => g.appid === 2379780);
    expect(stardew?.installed).toBe(true);
    expect(stardew?.blacklisted).toBe(false);
    expect(balatro?.blacklisted).toBe(true);

    // 再次增量同步不会重复计数已黑名单的隐藏游戏
    const hidAgain = syncHiddenGamesForProfile(steamRoot, db, res.profileId!, '76561197960265729');
    expect(hidAgain.newlyBlacklisted).toBe(0);
    db.close();
  });
});

describe('Steam Web API 直连单人建库', () => {
  it('无需事先导入家庭快照即可直接通过 SteamID + API Key 新建自有库档案', async () => {
    const db = new AppDatabase(':memory:');
    const fakeKey = '0123456789abcdef0123456789abcdef';
    const fakeSteamId = '76561198000000042';

    const mockFetch = async (url: string) => {
      const hasFamily = url.includes('include_family_licenses=1');
      const games = hasFamily
        ? [
            { appid: 367520, name: 'Hollow Knight', playtime_forever: 320, rtime_last_played: 1700000200 },
            { appid: 1145360, name: 'Hades', playtime_forever: 90, family_shared: true },
          ]
        : [{ appid: 367520, name: 'Hollow Knight', playtime_forever: 320, rtime_last_played: 1700000200 }];
      return new Response(JSON.stringify({ response: { game_count: games.length, games } }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    };

    const summary = await syncOwnedGames({
      db,
      profileId: null,
      fetchImpl: mockFetch,
      apiKey: fakeKey,
      steamid: fakeSteamId,
      allowDirectBuild: true,
    });

    expect(summary.ok).toBe(true);
    expect(summary.createdProfile).toBe(true);
    expect(summary.totalImported).toBe(2);
    expect(summary.standardReturned).toBe(1);
    expect(summary.extraCount).toBe(1);

    const active = db.getActiveProfile();
    expect(active?.steamid).toBe(fakeSteamId);
    const lib = db.getLibrary(active!.id);
    expect(lib.games).toHaveLength(2);
    expect(lib.games.find(g => g.appid === 1145360)).toMatchObject({
      familyOnly: true, ownerCount: 0, playtimeMinutes: 90, playtimeSource: 'api',
    });
    const backup = validateAndNormalizeSnapshot(db.exportSnapshot(active!.id));
    expect(backup.ok && backup.snapshot.apps.find(g => g.appid === 1145360)).toMatchObject({
      family_shared: true, owned_by_me: false, owner_steamids: [],
    });
    expect(lib.games.find((g) => g.appid === 367520)?.playtimeMinutes).toBe(320);
    db.close();
  });
});

it('API 额外返回游戏且没有共享标记时只更新时长，不推断共享', async () => {
  const db = new AppDatabase(':memory:');
  try {
    const games = [
      { appid: 1, playtime_forever: 10 }, { appid: 2, playtime_forever: 15 },
      { appid: 3, playtime_forever: 25, family_shared: 'false' },
    ];
    const fetchImpl = async (url: string) => Response.json({ response: {
      games: url.includes('include_family_licenses=1') ? games : games.slice(0, 1),
    } });
    const result = await syncOwnedGames({ db, profileId: null, apiKey: 'a'.repeat(32),
      steamid: '76561197960265729', allowDirectBuild: true, fetchImpl });
    expect(result.ok).toBe(true);
    db.setPlaytimeTrusted(result.profileId!, true);
    const lib = db.getLibrary(result.profileId!);
    expect(lib.stats).toMatchObject({ owned: 1, familyOnly: 0, ownerUnknown: 2 });
    expect(lib.games.map(g => g.playtimeMinutes)).toEqual([10, 15, 25]);
  } finally { db.close(); }
});

it.each(['local','api'])('%s 增量同步保留已知的家庭成员归属', async source => {
  const db = new AppDatabase(':memory:');
  const steamid = '76561197960265729';
  try {
    const {profileId} = db.importSnapshot(makeSnapshot(steamid, [
      makeApp({appid:413150, owner_steamids:[OTHER], owned_by_me:false}),
    ]), {source:'import'});
    if (source === 'local') {
      expect(runLocalQuickSync({steamRoot:makeTempSteamRoot(),db,steamid,syncHidden:false}).ok).toBe(true);
    } else {
      const fetchImpl = async () => Response.json({response:{game_count:1,games:[{appid:367520,name:'Test',playtime_forever:3}]}});
      expect((await syncOwnedGames({db,profileId,steamid,allowDirectBuild:true,apiKey:'a'.repeat(32),fetchImpl})).ok).toBe(true);
    }
    expect(db.getLibrary(profileId).games.find(g=>g.appid===413150)?.familyOnly).toBe(true);
    expect(db.exportSnapshot(profileId)?.apps.find(g=>g.appid===413150)?.owner_steamids).toEqual([OTHER]);
  } finally { db.close(); }
});
