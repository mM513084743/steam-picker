import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  callUm,
  describeGatewayError,
  encodeGroupRequest,
  encodeSharedAppsRequest,
  GatewayError,
  parseFamilyGroup,
  parseSharedApps,
  runFamilyExport,
  type FetchLike,
  type IdEncoding,
} from '../src/core/familyGateway';
import {
  boolField,
  decodeMessage,
  fixed64Field,
  messageField,
  stringField,
  varintField,
} from '../src/core/protobuf';
import type { ProbeApp } from '../src/shared/types';
import { ME, OTHER, OTHER2 } from './helpers';

const BIN_HEADERS = { 'content-type': 'application/octet-stream' };

function bin(bytes: Uint8Array, status = 200): Response {
  return new Response(bytes as unknown as BodyInit, { status, headers: BIN_HEADERS });
}

function html(status = 200): Response {
  return new Response('<!doctype html><html><body>请登录</body></html>', {
    status,
    headers: { 'content-type': 'text/html; charset=utf-8' },
  });
}

function base64ToBytes(b64: string): Uint8Array {
  const binary = atob(b64);
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) out[i] = binary.charCodeAt(i);
  return out;
}

function decodeRequest(url: string, init?: RequestInit): Uint8Array {
  const parsed = new URL(url);
  const query = parsed.searchParams.get('input_protobuf_encoded');
  if (query) return base64ToBytes(query);
  const body = init?.body;
  if (body instanceof URLSearchParams) {
    return base64ToBytes(body.get('input_protobuf_encoded') ?? '');
  }
  throw new Error('测试请求缺少 protobuf 数据');
}

interface FetchContext {
  url: string;
  method: string;
  request: Uint8Array;
  isGroup: boolean;
  /** GetSharedLibraryApps 请求里 family_groupid 的 wire type：1=fixed64，0=varint */
  idWire: number | undefined;
}

function makeFetch(
  handler: (ctx: FetchContext) => Response | Promise<Response>,
): { fetchImpl: FetchLike; calls: FetchContext[] } {
  const calls: FetchContext[] = [];
  const fetchImpl: FetchLike = async (url, init) => {
    const request = decodeRequest(url, init);
    const fields = decodeMessage(request);
    const ctx: FetchContext = {
      url,
      method: init?.method ?? 'GET',
      request,
      isGroup: url.includes('GetFamilyGroupForUser'),
      idWire: fields.get(1)?.[0]?.wire,
    };
    calls.push(ctx);
    return handler(ctx);
  };
  return { fetchImpl, calls };
}

function groupBytes(groupId: string, members: { steamid: string; role: number; joined: number }[], notMember = false): Uint8Array {
  const memberParts: number[] = [];
  for (const m of members) {
    const member = new Uint8Array([
      ...varintField(1, m.steamid),
      ...varintField(2, m.role),
      ...varintField(3, m.joined),
    ]);
    memberParts.push(...messageField(2, member));
  }
  return new Uint8Array([
    ...varintField(1, groupId),
    ...boolField(2, notMember),
    ...messageField(8, new Uint8Array(memberParts)),
  ]);
}

interface AppSpec {
  appid: number;
  owners: string[];
  name?: string;
  sortAs?: string;
  exclude?: number;
  acquired?: number;
  lastPlayed?: number;
  playtime?: number;
  appType?: number;
}

function sharedBytes(apps: AppSpec[], encoding: IdEncoding = 'fixed64'): Uint8Array {
  const parts: number[] = [];
  const ownerField = encoding === 'fixed64' ? fixed64Field : varintField;
  for (const app of apps) {
    const msg = new Uint8Array([
      ...varintField(1, app.appid),
      ...app.owners.flatMap((owner) => ownerField(2, owner)),
      ...(app.name ? stringField(6, app.name) : []),
      ...(app.sortAs ? stringField(7, app.sortAs) : []),
      ...(app.exclude ? varintField(10, app.exclude) : []),
      ...(app.acquired ? varintField(11, app.acquired) : []),
      ...(app.lastPlayed ? varintField(12, app.lastPlayed) : []),
      ...(app.playtime ? varintField(13, app.playtime) : []),
      ...(app.appType ? varintField(14, app.appType) : []),
    ]);
    parts.push(...messageField(1, msg));
  }
  return new Uint8Array(parts);
}

