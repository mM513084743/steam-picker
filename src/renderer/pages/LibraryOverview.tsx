import type { ReactNode } from 'react';
import {
  ArrowUpRight,
  BookmarkPlus,
  Compass,
  Wrench,
  Dices,
  LayoutDashboard,
  List,
  RefreshCw,
  Sparkles,
} from 'lucide-react';
import type { GameView } from '../../shared/types';
import { formatPlaytime, ownershipLabel } from '../lib/format';
import { GameCover } from '../components/GameCover';
import './libraryOverview.css';

export const treasureLabel = '吃灰游戏';

export type OverviewMetric = {
  key: string;
  label: string;
  count: number;
  hint?: string;
  value?: string;
};

export type TreasureCard = {
  game: GameView;
  reason: string;
};

export type OverviewPanel = {
  title: string;
  summary: string;
  items: OverviewMetric[];
  volumes?: OverviewMetric[];
};

function parseGameKey(key: string): number | null {
  if (!key.startsWith('game:')) return null;
  const id = Number(key.slice(5));
  return Number.isFinite(id) && id > 0 ? id : null;
}

function calcBarPercent(count: number, max: number): number {
  if (count <= 0 || max <= 0) return 0;
  return Math.max(3, Math.min(100, Math.round((count / max) * 100)));
}

const libraryViews = [
  ['list', '游戏列表', List],
  ['overview', '游戏库概览', LayoutDashboard],
  ['explore', '探索报告', Compass],
  ['tools', '工具箱', Wrench],
] as const;
export type LibraryTab = typeof libraryViews[number][0];

export function LibraryTabs({ active, onChange }: {
  active: LibraryTab;
  onChange: (tab: LibraryTab) => void;
}) {
  return (
    <div className="lo-tabs" role="group" aria-label="游戏库视图切换" data-testid="library-mode-tabs">
      {libraryViews.map(([key, label, Icon]) => (
        <button type="button" className="lo-tab" key={key} aria-pressed={active === key}
          title={key === 'tools' ? '存档备份、库存估值、联机抽选' : key === 'explore' ? '查看游玩进度，按范围抽卡' : undefined}
          data-testid={'library-tab-' + key} onClick={() => onChange(key)}>
          <Icon size={14} aria-hidden="true" />
          <span>{label}</span>
        </button>
      ))}
    </div>
  );
}

export function LibraryDrawBar({
  matched,
  drawable,
  reason,
  onDraw,
  onSave,
  children,
}: {
  matched: number;
  drawable: number | null;
  reason: string;
  onDraw: (immersive: boolean) => void;
  onSave?: () => void;
  children?: ReactNode;
}) {
  const disabled = drawable === null || drawable <= 0;
  const isZero = drawable === 0 && matched > 0;
  const hasDiff = drawable !== null && drawable < matched;

  return (
    <section
      className={`lo-draw-bar${isZero ? ' is-warn' : ''}`}
      aria-label="当前筛选与抽卡入口"
      data-testid="library-draw-bar"
    >
      <div className="lo-draw-left">
        {children && <div className="lo-draw-chips">{children}</div>}
        <div className="lo-draw-meta">
          <span className="lo-draw-counts">
            匹配 <strong>{matched.toLocaleString()}</strong> 款
            <span className="lo-sep" aria-hidden="true">·</span>
            {drawable === null ? (
              <span className="lo-draw-muted">可抽卡计算中……</span>
            ) : (
              <>
                可抽卡 <strong>{drawable.toLocaleString()}</strong> 款
              </>
            )}
          </span>
          {reason && (
            <span
              className={`lo-draw-reason${isZero ? ' is-zero' : hasDiff ? ' is-diff' : ''}`}
              title={reason}
            >
              {reason}
            </span>
          )}
        </div>
      </div>

      <div className="lo-draw-actions">
        {onSave && (
          <button
            type="button"
            className="lo-btn lo-btn-outline"
            data-testid="library-save-dynamic-group"
            onClick={onSave}
          >
            <BookmarkPlus size={14} aria-hidden="true" />
            <span>保存为动态分组</span>
          </button>
        )}
        <button
          type="button"
          className="lo-btn lo-btn-primary"
          data-testid="library-draw-normal"
          disabled={disabled}
          title={disabled && reason ? reason : '从当前列表的可抽卡游戏里发起普通抽卡'}
          onClick={() => onDraw(false)}
        >
          <Dices size={14} aria-hidden="true" />
          <span>普通抽卡{drawable !== null ? ` (${drawable})` : ''}</span>
        </button>
        <button
          type="button"
          className="lo-btn lo-btn-immersive"
          data-testid="library-draw-immersive"
          disabled={disabled}
          title={disabled && reason ? reason : '用同一批可抽卡游戏发起沉浸开包'}
          onClick={() => onDraw(true)}
        >
          <Sparkles size={14} aria-hidden="true" />
          <span>沉浸开包</span>
        </button>
      </div>
    </section>
  );
}

