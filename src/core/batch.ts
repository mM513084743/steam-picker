import type { GameView, PickerFilters, UserStatePatch } from '../shared/types';
import { evaluateCandidates, computeWeight } from './picker';

import { groupFilter, type Group } from './groups';
export const goals = {
  any: '随缘',
  stock: '清理游戏库',
  new: '尝试新游',
  rediscover: '翻出老游戏',
  return: '重温旧作',
  continue: '继续游玩',
};
export type Scope = { include: number[]; exclude: number[]; all: boolean };
export type Plan = Pick<Preferences, 'scene' | 'time' | 'goal' | 'scope' | 'filters' | 'minScore'> & { name: string };
export const day = 86400;
export const emptyFilters: PickerFilters = {
  mode: 'and',
  tagIds: [],
  excludeTagIds: [],
  install: 'all',
  source: 'all',
  play: 'all',
  includeCompleted: false,
};
export type Rule = [string, number];
export interface Scenario {
  id: string;
  name: string;
  icon: string;
  description: string;
  rules: Rule[];
  require: string[];
  forbid: string[];
  installed: boolean;
  fresh: boolean;
  size: number;
  kind?: 'stock' | 'rediscover';
  favorite?: boolean;
}
function scene(
  id: string,
  name: string,
  icon: string,
  description: string,
  boost: string[],
  avoid: string[] = [],
  extra: Partial<Scenario> = {},
): Scenario {
  return {
    id,
    name,
    icon,
    description,
    installed: false,
    fresh: false,
    size: 0,
    require: [],
    forbid: [],
    rules: [
      ...boost.map((tag, i): Rule => [tag, i === 0 ? 2 : 1.5]),
      ...avoid.map((tag): Rule => [tag, 0.4]),
    ],
    ...extra,
  };
}
export const builtins = [
  scene('any', '自由抽卡', '🎲', '不限游戏类型', []),
  scene(
    'relax',
    '轻松解压',
    '☕',
    '偏爱休闲、放松和模拟',
    ['放松', '休闲', '治愈系', '温馨惬意', '模拟', '可爱'],
    ['困难', '竞技', '恐怖'],
  ),
  scene(
    'story',
    '沉浸剧情',
    '🌙',
    '更重视故事与角色',
    ['剧情丰富', '角色扮演', '冒险', '互动小说'],
    ['竞技', '体育'],
  ),
  scene('stock', '清理游戏库', '📦', '优先没玩过与较早入库的游戏', [], [], { kind: 'stock' }),
  scene(
    'fast',
    '来点刺激',
    '🔥',
    '动作与快节奏优先',
    ['动作', '射击', '第一人称射击', '快节奏', '格斗'],
    ['回合制', '放置'],
  ),
  scene('brain', '动动脑筋', '🧠', '解谜、策略与管理', ['策略', '解谜', '管理', '自动化', '回合制策略']),
  scene('explore', '自由探索', '🌍', '探索世界和发现秘密', ['探索', '开放世界', '沙盒', '步行模拟']),
  scene('build', '建造经营', '🛠', '规划、建造与经营', [
    '建造',
    '城市营造',
    '管理',
    '自动化',
    '基地建设',
    '资源管理',
  ]),
  scene('round', '再来一局', '🃏', '单局循环和重复挑战', [
    '类 Rogue',
    '轻度 Rogue',
    '牌组构建',
    '卡牌游戏',
    '街机',
  ]),
  scene('rediscover', '翻出老游戏', '💎', '偏爱短时体验、长期没玩的游戏', [], [], { kind: 'rediscover' }),
  scene('coop', '朋友联机', '👥', '优先合作与多人，请在商店确认联机支持', [
    '在线合作',
    '本地合作',
    '多人',
    '合作',
    '本地多人',
  ]),
  scene('ready', '即开即玩', '⚡', '限定已安装的可玩游戏', [], [], { installed: true }),
  scene('hard', '挑战自我', '🏔', '高难度、低容错与类魂', [
    '困难',
    '类魂系列',
    '低容错',
    '永久死亡',
    '精确平台',
  ]),
];
export const timeTags: Record<string, string[]> = {
  不限: [],
  '15 分钟': ['街机', '休闲', '放置', '短篇', '益智'],
  '30 分钟': ['类 Rogue', '轻度 Rogue', '卡牌游戏', '竞速'],
  '1 小时': ['动作', '模拟', '平台游戏', '解谜'],
  '2 小时': ['剧情丰富', '冒险', '角色扮演'],
  '3 小时以上': ['大型战略', '开放世界', '策略'],
};
export const scales = {
  fresh: ['没玩过', 1, 5],
  installed: ['已安装', 1, 3],
  old: ['入库满一年没玩', 1, 5],
  stale: ['90 天没玩', 1, 3],
  short: ['玩过但不足 2 小时', 1, 3],
  owned: ['自己拥有', 0.1, 3],
  family: ['家庭共享', 0.1, 3],
  recent: ['7 天内玩过', 0.1, 1],
  cool: ['冷却期降权', 0.1, 1],
} as const;
export type Factor = keyof typeof scales;
export type Preferences = {
  badge?: import('../shared/types').BadgeMode;
  scoreBonus?: boolean;
  minScore?: number;
  votes?: Record<string, Record<number, number>>;
  goal?: keyof typeof goals;
  scope?: Scope;
  plans?: Plan[];
  strength?: 'exact' | 'balanced' | 'explore';
  diverse?: boolean;
  filters: PickerFilters;
  scene: string;
  custom: Scenario[];
  size: number;
  equal: boolean;
  time: string;
  factors: Record<Factor, number>;
  cooling: 'off' | 'reduce' | 'exclude';
  trigger: 'view' | 'choose' | 'launch';
  days: number;
  motion: number;
  pack?: 'off' | 'forest' | 'prism' | 'balatro' | 'endfield' | 'rhine' | 'apple';
  revealSpeed?: number;
  foilMode?: 'vivid' | 'soft';
  lowPerf?: boolean;
  sound: boolean;
  backdrop: 'dynamic' | 'plain' | 'fixed';
};
export function defaults(): Preferences {
  return {
    filters: { ...emptyFilters },
    scene: 'any',
    custom: [],
    size: 3,
    equal: false,
    time: '不限',
    factors: {
      fresh: 1.5,
      installed: 1,
      old: 1,
      stale: 1,
      short: 1,
      owned: 1,
      family: 1,
      recent: 1,
      cool: 0.2,
    },
    cooling: 'reduce',
    trigger: 'choose',
    days: 7,
    motion: 600,
    sound: false,
    backdrop: 'dynamic',
  };
}
export type Personal = { mult: number; until: number };
export type EventKind = 'view' | 'choose' | 'launch';
export type Recent = Record<number, Partial<Record<EventKind, number>>>;
export interface Item {
  rarity?: import('./cardRarity').Rarity;
  tier?: number;
  share?: number;
  signature?: number[];
  id: number;
  name: string;
  weight: number;
  reasons: string[];
  parts: Rule[];
}
export interface Batch {
  key: string;
  at: number;
  // Present only for a direct daily-poster draw. The sampler still uses "any".
  // Keep the original local day even when reopening in another time zone.
  almanacDay?: string;
  scene: Scenario;
  options: Omit<Preferences, 'custom' | 'plans' | 'votes'>;
  count: number;
  items: Item[];
  locks: number[];
  chosen?: number;
  launched?: number;
}
// The recent list is a window, not the lifetime of a restored batch. Keep the
// current round's referenced rows after it, without pushing new history out.
export const recentBatchLimit = 200;
export function retainBatches(recent: Batch[], session: Batch[]): Batch[] {
  const result = recent.slice(0, recentBatchLimit);
  const keys = new Set(result.map(h => h.key));
  for (const h of session.slice(-recentBatchLimit)) {
    if (!keys.has(h.key)) {
      keys.add(h.key);
      result.push(h);
    }
  }
  return result;
}

