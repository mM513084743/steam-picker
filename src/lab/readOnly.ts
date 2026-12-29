import { diskBytes, overviewOf, timeBucket } from '../core/libraryOverview';
import { searchRank } from '../core/librarySearch';
import { defaults, rankPool, sample } from '../core/batch';
import { groupFilter, type Group } from '../core/groups';
import type { GameView } from '../shared/types';
import { eligible, seeded } from './discovery';

const baseFields = ['appid', 'name', 'tags'];
const personalFields = ['minutes', 'installed', 'fullyInstalled', 'sizeBytes', 'owned'];
const integer = (minimum: number, maximum: number) => ({ type: 'integer', minimum, maximum });
const paging = { offset: integer(0, 1000000), limit: integer(1, 50) };
const basic = { tag: { type: 'string', minLength: 1, maxLength: 48 } };
const privateFilter = {
  installed: { type: 'boolean', description: '含尚未装完的本地游戏' },
  fullyInstalled: { type: 'boolean', description: '仅完整安装' },
  unplayed: { type: 'boolean' },
  owned: { type: 'boolean' },
  group: integer(1, 999999),
};
const tools = [
  ['inventory_summary', '查询当前模拟档案的游戏总量', false],
  ['search_games', '按游戏名、标签或编号搜索', false],
  ['filter_games', '按条件筛选并分页返回', false],
  ['game_detail', '按编号查看游戏资料', false],
  ['list_groups', '查看分组及游戏数量', true],
  ['library_insights', '列出尚未玩过或很久没玩的推荐游戏', true],
  ['disk_usage', '统计已安装游戏的已知占用，标明缺失量', true],
  ['simulate_draw', '按当前筛选试抽，不写入历史', true],
] as const;

type Fields = Record<string, unknown>;
type Schema = { type: 'object'; properties: Fields; required: string[]; additionalProperties: false };
type Args = {
  offset?: number;
  limit?: number;
  appid?: number;
  fields?: string[];
  query?: string;
  tag?: string;
  installed?: boolean;
  fullyInstalled?: boolean;
  unplayed?: boolean;
  owned?: boolean;
  group?: number;
  count?: number;
  seed?: number;
};

export function toolList(personal: boolean) {
  const fields = {
    type: 'array',
    minItems: 1,
    uniqueItems: true,
    items: { type: 'string', enum: personal ? [...baseFields, ...personalFields] : baseFields },
  };
  const filter = personal ? { ...basic, ...privateFilter } : basic;
  const options: Record<string, Fields> = {
    inventory_summary: {},
    search_games: { ...paging, fields, query: { type: 'string', minLength: 1, maxLength: 64 } },
    filter_games: { ...paging, fields, ...filter },
    game_detail: { appid: integer(1, 0xffffffff), fields },
    list_groups: paging,
    library_insights: { ...paging, fields },
    disk_usage: { ...paging, fields },
    simulate_draw: { ...filter, fields, count: integer(1, 10), seed: integer(0, 0xffffffff) },
  };
  return tools
    .filter(([, , needs]) => !needs || personal)
    .map(([name, description]) => {
      const required = name === 'search_games' ? ['query'] : name === 'game_detail' ? ['appid'] : [];
      const inputSchema: Schema = {
        type: 'object',
        properties: options[name],
        required,
        additionalProperties: false,
      };
      return {
        name,
        description,
        inputSchema,
        annotations: {
          readOnlyHint: true,
          destructiveHint: false,
          idempotentHint: true,
          openWorldHint: false,
        },
      };
    });
}
function valid(input: unknown, schema: Schema): input is Args {
  if (!input || typeof input !== 'object' || Array.isArray(input)) return false;
  if (![Object.prototype, null].includes(Object.getPrototypeOf(input))) return false;
  if (!schema.required.every((k) => Object.hasOwn(input, k))) return false;
  return Object.entries(input).every(([k, v]) => {
    if (!Object.hasOwn(schema.properties, k)) return false;
    const f = schema.properties[k] as {
      type: string;
      minimum: number;
      maximum: number;
      maxLength: number;
      items: { enum: string[] };
    };
    switch (f.type) {
      case 'integer':
        return Number.isInteger(v) && v >= f.minimum && v <= f.maximum;
      case 'boolean':
        return typeof v === 'boolean';
      case 'string':
        return (
          typeof v === 'string' && v.trim().length > 0 && v.length <= f.maxLength && !/[\x00-\x1f]/.test(v)
        );
      case 'array':
        return (
          Array.isArray(v) &&
          v.length > 0 &&
          v.length <= f.items.enum.length &&
          new Set(v).size === v.length &&
          v.every((x) => f.items.enum.includes(x))
        );
      default:
        return false;
    }
  });
}
export type Scope = { client: symbol; profile: symbol };
export type LabData = { games: GameView[]; groups: Group[]; now: number };
type Entry = { tool: string; status: 'ok' | 'denied' | 'invalid' | 'missing'; at: number };
type Answer = { content: [{ type: 'text'; text: string }]; isError?: true };
const safeName = (s: string) =>
  s
    .slice(0, 128)
    .replace(/[\u0000-\u001f]/g, ' ')
    .replace(/\d{17}/g, '…');

