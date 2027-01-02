import type { AssistantRight } from '../shared/assistant';
import { diskBytes, overviewOf, timeBucket, libraryPreferences } from './libraryOverview';
import { searchRank } from './librarySearch';
import { rankPool, sample, type PickState, type Preferences } from './batch';
import { groupFilter, type Group } from './groups';
import type { GameView } from '../shared/types';
import { eligible, seeded } from './sampling';

const baseFields = ['appid', 'name', 'tags'];
// Boolean input is retained for the offline demo. True grants all four reads only.
type Access = boolean | readonly AssistantRight[];
const permissions = (access:Access) => new Set<AssistantRight>(typeof access === 'boolean'
  ? (access ? ['activity','installation','groups','draw'] : []) : access);
const integer = (minimum: number, maximum: number) => ({ type: 'integer', minimum, maximum });
const paging = { offset: integer(0, 1000000), limit: integer(1, 50) };
const basic = { tag: { type: 'string', minLength: 1, maxLength: 48 } };
const privateFilter = {
  installed: { type: 'boolean', description: '含尚未装完的本地游戏' },
  fullyInstalled: { type: 'boolean', description: '仅完整安装' },
  unplayed: { type: 'boolean' },
  owned: { type: 'boolean', description: 'true 为本人拥有，false 为仅家庭共享，归属未知两者均不匹配' },
  group: integer(1, Number.MAX_SAFE_INTEGER),
};
const tools = [
  ['inventory_summary', '查询获准库存快照的游戏总量', false],
  ['search_games', '按游戏名、标签或编号搜索', false],
  ['filter_games', '按条件筛选并分页返回', false],
  ['game_detail', '按编号查看游戏资料', false],
  ['list_groups', '查看分组及游戏数量', 'groups'],
  ['library_insights', '列出尚未玩过或很久没玩的推荐游戏', 'activity'],
  ['disk_usage', '统计已安装游戏的已知占用，标明缺失量', 'installation'],
  ['simulate_draw', '按传入条件和授权时的个人权重、冷却试抽，不沿用页面筛选或写入历史', 'draw'],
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

export function toolList(access: Access) {
  const rights = permissions(access);
  const allowed = [...baseFields];
  const filter:Fields = { ...basic };
  if (rights.has('activity')) {
    allowed.push('minutes','owned');
    Object.assign(filter,{unplayed:privateFilter.unplayed,owned:privateFilter.owned});
  }
  if (rights.has('installation')) {
    allowed.push('installed','fullyInstalled','sizeBytes');
    Object.assign(filter,{installed:privateFilter.installed,fullyInstalled:privateFilter.fullyInstalled});
  }
  if (rights.has('groups')) filter.group = privateFilter.group;
  const fields = {
    type: 'array',
    minItems: 1,
    uniqueItems: true,
    description:'选择游戏字段。默认返回编号、原名、标签，洞察另带理由，磁盘列表默认返回编号、原名和字节数。',
    items: { type: 'string', enum: allowed },
  };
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
    .filter(([, , needs]) => !needs || rights.has(needs))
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
export type LibraryData = {
  games:GameView[]; groups:Group[]; now:number; demo?:boolean; scanned?:boolean;
  pick?:Pick<PickState,'prefs'|'personal'|'recent'>;
};
export type Entry = { tool: string; status: 'ok' | 'denied' | 'invalid' | 'missing'; at: number };
type Answer = { content: [{ type: 'text'; text: string }]; isError?: true };
// Project only catalog text. Never forward aliases, custom tags, notes,
// group names, URL query strings or an account identifier as game data.
export function safeName(raw: string) {
  if (typeof raw !== 'string') return '';
  const s = raw.slice(0,512).replace(/[\u0000-\u001f\u007f-\u009f\u061c\u200b-\u200f\u2028-\u202e\u2060-\u206f\ufeff]/g,' ').normalize('NFKC');
  if (/(?:[a-z]:[/\\]|\\\\|(?:^|[\s"'=(~:「【])\/[^/\s]|[a-z]+:\/\/|file:\/|steamlogin|sessionid|(?:cookie|pass(?:word|wd)?|(?:api[_ -]?)?key|token|secret|authorization)\s*[:=]|bearer\s|[^\s@]+@[^\s@]+\.)/i.test(s))
    return '…';
  return s.replace(/\d{17,}|[a-z0-9_-]{32,}/gi,'…').slice(0,128).replace(/[\ud800-\udbff]$/,'');
}

// Keep only the settings used for the general library draw. No custom
// scenarios, saved plans, group names, live references or UI state.
function simulation(data:NonNullable<LibraryData['pick']>) {
  const current = libraryPreferences(data.prefs);
  const prefs: Preferences = {
    ...libraryPreferences(null),
    equal:current.equal,diverse:current.diverse,scoreBonus:current.scoreBonus,factors:current.factors,
    cooling:current.cooling,days:current.days,trigger:current.trigger,
    votes:current.votes?.any ? {any:current.votes.any} : undefined,
  };
  return structuredClone({prefs,personal:data.personal,recent:data.recent});
}

// Only a snapshot is retained. Scope capabilities come from the host and
// never from tool arguments. This module has no database or file API.
export class ReadOnlySession {
  private active = true;
  private entries: Entry[] = [];
  private available: ReturnType<typeof toolList>;
  private readonly games: GameView[];
  private readonly groups: Group[];
  private readonly now: number;
  private readonly grant: Scope;
  private readonly demo:boolean;
  private readonly scanned:boolean;
  private readonly rights: Set<AssistantRight>;
  private pick?: ReturnType<typeof simulation>;
  constructor(
    data: LibraryData,
    grant: Scope,
    access: Access = false,
  ) {
    this.grant = { ...grant };
    this.available = toolList(access);
    this.rights = permissions(access);
    const activity = this.rights.has('activity');
    const draw = this.rights.has('draw');
    const recommendations = activity || draw;
    this.now = data.now;
    this.demo = !!data.demo;
    this.scanned = this.rights.has('installation') && data.scanned !== false;
    this.pick = draw && data.pick ? simulation(data.pick) : undefined;
    this.games = data.games.map((g) => ({
      appid:g.appid,
      name:safeName(g.nameOriginal) || 'AppID ' + g.appid,
      ownedByMe:activity && g.ownedByMe, ownerCount:0, familyOnly:activity && g.familyOnly, both:false,
      excludeReason:0, playable:recommendations && g.playable, sharingExcluded:false,
      appType:0, storeType:g.storeType, storeVisible:null,
      installed:this.scanned && g.installed,
      fullyInstalled:this.scanned && g.fullyInstalled,
      stateFlags:null, sizeOnDisk:this.scanned ? g.sizeOnDisk : null,
      playtimeMinutes:activity ? g.playtimeMinutes : null, playtimeSource:activity ? g.playtimeSource : 'unknown',
      rtPlaytimeRaw:0, lastPlayed:activity ? g.lastPlayed : null, rtTimeAcquired:activity ? g.rtTimeAcquired : null,
      tagsSyncedAt:null, storeSyncedAt:null, blacklisted:recommendations && g.blacklisted, completed:recommendations && g.completed,
      hasChineseName:false, steamNameHasCjk:false, familyNameHasCjk:false,
      metadata:recommendations ? {positive:g.metadata?.positive,reviews:g.metadata?.reviews} : undefined,
      nameSchinese: null,
      nameFamily: null,
      nameOriginal: safeName(g.nameOriginal),
      displayAlias: null,
      customTags: '',
      note: '',
      libraryPath: null,
      installDir: null,
      tags: g.tags.map(({tagid, rank, weight, name}) => ({tagid, rank, weight, name:safeName(name)})),
    }));
    // Resolve rules before stripping developer/publisher metadata. Discard
    // names, Steam collection identifiers and original rule values.
    this.groups = this.rights.has('groups') ? data.groups.map(group=>({
      id:group.id, name:'', mode:'manual', match:'all', tags:[], exclude:[], developers:[], publishers:[],
      members:data.games.filter(groupFilter(group)).map(g=>g.appid),
    })) : [];
  }
  private pool(games:GameView[]) {
    return rankPool(eligible(games),this.pick?.prefs ?? libraryPreferences(null),
      this.pick?.personal ?? {}, this.pick?.recent ?? {}, this.now).items;
  }
  private allowed(scope: Scope) {
    return this.active && scope.client === this.grant.client && scope.profile === this.grant.profile;
  }
  revoke() {
    this.active = false;
    this.entries.length = 0;
    this.games.length = 0;
    this.pick = undefined;
    this.groups.length = 0;
  }
  list(scope: Scope) {
    return this.allowed(scope) ? structuredClone(this.available) : [];
  }
  lastCall() { return this.entries.at(-1); }
  log() {
    return this.entries.map((e) => ({ ...e }));
  }
  call(scope: Scope, name: string, raw: unknown): Answer {
    const tool = this.available.find((t) => t.name === name);
    const done = (status: Entry['status'], payload: unknown): Answer => {
      if (this.active) this.entries.push({ tool: tool?.name ?? 'unknown', status, at: Date.now() });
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
      if (this.rights.has('activity'))
        Object.assign(row, {
          minutes: timeBucket(g) === 'unknown' ? null : g.playtimeMinutes,
          owned: g.ownedByMe ? true : g.familyOnly ? false : null,
        });
      if (this.rights.has('installation'))
        Object.assign(row, {
          installed: this.scanned ? g.installed : null,
          fullyInstalled: this.scanned ? g.fullyInstalled : null,
          sizeBytes: diskBytes(g),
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
    const ok = (data: Fields) => done('ok', {
      ...(this.demo ? {demo:true} : {asOf:new Date(this.now*1000).toISOString(),
        ...(this.rights.has('installation') ? {installationScanned:this.scanned} : {})}), ...data,
    });
    const missing = () => done('missing', { error: '授权范围中没有此条目' });
    const all = this.games;
    switch (tool.name) {
      case 'inventory_summary':
        return ok({
          games: all.length,
          ...(this.rights.has('draw') ? {eligible:this.pool(all).length} : {}),
          ...(this.rights.has('activity')
            ? {
                unplayed: all.filter((g) => timeBucket(g) === 'zero').length,
                unknownMinutes: all.filter((g) => timeBucket(g) === 'unknown').length,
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
          rows: p.rows.map((g) => ({ id: g.id, count:g.members.length })),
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
        if (!this.scanned) return ok({installed:null,unknown:null,bytes:null,...page([]),message:'尚无完整安装扫描'});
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
            (a.owned === undefined || (a.owned ? g.ownedByMe : g.familyOnly)) &&
            (a.installed === undefined || (this.scanned && g.installed === a.installed)) &&
            (a.fullyInstalled === undefined || (this.scanned && g.fullyInstalled === a.fullyInstalled)) &&
            (a.unplayed === undefined ||
              (timeBucket(g) !== 'unknown' && (timeBucket(g) === 'zero') === a.unplayed)) &&
            (!a.tag || g.tags.some((t) => t.name === a.tag!.trim())),
        );
        if (tool.name === 'filter_games') return ok(paged(list));
        const pool = this.pool(list);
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