/** 合法但没有任何应用条目的共享库响应（用于触发编码回退） */
const EMPTY_APPS_BYTES = new Uint8Array([...varintField(9, 0)]);

const SAMPLE_APPS: AppSpec[] = [
  { appid: 220, owners: [ME], name: 'Half-Life 2', exclude: 0, playtime: 100 },
  { appid: 620, owners: [OTHER], name: 'Portal 2', exclude: 0, playtime: 0 },
  { appid: 4000, owners: [OTHER], name: 'Excluded', exclude: 3 },
];

const SAMPLE_MEMBERS = [
  { steamid: ME, role: 1, joined: 1700000000 },
  { steamid: OTHER, role: 2, joined: 1700000001 },
];

function happyFetch(options: { notMember?: boolean; emptyGroup?: boolean } = {}) {
  return makeFetch((ctx) => {
    if (ctx.isGroup) return bin(groupBytes(options.emptyGroup ? '' : '900001', SAMPLE_MEMBERS, options.notMember));
    return bin(sharedBytes(SAMPLE_APPS, ctx.idWire === 1 ? 'fixed64' : 'varint'));
  });
}

describe('请求编码与响应解析', () => {
  it('家庭组请求包含 SteamID 与 include_own', () => {
    const fields = decodeMessage(encodeGroupRequest(ME));
    expect(fields.get(1)?.[0]?.value?.toString()).toBe(ME);
    expect(fields.get(2)?.[0]?.value).toBe(1n);
  });

  it('共享库请求 fixed64 / varint 只改变 ID 字段编码', () => {
    for (const encoding of ['fixed64', 'varint'] as const) {
      const fields = decodeMessage(encodeSharedAppsRequest('900001', ME, encoding));
      expect(fields.get(1)?.[0]?.wire).toBe(encoding === 'fixed64' ? 1 : 0);
      expect(fields.get(1)?.[0]?.value?.toString()).toBe('900001');
      expect(fields.get(8)?.[0]?.wire).toBe(encoding === 'fixed64' ? 1 : 0);
      expect(fields.get(2)?.[0]?.value).toBe(1n);
      expect(fields.get(3)?.[0]?.value).toBe(1n);
      expect(fields.get(4)?.[0]?.value).toBe(1n);
      expect(fields.get(5)?.[0]?.bytes && new TextDecoder().decode(fields.get(5)![0].bytes)).toBe('schinese');
      expect(fields.get(6)?.[0]?.value).toBe(10000n);
      expect(fields.get(7)?.[0]?.value).toBe(0n);
    }
  });

  it('parseFamilyGroup 解析组 ID、成员与 not-member 标记', () => {
    const info = parseFamilyGroup(groupBytes('900001', SAMPLE_MEMBERS));
    expect(info.familyGroupId).toBe('900001');
    expect(info.isNotMember).toBe(false);
    expect(info.members).toEqual(SAMPLE_MEMBERS.map((m) => ({ steamid: m.steamid, role: m.role, time_joined: m.joined })));
    expect(info.rawFieldNumbers).toEqual([1, 2, 8]);

    const notMember = parseFamilyGroup(groupBytes('900001', [], true));
    expect(notMember.isNotMember).toBe(true);
    expect(notMember.members).toEqual([]);
  });

  it('parseSharedApps 解析字段与三种所有者 ID 编码', () => {
    const varintOwners = parseSharedApps(
      sharedBytes([{ appid: 42, owners: [ME, OTHER], name: '游戏', exclude: 2, playtime: 60 }], 'varint'),
      ME,
    );
    expect(varintOwners).toHaveLength(1);
    expect(varintOwners[0]).toMatchObject({
      appid: 42,
      name: '游戏',
      owner_steamids: [ME, OTHER],
      owned_by_me: true,
      exclude_reason: 2,
      rt_playtime_raw: 60,
    });

    const fixedOwners = parseSharedApps(
      sharedBytes([{ appid: 43, owners: [OTHER] }], 'fixed64'),
      ME,
    );
    expect(fixedOwners[0].owner_steamids).toEqual([OTHER]);
    expect(fixedOwners[0].owned_by_me).toBe(false);

    // packed fixed64（length-delimited 里塞 8 字节整数）
    const packedFixed = new Uint8Array(8);
    let value = BigInt(OTHER);
    for (let i = 0; i < 8; i++) {
      packedFixed[i] = Number(value & 0xffn);
      value >>= 8n;
    }
    const packedMsg = new Uint8Array([
      ...varintField(1, 44),
      ...messageField(2, packedFixed),
    ]);
    const packed = parseSharedApps(new Uint8Array([...messageField(1, packedMsg)]), ME);
    expect(packed[0].owner_steamids).toEqual([OTHER]);

    // packed varint（18 字节，不能被 8 整除）
    const packedVarint = new Uint8Array([
      ...varintField(1, 45),
      ...messageField(2, [...encodeVarintBytes(ME), ...encodeVarintBytes(OTHER2)]),
    ]);
    const packedVarintApps = parseSharedApps(new Uint8Array([...messageField(1, packedVarint)]), ME);
    expect(packedVarintApps[0].owner_steamids).toEqual([ME, OTHER2]);
  });

  it('parseSharedApps 跳过 appid 无效的条目', () => {
    const bad = new Uint8Array([...messageField(1, new Uint8Array([...varintField(1, 0)]))]);
    expect(parseSharedApps(bad, ME)).toEqual([]);
  });
});

