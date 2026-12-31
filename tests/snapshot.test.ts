import { describe, expect, it } from 'vitest';
import {
  hasCjk,
  maskSteamId,
  previewCounts,
  validateAndNormalizeSnapshot,
} from '../src/core/snapshot';
import { ME, OTHER, OTHER2, makeApp, makeSnapshot } from './helpers';

describe('maskSteamId / hasCjk', () => {
  it('保留 SteamID 头尾，空值有兜底', () => {
    expect(maskSteamId(ME)).toBe('76561…0001');
    expect(maskSteamId('')).toBe('未知账号');
    expect(maskSteamId('123456789')).toBe('123456789');
  });

  it('只把中日韩统一表意文字视为中文名', () => {
    expect(hasCjk('艾尔登法环')).toBe(true);
    expect(hasCjk('Dome Keeper 穹顶守护者')).toBe(true);
    expect(hasCjk('Hades')).toBe(false);
    expect(hasCjk('')).toBe(false);
    expect(hasCjk(null)).toBe(false);
    // 纯日文假名不算（口径为 CJK 表意文字；日文汉字属于 CJK 表意文字，会被计入）
    expect(hasCjk('ゼルダのでんせつ')).toBe(false);
    expect(hasCjk('ゼルダの伝説')).toBe(true);
  });
});

