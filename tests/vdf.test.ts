import { describe, expect, it } from 'vitest';
import {
  parseAppManifest,
  parseCloudHiddenAndCollectionApps,
  parseLibraryFolders,
  parseLocalConfigApps,
  parseLoginUsers,
  parseVdf,
} from '../src/core/vdf';

describe('parseVdf', () => {
  it('解析嵌套对象、引号转义、注释与 BOM', () => {
    const text = '\uFEFF' + String.raw`// 顶部注释
"root"
{
  "child"
  {
    "key"		"value with spaces"
    "quote"		"say \"hi\""
    "backslash"	"C:\\SteamLibrary"
    "unquoted"	42
  }
}`;
    const parsed = parseVdf(text);
    const root = parsed.root as Record<string, unknown>;
    expect(root).toBeTruthy();
    const child = root.child as Record<string, unknown>;
    expect(child.key).toBe('value with spaces');
    expect(child.quote).toBe('say "hi"');
    expect(child.backslash).toBe('C:\\SteamLibrary');
    expect(child.unquoted).toBe('42');
  });

  it('容忍多余的右花括号与孤立键', () => {
    expect(parseVdf('"a" "1" } "b" "2"')).toEqual({ a: '1', b: '2' });
    const lone = parseVdf('"a"');
    expect(lone).toEqual({ a: '' });
  });
});

describe('parseLibraryFolders', () => {
  it('解析新版 libraryfolders.vdf（对象 + path，大小写不敏感）', () => {
    const text = String.raw`"LibraryFolders"
{
	"0"
	{
		"path"		"C:\\Program Files (x86)\\Steam"
		"label"		""
		"contentid"		"123"
		"totalsize"		"0"
		"apps"
		{
			"220"		"123456"
		}
	}
	"1"
	{
		"path"		"D:\\SteamLibrary"
		"apps"
		{
			"620"		"789"
		}
	}
}`;
    expect(parseLibraryFolders(text)).toEqual(['C:\\Program Files (x86)\\Steam', 'D:\\SteamLibrary']);
  });

  it('解析旧版数字键格式，并忽略非数字键', () => {
    const text = String.raw`"LibraryFolders"
{
	"TimeNextStatsReport"		"1700000000"
	"ContentStatsID"		"-12345"
	"1"		"D:\\SteamLibrary"
	"2"		"E:\\Games"
}`;
    expect(parseLibraryFolders(text)).toEqual(['D:\\SteamLibrary', 'E:\\Games']);
  });

  it('无 libraryfolders 节点时返回空数组', () => {
    expect(parseLibraryFolders('"foo" "bar"')).toEqual([]);
  });
});

describe('parseAppManifest', () => {
  it('解析 appmanifest 字段并做非负约束', () => {
    const text = String.raw`"AppState"
{
	"appid"		"220"
	"name"		"Half-Life 2"
	"StateFlags"		"4"
	"installdir"		"Half-Life 2"
	"SizeOnDisk"		"123456789"
	"LastUpdated"		"1700000000"
	"BytesDownloaded"		"100"
	"BytesToDownload"		"200"
}`;
    expect(parseAppManifest(text)).toEqual({
      appid: 220,
      name: 'Half-Life 2',
      stateFlags: 4,
      installDir: 'Half-Life 2',
      sizeOnDisk: 123456789,
      lastUpdated: 1700000000,
      bytesDownloaded: 100,
      bytesToDownload: 200,
    });
  });

  it('兼容没有 AppState 包装的清单与未加引号的数字', () => {
    const text = '"appid" 620\n"name" "Portal 2"\n"StateFlags" 4';
    expect(parseAppManifest(text)).toMatchObject({ appid: 620, name: 'Portal 2', stateFlags: 4 });
  });

  it('appid 缺失或非法时返回 null', () => {
    expect(parseAppManifest('"name" "x"')).toBeNull();
    expect(parseAppManifest('"appid" "abc"')).toBeNull();
    expect(parseAppManifest('"appid" "0"')).toBeNull();
    expect(parseAppManifest('"appid" "-1"')).toBeNull();
  });

  it('数值字段非法时回退为 0', () => {
    const text = '"AppState"\n{\n"appid" "1"\n"SizeOnDisk" "abc"\n"LastUpdated" "-5"\n}';
    expect(parseAppManifest(text)).toMatchObject({ appid: 1, sizeOnDisk: 0, lastUpdated: 0 });
  });
});

describe('parseLoginUsers / parseLocalConfigApps / parseCloudHiddenAndCollectionApps', () => {
  it('按最近登录排序解析 loginusers.vdf', () => {
    const text = `"users"
{
  "76561197960265729" { "AccountName" "a" "PersonaName" "Alice" "MostRecent" "0" "Timestamp" "100" }
  "76561197960265730" { "AccountName" "b" "PersonaName" "Bob" "MostRecent" "1" "Timestamp" "90" }
}`;
    const list = parseLoginUsers(text);
    expect(list.map((u) => u.personaName)).toEqual(['Bob', 'Alice']);
    expect(list[0].mostRecent).toBe(true);
  });

  it('解析 localconfig.vdf 时长、最近游玩与 Hidden', () => {
    const text = `"UserLocalConfigStore" { "Software" { "Valve" { "Steam" { "apps" {
      "413150" { "Playtime" "300" "LastPlayed" "1700" }
      "620" { "playtime" "12" "hidden" "1" }
    }}}}}`;
    const list = parseLocalConfigApps(text);
    expect(list).toEqual([
      { appid: 620, playtimeMinutes: 12, lastPlayed: 0, hidden: true },
      { appid: 413150, playtimeMinutes: 300, lastPlayed: 1700, hidden: false },
    ]);
  });

  it('从 cloud-storage-namespace-1.json 分离隐藏游戏与普通收藏夹应用', () => {
    const json = JSON.stringify([
      ['user-collections.hidden', { value: JSON.stringify({ id: 'hidden', added: [10, 20], removed: [20] }) }],
      ['user-collections.uc-abc', { value: JSON.stringify({ id: 'uc-abc', added: [30, 40], removed: [] }) }],
    ]);
    const parsed = parseCloudHiddenAndCollectionApps(json);
    expect(parsed.hiddenAppids).toEqual([10]);
    expect(parsed.collectionAppids).toEqual([30, 40]);
  });
});