function fixture(name: string): Uint8Array {
  const b64 = readFileSync(new URL(`./fixtures/family-gateway/${name}`, import.meta.url), 'utf8').trim();
  return base64ToBytes(b64);
}

describe('脱敏 fixture（tests/fixtures/family-gateway）', () => {
  // fixture 使用独立占位值（tests/fixtures/family-gateway/README.md），不复用 tests/helpers 里的常量
  const FX_ME = '76561190000000001';
  const FX_OTHER = '76561190000000002';
  const FX_OTHER2 = '76561190000000003';

  it('请求 fixture 与编码函数输出一致', () => {
    expect(fixture('get-family-group-for-user.request.b64')).toEqual(encodeGroupRequest(FX_ME));
    expect(fixture('get-shared-library-apps.fixed64.request.b64')).toEqual(
      encodeSharedAppsRequest('900001', FX_ME, 'fixed64'),
    );
  });

  it('家庭组响应 fixture 解析出组 ID 与成员', () => {
    const info = parseFamilyGroup(fixture('get-family-group-for-user.response.b64'));
    expect(info).toEqual({
      familyGroupId: '900001',
      isNotMember: false,
      rawFieldNumbers: [1, 8],
      members: [
        { steamid: FX_ME, role: 1, time_joined: 1700000000 },
        { steamid: FX_OTHER, role: 2, time_joined: 1700000001 },
      ],
    });
  });

  it('共享库 fixed64 响应 fixture 解析出 4 个应用', () => {
    const apps = parseSharedApps(fixture('get-shared-library-apps.fixed64.response.b64'), FX_ME);
    expect(apps).toEqual([
      {
        appid: 220,
        name: 'Half-Life 2',
        sort_as: 'Half-Life 2',
        owner_steamids: [FX_ME],
        owned_by_me: true,
        exclude_reason: 0,
        rt_time_acquired: 1600000000,
        rt_last_played: 1700000100,
        rt_playtime_raw: 1234,
        app_type: 0,
      },
      {
        appid: 620,
        name: 'Portal 2',
        sort_as: 'Portal 2',
        owner_steamids: [FX_OTHER],
        owned_by_me: false,
        exclude_reason: 0,
        rt_time_acquired: 1600000001,
        rt_last_played: 1700000101,
        rt_playtime_raw: 321,
        app_type: 0,
      },
      {
        appid: 4000,
        name: 'Excluded Test App',
        sort_as: 'Excluded Test App',
        owner_steamids: [FX_OTHER, FX_OTHER2],
        owned_by_me: false,
        exclude_reason: 3,
        rt_time_acquired: 1600000002,
        rt_last_played: 0,
        rt_playtime_raw: 0,
        app_type: 2,
      },
      {
        appid: 440,
        name: 'Team Fortress 2',
        sort_as: 'Team Fortress 2',
        owner_steamids: [FX_ME, FX_OTHER],
        owned_by_me: true,
        exclude_reason: 0,
        rt_time_acquired: 1600000003,
        rt_last_played: 1700000102,
        rt_playtime_raw: 42,
        app_type: 0,
      },
    ]);
  });

  it('空共享库响应 fixture 解析为 0 个应用（触发编码回退）', () => {
    expect(parseSharedApps(fixture('get-shared-library-apps.empty.response.b64'), FX_ME)).toEqual([]);
  });
});

