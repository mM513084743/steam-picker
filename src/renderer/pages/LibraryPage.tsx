import { useLibraryGroups } from './LibraryGroups';
import { searchRank } from '../../core/librarySearch';
import { useEffect, useMemo, useRef, useState } from 'react';
import { useVirtualizer } from '@tanstack/react-virtual';
import {
  ChevronRight,
  Grid3X3,
  LibraryBig,
  List,
  RefreshCw,
  RotateCcw,
  Search,
  X,
} from 'lucide-react';
import type { GameView, LibraryResponse } from '../../shared/types';
import { formatPlaytime, isNonGame } from '../lib/format';
import { GameCover } from '../components/GameCover';
import { InstalledBadge, OwnerBadges, UserBadges } from '../components/GameBadges';

type SourceFilter = 'all' | 'owned' | 'family';
type StatusFilter =
  | 'all'
  | 'playable'
  | 'installed'
  | 'uninstalled'
  | 'completed'
  | 'blacklisted'
  | 'excluded'
  | 'unplayable'
  | 'missingZh'
  | 'tagsMissing'
  | 'nonGame';
type SortBy = 'name' | 'playtime' | 'lastPlayed' | 'appid' | 'acquired';
type ViewMode = 'grid' | 'list';

const STATUS_OPTIONS: { value: StatusFilter; label: string }[] = [
  { value: 'all', label: '全部状态' },
  { value: 'playable', label: '可玩' },
  { value: 'installed', label: '已安装' },
  { value: 'uninstalled', label: '未安装' },
  { value: 'completed', label: '已完成' },
  { value: 'blacklisted', label: '黑名单' },
  { value: 'excluded', label: '有共享排除标记（exclude_reason ≠ 0）' },
  { value: 'unplayable', label: '不可用（家庭独有且被排除）' },
  { value: 'missingZh', label: '缺少中文显示名' },
  { value: 'tagsMissing', label: '标签/简中名待同步' },
  { value: 'nonGame', label: '非游戏（原声带 / DLC / 工具等）' },
];

const SORT_OPTIONS: { value: SortBy; label: string }[] = [
  { value: 'name', label: '按名称排序' },
  { value: 'playtime', label: '按时长（长 → 短）' },
  { value: 'lastPlayed', label: '按最近游玩' },
  { value: 'acquired', label: '按入库时间（新 → 旧）' },
  { value: 'appid', label: '按 AppID' },
];

function useElementWidth<T extends HTMLElement>() {
  const ref = useRef<T | null>(null);
  const [width, setWidth] = useState(0);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const update = () => setWidth(el.clientWidth);
    update();
    const ro = new ResizeObserver(update);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  return [ref, width] as const;
}

function cardFlag(game: GameView): string | null {
  if (isNonGame(game.storeType)) return `非游戏 · ${game.storeType}`;
  if (!game.playable) return '不可用 · 共享排除';
  if (game.ownedByMe && game.sharingExcluded) return '自有 · 不参与共享';
  return null;
}