// This class is never bound to the user's database. Client and profile are
// capabilities created by the host. Neither can be supplied as a tool argument.
export class ReadOnlySession {
  private active = true;
  private entries: Entry[] = [];
  private available: ReturnType<typeof toolList>;
  private readonly games: GameView[];
  private readonly groups: Group[];
  private readonly now: number;
  private readonly grant: Scope;
  constructor(
    data: LabData,
    grant: Scope,
    private personal = false,
  ) {
    this.grant = { ...grant };
    this.available = toolList(personal);
    this.now = data.now;
    this.games = data.games.map((g) => ({
      ...g,
      name: safeName(g.nameOriginal),
      nameSchinese: null,
      nameFamily: null,
      nameOriginal: safeName(g.nameOriginal),
      displayAlias: null,
      customTags: '',
      note: '',
      libraryPath: null,
      installDir: null,
      tags: g.tags.map((t) => ({ ...t, name: safeName(t.name) })),
    }));
    this.groups = personal ? structuredClone(data.groups) : [];
  }
  private allowed(scope: Scope) {
    return this.active && scope.client === this.grant.client && scope.profile === this.grant.profile;
  }
  revoke() {
    this.active = false;
    this.games.length = 0;
    this.groups.length = 0;
  }
  list(scope: Scope) {
    return this.allowed(scope) ? structuredClone(this.available) : [];
  }
  log() {
    return this.entries.map((e) => ({ ...e }));
  }
  call(scope: Scope, name: string, raw: unknown): Answer {
    const tool = this.available.find((t) => t.name === name);
    const done = (status: Entry['status'], payload: unknown): Answer => {
      this.entries.push({ tool: tool?.name ?? 'unknown', status, at: Date.now() });
      if (this.entries.length > 100) this.entries.shift();
      return {
        content: [{ type: 'text', text: JSON.stringify(payload) }],
        ...(status === 'ok' ? {} : { isError: true }),
      };
    };
    if (!this.allowed(scope) || !tool) return done('denied', { error: '当前连接未获此权限' });
    if (!valid(raw, tool.inputSchema)) return done('invalid', { error: '参数超出允许的字段或范围' });
    const a = raw;
    const project = (g: GameView, defaults: string[] = baseFields) => {
      const row: Fields = { appid: g.appid, name: g.name, tags: g.tags.slice(0, 12).map((t) => t.name) };
      if (this.personal)
        Object.assign(row, {
          minutes: timeBucket(g) === 'unknown' ? null : g.playtimeMinutes,
          installed: g.installed,
          fullyInstalled: g.fullyInstalled,
          sizeBytes: diskBytes(g),
          owned: g.ownedByMe,
        });
      return Object.fromEntries((a.fields ?? defaults).map((k) => [k, row[k]]));
    };
    const page = <T>(list: T[]) => {
      const start = a.offset ?? 0,
        end = start + (a.limit ?? 10);
      return { total: list.length, next: end < list.length ? end : null, rows: list.slice(start, end) };
    };
    const paged = (games: GameView[], fields?: string[]) => {
      const p = page(games);
      return { ...p, rows: p.rows.map((g) => project(g, fields)) };
    };
    const ok = (data: Fields) => done('ok', { demo: true, ...data });
    const missing = () => done('missing', { error: '当前档案中没有此条目' });
    const all = this.games;
    switch (tool.name) {
      case 'inventory_summary':
        return ok({
          games: all.length,
          ...(this.personal
            ? {
                unplayed: all.filter((g) => timeBucket(g) === 'zero').length,
                unknownMinutes: all.filter((g) => timeBucket(g) === 'unknown').length,
                eligible: eligible(all).length,
              }
            : {}),
        });
      case 'search_games': {
        const query = a.query!.trim().toLowerCase();
        const rows = all
          .map((g) => ({ g, rank: searchRank(g, query) }))
          .filter((r) => r.rank > 0)
          .sort((a, b) => b.rank - a.rank || a.g.appid - b.g.appid);
        return ok(paged(rows.map((r) => r.g)));
      }
      case 'game_detail': {
        const game = all.find((g) => g.appid === a.appid);
        return game ? ok({ game: project(game) }) : missing();
      }
      case 'list_groups': {
        const p = page(this.groups);
        return ok({
          ...p,
          rows: p.rows.map((g) => ({ id: g.id, count: all.filter(groupFilter(g)).length })),
        });
      }
      case 'library_insights': {
        const rows = overviewOf(all, undefined, this.now).treasures;
        const p = page(rows);
        return ok({
          ...p,
          rows: p.rows.map((r) => (a.fields ? project(r.game) : { ...project(r.game), reason: r.reason })),
        });
      }
      case 'disk_usage': {
        const installed = all.filter((g) => g.installed);
        const known = installed
          .filter((g) => diskBytes(g) !== null)
          .sort((a, b) => diskBytes(b)! - diskBytes(a)!);
        return ok({
          installed: installed.length,
          unknown: installed.length - known.length,
          bytes: known.length ? known.reduce((sum, g) => sum + diskBytes(g)!, 0) : null,
          ...paged(known, ['appid', 'name', 'sizeBytes']),
        });
      }
      case 'filter_games':
      case 'simulate_draw': {
        const group = this.groups.find((g) => g.id === a.group);
        if (a.group && !group) return missing();
        const match = group && groupFilter(group);
        const list = all.filter(
          (g) =>
            (!match || match(g)) &&
            (a.owned === undefined || g.ownedByMe === a.owned) &&
            (a.installed === undefined || g.installed === a.installed) &&
            (a.fullyInstalled === undefined || g.fullyInstalled === a.fullyInstalled) &&
            (a.unplayed === undefined ||
              (timeBucket(g) !== 'unknown' && (timeBucket(g) === 'zero') === a.unplayed)) &&
            (!a.tag || g.tags.some((t) => t.name === a.tag!.trim())),
        );
        if (tool.name === 'filter_games') return ok(paged(list));
        const pool = rankPool(eligible(list), defaults(), {}, {}, this.now).items;
        const batch = sample(pool, a.count ?? 3, [], new Set(), seeded(a.seed ?? 20261230));
        const byId = new Map(list.map((g) => [g.appid, g]));
        return ok({
          candidates: pool.length,
          historyWritten: false,
          rows: batch.items.map((item) => project(byId.get(item.id)!)),
        });
      }
    }
  }
}
