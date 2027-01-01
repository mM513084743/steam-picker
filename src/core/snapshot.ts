/** 家庭库快照校验、归一化与展示辅助。 */
import type { FamilySnapshot, ProbeApp, ProbeMember } from '../shared/types';

export type SnapshotValidation =
  | { ok: true; snapshot: FamilySnapshot; warnings: string[] }
  | { ok: false; errors: string[] };

const STEAM_ID_RE = /^7656\d{13}$/;
export class SnapshotUpdateCancelled extends Error {
  constructor() { super('已取消更新，原游戏库未更改。'); }
}

export const MAX_APPS = 20000;

export function maskSteamId(steamid: string): string {
  if (!steamid) return '未知账号';
  if (steamid.length <= 9) return steamid;
  return `${steamid.slice(0, 5)}…${steamid.slice(-4)}`;
}

export function hasCjk(text: string | null | undefined): boolean {
  return !!text && /[\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff]/.test(text);
}

function toSafeInt(value: unknown, fallback = 0): number {
  const n = typeof value === 'number' ? value : Number(value);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(0, Math.trunc(n));
}

function toIdString(value: unknown): string | null {
  if (typeof value === 'string') {
    const s = value.trim();
    return STEAM_ID_RE.test(s) ? s : null;
  }
  if (typeof value === 'number' && Number.isFinite(value)) {
    const s = BigInt(Math.trunc(value)).toString();
    return STEAM_ID_RE.test(s) ? s : null;
  }
  if (typeof value === 'bigint') {
    const s = value.toString();
    return STEAM_ID_RE.test(s) ? s : null;
  }
  return null;
}

function normalizeMembers(raw: unknown): ProbeMember[] {
  if (!Array.isArray(raw)) return [];
  const out: ProbeMember[] = [];
  const seen = new Set<string>();
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const rec = item as Record<string, unknown>;
    const steamid = toIdString(rec.steamid);
    if (!steamid || seen.has(steamid)) continue;
    seen.add(steamid);
    out.push({
      steamid,
      role: toSafeInt(rec.role),
      time_joined: toSafeInt(rec.time_joined),
    });
  }
  return out;
}

/**
 * 校验并归一化家庭库快照。兼容探针报告和书签/用户脚本导出的 JSON。
 * 严格模式：存在无效行时整体拒绝，避免导入“半个家庭库”。
 */