export type PickState = {
  days?: Record<string, {draws:number;chosen:number;launched:number}>;
  more?: boolean;
  groups?: Group[];
  prefs: Preferences | null;
  personal: Record<number, Personal>;
  recent: Recent;
  history: Batch[];
};
export type Command =
  | { op: 'started'; id: number }
  | { op: 'pauses' }
  | { op: 'load' | 'preview'; month?: string; date?: string; offset?: number }
  | { op: 'prefs'; value: Preferences }
  | { op: 'personal'; ids: number[]; value: Partial<Personal>; patch?: UserStatePatch }
  | { op: 'locks'; key: string; ids: number[] }
  // When a draw also changes preferences, persist the two in a single transaction.
  | { op: 'batch'; batch: Batch; shown: number[]; prefs?: Preferences }
  | { op: 'choose' | 'launch'; key: string; id: number };
export const normal: Personal = { mult: 1, until: 0 };
export function clamp(v: number, min: number, max: number) {
  return Number.isFinite(v) ? Math.min(max, Math.max(min, v)) : 1;
}
export function untilTime(days: number, now: number) {
  if (days) return now + days * day;
  const t = new Date(now * 1000);
  t.setHours(24, 0, 0, 0);
  return Math.floor(t.getTime() / 1000);
}
export function singleGroupScope(scope?: Scope) {
  return scope?.include.length === 1 && !scope.exclude.length;
}