function encodeVarintBytes(value: string): number[] {
  const out: number[] = [];
  let v = BigInt(value);
  do {
    let b = Number(v & 0x7fn);
    v >>= 7n;
    if (v) b |= 0x80;
    out.push(b);
  } while (v);
  return out;
}

describe('callUm', () => {
  it('GET query 成功返回二进制', async () => {
    const payload = groupBytes('900001', SAMPLE_MEMBERS);
    const { fetchImpl, calls } = makeFetch(() => bin(payload));
    const result = await callUm(fetchImpl, 'https://store.steampowered.com', 'FamilyGroups', 'GetFamilyGroupForUser', encodeGroupRequest(ME));
    expect(result.attempt).toBe('GET query');
    expect(result.bytes).toEqual(payload);
    expect(calls).toHaveLength(1);
    expect(calls[0].url).toContain('/um/FamilyGroups/GetFamilyGroupForUser/');
    expect(calls[0].url).toContain('input_protobuf_encoded=');
  });

  it('GET 返回登录页时回退 POST form', async () => {
    const payload = groupBytes('900001', SAMPLE_MEMBERS);
    const { fetchImpl, calls } = makeFetch((ctx) => (ctx.method === 'GET' ? html(200) : bin(payload)));
    const result = await callUm(fetchImpl, 'https://store.steampowered.com', 'FamilyGroups', 'GetFamilyGroupForUser', encodeGroupRequest(ME));
    expect(result.attempt).toBe('POST form');
    expect(result.bytes).toEqual(payload);
    expect(calls.map((c) => c.method)).toEqual(['GET', 'POST']);
  });

  it('401 与 HTML 都视为会话过期', async () => {
    const unauthorized = makeFetch(() => new Response('no', { status: 401 }));
    await expect(
      callUm(unauthorized.fetchImpl, 'https://store.steampowered.com', 'FamilyGroups', 'GetFamilyGroupForUser', encodeGroupRequest(ME)),
    ).rejects.toMatchObject({ code: 'session_expired' });

    // 无 content-type、靠正文识别 HTML
    const htmlOnly = makeFetch(() => new Response('  <!doctype html><html>login</html>', { status: 200 }));
    await expect(
      callUm(htmlOnly.fetchImpl, 'https://store.steampowered.com', 'FamilyGroups', 'GetFamilyGroupForUser', encodeGroupRequest(ME)),
    ).rejects.toMatchObject({ code: 'session_expired' });
  });

  it('网络异常聚合为 network，空 200 视为 invalid_response', async () => {
    const network = makeFetch(() => {
      throw new TypeError('fetch failed');
    });
    await expect(
      callUm(network.fetchImpl, 'https://store.steampowered.com', 'FamilyGroups', 'GetFamilyGroupForUser', encodeGroupRequest(ME)),
    ).rejects.toMatchObject({ code: 'network' });

    const empty = makeFetch(() => new Response(new Uint8Array(0), { status: 200 }));
    await expect(
      callUm(empty.fetchImpl, 'https://store.steampowered.com', 'FamilyGroups', 'GetFamilyGroupForUser', encodeGroupRequest(ME)),
    ).rejects.toMatchObject({ code: 'invalid_response' });
  });
});

