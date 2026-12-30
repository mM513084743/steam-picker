import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { createHash } from 'node:crypto';
import {
  emptyGroup,
  groupName,
  groupFilter,
  type CollectionCommand,
  type CollectionResult,
  type CollectionRow,
  type SteamSource,
  type Group,
} from '../core/groups';
import type { AppDatabase } from './db';
import { readProfileGroups } from './groups';

export function collectionPath(root: string | null, steamid: string) {
  if (!root) throw Error('没有找到 Steam，请在同步与设置中指定 Steam 目录');
  const account = /^\d{17}$/.test(steamid) ? BigInt(steamid) - 76561197960265728n : 0n;
  if (account <= 0n || account > 4294967295n) throw Error('当前档案的 Steam 账号无效');
  return path.join(
    root,
    'userdata',
    String(account),
    'config',
    'cloudstorage',
    'cloud-storage-namespace-1.json',
  );
}

function numbers(v: unknown): v is number[] {
  return Array.isArray(v) && v.every((x) => Number.isSafeInteger(x) && x > 0);
}
function rules(spec: unknown): Pick<SteamSource, 'kind' | 'tags' | 'match'> {
  const basic = { tags: [], match: 'all' as const };
  if (spec == null) return { ...basic, kind: 'plain' };
  const fallback = { ...basic, kind: 'unsupported' as const };
  if (typeof spec !== 'object') return fallback;
  const s = spec as Record<string, unknown>;
  const filters = s.filterGroups;
  // Steam v2 stores store-tag IDs in slot 4. Never broaden an unknown compound rule.
  if (
    s.nFormatVersion !== 2 ||
    s.strSearchText ||
    !Array.isArray(filters) ||
    filters.length !== 7 ||
    Object.keys(s).some(
      (k) => !['nFormatVersion', 'strSearchText', 'filterGroups', 'setSuggestions'].includes(k),
    ) ||
    (s.setSuggestions && Object.keys(s.setSuggestions).length) ||
    filters.some(
      (f, i) =>
        !f ||
        !numbers(f.rgOptions) ||
        (i !== 4 && f.rgOptions.length) ||
        Object.keys(f).some((k) => k !== 'rgOptions' && k !== 'bAcceptUnion'),
    )
  )
    return fallback;
  const tag = filters[4];
  if (!tag.rgOptions.length) return { ...basic, kind: 'empty' };
  if (typeof tag.bAcceptUnion !== 'boolean') return fallback;
  return { kind: 'tags', tags: tag.rgOptions, match: tag.bAcceptUnion ? 'any' : 'all' };
}
export function parseCollections(text: string): CollectionRow[] {
  const rows: CollectionRow[] = [];
  const seen = new Set<string>();
  const invalid = Error('Steam 收藏夹格式不完整或暂不兼容，请稍后重试');
  try {
    const entries = JSON.parse(text.replace(/^\uFEFF/, ''));
    if (!Array.isArray(entries)) throw invalid;
    for (const pair of entries) {
      if (!Array.isArray(pair) || typeof pair[0] !== 'string') throw invalid;
      const [key, entry] = pair;
      if (!key.startsWith('user-collections.') || entry?.is_deleted === true) continue;
      const data = JSON.parse(entry.value);
      if (
        typeof data.id !== 'string' ||
        !data.id ||
        key !== 'user-collections.' + data.id ||
        seen.has(key) ||
        typeof data.name !== 'string' ||
        !data.name.trim() ||
        !numbers(data.added) ||
        !numbers(data.removed ?? [])
      )
        throw invalid;
      seen.add(key);
      rows.push({
        ...emptyGroup(),
        name: data.name.trim(),
        members: [...new Set<number>(data.added)],
        steam: { key, updated: 0, removed: data.removed ?? [], ...rules(data.filterSpec) },
      });
    }
  } catch {
    throw invalid;
  }
  return rows;
}
export async function readCollections(root: string | null, steamid: string) {
  const file = collectionPath(root, steamid);
  let text: string;
  try {
    text = await readFile(file, 'utf8');
  } catch {
    throw Error('未能读取当前账号的收藏夹，请用此账号登录本机 Steam 并打开游戏库后重试');
  }
  return parseCollections(text);
}