export function validateAndNormalizeSnapshot(raw: unknown): SnapshotValidation {
  const errors: string[] = [];
  const warnings: string[] = [];
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return { ok: false, errors: ['文件内容不是 JSON 对象'] };
  }
  const obj = raw as Record<string, unknown>;

  const steamid = toIdString(obj.steamid);
  if (!steamid) errors.push('缺少有效的 SteamID64（应为 7656 开头的 17 位数字）');

  const familyGroupIdRaw = obj.family_groupid;
  const familyGroupId =
    typeof familyGroupIdRaw === 'string' || typeof familyGroupIdRaw === 'number'
      ? String(familyGroupIdRaw).trim()
      : '';
  if (familyGroupId && !/^\d{1,20}$/.test(familyGroupId)) {
    errors.push('family_groupid 格式不正确');
  }

  const rawApps = obj.apps;
  if (!Array.isArray(rawApps)) {
    errors.push('缺少 apps 数组（不是家庭库快照文件）');
    return { ok: false, errors };
  }
  if (rawApps.length === 0) {
    errors.push('apps 数组为空，没有可导入的游戏');
    return { ok: false, errors };
  }
  if (rawApps.length > MAX_APPS) {
    errors.push(`apps 数量异常（${rawApps.length}），已拒绝导入`);
    return { ok: false, errors };
  }
  if (!steamid) return { ok: false, errors };

  const merged = new Map<number, { name: string; sortAs: string; owners: Set<string>; shared: boolean; unknownTime: boolean; apiMinutes?: number; exclude: number; acquired: number; lastPlayed: number; playtime: number; appType: number; firstIndex: number }>();

  for (let i = 0; i < rawApps.length; i++) {
    const item = rawApps[i];
    const label = `第 ${i + 1} 个应用`;
    if (!item || typeof item !== 'object' || Array.isArray(item)) {
      errors.push(`${label}不是对象`);
      continue;
    }
    const rec = item as Record<string, unknown>;
    const appidNum = Number(rec.appid);
    if (!Number.isInteger(appidNum) || appidNum <= 0 || appidNum > 3_000_000_000) {
      errors.push(`${label}的 appid 无效`);
      continue;
    }
    const owners = new Set<string>();
    if (Array.isArray(rec.owner_steamids)) {
      for (const rawOwner of rec.owner_steamids) {
        const owner = toIdString(rawOwner);
        if (owner) owners.add(owner);
        else if (rawOwner !== '' && rawOwner !== null && rawOwner !== undefined) {
          errors.push(`应用 ${appidNum} 含无效的 owner SteamID`);
        }
      }
    }
    if (owners.size === 0 && (rec.owned_by_me === true || rec.owned_by_me === 1 || rec.owned_by_me === 'true')) {
      owners.add(steamid);
    }
    if (owners.size === 0 && !(rec.owner_unknown === true && rec.owned_by_me === false && Array.isArray(rec.owner_steamids))) {
      errors.push(`应用 ${appidNum} 缺少所有者（owner_steamids 为空）`);
      continue;
    }
    const name = typeof rec.name === 'string' ? rec.name.trim().slice(0, 300) : '';
    const existing = merged.get(appidNum);
    if (existing) {
      for (const o of owners) existing.owners.add(o);
      existing.shared ||= rec.family_shared === true;
      if (!existing.name && name) existing.name = name;
      continue;
    }
    merged.set(appidNum, {
      name: name || `App ${appidNum}`,
      sortAs: typeof rec.sort_as === 'string' ? rec.sort_as.slice(0, 300) : '',
      owners,
      shared: rec.family_shared === true,
      unknownTime: rec.playtime_unknown === true,
      apiMinutes: typeof rec.api_playtime_minutes === 'number' && Number.isSafeInteger(rec.api_playtime_minutes) &&
        rec.api_playtime_minutes >= 0 ? rec.api_playtime_minutes : undefined,
      exclude: toSafeInt(rec.exclude_reason),
      acquired: toSafeInt(rec.rt_time_acquired),
      lastPlayed: toSafeInt(rec.rt_last_played),
      playtime: toSafeInt(rec.rt_playtime_raw),
      appType: toSafeInt(rec.app_type),
      firstIndex: i,
    });
  }

  if (errors.length > 0) {
    return { ok: false, errors: errors.slice(0, 8) };
  }

  const cleanApps: ProbeApp[] = [...merged.entries()]
    .sort((a, b) => a[1].firstIndex - b[1].firstIndex)
    .map(([appid, g]) => ({
      appid,
      name: g.name,
      sort_as: g.sortAs,
      owner_steamids: [...g.owners],
      ...(g.owners.size ? {} : { owner_unknown: true }),
      ...(!g.owners.size && g.shared ? { family_shared: true } : {}),
      ...(g.unknownTime ? { playtime_unknown: true } : {}),
      ...(!g.unknownTime && g.apiMinutes !== undefined ? { api_playtime_minutes: g.apiMinutes } : {}),
      owned_by_me: g.owners.has(steamid),
      exclude_reason: g.exclude,
      rt_time_acquired: g.acquired,
      rt_last_played: g.lastPlayed,
      rt_playtime_raw: g.playtime,
      app_type: g.appType,
    }));

  if (cleanApps.length === 0) {
    return { ok: false, errors: ['没有可导入的有效应用'] };
  }

  const generatedRaw = typeof obj.generated_at === 'string' ? obj.generated_at : '';
  const generatedMs = Date.parse(generatedRaw);
  const generatedAt = Number.isFinite(generatedMs) ? new Date(generatedMs).toISOString() : new Date().toISOString();
  if (!Number.isFinite(generatedMs)) warnings.push('快照缺少有效的 generated_at，已使用当前时间');

  const snapshot: FamilySnapshot = {
    export_kind: typeof obj.export_kind === 'string' ? obj.export_kind : undefined,
    generated_at: generatedAt,
    steamid,
    family_groupid: familyGroupId,
    family_name: typeof obj.family_name === 'string' ? obj.family_name.slice(0, 200) : '',
    members: normalizeMembers(obj.members),
    summary: obj.summary && typeof obj.summary === 'object' ? (obj.summary as Record<string, unknown>) : undefined,
    apps: cleanApps,
    diagnostics: Array.isArray(obj.diagnostics) ? obj.diagnostics : undefined,
  };
  return { ok: true, snapshot, warnings };
}

export function previewCounts(apps: ProbeApp[], steamid: string) {
  let owned = 0;
  let familyOnly = 0;
  let ownerUnknown = 0;
  let familyPlayable = 0;
  let sharingExcluded = 0;
  for (const app of apps) {
    const isMine = app.owner_steamids.includes(steamid);
    if (isMine) owned++;
    else if (!app.owner_steamids.length && app.family_shared !== true) ownerUnknown++;
    else {
      familyOnly++;
      if (app.exclude_reason === 0) familyPlayable++;
      else sharingExcluded++;
    }
  }
  return { total: apps.length, owned, familyOnly, ownerUnknown, familyPlayable, sharingExcluded };
}
