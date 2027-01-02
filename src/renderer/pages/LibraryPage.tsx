import { CloudBadge } from '../components/CloudSupport';
import { cloudInfo } from '../../core/cloud';
import { isGameLike } from '../../core/picker';
import { ToolboxHeader } from './tools/ToolboxHeader';
import type { ToolNavigation } from './tools/useToolNavigation';
import { ExplorationReport } from './ExplorationReport';
import type { ExplorationSlice } from '../../core/exploration';
import { LibraryOverview, LibraryTabs, LibraryDrawBar, treasureLabel, type LibraryTab } from './LibraryOverview';
import { drawSummary, diskBytes, formatDisk, overviewOf, type LibraryDraw } from '../../core/libraryOverview';
import { matchesRule, ruleNames, type LibraryRule } from '../../core/groups';
import type { PickState } from '../../core/batch';
import { cleanError, getApi } from '../api';
import { initialPreferences } from './pickerLegacy';
import { useLibraryGroups } from './LibraryGroups';
import { searchRank } from '../../core/librarySearch';
import { lazy, Suspense, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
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
import { formatPlaytime, isNonGame, storeTypeLabel } from '../lib/format';
import { GameCover } from '../components/GameCover';
import { InstalledBadge, OwnerBadges, OwnershipBadge, UserBadges } from '../components/GameBadges';

const LibraryTools = lazy(() => import('./LibraryTools'));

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
  | 'cloud-yes' | 'cloud-no' | 'cloud-unknown'
  | 'nonGame';
type SortBy = 'name' | 'playtime' | 'lastPlayed' | 'appid' | 'acquired' | 'disk';
type ViewMode = 'grid' | 'list';

const STATUS_OPTIONS: { value: StatusFilter; label: string }[] = [
  { value: 'all', label: '全部状态' },
  { value: 'playable', label: '可玩' },
  { value: 'installed', label: '已安装' },
  { value: 'uninstalled', label: '未安装' },
  { value: 'cloud-yes', label: '支持 Steam 云存档' },
  { value: 'cloud-no', label: '本人确认无 Steam 云存档' },
  { value: 'cloud-unknown', label: '云存档支持情况未知' },
  { value: 'completed', label: '已通关' },
  { value: 'blacklisted', label: '永久排除' },
  { value: 'excluded', label: '暂不支持家庭共享' },
  { value: 'unplayable', label: '暂不可玩' },
  { value: 'missingZh', label: '缺少中文名' },
  { value: 'tagsMissing', label: '标签/中文名待同步' },
  { value: 'nonGame', label: '非游戏（原声音乐 / DLC / 工具等）' },
];

const SORT_OPTIONS: { value: SortBy; label: string }[] = [
  { value: 'name', label: '按名称排序' },
  { value: 'playtime', label: '按时长（长 → 短）' },
  { value: 'lastPlayed', label: '按最近游玩' },
  { value: 'acquired', label: '按入库时间（新 → 旧）' },
  { value: 'disk', label: '按安装占用' },
  { value: 'appid', label: '按 AppID' },
];

function useElementWidth<T extends HTMLElement>(enabled: boolean) {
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
  }, [enabled]);
  return [ref, width] as const;
}

function cardFlag(game: GameView): string | null {
  if (isNonGame(game.storeType)) return `非游戏 · ${storeTypeLabel(game.storeType)}`;
  if (!game.playable) return game.familyOnly ? '不可玩 · 家庭共享受限' : '暂不可玩';
  if (game.ownedByMe && game.sharingExcluded) return '自己拥有 · 不参与共享';
  return null;
}