export function LibraryPage({
  library,
  refreshKey,
  onOpenGame,
  onGoSync, onManageGroups,
}: {
  library: LibraryResponse;
  refreshKey: number;
  onOpenGame: (appid: number) => void;
  onGoSync: () => void;
  onManageGroups: (id?:number) => void;
}) {
  void refreshKey;
  const groups=useLibraryGroups(library);
  const stats = library.stats;
  const [query, setQuery] = useState('');
  const [sourceFilter, setSourceFilter] = useState<SourceFilter>('all');
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('all');
  const [sortBy, setSortBy] = useState<SortBy>('name');
  const [viewMode, setViewMode] = useState<ViewMode>('grid');
  const [scrollRef, scrollWidth] = useElementWidth<HTMLDivElement>();

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    const ranks = new Map<number, number>();
    const list = library.games.filter((g) => {
      if(groups.members && !groups.members.has(g.appid)) return false;
      if (sourceFilter === 'owned' && !g.ownedByMe) return false;
      if (sourceFilter === 'family' && !g.familyOnly) return false;
      switch (statusFilter) {
        case 'playable':
          if (!g.playable) return false;
          break;
        case 'installed':
          if (!g.installed) return false;
          break;
        case 'uninstalled':
          if (g.installed) return false;
          break;
        case 'completed':
          if (!g.completed) return false;
          break;
        case 'blacklisted':
          if (!g.blacklisted) return false;
          break;
        case 'excluded':
          if (!g.sharingExcluded) return false;
          break;
        case 'unplayable':
          if (g.playable) return false;
          break;
        case 'missingZh':
          if (g.hasChineseName) return false;
          break;
        case 'tagsMissing':
          if (g.tagsSyncedAt !== null) return false;
          break;
        case 'nonGame':
          if (!isNonGame(g.storeType)) return false;
          break;
        default:
          break;
      }
      if (q) {
        const rank = searchRank(g,q);
        ranks.set(g.appid, rank);
        return rank > 0;
      }
      return true;
    });

    const sorted = [...list];
    const byName = (a: GameView, b: GameView) => a.name.localeCompare(b.name, 'zh-Hans-CN');
    switch (sortBy) {
      case 'playtime':
        sorted.sort((a, b) => (b.playtimeMinutes ?? -1) - (a.playtimeMinutes ?? -1) || byName(a, b));
        break;
      case 'lastPlayed':
        sorted.sort((a, b) => (b.lastPlayed ?? 0) - (a.lastPlayed ?? 0) || byName(a, b));
        break;
      case 'acquired':
        sorted.sort((a, b) => (b.rtTimeAcquired ?? 0) - (a.rtTimeAcquired ?? 0) || byName(a, b));
        break;
      case 'appid':
        sorted.sort((a, b) => a.appid - b.appid);
        break;
      default:
        sorted.sort(byName);
    }
    if (q) sorted.sort((a,b)=>ranks.get(b.appid)! - ranks.get(a.appid)!);
    return sorted;
  }, [library.games, groups.members, query, sourceFilter, statusFilter, sortBy]);

  const GAP = 14;
  const H_PAD = 36;
  const availWidth = Math.max(320, scrollWidth - H_PAD);
  const cols = viewMode === 'grid' ? Math.max(2, Math.min(7, Math.floor((availWidth + GAP) / (188 + GAP)))) : 1;
  const cardWidth = viewMode === 'grid' ? (availWidth - GAP * (cols - 1)) / cols : availWidth;
  const rowHeight = viewMode === 'grid' ? Math.ceil((cardWidth * 9) / 16 + 76 + GAP) : 78;

  const rowCount = viewMode === 'grid' ? Math.ceil(filtered.length / cols) : filtered.length;
  const virtualizer = useVirtualizer({
    count: rowCount,
    getScrollElement: () => scrollRef.current,
    estimateSize: () => rowHeight,
    overscan: 4,
  });

  useEffect(() => {
    virtualizer.measure();
  }, [rowHeight, viewMode, cols, virtualizer]);

  useEffect(() => {
    scrollRef.current?.scrollTo({ top: 0 });
  }, [groups.selected, query, sourceFilter, statusFilter, sortBy, viewMode]);

  const hasFilter = !!groups.selected || query.trim() !== '' || sourceFilter !== 'all' || statusFilter !== 'all';
  const resetFilters = () => {
    groups.reset();
    setQuery('');
    setSourceFilter('all');
    setStatusFilter('all');
  };

  const statItems: { label: string; value: string; tone?: string; title?: string }[] = [
    { label: '总应用', value: String(stats.total) },
    { label: '可玩', value: String(stats.playable), tone: 'green', title: '自己拥有，或家庭独有且 exclude_reason = 0' },
    { label: '自有', value: String(stats.owned), tone: 'blue' },
    { label: '家庭独有', value: String(stats.familyOnly), tone: 'violet' },
    { label: '家庭独有可玩', value: String(stats.familyPlayable), tone: 'green' },
    { label: '共享排除（家庭独有）', value: String(stats.excludedFamilyOnly), tone: 'amber' },
    { label: '自有但不参与共享', value: String(stats.excludedOwned), tone: 'amber', title: '自己拥有且 exclude_reason ≠ 0：自己仍可玩，只是不共享给家庭组' },
    { label: '已安装', value: String(stats.installed), tone: 'green' },
    { label: '已安装且可玩', value: String(stats.installedPlayable), tone: 'green' },
    { label: '未安装可玩', value: String(stats.notInstalledPlayable) },
    {
      label: '中文显示名',
      value: `${stats.zhName}/${stats.total}`,
      tone: stats.zhName === stats.total ? 'green' : 'amber',
      title: '有效显示名包含中文字符；Steam 官方简中名 ' + stats.zhNameSteam + '，仅靠别名补齐 ' + stats.zhNameAliasOnly,
    },
    { label: '标签已同步', value: `${stats.tagsSynced}/${stats.total}`, tone: stats.tagsMissing === 0 ? 'green' : 'amber' },
    { label: '无用户标签', value: String(stats.gamesWithoutTags) },
    { label: '非游戏', value: String(stats.nonGame), tone: stats.nonGame > 0 ? 'amber' : undefined },
    { label: '家庭时长未知', value: String(stats.familyPlaytimeUnknown), tone: stats.familyPlaytimeUnknown > 0 && !stats.familyPlaytimeTrusted ? 'amber' : undefined },
  ];

  return (
    <div className="library-page" data-testid="library-page">
      <header className="page-head library-head">
        <div>
          <h1>
            <LibraryBig size={24} className="text-blue" /> 游戏库
          </h1>
          <p className="page-sub">
            浏览当前账号档案中的全部应用；点击任意卡片查看详情、别名、标签与所有者。
            共 {stats.total} 个应用，其中 {stats.playable} 个可玩。
          </p>
        </div>
      </header>

      <div className="library-stats" data-testid="library-stats">
        {statItems.map((item) => (
          <div key={item.label} className="ls-item" title={item.title ?? item.label}>
            <span className="ls-label">{item.label}</span>
            <span className={`ls-value ${item.tone ? `text-${item.tone}` : ''}`}>{item.value}</span>
          </div>
        ))}
      </div>

      {stats.tagsMissing > 0 && (
        <div className="alert alert-info small-alert library-banner">
          <span className="grow">
            还有 <strong>{stats.tagsMissing}</strong> 款游戏尚未同步商店标签与官方简中名（{stats.total - stats.zhName} 款缺少中文显示名）。
            同步后才能按标签筛选与加权抽选。
          </span>
          <button type="button" className="btn btn-secondary btn-sm" onClick={onGoSync}>
            <RefreshCw size={13} /> 去同步标签
          </button>
        </div>
      )}

      <div className="group-bar">
        {groups.selector}
        <button className="btn btn-secondary btn-sm" onClick={() => onManageGroups(groups.active?.id)}>管理分组 ↗</button>
        <span className="muted small">右键游戏可加入多个分组</span>
      </div>
      {groups.dialogs}
      <div className="library-toolbar">
        <div className="search-box grow">
          <Search size={15} />
          <input
            type="text"
            data-testid="library-search"
            placeholder="搜索名称、原名、简中名、AppID、标签、自定义标签或备注…"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
          {query && (
            <button type="button" className="icon-btn icon-btn-sm" onClick={() => setQuery('')} aria-label="清空搜索">
              <X size={14} />
            </button>
          )}
        </div>
        <select
          className="select"
          value={sourceFilter}
          data-testid="library-source"
          onChange={(e) => setSourceFilter(e.target.value as SourceFilter)}
          aria-label="按拥有来源筛选"
        >
          <option value="all">全部来源</option>
          <option value="owned">自己拥有</option>
          <option value="family">家庭独有（共享给我）</option>
        </select>
        <select
          className="select select-wide"
          value={statusFilter}
          data-testid="library-status"
          onChange={(e) => setStatusFilter(e.target.value as StatusFilter)}
          aria-label="按状态筛选"
        >
          {STATUS_OPTIONS.map((opt) => (
            <option key={opt.value} value={opt.value}>
              {opt.label}
            </option>
          ))}
        </select>
        <select
          className="select"
          value={sortBy}
          data-testid="library-sort"
          onChange={(e) => setSortBy(e.target.value as SortBy)}
          aria-label="排序方式"
        >
          {SORT_OPTIONS.map((opt) => (
            <option key={opt.value} value={opt.value}>
              {opt.label}
            </option>
          ))}
        </select>
        <div className="view-toggle" role="group" aria-label="视图切换">
          <button
            type="button"
            className={viewMode === 'grid' ? 'active' : ''}
            onClick={() => setViewMode('grid')}
            title="封面网格"
            aria-label="封面网格视图"
          >
            <Grid3X3 size={16} />
          </button>
          <button
            type="button"
            className={viewMode === 'list' ? 'active' : ''}
            onClick={() => setViewMode('list')}
            title="列表"
            aria-label="列表视图"
          >
            <List size={16} />
          </button>
        </div>
      </div>

      <div className="library-count-row">
        <span className="muted small">
          显示 <strong className="text-main">{filtered.length}</strong> / 共 {library.games.length} 个应用
          {hasFilter ? '（已应用筛选）' : ''}
        </span>
        {hasFilter && (
          <button type="button" className="btn btn-ghost btn-sm" onClick={resetFilters}>
            <RotateCcw size={13} /> 清除筛选
          </button>
        )}
      </div>

      <div className="library-results" onContextMenu={e=>{
        const button=(e.target as HTMLElement).closest<HTMLElement>('[data-appid]');
        const game=library.games.find(g=>g.appid===Number(button?.dataset.appid));
        if(game){e.preventDefault();groups.assign(game)}
      }} ref={scrollRef} data-testid="library-results">
        {filtered.length === 0 ? (
          <div className="library-empty">
            <Search size={34} />
            <div className="library-empty-title">没有符合条件的游戏</div>
            <div className="muted small">试试更换关键词，或清除筛选条件。</div>
            <button type="button" className="btn btn-secondary" onClick={resetFilters}>
              <RotateCcw size={14} /> 清除筛选
            </button>
          </div>
        ) : (
          <div style={{ height: virtualizer.getTotalSize(), position: 'relative', width: '100%' }}>
            {virtualizer.getVirtualItems().map((virtualRow) => {
              const startIndex = virtualRow.index * cols;
              const rowGames =
                viewMode === 'grid' ? filtered.slice(startIndex, startIndex + cols) : [filtered[virtualRow.index]];
              return (
                <div
                  key={virtualRow.key}
                  className="virtual-row"
                  data-index={virtualRow.index}
                  style={{
                    position: 'absolute',
                    top: 0,
                    left: 0,
                    width: '100%',
                    height: virtualRow.size,
                    transform: `translateY(${virtualRow.start}px)`,
                    padding: `0 ${H_PAD / 2}px`,
                  }}
                >
                  {viewMode === 'grid' ? (
                    <div className="game-grid" style={{ gridTemplateColumns: `repeat(${cols}, minmax(0, 1fr))`, gap: GAP }}>
                      {rowGames.map((game) => (
                        <GameCard key={game.appid} game={game} onOpen={onOpenGame} />
                      ))}
                    </div>
                  ) : (
                    <GameListRow game={rowGames[0]} onOpen={onOpenGame} />
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}

function GameCard({ game, onOpen }: { game: GameView; onOpen: (appid: number) => void }) {
  const flag = cardFlag(game);
  const dim = !game.playable || isNonGame(game.storeType) || game.blacklisted;
  return (
    <button
      type="button"
      className={`game-card ${dim ? 'game-card-dim' : ''}`}
      data-appid={game.appid}
      data-testid={`game-card-${game.appid}`}
      title={game.name}
      onClick={() => onOpen(game.appid)}
    >
      <div className="game-card-cover">
        <GameCover appid={game.appid} name={game.name} />
        <div className="card-badges-tl">
          <span className={`badge ${game.ownedByMe ? 'badge-owned' : 'badge-family'}`}>
            {game.ownedByMe ? '自有' : '家庭共享'}
          </span>
          {game.both && <span className="badge badge-both">共有</span>}
        </div>
        <div className="card-badges-tr">
          {game.installed && <span className="badge badge-installed">已安装</span>}
          {game.blacklisted && <span className="badge badge-danger">黑名单</span>}
          {game.completed && <span className="badge badge-ok">已完成</span>}
        </div>
        {flag && <div className="card-flag">{flag}</div>}
      </div>
      <div className="game-card-body">
        <div className="game-card-name">{game.name}</div>
        <div className="game-card-sub">
          <span className={game.playtimeSource === 'unknown' ? 'text-dim-italic' : ''}>
            {formatPlaytime(game.playtimeMinutes, game.playtimeSource)}
          </span>
          {game.tagsSyncedAt === null ? (
            <span className="text-amber"> · 标签待同步</span>
          ) : game.tags.length > 0 ? (
            <span className="text-dim"> · {game.tags[0].name}</span>
          ) : null}
        </div>
      </div>
    </button>
  );
}

export function GameListRow({ game, onOpen }: { game: GameView; onOpen: (appid: number) => void }) {
  const flag = cardFlag(game);
  const dim = !game.playable || isNonGame(game.storeType) || game.blacklisted;
  return (
    <button
      type="button"
      className={`game-row ${dim ? 'game-card-dim' : ''}`}
      data-appid={game.appid}
      data-testid={`game-row-${game.appid}`}
      onClick={() => onOpen(game.appid)}
    >
      <div className="game-row-cover">
        <GameCover appid={game.appid} name={game.name} />
      </div>
      <div className="game-row-main">
        <div className="game-row-name">
          {game.name}
          {game.nameOriginal && game.nameOriginal !== game.name && (
            <span className="muted small"> · {game.nameOriginal}</span>
          )}
        </div>
        <div className="badge-row">
          <OwnerBadges game={game} />
          <InstalledBadge game={game} />
          <UserBadges game={game} />
          {flag && <span className="badge badge-dim">{flag}</span>}
        </div>
      </div>
      <div className="game-row-tags muted small">
        {game.tags.slice(0, 4).map((t) => t.name).join(' · ') || (game.tagsSyncedAt === null ? '标签待同步' : '无标签')}
      </div>
      <div className="game-row-playtime">
        {formatPlaytime(game.playtimeMinutes, game.playtimeSource)}
        <span className="muted small"> · AppID {game.appid}</span>
      </div>
      <ChevronRight size={16} className="muted" />
    </button>
  );
}
