import type Database from 'better-sqlite3';
import type { AppDatabase } from './db';
import type { GameView } from '../shared/types';
import { groupFilter, manualMembership, ruleNames, emptyGroup, hasRule, type Group, type GroupCommand } from '../core/groups';

export function createGroupTable(db: Database.Database) {
  db.exec(`CREATE TABLE IF NOT EXISTS library_groups (
 id INTEGER PRIMARY KEY AUTOINCREMENT,
 profile_id INTEGER NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
 name TEXT NOT NULL COLLATE NOCASE,
 config TEXT NOT NULL,
 UNIQUE(profile_id,name))`);
}
const idOk = (v: number) => Number.isSafeInteger(v) && v > 0;
function ids(arr: number[]) {
  if (!Array.isArray(arr) || !arr.every(idOk)) throw Error('分组编号无效，请刷新后重试');
  return [...new Set(arr)];
}
function companies(arr: string[]) {
  if (!Array.isArray(arr) || arr.some((s) => typeof s !== 'string' || !s.trim() || s.length > 300))
    throw Error('厂商名无效，请重新选择');
  return [...new Set(arr.map((s) => s.trim()))];
}
function validate(raw: Group): Group {
  const g = emptyGroup();
  if (
    !raw ||
    (raw.id !== 0 && !idOk(raw.id)) ||
    typeof raw.name !== 'string' ||
    !raw.name.trim() ||
    raw.name.trim().length > 48
  )
    throw Error('请输入 1 至 48 字的组名');
  g.name = raw.name.trim();
  g.id = raw.id;
  if (raw.mode === 'manual') {
    g.members = ids(raw.members);
  } else if (raw.mode === 'auto' && ['any', 'all'].includes(raw.match)) {
    g.mode = 'auto';
    g.match = raw.match;
    g.tags = ids(raw.tags);
    g.exclude = ids(raw.exclude);
    g.developers = companies(raw.developers);
    g.publishers = companies(raw.publishers);
    if (raw.libraryRules !== undefined) {
      if (!Array.isArray(raw.libraryRules) || raw.libraryRules.some(k => typeof k !== 'string' || !Object.hasOwn(ruleNames,k)))
        throw Error('游戏库条件无效，请重新选择');
      g.libraryRules = [...new Set(raw.libraryRules)];
    }
    if (!hasRule(g)) throw Error('至少选择一个游戏库条件、包含标签或厂商');
    if (g.tags.some((t) => g.exclude.includes(t))) throw Error('标签不能同时包含和排除');
  } else throw Error('分组类型无效，请重新选择');
  return g;
}
// Readers before 0.5.10 reject automatic groups without tags or companies.
// Give them a manual snapshot. New readers always evaluate the embedded rules.
// A save in a legacy editor replaces the config, intentionally keeping that manual edit.
function encodeGroup(g: Group, games: () => GameView[]) {
  if (!g.libraryRules?.length) return JSON.stringify(g);
  const members = games().filter(groupFilter(g)).map(game => game.appid);
  return JSON.stringify({ ...emptyGroup(), id: g.id, name: g.name, members, inventoryAuto: g });
}

function readStoredGroup(row: { id: number; name: string; config: string }): Group | null {
  const raw = JSON.parse(row.config);
  const rules = raw.mode === 'manual' && !raw.steam && raw.inventoryAuto?.mode === 'auto'
    ? raw.inventoryAuto : raw;
  let group: Group;
  try {
    group = validate({ ...rules, id: row.id, name: row.name });
  } catch (error) {
    // A future or damaged inventory rule must not prevent unrelated groups
    // from loading. Leave the original row untouched, including its snapshot.
    if (rules.mode !== 'auto' || rules.libraryRules === undefined) throw error;
    console.warn('暂时跳过无法识别游戏库规则的分组，原始数据已保留', row.id);
    return null;
  }
  if (raw.steam) group.steam = raw.steam;
  return group;
}