export function LibraryPage({
  library,
  refreshKey,
  onOpenGame,
  onGoSync, onManageGroups, onDraw, suspended, tools,
}: {
  library: LibraryResponse;
  refreshKey: number;
  onOpenGame: (appid: number) => void;
  onGoSync: () => void;
  onManageGroups: (id?:number) => void;
  onDraw: (draw: LibraryDraw) => void;
  suspended: boolean;
  tools?: ToolNavigation;
}) {
  const profile = library.profile.id;
  const modeKey = 'library.overview.' + profile;
  // The two sidebar pages share the library session so filters survive a
  // round trip. A legacy 'tools' value must never redirect a library visit.
  const [tab, setTab] = useState<LibraryTab>(() => {
    try {
      const saved = localStorage.getItem(modeKey);
      return saved === '1' ? 'overview' : saved === 'explore' ? saved : 'list';
    } catch { return 'list'; }
  });
  const overview = !tools && tab === 'overview';
  const listing = !tools && tab === 'list';
  function changeMode(value: LibraryTab) {
    setTab(value);
    try { localStorage.setItem(modeKey, value === 'overview' ? '1' : value === 'list' ? '0' : value); } catch {}
  }
  // Preserve the set the player saw even when the next draw changes the report.
  const [selection, selectSlice] = useState<{group: number; title: string; ids: Set<number>} | null>(null);
  const [selectedMetric, setMetric] = useState('');
  const [tag, setTag] = useState(0);
  const [high, setHigh] = useState(false);
  const [pick, setPick] = useState<PickState | null>(null);
  const [error, setError] = useState('');
  const [now, setNow] = useState(() => Math.floor(Date.now()/1000));
  const focus = useRef<HTMLElement | null>(null);
  useEffect(() => {
    if (suspended) return;
    let live = true;
    setPick(null);
    setError('');
    getApi().batchCommand(profile, {op:'preview'}).then(state => {
      if (!live) return;
      if (!state) throw Error('无法读取抽卡偏好');
      setPick({...state, prefs: state.prefs ?? initialPreferences(profile)});
    }).catch(e => { if (live) setError(cleanError(e)); });
    const tick = () => setNow(Math.floor(Date.now()/1000));
    tick();
    const timer = window.setInterval(tick,60000);
    return () => { live = false; window.clearInterval(timer); };
  }, [profile, suspended, refreshKey]);
  const groups = useLibraryGroups(library, undefined, suspended || !!tools);
  const subset = selection?.group === groups.selected ? selection : null;
  useEffect(() => {
    if (selection && selection.group !== groups.selected) selectSlice(null);
  }, [selection, groups.selected]);
  const scopeReady = (groups.ready && !groups.busy) || (groups.failed && !groups.selected);
  // Wait for React to commit the enabled button or its fallback before restoring focus.
  useLayoutEffect(() => {
    const target = focus.current;
    if (suspended || !target || (!pick && !error) || (!tools && !scopeReady && !groups.failed)) return;
    const next = target.isConnected && !target.matches(':disabled') ? target :
      document.querySelector<HTMLElement>(tools ? '.tool-switch-item[aria-pressed=true]' : '.lo-tab[aria-pressed=true]');
    next?.focus({preventScroll:true});
    focus.current = null;
  }, [suspended, pick, error, scopeReady, groups.failed, tools]);
  const stats = library.stats;
  const [query, setQuery] = useState('');
  const [sourceFilter, setSourceFilter] = useState<SourceFilter>('all');
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('all');
  const [sortBy, setSortBy] = useState<SortBy>('name');
  const [viewMode, setViewMode] = useState<ViewMode>('grid');
  const [scrollRef, scrollWidth] = useElementWidth<HTMLDivElement>(listing);
  const scoped = useMemo(() => groups.members ? library.games.filter(g => groups.members!.has(g.appid)) : library.games,
    [library.games,groups.members]);
  const needOverview = overview || !!selectedMetric;
  const info = useMemo(() => needOverview
    ? overviewOf(scoped, groups.ready ? groups.index.get(-1) : undefined, now, !!library.install?.ok) : null,
    [needOverview, scoped, groups.index, groups.ready, now, library.install?.ok]);
  const hasUnknownOwner = useMemo(() => scoped.some(g => !g.ownedByMe && !g.familyOnly), [scoped]);
  const tags = useMemo(() => {
    const names = new Map<number, string>();
    for (const game of library.games) for (const t of game.tags) names.set(t.tagid, t.name);
    return [...names].sort((a,b) => a[1].localeCompare(b[1], 'zh-CN'));
  }, [library.games]);
  const [offset, setOffset] = useState(0);
  useEffect(() => setOffset(0),[groups.selected]);
  const treasures = info?.treasures ?? [];
  const cards = Array.from({length: Math.min(3,treasures.length)}, (_,i) => treasures[(offset+i)%treasures.length]);
  // Drive keys are local to the selected group and the latest install scan.
  const missingDrive = selectedMetric.startsWith('drive:') && !info?.matches.has(selectedMetric);
  const scanLost = !library.install?.ok && ['installed','disk','idle','missingDisk'].includes(selectedMetric);
  const metric = missingDrive || scanLost ? '' : selectedMetric;
  useEffect(() => {
    if (metric !== selectedMetric) setMetric('');
  }, [metric, selectedMetric]);
  const metricIds = metric ? info?.matches.get(metric) : undefined;
  const metricName = !metric || !info ? undefined : metric === 'treasures' ? treasureLabel :
    [...info.metrics,...info.panels.flatMap(p=>[...p.items,...(p.volumes ?? [])])].find(m=>m.key===metric)?.label;

  // Filtering preserves the base order. Stable rank sorting then only touches search hits.
  const ordered = useMemo(() => {
    const sorted = [...scoped];
    const collator = new Intl.Collator('zh-Hans-CN');
    const byName = (a: GameView, b: GameView) => collator.compare(a.name, b.name);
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
      case 'disk':
        sorted.sort((a,b) => (diskBytes(b) ?? -1) - (diskBytes(a) ?? -1) || byName(a,b));
        break;
      case 'appid':
        sorted.sort((a, b) => a.appid - b.appid);
        break;
      default:
        sorted.sort(byName);
    }
    return sorted;
  }, [scoped, sortBy]);
  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    const ranks = new Map<number, number>();
    const list = ordered.filter((g) => {
      if (subset && !subset.ids.has(g.appid)) return false;
      if (metric && !metricIds?.has(g.appid)) return false;
      if (tag && !g.tags.some(t=>t.tagid===tag)) return false;
      if (high && !matchesRule(g,'high')) return false;
      if (sourceFilter === 'owned' && !g.ownedByMe) return false;
      if (sourceFilter === 'family' && !g.familyOnly) return false;
      switch (statusFilter) {
        case 'cloud-yes':
        case 'cloud-no':
        case 'cloud-unknown':
          if (!isGameLike(g) || 'cloud-' + cloudInfo(g).support !== statusFilter) return false;
          break;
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
        if (rank) ranks.set(g.appid, rank);
        return rank > 0;
      }
      return true;
    });
    if (q) list.sort((a,b)=>ranks.get(b.appid)! - ranks.get(a.appid)!);
    return list;
  }, [ordered, subset, query, sourceFilter, statusFilter, metricIds, metric, tag, high]);
  const drawGames = useMemo(() => overview ? treasures.map(t=>t.game) : filtered, [overview, treasures, filtered]);
  const summary = useMemo(() => scopeReady ? drawSummary(drawGames, pick, now) : {
    drawable: null, reason: groups.failed ? '分组未能加载，请先切换到全部游戏。' : '正在更新分组…',
  }, [drawGames, pick, now, scopeReady, groups.failed]);
  const draw = (immersive: boolean) => {
    if (!summary.drawable || suspended) return;
    focus.current = document.activeElement as HTMLElement;
    setPick(null);
    onDraw({returnTo:'library', profile, ids:drawGames.map(g=>g.appid), immersive,
      label: overview ? treasureLabel : subset?.title || metricName || groups.active?.name || '游戏库筛选'});
  };

  const GAP = 14;
  const H_PAD = 36;
  const availWidth = Math.max(320, scrollWidth - H_PAD);
  const cols = viewMode === 'grid' ? Math.max(2, Math.min(7, Math.floor((availWidth + GAP) / (188 + GAP)))) : 1;
  const cardWidth = viewMode === 'grid' ? (availWidth - GAP * (cols - 1)) / cols : availWidth;
  const rowHeight = viewMode === 'grid' ? Math.ceil((cardWidth * 9) / 16 + 76 + GAP) : 78;

  const rowCount = viewMode === 'grid' ? Math.ceil(filtered.length / cols) : filtered.length;
  const virtualizer = useVirtualizer({
    enabled: listing,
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
  }, [groups.selected, query, sourceFilter, statusFilter, sortBy, viewMode, tag, high, metric, subset]);

  const hasFilter = !!subset || !!metric || high || !!tag || !!groups.selected || query.trim() !== '' || sourceFilter !== 'all' || statusFilter !== 'all';
  const clear = () => {
    selectSlice(null);
    setMetric('');
    setHigh(false);
    setTag(0);
    setQuery('');
    setSourceFilter('all');
    setStatusFilter('all');
  };

  function jump(key: string) {
    if (key.startsWith('game:')) return onOpenGame(Number(key.slice(5)));
    clear();
    setSortBy(key === 'disk' || key.startsWith('drive:') ? 'disk' : 'name');
    if (key !== 'all') setMetric(key);
    changeMode('list');
  }
  function openSlice(slice: ExplorationSlice, drawNow: boolean) {
    if (suspended || !scopeReady || !slice.games.length) return;
    const ids = slice.games.map(g => g.appid);
    if (drawNow) {
      if (!pick || !drawSummary(slice.games, pick, now).drawable) return;
      setPick(null);
      onDraw({ returnTo:'library', profile, ids, immersive: false, label: slice.title });
    } else {
      clear();
      setSortBy('name');
      selectSlice({ group: groups.selected, title: slice.title, ids: new Set(ids) });
      changeMode('list');
      document.querySelector<HTMLElement>('[data-testid="library-tab-list"]')?.focus();
    }
  }
  const filters = [metric, sourceFilter, statusFilter, high ? 'high' : ''].filter(key => key && key !== 'all');
  const canSave = !subset && !groups.selected && groups.ready && !groups.busy && !query.trim() && (filters.length || tag)
    && filters.every(key=>Object.hasOwn(ruleNames,key));

  return (
    <div className={'library-page' + (suspended ? ' library-suspended' : '')} aria-hidden={suspended} data-testid={tools ? 'tools-page' : 'library-page'}>
      {tools ? <ToolboxHeader /> : <header className="page-head library-head">
        <h1><LibraryBig size={24} className="text-blue" /> 游戏库</h1>
        {!listing && <div className="overview-scope">统计范围 {groups.selector}</div>}
        <LibraryTabs active={tab} onChange={changeMode} />
      </header>}
      {tools ? (
        <Suspense fallback={<div className="xp-state" role="status">正在打开工具箱…</div>}>
          <LibraryTools key={profile} tools={tools} library={library} onOpen={onOpenGame} pick={pick} now={now} drawError={error}
            onDraw={(games,immersive,label)=>{
              if (suspended || !pick || !drawSummary(games,pick,now).drawable) return;
              focus.current = document.activeElement as HTMLElement;
              setPick(null);
              onDraw({returnTo:'tools',profile,ids:games.map(g=>g.appid),immersive,label});
            }} />
        </Suspense>
      ) : tab === 'explore' ? (
        <ExplorationReport profile={profile} games={scoped} ready={scopeReady} failed={groups.failed}
          scanned={!!library.install?.ok} suspended={suspended} refreshKey={refreshKey}
          pick={pick} error={error} now={now} onOpen={openSlice} />
      ) : overview && info ? (
        <LibraryOverview metrics={info.metrics} panels={info.panels} cards={cards}
          total={treasures.length} drawable={summary.drawable} reason={error || summary.reason}
          onMetric={jump} onOpen={onOpenGame}
          onShuffle={()=>setOffset(v=>(v+3)%Math.max(1,treasures.length))}
          onAll={()=>jump('treasures')} onDraw={()=>draw(false)} />
      ) : <>
      <div className="group-bar">
        {groups.selector}
        <button className="btn btn-secondary btn-sm" onClick={() => onManageGroups(groups.active?.id)}>管理分组 ↗</button>
        <select className="select" aria-label="按标签筛选" value={tag} onChange={e=>setTag(Number(e.target.value))}>
          <option value={0}>全部标签</option>
          {tags.map(([id,name])=><option value={id} key={id}>{name}</option>)}
        </select>
        <label className="small"><input type="checkbox" checked={high} onChange={e=>setHigh(e.target.checked)} /> 好评率 ≥90%</label>
        {stats.tagsMissing > 0 && <button type="button" className="btn btn-ghost btn-sm" onClick={onGoSync}>
          <RefreshCw size={13} /> {stats.tagsMissing} 款标签待同步
        </button>}
      </div>
      {groups.dialogs}
      <div className="library-toolbar">
        <div className="search-box grow">
          <Search size={15} />
          <input
            type="text"
            data-testid="library-search"
            placeholder="搜游戏名、标签、备注或编号…"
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
          <option value="all">{hasUnknownOwner ? '全部来源（含归属未知）' : '全部来源'}</option>
          <option value="owned">自己拥有</option>
          <option value="family">家庭共享（他人拥有）</option>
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

      <LibraryDrawBar matched={filtered.length} drawable={summary.drawable} reason={error || summary.reason}
        onDraw={draw} onSave={canSave ? ()=>groups.createRule([...new Set(filters)] as LibraryRule[],tag) : undefined}>
        {subset && <button type="button" className="btn btn-secondary btn-sm library-subset"
          data-testid="library-subset" aria-label={'移除探索筛选「' + subset.title + '」'} title={subset.title} onClick={() => selectSlice(null)}>
          <span>{subset.title}</span> <X size={13} />
        </button>}
        {metric && <button type="button" className="btn btn-secondary btn-sm" onClick={()=>setMetric('')}>
          {metricName} <X size={13} />
        </button>}
        {hasFilter && <button type="button" className="btn btn-ghost btn-sm" onClick={()=>{groups.reset();clear();}}>
          <RotateCcw size={13} /> 清除筛选
        </button>}
      </LibraryDrawBar>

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
            <button type="button" className="btn btn-secondary" onClick={()=>{groups.reset();clear();}}>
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
      </>}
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
          <OwnershipBadge game={game} />
          {game.both && <span className="badge badge-both">共有</span>}
        </div>
        <div className="card-badges-tr">
          {game.installed && <span className="badge badge-installed">已安装</span>}
          {game.blacklisted && <span className="badge badge-danger">永久排除</span>}
          {game.completed && <span className="badge badge-ok">已通关</span>}
        </div>
        {flag && <div className="card-flag">{flag}</div>}
      </div>
      <div className="game-card-body">
        <div className="game-card-heading">
          <div className="game-card-name">{game.name}</div>
          <CloudBadge game={game} />
        </div>
        <div className="game-card-sub">
          <span className={game.playtimeSource === 'unknown' ? 'text-dim-italic' : ''}>
            {formatPlaytime(game.playtimeMinutes, game.playtimeSource)}
            {diskBytes(game) !== null && ' · ' + formatDisk(diskBytes(game))}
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
          <CloudBadge game={game} />
          <UserBadges game={game} />
          {flag && <span className="badge badge-dim">{flag}</span>}
        </div>
      </div>
      <div className="game-row-tags muted small">
        {game.tags.slice(0, 4).map((t) => t.name).join(' · ') || (game.tagsSyncedAt === null ? '标签待同步' : '无标签')}
      </div>
      <div className="game-row-playtime">
        {formatPlaytime(game.playtimeMinutes, game.playtimeSource)}
        <span className="muted small">{diskBytes(game) !== null && formatDisk(diskBytes(game)) + ' · '}AppID {game.appid}</span>
      </div>
      <ChevronRight size={16} className="muted" />
    </button>
  );
}
