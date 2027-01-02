import type { GameView } from '../shared/types';
import { day, defaults, emptyFilters, rankPool, type PickState, type Preferences } from './batch';
import { isGameLike, isInBasePool } from './picker';

export type LibraryDraw = {
  profile: number; ids: number[]; immersive: boolean; label: string;
  returnTo: 'library' | 'tools' | 'assistant';
};
type Metric = { key: string; label: string; count: number; hint?: string; value?: string };

export function timeBucket(game: GameView) {
  const t = game.playtimeMinutes;
  if (game.playtimeSource === 'unknown' || t == null || !Number.isFinite(t) || t < 0) return 'unknown';
  return t === 0 ? 'zero' : t < 120 ? 'trial' : t < 600 ? 'short' : 'long';
}

export function diskBytes(g: GameView) {
  // Older scans stored 0 for missing or invalid SizeOnDisk.
  return g.installed && g.sizeOnDisk && Number.isSafeInteger(g.sizeOnDisk) && g.sizeOnDisk > 0
    ? g.sizeOnDisk : null;
}

export function formatDisk(bytes: number | null) {
  if (!bytes) return '—';
  const i = Math.min(4, Math.floor(Math.log2(bytes) / 10));
  return +(bytes / 1024 ** i).toFixed(1) + ' ' + ['B','KB','MB','GB','TB'][i];
}

function treasure(g: GameView, now: number) {
  if (!isInBasePool(g) || g.completed) return;
  const fresh = timeBucket(g) === 'zero';
  const dormant = timeBucket(g) === 'trial' && !!g.lastPlayed && g.lastPlayed > 0 && now - g.lastPlayed >= 90 * day;
  if (!fresh && !dormant) return;
  const old = g.rtTimeAcquired && g.rtTimeAcquired > 0 && now - g.rtTimeAcquired >= 365 * day;
  const { positive, reviews } = g.metadata ?? {};
  const rated = positive != null && reviews != null && reviews > 0;
  if (rated && reviews >= 50 && positive < 80) return;
  const trusted = rated && positive >= 85 && reviews >= 200;
  const tier = !fresh ? 4 : !trusted ? 5 : !g.ownedByMe ? 3 : g.installed ? 0 : old ? 1 : 2;
  const why = dormant ? '游玩不足 2 小时 · 90 天未启动' :
    g.installed ? '已安装没玩' : old ? '入库满一年没玩' : '没玩过';
  const score = rated ? '好评 ' + positive + '%（' + reviews.toLocaleString() + ' 条）' : '暂无评分';
  return { game: g, reason: why + ' · ' + score, tier };
}