function availableName(name: string, groups: Group[], id: number, reserved: Set<string>) {
  const used = new Set(groups.filter((g) => g.id !== id).map((g) => g.name.toLowerCase()));
  for (let i = 0; ; i++) {
    const suffix = i === 0 ? '' : i === 1 ? '（Steam）' : '（Steam ' + i + '）';
    const candidate = groupName(name, suffix);

    if (!used.has(candidate.toLowerCase()) && !reserved.has(candidate.toLowerCase())) return candidate;
  }
}

export function applyCollections(
  database: AppDatabase,
  profile: number,
  cmd: CollectionCommand,
  rows: CollectionRow[],
): CollectionResult {
  const db = database.raw();
  const list = () => readProfileGroups(database, profile).groups;
  const revision = createHash('sha256').update(JSON.stringify(rows)).digest('hex');
  if (cmd.op === 'preview') return { groups: list(), preview: { revision, rows }, applied: 0, skipped: 0 };
  const byKey = new Map(rows.map((r) => [r.steam.key, r]));
  if (cmd.op === 'import') {
    if (cmd.revision !== revision)
      return { groups: list(), preview: { rows, revision, stale: true }, applied: 0, skipped: 0 };
    if (
      !Array.isArray(cmd.keys) ||
      !cmd.keys.length ||
      !cmd.keys.every((k) => byKey.has(k)) ||
      !['follow', 'copy'].includes(cmd.mode) ||
      !['rename', 'skip', 'merge'].includes(cmd.conflict) ||
      (cmd.mode === 'follow' && cmd.conflict === 'merge')
    )
      throw Error('收藏夹选择或导入选项无效，请重新预览');
  } else if (cmd.op !== 'refresh') throw Error('操作无效，请重新预览');
  return db.transaction(() => {
    const { groups, reserved } = readProfileGroups(database, profile);
    const now = Date.now();
    const update = db.prepare('UPDATE library_groups SET name=?,config=? WHERE profile_id=? AND id=?');
    const insert = db.prepare('INSERT INTO library_groups(profile_id,name,config) VALUES(?,?,?)');
    let applied = 0,
      skipped = 0;
    const save = (group: Group) => {
      if (group.id) {
        update.run(group.name, JSON.stringify(group), profile, group.id);
        groups[groups.findIndex((g) => g.id === group.id)] = group;
      } else {
        const result = insert.run(profile, group.name, JSON.stringify(group));
        groups.push({ ...group, id: Number(result.lastInsertRowid) });
      }
      applied++;
    };
    if (cmd.op === 'refresh') {
      // Release old names within the transaction so even cyclic renames work in one pass.
      // Temporary names exceed the 48-unit limit and cannot collide with a valid group.
      const release = db.prepare('UPDATE library_groups SET name=? WHERE profile_id=? AND id=?');
      for (const g of groups) {
        if (!g.steam || !byKey.has(g.steam.key)) continue;
        g.name = '_'.repeat(49) + g.id;
        release.run(g.name, profile, g.id);
      }
      for (const g of groups) {
        if (!g.steam) continue;
        const row = byKey.get(g.steam.key);
        if (!row) {
          if (!g.steam.missing)
            update.run(g.name, JSON.stringify({ ...g, steam: { ...g.steam, missing: true } }), profile, g.id);
          continue;
        }
        save({
          ...row,
          id: g.id,
          name: availableName(row.name, groups, g.id, reserved),
          steam: { ...row.steam, updated: now },
        });
      }
    } else {
      const games = cmd.mode === 'copy' ? database.getLibrary(profile).games : [];
      for (const key of new Set(cmd.keys)) {
        const row = byKey.get(key)!;
        const conflict = groups.find((g) => g.name.toLowerCase() === groupName(row.name).toLowerCase());
        if (
          (cmd.conflict !== 'rename' && reserved.has(groupName(row.name).toLowerCase())) ||
          (cmd.mode === 'follow' && groups.some((g) => g.steam?.key === key)) ||
          (conflict &&
            (cmd.conflict === 'skip' ||
              (cmd.conflict === 'merge' && (conflict.steam || conflict.mode !== 'manual'))))
        ) {
          skipped++;
          continue;
        }
        const name = availableName(row.name, groups, 0, reserved);
        if (cmd.mode === 'follow') save({ ...row, name, steam: { ...row.steam, updated: now } });
        else {
          const members = games.filter(groupFilter(row)).map((g) => g.appid);
          if (conflict && cmd.conflict === 'merge')
            save({ ...conflict, members: [...new Set([...conflict.members, ...members])] });
          else save({ ...emptyGroup(), name, members });
        }
      }
    }
    return { groups: list(), applied, skipped };
  })();
}