describe('runFamilyExport', () => {
  const fixedNow = () => new Date('2026-12-17T00:00:00.000Z');

  it('网关没有返回拥有者时保留未知标志，不增加共享统计', async () => {
    const { fetchImpl } = makeFetch(ctx => ctx.isGroup
      ? bin(groupBytes('900001', SAMPLE_MEMBERS))
      : bin(sharedBytes([...SAMPLE_APPS, { appid: 789, owners: [], name: 'Unknown' }], 'fixed64')));
    const { report } = await runFamilyExport({ fetchImpl, steamId: ME, now: fixedNow, retryDelayMs: 0 });
    expect(report.apps.at(-1)).toMatchObject({ owner_unknown: true, owned_by_me: false, owner_steamids: [] });
    expect(report.summary).toMatchObject({ total_apps: 4, family_only: 2, owner_unknown: 1, playable_family_only: 1 });
  });

  it('完整导出：fixed64 编码、汇总统计、生成快照', async () => {
    const { fetchImpl } = happyFetch();
    const result = await runFamilyExport({ fetchImpl, steamId: ME, now: fixedNow, retryDelayMs: 0 });
    expect(result.encoding).toBe('fixed64');
    expect(result.transport).toBe('GET query');
    expect(result.report.steamid).toBe(ME);
    expect(result.report.family_groupid).toBe('900001');
    expect(result.report.generated_at).toBe('2026-12-17T00:00:00.000Z');
    expect(result.report.members).toHaveLength(2);
    expect(result.report.summary).toMatchObject({
      total_apps: 3,
      owned_by_me: 1,
      family_only: 2,
      playable_family_only: 1,
      excluded_or_unavailable: 1,
      member_count: 2,
      id_encoding_used: 'fixed64',
      transport_used: 'GET query',
    });
    expect(result.report.apps.map((a) => a.appid)).toEqual([220, 620, 4000]);
    // 3 款游戏 < 50，会有数量偏少警告
    expect(result.warnings.join()).toMatch(/数量偏少/);
    expect(result.diagnostics).toHaveLength(1);
  });

  it('fixed64 返回 0 个应用时回退 varint 并给出警告', async () => {
    const { fetchImpl, calls } = makeFetch((ctx) => {
      if (ctx.isGroup) return bin(groupBytes('900001', SAMPLE_MEMBERS));
      return bin(ctx.idWire === 1 ? EMPTY_APPS_BYTES : sharedBytes(SAMPLE_APPS, 'varint'));
    });
    const result = await runFamilyExport({ fetchImpl, steamId: ME, now: fixedNow, retryDelayMs: 0 });
    expect(result.encoding).toBe('varint');
    expect(result.report.apps).toHaveLength(3);
    expect(result.warnings.join()).toMatch(/固定 64 位编码未返回数据/);
    // 组请求 + fixed64 请求 + varint 请求
    expect(calls).toHaveLength(3);
  });

  it('会话过期时刷新一次后重试成功', async () => {
    let authFail = true;
    let refreshCalls = 0;
    const { fetchImpl } = makeFetch((ctx) => {
      if (authFail) return html(200);
      if (ctx.isGroup) return bin(groupBytes('900001', SAMPLE_MEMBERS));
      return bin(sharedBytes(SAMPLE_APPS, ctx.idWire === 1 ? 'fixed64' : 'varint'));
    });
    const result = await runFamilyExport({
      fetchImpl,
      steamId: ME,
      now: fixedNow,
      retryDelayMs: 0,
      refreshSession: async () => {
        refreshCalls++;
        authFail = false;
        return true;
      },
    });
    expect(refreshCalls).toBe(1);
    expect(result.report.apps).toHaveLength(3);
  });

  it('刷新失败时抛出 session_expired', async () => {
    const { fetchImpl } = makeFetch(() => new Response('login', { status: 401 }));
    await expect(
      runFamilyExport({
        fetchImpl,
        steamId: ME,
        now: fixedNow,
        retryDelayMs: 0,
        refreshSession: async () => false,
      }),
    ).rejects.toMatchObject({ code: 'session_expired' });
  });

  it('网络错误自动重试一次', async () => {
    let failuresLeft = 2; // 第一轮的 GET + POST
    const { fetchImpl, calls } = makeFetch((ctx) => {
      if (failuresLeft > 0) {
        failuresLeft--;
        throw new TypeError('fetch failed');
      }
      if (ctx.isGroup) return bin(groupBytes('900001', SAMPLE_MEMBERS));
      return bin(sharedBytes(SAMPLE_APPS, ctx.idWire === 1 ? 'fixed64' : 'varint'));
    });
    const result = await runFamilyExport({ fetchImpl, steamId: ME, now: fixedNow, retryDelayMs: 0 });
    expect(result.report.apps).toHaveLength(3);
    expect(calls.length).toBeGreaterThanOrEqual(3);
  });

  it('没有家庭组 / 共享库为空 / SteamID 非法', async () => {
    const notMember = happyFetch({ notMember: true });
    await expect(
      runFamilyExport({ fetchImpl: notMember.fetchImpl, steamId: ME, now: fixedNow, retryDelayMs: 0 }),
    ).rejects.toMatchObject({ code: 'no_family_group' });

    const noGroup = happyFetch({ emptyGroup: true });
    await expect(
      runFamilyExport({ fetchImpl: noGroup.fetchImpl, steamId: ME, now: fixedNow, retryDelayMs: 0 }),
    ).rejects.toMatchObject({ code: 'no_family_group' });

    const emptyLibrary = makeFetch((ctx) =>
      ctx.isGroup ? bin(groupBytes('900001', SAMPLE_MEMBERS)) : bin(EMPTY_APPS_BYTES),
    );
    await expect(
      runFamilyExport({ fetchImpl: emptyLibrary.fetchImpl, steamId: ME, now: fixedNow, retryDelayMs: 0 }),
    ).rejects.toMatchObject({ code: 'empty_library' });

    const unused = makeFetch(() => bin(EMPTY_APPS_BYTES));
    await expect(
      runFamilyExport({ fetchImpl: unused.fetchImpl, steamId: '123', now: fixedNow, retryDelayMs: 0 }),
    ).rejects.toMatchObject({ code: 'parse' });
  });
});

describe('describeGatewayError', () => {
  it('把错误码翻译成中文提示', () => {
    expect(describeGatewayError(new GatewayError('network', 'x')).message).toMatch(/无法连接 Steam 商店/);
    expect(describeGatewayError(new GatewayError('session_expired', 'x')).message).toMatch(/重新登录/);
    expect(describeGatewayError(new GatewayError('no_family_group', 'x')).message).toMatch(/没有 Steam 家庭/);
    expect(describeGatewayError(new GatewayError('empty_library', 'x')).message).toMatch(/没有返回共享游戏/);
    expect(describeGatewayError(new GatewayError('parse', '坏数据')).message).toMatch(/坏数据/);
    expect(describeGatewayError(new Error('boom'))).toEqual({ code: 'unknown', message: '同步失败：boom' });
    expect(describeGatewayError('x')).toEqual({ code: 'unknown', message: '同步失败：x' });
  });
});
