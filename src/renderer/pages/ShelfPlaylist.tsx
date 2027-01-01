import { useId, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useVirtualizer } from '@tanstack/react-virtual';
import { ArrowLeft, ChevronRight, Search, X } from 'lucide-react';
import type { GameView } from '../../shared/types';
import { formatPlaytime } from '../lib/format';
import './shelf-playlist.css';

export interface ShelfPlaylistProps {
  name: string;
  games: GameView[];
  total: number;
  initialScrollTop?: number;
  selectedId: number;
  query: string;
  onQuery: (s: string) => void;
  onSelect: (id: number) => void;
  onOpen: (id: number) => void;
  onAssign: (game: GameView) => void;
  onBack: () => void;
}

export function ShelfPlaylist(props: ShelfPlaylistProps) {
  const { name, games, total, selectedId, query, onQuery, onSelect, onOpen, onAssign, onBack } = props;
  const listId = useId();
  const inputRef = useRef<HTMLInputElement>(null);
  const viewportRef = useRef<HTMLDivElement>(null);
  const userScrollingRef = useRef(false);
  const programmaticUntilRef = useRef(0);
  const lastScrollEmittedIdRef = useRef<number | null>(null);
  const frameRef = useRef<number | null>(null);
  const lastWheel = useRef(-Infinity);
  const searching = !!query.trim();
  const selectedIndex = useMemo(() => games.findIndex(game => game.appid === selectedId), [games, selectedId]);

  // 同一档布局的所有行等高，跳到列表末尾也无需逐行测量。
  const [compact] = useState(() => typeof window === 'undefined' ? null
    : window.matchMedia?.('(max-height: 740px), (max-width: 1140px)'));
  const [rowHeight, setRowHeight] = useState(compact?.matches ? 54 : 64);
  useLayoutEffect(() => {
    if (!compact) return;
    const resize = () => setRowHeight(compact.matches ? 54 : 64);
    compact.addEventListener('change', resize);
    return () => compact.removeEventListener('change', resize);
  }, [compact]);

  const virtualizer = useVirtualizer({
    count: games.length,
    initialOffset: props.initialScrollTop ?? 0,
    getScrollElement: () => viewportRef.current,
    estimateSize: () => rowHeight,
    overscan: 7,
  });
  const viewportHeight = virtualizer.scrollRect?.height;
  useLayoutEffect(() => virtualizer.measure(), [virtualizer, rowHeight]);

  function cancelScrollSelection() {
    userScrollingRef.current = false;
    lastScrollEmittedIdRef.current = null;
    if (frameRef.current !== null) cancelAnimationFrame(frameRef.current);
    frameRef.current = null;
  }

  // 搜索、列表缩短或换档时，在浏览器钳制 scrollTop 前撤销旧帧。
  useLayoutEffect(() => cancelScrollSelection, [games.length, query, rowHeight]);

  useLayoutEffect(() => {
    // 父组件回传选中项时可能重建等长的筛选数组，先消费回传，保留正在进行的拖拽。
    if (lastScrollEmittedIdRef.current === selectedId) {
      lastScrollEmittedIdRef.current = null;
      return;
    }

    cancelScrollSelection();
    const viewport = viewportRef.current;
    if (!viewport || !viewport.clientHeight || selectedIndex < 0) return;
    const top = selectedIndex * rowHeight;
    if (top >= viewport.scrollTop && top + rowHeight <= viewport.scrollTop + viewport.clientHeight) return;

    programmaticUntilRef.current = performance.now() + 260;
    virtualizer.scrollToIndex(selectedIndex, { align: 'auto' });
  }, [games, selectedId, selectedIndex, query, rowHeight, viewportHeight, virtualizer]);

  function startUserScroll() {
    virtualizer.cancelScroll();
    programmaticUntilRef.current = 0;
    userScrollingRef.current = true;
  }

  function handleWheel(event: React.WheelEvent<HTMLDivElement>) {
    const viewport = event.currentTarget;
    if (event.ctrlKey || event.metaKey || !event.deltaY) return;
    if (viewport.scrollHeight > viewport.clientHeight + 1) {
      startUserScroll();
      return;
    }
    // A group shorter than its viewport produces no native scroll events.
    // Use the same discrete wheel cadence as the 3D case on the left.
    if (games.length < 2 || selectedIndex < 0 || event.timeStamp - lastWheel.current < 110) return;
    lastWheel.current = event.timeStamp;
    const index = (selectedIndex + Math.sign(event.deltaY) + games.length) % games.length;
    onSelect(games[index].appid);
  }

  function followScroll() {
    if (!userScrollingRef.current || performance.now() < programmaticUntilRef.current || frameRef.current !== null) return;
    frameRef.current = requestAnimationFrame(() => {
      frameRef.current = null;
      const viewport = viewportRef.current;
      if (!viewport || performance.now() < programmaticUntilRef.current) return;
      const { scrollTop, clientHeight, scrollHeight } = viewport;
      if (!clientHeight || scrollHeight <= clientHeight) return;
      const index = scrollTop <= 2 ? 0
        : scrollTop + clientHeight >= scrollHeight - 2 ? games.length - 1
        : virtualizer.getVirtualItemForOffset(scrollTop + clientHeight * 0.35)?.index;
      const target = index == null ? undefined : games[index];
      if (target && target.appid !== selectedId && target.appid !== lastScrollEmittedIdRef.current) {
        lastScrollEmittedIdRef.current = target.appid;
        onSelect(target.appid);
      }
    });
  }

  function clearSearch() {
    onQuery('');
    inputRef.current?.focus({ preventScroll: true });
  }

  const tracks = virtualizer.getVirtualItems();
  const active = tracks.some(item => item.index === selectedIndex);
  const visibleStart = virtualizer.scrollOffset ?? 0;
  const visibleEnd = visibleStart + (viewportHeight ?? 0);
  return (
    <section className="shelf-playlist" data-testid="shelf-playlist" aria-label={name + ' · 组内游戏'}
      onInputCapture={cancelScrollSelection} onContextMenuCapture={cancelScrollSelection}
      onClickCapture={e => {
        // 直接操作优先于待处理的滚动选中，拖动原生滚动条时保留最后一帧。
        if (e.target !== viewportRef.current) cancelScrollSelection();
      }}>
      <div className="playlist-sheet">
        <header className="playlist-header">
          <div className="playlist-nav">
            <button type="button" className="playlist-back" onClick={onBack}>
              <ArrowLeft size={16} aria-hidden="true" />返回收藏架
            </button>
            <span className="playlist-rule" aria-hidden="true" />
            {selectedIndex >= 0 && <span>第 <b>{selectedIndex + 1}</b> / {games.length}</span>}
          </div>
          <div className="playlist-heading">
            <h2 title={name}>{name}</h2>
            <span>{searching ? '匹配 ' + games.length + ' / ' + total + ' 款' : '共 ' + total + ' 款'}</span>
          </div>
          <div className="playlist-search">
            <Search size={15} aria-hidden="true" />
            <input ref={inputRef} type="search" aria-label="搜索组内游戏" placeholder="搜索组内游戏"
              value={query} onChange={e => onQuery(e.target.value)} />
            {query && <button type="button" aria-label="清空搜索" onClick={clearSearch}>
              <X size={15} aria-hidden="true" />
            </button>}
          </div>
        </header>

        <div className="playlist-viewport" ref={viewportRef}
          onWheel={handleWheel}
          onPointerDown={e => {
            if (e.target === e.currentTarget || e.pointerType === 'touch') startUserScroll();
          }}
          onScroll={followScroll}
          onScrollEnd={() => { userScrollingRef.current = false; }}>
          {!games.length ? (
            <div className="playlist-empty" role="status">
              <p>{searching ? '没有匹配的游戏' : '当前分组暂无游戏'}</p>
              {searching && <button type="button" aria-label="清空搜索并显示本组全部游戏" onClick={clearSearch}>清空搜索</button>}
            </div>
          ) : (
            <>
              <div className="playlist-tracks" role="listbox" aria-label="组内游戏" tabIndex={0}
                aria-activedescendant={active ? listId + '-' + selectedId : undefined}
                style={{ height: virtualizer.getTotalSize() }}>
                {tracks.map(item => {
                  const game = games[item.index];
                  const isSelected = game.appid === selectedId;
                  const positive = game.metadata?.positive;
                  return (
                    <div key={game.appid} id={listId + '-' + game.appid} role="option" className="playlist-track"
                      aria-posinset={item.index + 1} aria-setsize={games.length} aria-selected={isSelected}
                      data-current={isSelected ? 'true' : 'false'} data-testid={'shelf-track-' + game.appid}
                      style={{ height: item.size, transform: 'translateY(' + item.start + 'px)' }}
                      onClick={e => { if (e.detail < 2) onSelect(game.appid); }}
                      onDoubleClick={() => onOpen(game.appid)}
                      onContextMenu={e => { e.preventDefault(); onAssign(game); }}>
                      <span className="playlist-number">{String(item.index + 1).padStart(2, '0')}</span>
                      <div className="playlist-info">
                        <strong title={game.name}>{game.name}</strong>
                        <div className="playlist-meta">
                          <span>{positive != null ? '好评 ' + positive + '%' : '暂无评分'}</span>
                          <span className="playlist-install" data-installed={game.installed}>
                            {game.installed ? '已安装' : '未安装'}
                          </span>
                          <span>{formatPlaytime(game.playtimeMinutes, game.playtimeSource)}</span>
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
              {/* 按钮置于 listbox 外，只让完整可见的行参与 Tab 导航，避免焦点跳入预渲染区。 */}
              {tracks.map(item => {
                const game = games[item.index];
                return (
                  <button key={game.appid} type="button" className="playlist-detail"
                    tabIndex={item.start >= visibleStart && item.end <= visibleEnd ? 0 : -1}
                    aria-label={'查看「' + game.name + '」详情'} style={{ top: item.start + item.size / 2 }}
                    onClick={e => { e.stopPropagation(); onOpen(game.appid); }}
                    onContextMenu={e => { e.preventDefault(); onAssign(game); }}>
                    详情<ChevronRight size={14} aria-hidden="true" />
                  </button>
                );
              })}
            </>
          )}
        </div>
      </div>
    </section>
  );
}