describe('validateAndNormalizeSnapshot', () => {
  it('归一化有效快照：去重合并所有者、补全 owned_by_me、限制数值', () => {
    const snapshot = makeSnapshot(ME, [
      makeApp({ appid: 220, name: '  Half-Life 2  ', rt_playtime_raw: 123.9, exclude_reason: -5 }),
      makeApp({ appid: 220, owner_steamids: [OTHER], name: '' }),
      makeApp({ appid: 620, owner_steamids: [], owned_by_me: true }),
      makeApp({ appid: 4000, owner_steamids: [OTHER, OTHER2], owned_by_me: false, exclude_reason: 3 }),
    ]);

    const result = validateAndNormalizeSnapshot(snapshot);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.warnings).toEqual([]);
    expect(result.snapshot.apps).toHaveLength(3);

    const hl2 = result.snapshot.apps[0];
    expect(hl2.appid).toBe(220);
    expect(hl2.name).toBe('Half-Life 2');
    expect([...hl2.owner_steamids].sort()).toEqual([ME, OTHER].sort());
    expect(hl2.owned_by_me).toBe(true);
    expect(hl2.exclude_reason).toBe(0);
    expect(hl2.rt_playtime_raw).toBe(123);

    const portal = result.snapshot.apps[1];
    expect(portal.owner_steamids).toEqual([ME]);
    expect(portal.owned_by_me).toBe(true);

    const family = result.snapshot.apps[2];
    expect(family.owned_by_me).toBe(false);
    expect(family.exclude_reason).toBe(3);

    // 保持首次出现顺序
    expect(result.snapshot.apps.map((a) => a.appid)).toEqual([220, 620, 4000]);
  });

  it('缺少有效 SteamID、apps 为空或格式错误时整体拒绝', () => {
    expect(validateAndNormalizeSnapshot(null)).toEqual({ ok: false, errors: ['文件内容不是 JSON 对象'] });
    expect(validateAndNormalizeSnapshot([])).toEqual({ ok: false, errors: ['文件内容不是 JSON 对象'] });

    const noSteam = validateAndNormalizeSnapshot({ apps: [makeApp({ appid: 1 })] });
    expect(noSteam.ok).toBe(false);
    if (!noSteam.ok) expect(noSteam.errors.join()).toMatch(/SteamID64/);

    const emptyApps = validateAndNormalizeSnapshot(makeSnapshot(ME, []));
    expect(emptyApps.ok).toBe(false);
    if (!emptyApps.ok) expect(emptyApps.errors[0]).toMatch(/apps 数组为空/);

    const notArray = validateAndNormalizeSnapshot({ steamid: ME, apps: {} });
    expect(notArray.ok).toBe(false);
    if (!notArray.ok) expect(notArray.errors[0]).toMatch(/apps 数组/);

    const badGroup = validateAndNormalizeSnapshot(makeSnapshot(ME, [makeApp({ appid: 1 })], { family_groupid: '12a' }));
    expect(badGroup.ok).toBe(false);
    if (!badGroup.ok) expect(badGroup.errors.join()).toMatch(/family_groupid/);
  });

  it('单个应用无效时整份拒绝（不导入半个家庭库）', () => {
    const badAppid = validateAndNormalizeSnapshot(makeSnapshot(ME, [makeApp({ appid: 1 }), makeApp({ appid: 0 })]));
    expect(badAppid.ok).toBe(false);
    if (!badAppid.ok) expect(badAppid.errors.join()).toMatch(/appid 无效/);

    const noOwner = validateAndNormalizeSnapshot(
      makeSnapshot(ME, [makeApp({ appid: 2, owner_steamids: [], owned_by_me: false })]),
    );
    expect(noOwner.ok).toBe(false);
    if (!noOwner.ok) expect(noOwner.errors.join()).toMatch(/缺少所有者/);

    const badOwner = validateAndNormalizeSnapshot(
      makeSnapshot(ME, [makeApp({ appid: 3, owner_steamids: ['123'] })]),
    );
    expect(badOwner.ok).toBe(false);
    if (!badOwner.ok) expect(badOwner.errors.join()).toMatch(/无效的 owner/);

    const notObject = validateAndNormalizeSnapshot(makeSnapshot(ME, [makeApp({ appid: 4 }), 'oops' as never]));
    expect(notObject.ok).toBe(false);
    if (!notObject.ok) expect(notObject.errors.join()).toMatch(/不是对象/);
  });

  it('generated_at 无效时给出警告并使用当前时间', () => {
    const result = validateAndNormalizeSnapshot(
      makeSnapshot(ME, [makeApp({ appid: 1 })], { generated_at: 'not-a-date' }),
    );
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.warnings.join()).toMatch(/generated_at/);
    expect(Number.isFinite(Date.parse(result.snapshot.generated_at))).toBe(true);
  });

  it('members 去重、过滤无效项，名称与摘要保留', () => {
    const result = validateAndNormalizeSnapshot({
      ...makeSnapshot(ME, [makeApp({ appid: 1 })]),
      family_name: ' 家庭 ',
      members: [
        { steamid: ME, role: 1, time_joined: 1700000000 },
        { steamid: ME, role: 9, time_joined: 1 },
        { steamid: 'bad', role: 1, time_joined: 1 },
        { steamid: OTHER, role: -2, time_joined: '42' },
        null,
      ],
      summary: { total_apps: 1 },
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.snapshot.family_name).toBe(' 家庭 ');
    expect(result.snapshot.members).toEqual([
      { steamid: ME, role: 1, time_joined: 1700000000 },
      { steamid: OTHER, role: 0, time_joined: 42 },
    ]);
    expect(result.snapshot.summary).toEqual({ total_apps: 1 });
  });
});

describe('previewCounts', () => {
  it('统计自有、家庭共享、可玩与共享排除', () => {
    const apps = [
      makeApp({ appid: 1 }),
      makeApp({ appid: 2, owner_steamids: [OTHER], owned_by_me: false }),
      makeApp({ appid: 3, owner_steamids: [OTHER], owned_by_me: false, exclude_reason: 1 }),
      makeApp({ appid: 4, owner_steamids: [ME, OTHER], owned_by_me: true, exclude_reason: 3 }),
    ];
    expect(previewCounts(apps, ME)).toEqual({
      total: 4,
      owned: 2,
      familyOnly: 2,
      ownerUnknown: 0,
      familyPlayable: 1,
      sharingExcluded: 1,
    });
  });
});
