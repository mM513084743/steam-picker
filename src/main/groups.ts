import type Database from 'better-sqlite3';
import { ruleNames, emptyGroup, hasRule, type Group, type GroupCommand } from '../core/groups';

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
  if (!Array.isArray(arr) || !arr.every(idOk)) throw Error('无效的编号');
  return [...new Set(arr)];
}
function companies(arr: string[]) {
  if (!Array.isArray(arr) || arr.some((s) => typeof s !== 'string' || !s.trim() || s.length > 300))
    throw Error('无效的厂商名');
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
        throw Error('无效的库存条件');
      g.libraryRules = [...new Set(raw.libraryRules)];
    }
    if (!hasRule(g)) throw Error('至少选择一个库存条件、包含标签或厂商');
    if (g.tags.some((t) => g.exclude.includes(t))) throw Error('标签不能同时包含和排除');
  } else throw Error('分组类型无效');
  return g;
}
export function groupCommand(db: Database.Database, profile: number, cmd: GroupCommand): Group[] {
  const list = () =>
    (
      db.prepare('SELECT id,name,config FROM library_groups WHERE profile_id=? ORDER BY id').all(profile) as {
        id: number;
        name: string;
        config: string;
      }[]
    ).map((r) => {
      const raw = JSON.parse(r.config);
      const group = validate({ ...raw, id: r.id, name: r.name });
      if (raw.steam) group.steam = raw.steam;
      return group;
    });
  if (cmd.op === 'list') return list();
  return db.transaction(() => {
    const groups = list();
    const update = db.prepare('UPDATE library_groups SET name=?,config=? WHERE profile_id=? AND id=?');
    if (cmd.op === 'save') {
      const g = validate(cmd.group);
      if (cmd.group.steam || groups.some((x) => x.id === g.id && x.steam))
        throw Error('同步分组只读，请先复制为手动组');
      if (groups.some((x) => x.id !== g.id && x.name.toLowerCase() === g.name.toLowerCase()))
        throw Error('该分组名称已使用');
      if (!g.id)
        db.prepare('INSERT INTO library_groups(profile_id,name,config) VALUES(?,?,?)').run(
          profile,
          g.name,
          JSON.stringify(g),
        );
      else if (!update.run(g.name, JSON.stringify(g), profile, g.id).changes) throw Error('分组已不存在');
    } else if (cmd.op === 'delete' && idOk(cmd.id)) {
      if (!db.prepare('DELETE FROM library_groups WHERE profile_id=? AND id=?').run(profile, cmd.id).changes)
        throw Error('分组已不存在');
    } else if (cmd.op === 'assign' && idOk(cmd.appid)) {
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
    } else throw Error('无效的分组操作');
    return list();
  })();
}
