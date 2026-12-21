import type { GameView, PickerFilters, UserStatePatch } from '../shared/types';
import { evaluateCandidates, computeWeight } from './picker';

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
    rules: [...boost.map((tag, i): Rule => [tag, i === 0 ? 2 : 1.5]), ...avoid.map((tag): Rule => [tag, 0.4])],
    ...extra,
  };
}
export const builtins = [
  scene('any', '自由抽选', '🎲', '不限游戏类型', []),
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
  scene('stock', '清理库存', '📦', '优先已知未玩与较早入库的游戏', [], [], { kind: 'stock' }),
  scene(
    'fast',
    '来点刺激',
    '🔥',
    '动作与快节奏优先',
    ['动作', '射击', '第一人称射击', '快节奏', '格斗'],
    ['回合制', '放置'],
  ),
  scene('brain', '动动脑筋', '🧠', '解谜、策略与管理', ['策略', '解谜', '管理', '自动化', '回合制策略']),
  scene('rediscover', '挖掘遗珠', '💎', '偏爱短时体验、长期未玩的游戏', [], [], { kind: 'rediscover' }),
  scene('coop', '朋友联机', '👥', '优先合作与多人，请在商店确认联机支持', [
    '在线合作',
    '本地合作',
    '多人',
    '合作',
    '本地多人',
  ]),
  scene('ready', '即开即玩', '⚡', '限定已安装的可玩游戏', [], [], { installed: true }),
  scene('hard', '挑战自我', '🏔', '高难度、低容错与类魂', ['困难', '类魂系列', '低容错', '永久死亡', '精确平台']),
];
export const timeTags: Record<string, string[]> = {
  不限: [],
  '15 分钟': ['街机', '休闲', '放置'],
  '30 分钟': ['类 Rogue', '轻度 Rogue', '卡牌游戏', '竞速'],
  '1 小时': ['动作', '模拟', '独立'],
  '2 小时': ['剧情丰富', '冒险', '角色扮演'],
  '3 小时以上': ['大型战略', '开放世界', '策略'],
};
export const scales = {
  fresh: ['未游玩', 1, 5],
  installed: ['已安装', 1, 3],
  old: ['入库满一年未玩', 1, 5],
  stale: ['90 天未玩', 1, 3],
  short: ['玩过但不足 2 小时', 1, 3],
  owned: ['自有游戏', 0.1, 3],
  family: ['家庭共享', 0.1, 3],
  recent: ['7 天内玩过', 0.1, 1],
  cool: ['冷却期倍率', 0.1, 1],
} as const;
export type Factor = keyof typeof scales;
export type Preferences = {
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
  pack?: 'off' | 'forest' | 'prism';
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
    factors: { fresh: 1.5, installed: 1, old: 1, stale: 1, short: 1, owned: 1, family: 1, recent: 1, cool: 0.2 },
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
  id: number;
  name: string;
  weight: number;
  reasons: string[];
  parts: Rule[];
}
export interface Batch {
  key: string;
  at: number;
  scene: Scenario;
  options: Omit<Preferences, 'custom'>;
  count: number;
  items: Item[];
  locks: number[];
  chosen?: number;
  launched?: number;
}
export type PickState = {
  prefs: Preferences | null;
  personal: Record<number, Personal>;
  recent: Recent;
  history: Batch[];
};
export type Command =
  | { op: 'started'; id: number }
  | { op: 'load' }
  | { op: 'prefs'; value: Preferences }
  | { op: 'personal'; ids: number[]; value: Partial<Personal>; patch?: UserStatePatch }
  | { op: 'batch'; batch: Batch; shown: number[] }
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
export function currentScene(p: Preferences) {
  return builtins.find((s) => s.id === p.scene) ?? p.custom.find((s) => s.id === p.scene) ?? builtins[0];
}
export function rankPool(
  games: GameView[],
  p: Preferences,
  personal: PickState['personal'],
  recent: Recent,
  now: number,
) {
  const s = currentScene(p),
    f = p.filters,
    w = p.factors;
  const evaluation = evaluateCandidates(games, f, now);
  const items: Item[] = [];
  let snoozed = 0,
    blocked = 0;
  const noDraws = new Set<number>();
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
    const tags = new Set(g.tags.map((t) => t.name));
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
    if (!p.equal) {
      if (f.play === 'unplayed' && fresh) reasons.push('符合未玩筛选');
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
      if (s.kind === 'stock' && fresh) factor *= old ? 3 : 2;
      if (s.kind === 'rediscover') factor *= stale && short ? 3 : stale || short ? 2 : 1;
      add('符合「' + s.name + '」偏好', clamp(factor, 0.1, 4));
      if (timeTags[p.time]?.some((t) => tags.has(t))) add('符合时间偏好', 1.3);
      const apply = (key: Factor, label: string) => add(label, clamp(w[key], scales[key][1], scales[key][2]));
      if (fresh) apply('fresh', '尚未游玩');
      if (fresh && old) apply('old', '入库满一年未玩');
      if (short) apply('short', '游玩不足 2 小时');
      if (stale) apply('stale', '已超过 90 天未玩');
      if (elapsed !== null && elapsed >= 0 && elapsed < 7) apply('recent', '近期玩过');
      if (g.installed) apply('installed', '已安装');
      if (g.ownedByMe) apply('owned', '自有游戏');
      else apply('family', '家庭共享');
      add('个人偏好', clamp(pref.mult, 0.25, 5));
      if (cold && p.cooling === 'reduce') apply('cool', '近期冷却');
    }
    if (p.equal) reasons.push('完全随机 · 同轮等概率');
    else if (!reasons.length)
      reasons.push(
        stale
          ? '上次游玩已是 ' + elapsed + ' 天前'
          : fresh
            ? '尚未游玩'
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
      reasons: reasons.slice(0, 2),
    });
  }
  return { items, snoozed, blocked, base: evaluation.basePool, unknown: evaluation.unknownPlaytimeExcluded };
}

// A slot belongs to the locked game, including when the last batch is short.
export function sample(pool: Item[], size: number, previous: Item[], keep: Set<number>, rng = Math.random) {
  const held = new Set(previous.filter((x) => keep.has(x.id)).map((x) => x.id));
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
    let n = clamp(rng(), 0, 0.999999999999) * left.reduce((a, x) => a + x.weight, 0);
    let k = left.findIndex((x) => (n -= x.weight) < 0);
    if (k < 0) k = left.length - 1;
    const [game] = left.splice(k, 1);
    items.push(game);
    shown.push(game.id);
  }
  return { items, shown, count };
}