export function overviewOf(input: GameView[], ungrouped: Set<number> | undefined, now: number, scanAvailable = true) {
  const games = [...new Map(input.map(g => [g.appid, g])).values()];
  const matches = new Map<string, Set<number>>();
  function metric(key: string, label: string, test: (g: GameView) => boolean, hint?: string): Metric {
    const ids = new Set(games.filter(test).map(g => g.appid));
    matches.set(key, ids);
    return { key, label, count: ids.size, hint };
  }
  const total = metric('all', '游戏库总量', () => true, '已自动去重');
  const time = ['unknown','zero','trial','short','long'].map((key,i) =>
    metric(key, ['时长未知','没玩过','不到 2 小时','2–10 小时','10 小时以上'][i], g => timeBucket(g) === key));
  const installed = metric('installed', '已安装', g => scanAvailable && g.installed, '本机已完整安装');
  const known = metric('disk', '已知安装占用', g => scanAvailable && diskBytes(g) !== null);
  const knownIds = matches.get('disk')!;
  const disk = games.filter(g => knownIds.has(g.appid)).sort((a,b) => diskBytes(b)! - diskBytes(a)!);
  const bytes = disk.reduce((sum,g) => sum + diskBytes(g)!, 0);
  const coverage = !scanAvailable ? '本机安装扫描暂不可用，请重新扫描' : '已统计 ' + disk.length + '/' + installed.count + ' 款 · 缺失 ' + (installed.count - disk.length);
  const metrics = [total, { ...time[1], hint: '完全没玩过 · 另有 ' + time[0].count + ' 款时长未知' }, installed,
    { ...known, value: formatDisk(bytes), hint: coverage }];
  if (!scanAvailable) {
    for (const m of [installed, metrics[3]]) {
      m.value = '—';
      m.hint = '本机安装扫描暂不可用';
    }
  }
  const drives = new Map<string, { ids:Set<number>; bytes:number }>();
  for (const g of disk) {
    const drive = g.libraryPath?.match(/^[a-z]:/i)?.[0].toUpperCase() ?? g.libraryPath ?? '其他';
    const entry = drives.get(drive) ?? { ids: new Set<number>(), bytes: 0 };
    entry.ids.add(g.appid);
    entry.bytes += diskBytes(g)!;
    drives.set(drive,entry);
  }
  const volumes = [...drives].map(([name,entry]) => {
    const key = 'drive:' + name;
    matches.set(key,entry.ids);
    return { key, label:name + ' · ' + entry.ids.size + ' 款', count:entry.bytes, value:formatDisk(entry.bytes) };
  });
  const ownership = [
    metric('owned', '自己拥有', g => g.ownedByMe),
    metric('family', '家庭共享（他人拥有）', g => g.familyOnly),
    metric('familyPlayable', '家庭共享可玩', g => g.familyOnly && g.playable),
    metric('ownerUnknown', '归属未知', g => !g.ownedByMe && !g.familyOnly),
    metric('unavailable', '家庭共享受限不可玩', g => g.familyOnly && !g.playable),
    metric('private', '自己拥有但不参与共享', g => g.ownedByMe && g.sharingExcluded),
    metric('playable','可玩',g => g.playable),
  ];
  const ratio = (count: number, base: number) => base ? +(100 * count / base).toFixed(1) + '%' : '—';
  const complete = metric('completed', '已标记通关', g => g.completed);
  const tracked = games.length - time[0].count;
  const panels = [
    {title: '游玩时长', summary: '玩过比例 ' + ratio(tracked - time[1].count, tracked) + ' · 仅计已知时长', items: time},
    {title: '游戏库归属', summary: '这些分类有重叠，合计会超过总数', items: ownership},
    {title: '安装占用最多的 5 款', summary: coverage, volumes, items: disk.slice(0,5).map(g => ({
      key: 'game:' + g.appid, label: g.name, count: diskBytes(g)!, value: formatDisk(diskBytes(g)),
      hint: g.libraryPath ?? undefined,
    }))},
    {title: '游戏库整理', summary: '通关标记率 ' + ratio(complete.count, games.length), items: [
      metric('missingZh','缺少中文名',g => !g.hasChineseName),
      metric('tagsMissing','标签待同步',g => g.tagsSyncedAt === null),
      ...(ungrouped ? [metric('ungrouped','未分组',g => ungrouped.has(g.appid))] : []),
      ...(scanAvailable ? [metric('idle','已安装且 90 天未启动',g => g.installed && !!g.lastPlayed && g.lastPlayed > 0 && now - g.lastPlayed >= 90 * day),
      metric('missingDisk','缺少容量数据',g => g.installed && diskBytes(g) === null)] : []),
      complete,
    ]},
  ];
  const treasures = games.flatMap(g => treasure(g, now) ?? []).sort((a,b) =>
    a.tier - b.tier || (b.game.metadata?.positive ?? -1) - (a.game.metadata?.positive ?? -1) || a.game.appid - b.game.appid);
  matches.set('treasures', new Set(treasures.map(t => t.game.appid)));
  return { metrics, panels, treasures, matches };
}

// Reuse the player's weighting, feedback and cooldown, without importing unrelated home filters.
export function libraryPreferences(saved: Preferences | null): Preferences {
  return { ...(saved ?? defaults()), scope: undefined, scene: 'any', goal: 'any',
    filters: { ...emptyFilters }, minScore: undefined, time: '不限' };
}

export function drawSummary(games: GameView[], state: PickState | null, now: number) {
  if (!state) return { drawable: null, reason: '正在读取抽卡偏好…' };
  const pool = rankPool(games, libraryPreferences(state.prefs), state.personal, state.recent, now);
  const reasons = new Map<string,number>();
  for (const g of games) {
    const reason = g.blacklisted ? '永久排除' : !g.playable ? '不可玩' : !isGameLike(g) ? '非游戏' :
      g.completed ? '已通关' : '';
    if (reason) reasons.set(reason, (reasons.get(reason) ?? 0) + 1);
  }
  reasons.set('暂停推荐',pool.snoozed);
  reasons.set('冷却',pool.blocked);
  reasons.set('情景反馈',pool.rejected);
  const reason = [...reasons].filter(([,n]) => n).map(([label,n]) => label + ' ' + n).join(' · ');
  return {drawable: pool.items.length, reason: reason ? '已排除：' + reason : ''};
}