export function LibraryOverview({
  metrics,
  panels,
  cards,
  total,
  drawable,
  reason,
  onMetric,
  onOpen,
  onShuffle,
  onAll,
  onDraw,
}: {
  metrics: OverviewMetric[];
  panels: OverviewPanel[];
  cards: TreasureCard[];
  total: number;
  drawable: number | null;
  reason: string;
  onMetric: (key: string) => void;
  onOpen: (appid: number) => void;
  onShuffle: () => void;
  onAll: () => void;
  onDraw: () => void;
}) {
  const triggerItem = (key: string) => {
    const appid = parseGameKey(key);
    if (appid !== null) onOpen(appid);
    else onMetric(key);
  };

  const drawDisabled = drawable === null || drawable <= 0;
  const shuffleDisabled = total <= cards.length || total <= 1;
  const hasDiff = drawable !== null && drawable < total;

  return (
    <div className="lo-scroll" data-testid="library-overview">
      <div className="lo-inner">
        {/* 1. Top 4 Compact KPI Cards */}
        <section className="lo-kpi-grid" aria-label="核心游戏库指标">
          {metrics.map((m) => (
            <button
              key={m.key}
              type="button"
              className="lo-kpi-card"
              data-metric-key={m.key}
              disabled={m.value === '—' && m.count === 0}
              title={m.hint ? `${m.label}：${m.hint}` : m.label}
              onClick={() => triggerItem(m.key)}
            >
              <div className="lo-kpi-head">
                <span className="lo-kpi-label">{m.label}</span>
                <ArrowUpRight size={13} className="lo-kpi-arrow" aria-hidden="true" />
              </div>
              <div className="lo-kpi-val">{m.value ?? m.count.toLocaleString()}</div>
              {m.hint && <div className="lo-kpi-hint">{m.hint}</div>}
            </button>
          ))}
        </section>

        {/* 2. Above-the-Fold Hero (3 Landscape Cards) */}
        <section className="lo-hero" aria-label={treasureLabel}>
          <div className="lo-section-head">
            <div className="lo-title-group">
              <h2 className="lo-title">{treasureLabel}</h2>
              <span className="lo-sub">
                {total > 0 ? (
                  <>
                    共 <strong>{total.toLocaleString()}</strong> 款匹配
                    <span className="lo-sep" aria-hidden="true">·</span>
                    {drawable === null ? (
                      '可抽卡计算中……'
                    ) : (
                      <>
                        可抽卡 <strong>{drawable.toLocaleString()}</strong> 款
                      </>
                    )}
                    {reason && (
                      <span className={`lo-hero-reason${drawable === 0 ? ' is-zero' : hasDiff ? ' is-diff' : ''}`}>
                        （{reason}）
                      </span>
                    )}
                  </>
                ) : (
                  reason || '当前范围内没有符合条件的吃灰游戏'
                )}
              </span>
            </div>
            <div className="lo-hero-actions">
              <button
                type="button"
                className="lo-btn lo-btn-sm"
                data-testid="overview-treasure-shuffle"
                disabled={shuffleDisabled}
                onClick={onShuffle}
              >
                <RefreshCw size={13} aria-hidden="true" />
                <span>换一组</span>
              </button>
              <button
                type="button"
                className="lo-btn lo-btn-sm"
                data-testid="overview-treasure-all"
                disabled={total <= 0}
                onClick={onAll}
              >
                <span>查看全部 ({total})</span>
              </button>
              <button
                type="button"
                className="lo-btn lo-btn-primary lo-btn-sm"
                data-testid="overview-treasure-draw"
                disabled={drawDisabled}
                title={drawDisabled && reason ? reason : '从全部吃灰游戏里抽卡'}
                onClick={onDraw}
              >
                <Dices size={13} aria-hidden="true" />
                <span>从全部吃灰游戏里抽卡{drawable !== null ? ` (${drawable})` : ''}</span>
              </button>
            </div>
          </div>

          {cards.length > 0 ? (
            <div className="lo-treasure-grid">
              {cards.map(({ game, reason: cardReason }) => (
                <button
                  key={game.appid}
                  type="button"
                  className="lo-treasure-card"
                  data-testid={`overview-treasure-card-${game.appid}`}
                  title={`${game.name} — ${cardReason}`}
                  onClick={() => onOpen(game.appid)}
                >
                  <div className="lo-treasure-cover">
                    <GameCover appid={game.appid} name={game.name} className="lo-cover-img" />
                    <div className="lo-cover-badges">
                      <span className="lo-chip">{ownershipLabel(game)}</span>
                      {game.installed && <span className="lo-chip is-installed">已安装</span>}
                    </div>
                    {game.metadata?.positive != null && (
                      <span className="lo-score-pill">好评 {game.metadata.positive}%</span>
                    )}
                  </div>
                  <div className="lo-treasure-body">
                    <div className="lo-treasure-name">{game.name}</div>
                    <div className="lo-treasure-reason" title={cardReason}>
                      {cardReason}
                    </div>
                    <div className="lo-treasure-foot">
                      <span>
                        {game.tags.length > 0
                          ? game.tags
                              .slice(0, 2)
                              .map((t) => t.name)
                              .join(' · ')
                          : formatPlaytime(game.playtimeMinutes, game.playtimeSource)}
                      </span>
                      <span className="lo-detail-cue">详情 →</span>
                    </div>
                  </div>
                </button>
              ))}
            </div>
          ) : (
            <div className="lo-empty">
              {reason || '当前范围内没有符合条件的吃灰游戏。试试切换统计范围或同步商店好评数据。'}
            </div>
          )}
        </section>

        {/* 3. Below-the-Fold 2x2 Lightweight Analytics Panels */}
        <section className="lo-panels-grid" aria-label="游戏库分布与整理">
          {panels.map((panel) => {
            const maxCount = Math.max(0, ...panel.items.map((item) => Math.max(0, item.count)));
            return (
              <article key={panel.title} className="lo-panel">
                <div className="lo-panel-head">
                  <h3 className="lo-panel-title">{panel.title}</h3>
                  {panel.summary && <span className="lo-panel-summary">{panel.summary}</span>}
                </div>
                {!!panel.volumes?.length && (
                  <div className="lo-volumes">
                    {panel.volumes.map(v => (
                      <button key={v.key} type="button" className="lo-btn lo-btn-sm"
                        title={v.label} onClick={()=>onMetric(v.key)}>{v.label} · {v.value}</button>
                    ))}
                  </div>
                )}
                {panel.items.length > 0 ? (
                  <div className="lo-bar-list">
                    {panel.items.map((item) => {
                      const pct = calcBarPercent(item.count, maxCount);
                      const isGame = parseGameKey(item.key) !== null;
                      return (
                        <button
                          key={item.key}
                          type="button"
                          className={`lo-bar-row${isGame ? ' is-game' : ''}`}
                          data-metric-key={item.key}
                          title={item.hint ? `${item.label} · ${item.hint}` : item.label}
                          onClick={() => triggerItem(item.key)}
                        >
                          <span className="lo-row-label-wrap">
                            <span className="lo-row-label">{item.label}</span>
                            {item.hint && <span className="lo-row-hint">{item.hint}</span>}
                          </span>
                          <span className="lo-bar-track" aria-hidden="true">
                            <span
                              className={`lo-bar-fill${pct === 0 ? ' is-empty' : ''}`}
                              style={{ width: `${pct}%` }}
                            />
                          </span>
                          <span className="lo-row-val">{item.value ?? item.count.toLocaleString()}</span>
                        </button>
                      );
                    })}
                  </div>
                ) : (
                  <div className="lo-empty is-compact">暂无可统计条目</div>
                )}
              </article>
            );
          })}
        </section>
      </div>
    </div>
  );
}