export function allowsAlmanac(p: Pick<Preferences, 'scene' | 'scope'>) {
  return p.scene === 'any' && !singleGroupScope(p.scope);
}

// Presentation pools share the 'any' sampler. Only newly observed cards get
// this attribution; older whole-library facts cannot be split retrospectively.
export function batchPoolId(batch: Batch) {
  if (batch.almanacDay) return 'daily_fortune';
  if (batch.scene.id === 'any' && singleGroupScope(batch.options.scope)) return 'custom_collection';
  return batch.scene.id;
}

export function currentScene(p: Preferences) {
  return builtins.find((s) => s.id === p.scene) ?? p.custom.find((s) => s.id === p.scene) ?? builtins[0];
}
function diversityTags(game: GameView) {
  return game.tags.slice(0, 4).map(t => t.tagid);
}

export function rankPool(
  games: GameView[],
  p: Preferences,
  personal: PickState['personal'],
  recent: Recent,
  now: number,
  groups: Group[] = [],
) {
  const s = currentScene(p),
    f = p.filters,
    w = p.factors;
  const scope = p.scope;
  const tests = new Map(groups.map((g) => [g.id, groupFilter(g)]));
  const scoped = scope && (scope.include.length || scope.exclude.length)
    ? games.filter((game) => {
        const match = (id: number) => tests.get(id)?.(game) ?? false;
        return (
          !scope.exclude.some(match) &&
          (!scope.include.length || (scope.all ? scope.include.every(match) : scope.include.some(match)))
        );
      })
    : games;
  const evaluation = evaluateCandidates(scoped, f, now);
  const themed =
    !p.equal &&
    builtins.includes(s) &&
    s.rules.length > 0 &&
    (p.strength === 'exact' || evaluation.candidates.some((g) => g.tags.length));
  const shares =
    p.strength === 'exact' ? [0, 15, 85] : p.strength === 'explore' ? [25, 40, 35] : [10, 30, 60];
  const items: Item[] = [];
  let missingTags = 0,
    rejected = 0;
  let snoozed = 0,
    blocked = 0;
  const noDraws = new Set<number>();
  const emptyTags = new Set<string>();
  for (const g of evaluation.candidates) {
    const id = g.appid,
      pref = personal[id] ?? normal;
    if (pref.until > now) {
      snoozed++;
      continue;
    }
    const event = recent[id]?.[p.trigger];
    const cold = !!event && event >= now - clamp(p.days, 1, 365) * day;
    if (cold && p.cooling === 'exclude') {
      blocked++;
      continue;
    }
    const known = g.playtimeSource !== 'unknown' && g.playtimeMinutes !== null;
    const fresh = known && g.playtimeMinutes === 0;
    const short = known && g.playtimeMinutes! > 0 && g.playtimeMinutes! < 120;
    const old = !!g.rtTimeAcquired && g.rtTimeAcquired > 0 && now - g.rtTimeAcquired >= 365 * day;
    const elapsed = g.lastPlayed && g.lastPlayed > 0 ? Math.floor((now - g.lastPlayed) / day) : null;
    const stale = elapsed !== null && elapsed >= 90;
    const tags = s.require.length || s.forbid.length || (!p.equal && s.rules.length)
      ? new Set(g.tags.map((t) => t.name)) : emptyTags;
    if (
      (s.installed && !g.installed) ||
      (s.fresh && !fresh) ||
      s.require.some((t) => !tags.has(t)) ||
      s.forbid.some((t) => tags.has(t))
    )
      continue;
    const parts: Rule[] = [],
      reasons: string[] = [];
    function add(label: string, n: number) {
      if (n === 1 || !Number.isFinite(n)) return;
      parts.push([label, n]);
      if (n > 1) reasons.push(label);
    }
    if (p.minScore && (g.metadata?.positive ?? -1) < p.minScore) continue;
    const vote = p.votes?.[s.id]?.[id];
    if (!p.equal && vote === -1) {
      rejected++;
      continue;
    }
    let tier: number | undefined;
    if (!p.equal) {
      if (f.play === 'unplayed' && fresh) reasons.push('符合没玩过筛选');
      const tagsWeight = computeWeight(
        g,
        f,
        { fullyRandom: false, cooldown: false, unplayedBonus: false },
        noDraws,
      ).tagScore;
      add('标签排名', tagsWeight);
      let factor = 1;
      const hits = s.rules.filter(([tag]) => tags.has(tag));
      for (const [, mult] of hits) factor *= clamp(mult, 0.1, 4);
      if (themed) {
        let score = 0;
        const positive: string[] = [];
        for (const [name, mult] of hits) {
          const rank = g.tags.find((t) => t.name === name)!.rank;
          const relevance = rank <= 3 ? 1 : rank <= 10 ? 0.8 : 0.55;
          if (mult > 1) positive.push(name);
          score += relevance * (mult < 1 ? -52 : mult === 2 ? 65 : 42);
        }
        if (s.id === 'relax' && tags.has('模拟') && (tags.has('自动化') || tags.has('资源管理'))) score -= 32;
        if (s.id === 'relax' && tags.has('类魂系列')) score -= 55;
        if (positive.length >= 2) score += 12;
        if (!g.tags.length && vote !== 1) {
          missingTags++;
          if (p.strength === 'exact') continue;
          score = 35;
          reasons.unshift('暂无标签 · 探索候选');
        }
        if (vote === 1) score = 100;
        if (score < 35) continue;
        tier = score >= 80 ? 2 : score >= 60 ? 1 : 0;
        if (!shares[tier]) continue;
        if (positive.length) reasons.unshift(positive.slice(0, 2).join('、'));
      }
      if (vote === 1) {
        factor = Math.max(2, factor);
        reasons.unshift('你标记为符合此情景');
      }
      const goal = p.goal && p.goal !== 'any' ? p.goal : s.kind;
      if (goal === 'stock' && fresh) add(old ? '入库满一年没玩' : '还没玩过', old ? 3 : 2);
      if (goal === 'rediscover' && stale && short) add('玩过不到两小时，已搁置 90 天', 3);
      if (
        goal === 'new' &&
        fresh &&
        g.rtTimeAcquired &&
        g.rtTimeAcquired > 0 &&
        now - g.rtTimeAcquired <= 30 * day
      )
        add('近 30 天入库还没玩', 3);
      if (goal === 'return' && stale && known && g.playtimeMinutes! >= 600)
        add('玩过 10 小时以上，久未启动', 3);
      if (goal === 'continue' && elapsed !== null && elapsed >= 0 && elapsed < 14 && !g.completed)
        add('近两周玩过', 3);
      add('符合「' + s.name + '」偏好', clamp(factor, 0.1, 4));
      if (p.scoreBonus && (g.metadata?.reviews ?? 0) >= 50 && (g.metadata?.positive ?? 0) >= 80)
        add('Steam 好评 ' + g.metadata!.positive + '%', 1 + (g.metadata!.positive! - 75) / 50);
      const timeMatch = g.tags.find((t) => timeTags[p.time]?.includes(t.name));
      if (timeMatch) add(p.time + '偏好 · ' + timeMatch.name, timeMatch.rank <= 3 ? 1.5 : 1.2);
      const apply = (key: Factor, label: string) => add(label, clamp(w[key], scales[key][1], scales[key][2]));
      if (fresh) apply('fresh', '还没玩过');
      if (fresh && old) apply('old', '入库满一年没玩');
      if (short) apply('short', '游玩不足 2 小时');
      if (stale) apply('stale', '已超过 90 天没玩');
      if (elapsed !== null && elapsed >= 0 && elapsed < 7) apply('recent', '近期玩过');
      if (g.installed) apply('installed', '已安装');
      if (g.ownedByMe) apply('owned', '自己拥有');
      else if (g.familyOnly) apply('family', '家庭共享');
      add('个人偏好', clamp(pref.mult, 0.25, 5));
      if (cold && p.cooling === 'reduce') apply('cool', '近期冷却');
    }
    if (p.equal) reasons.push('完全随机 · 同轮等概率');
    else if (!reasons.length)
      reasons.push(
        stale
          ? '上次游玩已是 ' + elapsed + ' 天前'
          : fresh
            ? '还没玩过'
            : g.installed
              ? '已在本机安装'
              : '符合当前筛选条件',
      );
    items.push({
      id,
      name: g.name,
      weight: clamp(
        parts.reduce((a, [, m]) => a * m, 1),
        0.01,
        20,
      ),
      parts,
      tier,
      share: tier === undefined ? undefined : shares[tier],
      signature: !p.equal && p.diverse !== false ? diversityTags(g) : undefined,
      reasons: [...new Set(reasons)].filter((r) => tier === undefined || !r.startsWith('符合「')).slice(0, 2),
    });
  }
  return {
    items,
    missingTags,
    rejected,
    snoozed,
    blocked,
    base: evaluation.basePool,
    unknown: evaluation.unknownPlaytimeExcluded,
  };
}

