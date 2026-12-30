import { useEffect, useId, useLayoutEffect, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import { useVirtualizer } from '@tanstack/react-virtual';
import { ArrowRight, Dice3, LibraryBig, Search, SearchX, X } from 'lucide-react';
import type { GameView } from '../../shared/types';
import { formatPlaytime } from '../lib/format';
import { GameCover } from './GameCover';
import './minimalView.css';

function ModeSketch({ full }: { full: boolean }) {
  return (
    <span className="minimal-sketch" aria-hidden="true">
      <svg viewBox="0 0 200 120" fill="none" stroke="currentColor" strokeWidth="1.6"
        strokeLinecap="round" strokeLinejoin="round">
        {full ? (
          <>
            {[-1, 1].map(side => (
              <g key={side} transform={`rotate(${side * 17} 100 102)`}>
                <rect x={69 + side * 20} y="23" width="62" height="84" rx="8"
                  fill="var(--minimal-surface)" stroke="var(--minimal-art-line)" />
                <rect x={75 + side * 20} y="29" width="50" height="72" rx="4"
                  fill="var(--minimal-soft)" stroke="var(--minimal-art-line)" />
              </g>
            ))}
            <rect x="68" y="13" width="64" height="88" rx="8" fill="currentColor" />
            <g stroke="var(--minimal-on-accent)">
              <rect x="74" y="19" width="52" height="76" rx="4" opacity=".55" strokeWidth="1" />
              <path d="M100 37Q103 54 116 57Q103 60 100 77Q97 60 84 57Q97 54 100 37Z"
                fill="var(--minimal-on-accent)" />
              <path d="M81 27h3m32 60h3" />
            </g>
            <path d="M43 13v10m-5-5h10m110 3v6m-3-3h6" />
          </>
        ) : (
          <>
            <rect x="23" y="17" width="154" height="92" rx="9" fill="currentColor"
              stroke="none" opacity=".1" transform="rotate(-4 100 63)" />
            <rect x="23" y="13" width="154" height="92" rx="9"
              fill="var(--minimal-surface)" stroke="var(--minimal-art-line)" />
            <rect x="34" y="24" width="94" height="16" rx="4" stroke="var(--minimal-art-line)" />
            <circle cx="43" cy="31" r="3" />
            <path d="m45.5 33.5 2.5 2.5" />
            <rect x="134" y="24" width="32" height="16" rx="4" fill="currentColor" stroke="none" />
            <path d="M144 32h12" stroke="var(--minimal-on-accent)" strokeWidth="2.5" />
            {[47, 61, 39].map((width, index) => (
              <g key={width} transform={`translate(34 ${47 + index * 18})`} stroke="none">
                <rect width="21" height="12" rx="2.5" fill="currentColor" opacity={index ? .18 : .8} />
                <rect x="27" y="1.5" width={width} height="3" rx="1.5" fill="var(--minimal-secondary)" />
                <rect x="27" y="8" width="28" height="2" rx="1" fill="var(--minimal-art-line)" />
                <rect x="113" y="2" width="19" height="8" rx="2.5" fill="var(--minimal-art-line)" />
              </g>
            ))}
          </>
        )}
      </svg>
    </span>
  );
}

export function ModeChoice({ onChoose }: { onChoose: (mode: 'minimal' | 'full') => void }) {
  const titleId = useId();
  return (
    <section className="minimal-choice" aria-labelledby={titleId}>
      <div className="minimal-options">
        <h1 id={titleId}>你想怎么用？</h1>
        <div className="minimal-cards">
          <button type="button" data-testid="mode-minimal" onClick={() => onChoose('minimal')}>
            <ModeSketch full={false} />
            <strong>极简模式<ArrowRight size={19} aria-hidden="true" /></strong>
            <small>搜游戏，或让我帮你选一款</small>
          </button>
          <button type="button" data-testid="mode-full" onClick={() => onChoose('full')}>
            <ModeSketch full />
            <strong>完整模式<ArrowRight size={19} aria-hidden="true" /></strong>
            <small>多款抽卡、情景主题、开包动画与游戏分组</small>
          </button>
        </div>
        <p>两种模式共用游戏库，随时可以切换</p>
      </div>
    </section>
  );
}

export interface MinimalViewProps {
  games: GameView[];
  eligibleCount: number | null;
  paused: ReadonlySet<number>;
  pickedId: number | null;
  query: string;
  installed: boolean;
  unplayed: boolean;
  onQuery: (value: string) => void;
  onInstalled: (value: boolean) => void;
  onUnplayed: (value: boolean) => void;
  onReset: () => void;
  onPick: () => void;
  onOpen: (game: GameView) => void;
  onDetails: (game: GameView) => void;
  busy: boolean;
  actions: ReactNode;
}

export function MinimalView(props: MinimalViewProps) {
  const { games, eligibleCount, paused, pickedId, query, installed, unplayed, onQuery, onInstalled, onUnplayed,
    onReset, onPick, onOpen, onDetails, busy, actions } = props;
  const searchRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const composing = useRef(false);
  const [compact] = useState(() => typeof window !== 'undefined'
    ? window.matchMedia?.('(max-width: 720px), (max-height: 700px)') : null);
  const [rowHeight, setRowHeight] = useState(compact?.matches ? 64 : 72);
  const virtualizer = useVirtualizer({
    count: games.length,
    getScrollElement: () => listRef.current,
    estimateSize: () => rowHeight,
    overscan: 5,
  });

  useEffect(() => {
    if (document.activeElement === document.body) searchRef.current?.focus({ preventScroll: true });
  }, []);
  useLayoutEffect(() => {
    if (!compact) return;
    const resize = () => setRowHeight(compact.matches ? 64 : 72);
    compact.addEventListener('change', resize);
    return () => compact.removeEventListener('change', resize);
  }, [compact]);
  useLayoutEffect(() => virtualizer.measure(), [virtualizer, rowHeight]);
  useLayoutEffect(() => virtualizer.scrollToOffset(0), [virtualizer, query, installed, unplayed]);
  useLayoutEffect(() => {
    if (pickedId !== null) virtualizer.scrollToOffset(0);
  }, [virtualizer, pickedId]);

  function clearSearch() {
    onQuery('');
    searchRef.current?.focus({ preventScroll: true });
  }

  function handleSearchKey(event: KeyboardEvent<HTMLInputElement>) {
    if (event.nativeEvent.isComposing || event.keyCode === 229 || composing.current) return;
    if (event.key === 'Escape' && query) {
      event.preventDefault();
      event.stopPropagation();
      clearSearch();
    }
    if (event.key !== 'Enter') return;
    event.preventDefault();
    if (busy || event.repeat) return;

    // 推荐已由宿主置顶。首个可操作项也可能在虚拟列表的渲染范围之外。
    const index = games.findIndex(game => game.playable);
    if (index < 0) return;
    const selector = `[data-appid="${games[index].appid}"] .minimal-open:enabled`;
    const button = listRef.current?.querySelector<HTMLButtonElement>(selector);
    if (button) {
      button.focus();
      return;
    }
    virtualizer.scrollToIndex(index, {
      align: 'start',
      onSettled(reached) {
        if (reached && document.activeElement === searchRef.current) {
          listRef.current?.querySelector<HTMLButtonElement>(selector)?.focus();
        }
      },
    });
  }

  const filtered = !!query.trim() || installed || unplayed;
  const count = eligibleCount !== null && eligibleCount < games.length
    ? `找到 ${games.length} 款，${eligibleCount} 款可抽`
    : `${filtered ? '找到' : '共'} ${games.length} 款`;
  const pickDisabled = busy || !eligibleCount || (eligibleCount === 1 && pickedId !== null);

  return (
    <section className="minimal-view" aria-label="极简模式">
      <div className="minimal-content">
        <header>
          <h1><LibraryBig size={23} aria-hidden="true" />极简模式</h1>
          <div className="minimal-actions">{actions}</div>
        </header>
        <div className="minimal-toolbar">
          <div className="minimal-search">
            <Search size={19} aria-hidden="true" />
            <input ref={searchRef} type="search" data-testid="minimal-search" aria-label="搜索游戏"
              placeholder="搜游戏名、原名或拼音" autoFocus autoComplete="off" spellCheck={false}
              value={query} onChange={e => onQuery(e.target.value)} onKeyDown={handleSearchKey}
              onCompositionStart={() => { composing.current = true; }}
              onCompositionEnd={() => { composing.current = false; }} />
            {query && (
              <button type="button" aria-label="清空搜索" onClick={clearSearch}>
                <X size={17} aria-hidden="true" />
              </button>
            )}
          </div>
          <button type="button" className="minimal-pick" data-testid="minimal-pick"
            disabled={pickDisabled} onClick={onPick}>
            <Dice3 size={18} aria-hidden="true" />{pickedId === null ? '帮我选' : eligibleCount === 1 ? '仅此一款' : '换一个'}
          </button>
        </div>
        <div className="minimal-meta">
          <div className="minimal-count" role="status" aria-atomic="true">
            <span>{count}</span>
            {games.length > 0 && eligibleCount === 0 && <span>当前结果中没有可抽的游戏</span>}
            {games[0]?.appid === pickedId && <span className="minimal-announcement">为你选出「{games[0].name}」</span>}
          </div>
          <div className="minimal-filters">
            <label><input type="checkbox" data-testid="minimal-installed" checked={installed}
              onChange={e => onInstalled(e.target.checked)} />仅已安装</label>
            <label><input type="checkbox" data-testid="minimal-unplayed" checked={unplayed}
              onChange={e => onUnplayed(e.target.checked)} />没玩过</label>
          </div>
        </div>
        <div className="minimal-viewport" ref={listRef}>
          {games.length === 0 ? (
            <div className="minimal-empty">
              <SearchX size={28} strokeWidth={1.6} aria-hidden="true" />
              <p>没有找到符合条件的游戏</p>
              <button type="button" data-testid="minimal-reset" onClick={() => {
                onReset();
                searchRef.current?.focus({ preventScroll: true });
              }}>查看全部</button>
            </div>
          ) : (
            <div className="minimal-list" role="list" aria-label="游戏列表" style={{ height: virtualizer.getTotalSize() }}>
              {virtualizer.getVirtualItems().map(item => {
                const game = games[item.index];
                const picked = game.appid === pickedId;
                const original = game.nameOriginal && game.nameOriginal !== game.name;
                const excluded = game.blacklisted ? '已排除' : game.completed ? '已通关' : paused.has(game.appid) ? '暂停推荐' : '';
                const verb = game.installed ? '启动' : '安装';
                return (
                  <div key={game.appid} className="minimal-row" role="listitem"
                    aria-posinset={item.index + 1} aria-setsize={games.length}
                    data-testid="minimal-row" data-appid={game.appid} data-picked={picked || undefined}
                    style={{ height: item.size, transform: `translateY(${item.start}px)` }}>
                    <div aria-hidden="true">
                      <GameCover appid={game.appid} name={game.name} className="minimal-cover" localOnly />
                    </div>
                    <div className="minimal-game">
                      <div className="minimal-name">
                        <button type="button" data-testid="minimal-details" title={game.name}
                          aria-label={`查看「${game.name}」详情`} onClick={() => onDetails(game)}>{game.name}</button>
                        {picked && <span>为你选出</span>}
                      </div>
                      <div className="minimal-info">
                        <span className="minimal-playtime">
                          {original && <>
                            <span className="minimal-original" title={game.nameOriginal}>{game.nameOriginal}</span>
                            <span> · </span>
                          </>}
                          <span>{game.playtimeMinutes === 0 && game.playtimeSource !== 'unknown' ? '没玩过' : formatPlaytime(game.playtimeMinutes, game.playtimeSource)}</span>
                        </span>
                        {excluded && <span className="minimal-flag">{excluded}</span>}
                        {!game.playable && <span className="minimal-flag">暂不支持共享</span>}
                      </div>
                    </div>
                    <button type="button" className="minimal-open" data-testid="minimal-open"
                      aria-label={`${verb}「${game.name}」`} disabled={busy || !game.playable}
                      onKeyDown={e => { if (e.key === 'Enter' && e.repeat) e.preventDefault(); }}
                      onClick={() => onOpen(game)}>{verb}</button>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>
    </section>
  );
}
