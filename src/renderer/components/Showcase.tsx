import { cloudInfo } from '../../core/cloud';
import { mergeMetadata } from '../../shared/ratings';
import { createContext, useContext, useState, useEffect, useLayoutEffect, useRef } from 'react';
import type { GameView, Insight, InsightKind, BadgeMode } from '../../shared/types';
import { getApi } from '../api';
import { formatPlaytime, formatDate } from '../lib/format';
import { openDialog } from './dialogFocus';
import { PosterArt } from '../pages/PickerPanels';
import './showcase.css';

export const badges = {
  total: '总体好评',
  recent: '近 30 天好评',
  mc: 'MC 评分',
  index: '序号',
  hidden: '隐藏',
};
export type DetailContext = {
  id: number;
  items?: { id: number; reasons: string[] }[];
  compare?: boolean;
  history?: boolean;
  pick?: (id: number) => void;
};
export const RatingContext = createContext<(id: number, data: Insight) => void>(() => {});
function useInsight(id: number, kind: InsightKind, enabled = true) {
  const [value, set] = useState<{ key: string; data: Insight }>();
  const key = id + kind;
  const accept = useContext(RatingContext);
  useEffect(() => {
    if (enabled && kind === 'total' && value?.key === key && value.data.metadata)
      accept(id, value.data);
  }, [accept, enabled, id, key, kind, value]);
  useEffect(() => {
    if (!enabled) return;
    let live = true;
    const load = async () => {
      try {
        const cached = await getApi().insight(id, kind, false);
        if (!live) return;
        if (cached.updated || !cached.stale) set({ key, data: cached });
        if (cached.stale) {
          const data = await getApi().insight(id, kind, true);
          if (live) set({ key, data });
        }
      } catch {
        if (live) set({ key, data: { stale: true } });
      }
    };
    void load();
    return () => {
      live = false;
    };
  }, [id, kind, enabled, key]);
  return enabled && value?.key === key ? value.data : undefined;
}
const pct = (n?: number) => (n == null ? '—' : n + '%');
const count = (n?: number) => (n == null ? '' : ' · ' + n.toLocaleString() + ' 条');
export function getScoreTier(kind: 'steam' | 'mc', value?: number | null): 'high' | 'mid' | 'low' | 'none' {
  if (value == null || Number.isNaN(value)) return 'none';
  if (kind === 'mc') return value >= 75 ? 'high' : value >= 50 ? 'mid' : 'low';
  return value >= 80 ? 'high' : value >= 70 ? 'mid' : 'low';
}
export function RatingBadge({
  game,
  index,
  mode,
  choose,
}: {
  game: GameView;
  index: number;
  mode: BadgeMode;
  choose: () => void;
}) {
  const kind = mode === 'index' || mode === 'hidden' ? 'total' : mode;
  const v = useInsight(
    game.appid,
    kind,
    mode !== 'index' && mode !== 'hidden' && (mode !== 'total' || !!game.metadata?.insightUpdatedMs || game.metadata?.positive == null),
  );
  const m = game.metadata?.positive != null ? game.metadata : v?.metadata;
  if (mode === 'hidden') return null;
  const label =
    mode === 'index'
      ? String(index + 1).padStart(2, '0')
      : mode === 'total'
        ? '好评 ' + pct(m?.positive)
        : mode === 'recent'
          ? '30 天 ' + pct(v?.recent)
          : 'MC ' + (v?.mc ?? '—');
  const tier =
    mode === 'index'
      ? undefined
      : mode === 'total'
        ? getScoreTier('steam', m?.positive)
        : mode === 'recent'
          ? getScoreTier('steam', v?.recent)
          : getScoreTier('mc', v?.mc);
  return (
    <span
      className="pk-num"
      data-tier={tier}
      onClick={choose}
      title={
        badges[mode] +
        count(mode === 'total' ? m?.reviews : mode === 'recent' ? v?.count : undefined) +
        (v?.stale ? ' · 更新失败' : '')
      }
    >
      {label}
    </span>
  );
}
function Compare({
  game,
  current,
  open,
  common,
  reasons,
}: {
  game: GameView;
  current: boolean;
  open: () => void;
  common: Set<number>;
  reasons: string[];
}) {
  const total = useInsight(game.appid, 'total', !!game.metadata?.insightUpdatedMs || game.metadata?.positive == null);
  const mc = useInsight(game.appid, 'mc');
  return (
    <button aria-pressed={current} onClick={open}>
      <strong>{game.name}</strong>
      <span>
        好评 {pct(game.metadata?.positive ?? total?.metadata?.positive)} · MC {mc?.mc ?? '—'}
      </span>
      <small>
        {game.installed ? '已安装' : '未安装'} · {formatPlaytime(game.playtimeMinutes, game.playtimeSource)}
      </small>
      <small>
        {game.tags
          .filter((t) => !common.has(t.tagid))
          .slice(0, 3)
          .map((t) => t.name)
          .join(' · ')}
      </small>
      {!!reasons.length && <small title={reasons.join(' · ')}>{reasons[0]}</small>}
    </button>
  );
}
export function Showcase({
  context,
  games,
  close,
  manage,
}: {
  context: DetailContext;
  games: GameView[];
  close: () => void;
  manage: (id: number) => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [id, set] = useState(context.id),
    [compare, toggle] = useState(!!context.compare);
  const game = games.find((g) => g.appid === id);
  const items = (context.items ?? []).flatMap((x) => {
    const g = games.find((a) => a.appid === x.id);
    return g ? [g] : [];
  });
  const [different, setDifferent] = useState(false);
  const [slide, setSlide] = useState<number>();
  const common = new Set(
    different
      ? items[0]?.tags
          .filter((t) => items.every((g) => g.tags.some((x) => x.tagid === t.tagid)))
          .map((t) => t.tagid)
      : [],
  );
  const pos = items.findIndex((g) => g.appid === id);
  const next = (offset: number) => {
    if (pos >= 0 && items.length > 1) set(items[(pos + offset + items.length) % items.length].appid);
  };
  const info = useInsight(id, 'mc'),
    recent = useInsight(id, 'recent'),
    total = useInsight(id, 'total', !!game?.metadata?.insightUpdatedMs || !game?.metadata?.description || game.metadata.positive == null);
  const m = mergeMetadata(game?.metadata, total) ?? {};
  useLayoutEffect(() => {
    if (dialog.current) return openDialog(dialog.current);
  }, []);
  useEffect(() => {
    setSlide(undefined);
    dialog.current?.scrollTo(0, 0);
  }, [id]);
  if (!game)
    return (
      <div className="modal-overlay">
        <button onClick={close}>游戏已移出游戏库 · 返回</button>
      </div>
    );
  const reasons = context.items?.find((i) => i.id === id)?.reasons ?? [];
  const features = (m.features ?? []).filter(name => name !== '云存档');
  const cloud = cloudInfo({ ...game, metadata: m });
  if (info?.chinese) features.unshift('简体中文');
  const store = 'https://store.steampowered.com/app/' + id + '/';
  return (
    <dialog
      className="showcase modal-overlay"
      ref={dialog}
      aria-label="游戏档案"
      onCancel={(e) => {
        e.preventDefault();
        close();
      }}
      onKeyDown={(e) => {
        e.stopPropagation();
        if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
          e.preventDefault();
          next(e.key === 'ArrowLeft' ? -1 : 1);
        }
      }}
    >
      <div
        className="sc-bg"
        style={{
          backgroundImage:
            'linear-gradient(90deg,#0d1016c9,#101319ed 68%),linear-gradient(transparent,#101319),url(steamcover://hero/' +
            id +
            ')',
        }}
      />
      <div className="sc-body">
        <nav>
          <button onClick={close}>← 返回 · Esc</button>
          <span style={{ flex: 1 }} />
          {pos >= 0 && items.length > 1 && (
            <>
              <button onClick={() => next(-1)}>← 上一款</button>
              <span>
                {pos + 1} / {items.length}
              </span>
              <button onClick={() => next(1)}>下一款 →</button>
              <button aria-pressed={compare} onClick={() => toggle(!compare)}>
                {compare ? '收起对比' : '对比候选'}
              </button>
            </>
          )}
        </nav>
        {compare && (
          <label>
            <input type="checkbox" checked={different} onChange={(e) => setDifferent(e.target.checked)} />{' '}
            隐藏共同标签
          </label>
        )}
        {compare && (
          <div className="sc-compare">
            {items.map((g) => (
              <Compare
                common={common}
                reasons={context.items?.find((x) => x.id === g.appid)?.reasons ?? []}
                game={g}
                key={g.appid}
                current={id === g.appid}
                open={() => set(g.appid)}
              />
            ))}
          </div>
        )}
        <section className="sc-layout" key={id}>
          <aside>
            <PosterArt game={game} />
            {context.pick && pos >= 0 && (
              <button
                className="sc-primary"
                onClick={() => {
                  context.pick?.(id);
                  close();
                }}
              >
                就玩这款
              </button>
            )}
            {context.history ? (
              <p>正在回看历史。恢复这一批后可以选择游戏。</p>
            ) : (
              <button onClick={() => manage(id)}>游戏管理 · 安装与启动</button>
            )}
          </aside>
          <main>
            <small>
              {[m.developers?.join(' / '), info?.released].filter(Boolean).join(' · ') || 'STEAM / ' + id}
            </small>
            <h1>{game.name}</h1>
            {game.name !== game.nameOriginal && <p>{game.nameOriginal}</p>}
            <div className="sc-scores">
              <div data-tier={getScoreTier('steam', m.positive)}>
                Steam 总体<b>{pct(m.positive)}</b>
                <small>
                  {m.label}
                  {count(m.reviews)}
                  {m.updated && ' · ' + formatDate(m.updated)}
                </small>
              </div>
              <div data-tier={getScoreTier('steam', recent?.recent)}>
                近 30 天<b>{pct(recent?.recent)}</b>
                <small>
                  {recent?.count ? recent.count.toLocaleString() + ' 条' : recent ? '暂无数据' : '读取中'}
                </small>
              </div>
              <div data-tier={getScoreTier('mc', info?.mc)}>
                Metacritic<b>{info?.mc ?? '—'}</b>
                <small>媒体评分 / 100</small>
              </div>
            </div>
            {m.zhPositive != null && (
              <p>
                简体中文评价 · {pct(m.zhPositive)}
                {count(m.zhCount)}
              </p>
            )}
            {[total, recent, info].some((x) => x?.stale) && (
              <small>部分商店数据未能更新，保留缓存或显示 —</small>
            )}
            <p>{m.description || info?.description || (info ? '暂无游戏简介' : '正在读取商店简介……')}</p>
            <div className="sc-tags">
              {game.tags.slice(0, 6).map((t) => (
                <span key={t.tagid}>{t.name}</span>
              ))}
            </div>
            {!!features.length && <p>{features.join('　·　')}</p>}
            {(!game.storeType || game.storeType === 'game') && <p title={cloud.title}>
              {cloud.label} · {cloud.source} · 本机同步状态请在 Steam 中查看
            </p>}
            <h3>我的记录</h3>
            <p>
              {game.installed ? '已安装' : '未安装'}{' · '}
              {formatPlaytime(game.playtimeMinutes, game.playtimeSource)}
              {game.lastPlayed ? ' · 上次 ' + formatDate(game.lastPlayed) : ''}
              {game.rtTimeAcquired ? ' · 入库 ' + formatDate(game.rtTimeAcquired) : ''}
            </p>
            {!!reasons.length && <p className="sc-reasons">推荐理由 · {reasons.slice(0, 2).join(' · ')}</p>}
            <nav>
              <a href={store} target="_blank" rel="noreferrer">
                Steam 商店 ↗
              </a>
              <a href={store + '#app_reviews_hash'} target="_blank" rel="noreferrer">
                玩家评价 ↗
              </a>
              {features.includes('创意工坊') && (
                <a
                  href={'https://steamcommunity.com/app/' + id + '/workshop/'}
                  target="_blank"
                  rel="noreferrer"
                >
                  创意工坊 ↗
                </a>
              )}
              <a href={'https://steamdb.info/app/' + id + '/'} target="_blank" rel="noreferrer">SteamDB 价格记录 ↗</a>
              <a
                href={'https://www.protondb.com/app/' + id}
                target="_blank"
                rel="noreferrer"
                title="查看玩家实测的 Steam Deck / Linux 兼容情况（社区参考，非官方原生支持）"
              >
                ProtonDB 社区兼容 ↗
              </a>
            </nav>
            {slide != null && info?.screenshots?.[slide] && (
              <button className="sc-large" onClick={() => setSlide(undefined)}>
                <img referrerPolicy="no-referrer" alt="收起截图" src={info.screenshots[slide]} />
              </button>
            )}
            {!!info?.screenshots?.length && (
              <div className="sc-gallery">
                {info.screenshots.map((url, i) => (
                  <button key={url} onClick={() => setSlide(slide === i ? undefined : i)}>
                    <img
                      src={url}
                      loading="lazy"
                      referrerPolicy="no-referrer"
                      alt="游戏截图"
                      onError={(e) => (e.currentTarget.parentElement!.hidden = true)}
                    />
                  </button>
                ))}
              </div>
            )}
          </main>
        </section>
      </div>
    </dialog>
  );
}