// This is the inner loop of multi-draw. Stop at the second match without building
// an array of matches for every candidate and every previously held card.
function sharesTwoTags(signature: number[] | undefined, held: Item[]) {
  if (!signature?.length) return false;
  for (const item of held) {
    if (!item.signature) continue;
    let matches = 0;
    for (const tag of item.signature) {
      if (signature.includes(tag) && ++matches === 2) return true;
    }
  }
  return false;
}

// A slot belongs to the locked game, including when the last batch is short.
// Recompute after every draw so exhausted tiers transfer their share.
export function drawWeights(pool: Item[], held: Item[] = []) {
  return slotWeights(pool, held, []);
}

// A diversity penalty can only switch on, and never stacks. Keep it for this
// batch only. As cards leave the pool, recalculate tier totals in pool order.
function slotWeights(pool: Item[], added: Item[], penalized: boolean[]) {
  const sums = [0, 0, 0];
  const weights = new Array<number>(pool.length);
  let tiered = false;
  for (let i = 0; i < pool.length; i++) {
    const item = pool[i];
    penalized[i] ||= sharesTwoTags(item.signature, added);
    weights[i] = item.weight * (penalized[i] ? 0.5 : 1);
    if (item.tier !== undefined) {
      sums[item.tier] += weights[i];
      tiered = true;
    }
  }
  if (tiered) for (let i = 0; i < pool.length; i++) {
    const { tier, share } = pool[i];
    if (tier !== undefined) weights[i] = (weights[i] * share!) / sums[tier];
  }
  return weights;
}
export function sample(
  pool: Item[], size: number, previous: Item[], keep: Set<number>, rng = Math.random,
  games?: ReadonlyMap<number, GameView>,
) {
  let added = previous.filter((x) => keep.has(x.id));
  if (games) {
    // Equal draws and older batches carry no diversity tags. Only the weighting
    // pass needs them, even when the held game has left this round's pool.
    added = added.map(item => {
      const game = !item.signature && games.get(item.id);
      return game ? { ...item, signature: diversityTags(game) } : item;
    });
  }
  const penalized: boolean[] = [];
  const held = new Set(added.map((x) => x.id));
  const left = pool.filter((x) => !held.has(x.id));
  const count = left.length,
    items: Item[] = [],
    shown: number[] = [];
  for (let i = 0; i < clamp(size, 1, 10); i++) {
    if (previous[i] && held.has(previous[i].id)) {
      items.push(previous[i]);
      continue;
    }
    if (!left.length) continue;
    const weights = slotWeights(left, added, penalized);
    let n = clamp(rng(), 0, 0.999999999999) * weights.reduce((a, b) => a + b, 0);
    let k = weights.findIndex((w) => (n -= w) < 0);
    if (k < 0) k = left.length - 1;
    const [game] = left.splice(k, 1);
    penalized.splice(k, 1);
    added = [game];
    items.push(game);
    shown.push(game.id);
  }
  return { items, shown, count };
}