export function migrateInventoryGroups(app: AppDatabase) {
  const db = app.raw();
  const rows = db.prepare(`SELECT id,profile_id,name,config FROM library_groups
    WHERE CASE WHEN json_valid(config) THEN
      json_extract(config,'$.mode')='auto' AND json_array_length(config,'$.libraryRules')>0 END`)
    .all() as { id: number; profile_id: number; name: string; config: string }[];
  if (!rows.length) return;
  db.transaction(() => {
    const cache = new Map<number, GameView[]>();
    const update = db.prepare('UPDATE library_groups SET config=? WHERE profile_id=? AND id=?');
    for (const row of rows) {
      const group = readStoredGroup(row);
      if (!group) continue;
      const profile = row.profile_id;
      if (!cache.has(profile)) cache.set(profile, app.getLibrary(profile).games);
      update.run(encodeGroup(group, () => cache.get(profile)!), profile, row.id);
    }
  })();
}

export function readProfileGroups(app: AppDatabase, profile: number) {
  const rows = app.raw().prepare('SELECT id,name,config FROM library_groups WHERE profile_id=? ORDER BY id')
    .all(profile) as { id: number; name: string; config: string }[];
  const groups: Group[] = [];
  const reserved = new Set<string>();
  for (const row of rows) {
    const group = readStoredGroup(row);
    if (group) groups.push(group);
    else reserved.add(row.name.toLowerCase());
  }
  return { groups, reserved };
}

export function groupCommand(app: AppDatabase, profile: number, cmd: GroupCommand): Group[] {
  const db = app.raw();
  const list = () => readProfileGroups(app, profile).groups;
  if (cmd.op === 'list') return list();
  return db.transaction(() => {
    const { groups, reserved } = readProfileGroups(app, profile);
    const update = db.prepare('UPDATE library_groups SET name=?,config=? WHERE profile_id=? AND id=?');
    if (cmd.op === 'save') {
      const g = validate(cmd.group);
      if (cmd.group.steam || groups.some((x) => x.id === g.id && x.steam))
        throw Error('同步分组只读，请先复制为手动组');
      if (g.id && !groups.some(x => x.id === g.id)) throw Error('该分组不存在或暂不支持操作，请刷新后重试');
      if (reserved.has(g.name.toLowerCase())) throw Error('该名称已被旧版本创建的分组占用，请换一个名称');
      if (groups.some((x) => x.id !== g.id && x.name.toLowerCase() === g.name.toLowerCase()))
        throw Error('该分组名称已使用');
      const config = encodeGroup(g, () => app.getLibrary(profile).games);
      if (!g.id)
        db.prepare('INSERT INTO library_groups(profile_id,name,config) VALUES(?,?,?)').run(
          profile,
          g.name,
          config,
        );
      else if (!update.run(g.name, config, profile, g.id).changes) throw Error('分组已不存在，请刷新后重试');
    } else if (cmd.op === 'delete' && idOk(cmd.id)) {
      if (!groups.some(x => x.id === cmd.id)) throw Error('该分组不存在或暂不支持操作，请刷新后重试');
      if (!db.prepare('DELETE FROM library_groups WHERE profile_id=? AND id=?').run(profile, cmd.id).changes)
        throw Error('分组已不存在，请刷新后重试');
    } else if (cmd.op === 'assign' && idOk(cmd.appid)) {
      const expected = new Set(ids(cmd.expected));
      const current = manualMembership(groups, cmd.appid);
      if (expected.size !== current.length || current.some(id => !expected.has(id)))
        throw Error('游戏分组已经更新，未覆盖现有归属。请重新选择。');
      const selected = new Set(ids(cmd.ids));
      const manual = groups.filter((g) => g.mode === 'manual' && !g.steam);
      if ([...selected].some((id) => !manual.some((g) => g.id === id))) throw Error('请选择当前档案的手动组');
      for (const g of manual) {
        if (g.members.includes(cmd.appid) === selected.has(g.id)) continue;
        g.members = selected.has(g.id)
          ? [...g.members, cmd.appid]
          : g.members.filter((id) => id !== cmd.appid);
        update.run(g.name, JSON.stringify(g), profile, g.id);
      }
    } else throw Error('操作无效，请刷新后重试');
    return list();
  })();
}
