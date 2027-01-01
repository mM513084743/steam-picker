import { memo, useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { ChevronsLeft, ChevronsRight, Grid2X2, Info, Play } from 'lucide-react';
import { currentScene, type Preferences } from '../../core/batch';
import type { Group } from '../../core/groups';
import type { GameView } from '../../shared/types';
import type { createQuoteRotator, SceneCopy } from '../lib/sceneCopy';
import { adjacentPool, drawTiers, poolArt, wallColumns, type DrawMode, type Pool, type PoolId } from '../lib/poolBanner';
import { PosterArt } from '../pages/PickerPanels';
import { PoolMotif, PoolTitle } from './PoolMotif';
import { PoolConfessions, PoolDirectory, PoolOdds } from './PoolModals';
import { TodaySlip, useAlmanac } from './Almanac';
import './poolBanner.css';

export function DrawControls({ mode, onMode, onDraw, disabled }: {
  mode: DrawMode;
  onMode: (mode: DrawMode) => void;
  onDraw: (size: number) => void;
  disabled: boolean;
}) {
  return (
    <div className="pool-draw">
      <div className="dock-header">
        <span className="dock-meme">只从当前游戏库抽取 · 零余额消耗</span>
        <div className="pool-mode" role="group" aria-label="抽卡模式">
          <button type="button" aria-pressed={mode === 'normal'} onClick={() => onMode('normal')}>正常</button>
          <button type="button" aria-pressed={mode === 'quick'} onClick={() => onMode('quick')}>快速</button>
        </div>
      </div>
      <div className="pool-tiers" role="group" aria-label="直接抽卡">
        {drawTiers.map(({ size, label, detail }) => (
          <button key={size} type="button" data-count={size} disabled={disabled}
            data-testid={size === 3 ? 'draw-btn' : 'draw-' + size}
            onClick={() => onDraw(size)}>
            <strong>{label} <span>×{size}</span></strong>
            <small>{detail}</small>
          </button>
        ))}
      </div>
    </div>
  );
}

const motionQuery = '(prefers-reduced-motion: reduce)';

// One bag per scene, isolated from the saved captions of previously drawn batches.
function PoolQuote({ copy, date, lowPerf, paused, rotator }: {
  rotator: ReturnType<typeof createQuoteRotator>;
  copy: SceneCopy;
  date?: string;
  lowPerf: boolean;
  paused: boolean;
}) {
  const last = useRef<SceneCopy>(null);
  const [line, setLine] = useState('');
  useLayoutEffect(() => {
    if (last.current !== copy || copy.id === 'daily_fortune') {
      const read = last.current ? rotator.next : rotator.current;
      last.current = copy;
      setLine(read(copy.id, date) ?? '');
    }
  }, [copy, date, rotator]);

  useEffect(() => {
    if (lowPerf || paused || copy.id === 'daily_fortune') return;
    const motion = window.matchMedia(motionQuery);
    let timer: number | undefined;
    const schedule = () => {
      window.clearInterval(timer);
      if (motion.matches || document.hidden) return;
      timer = window.setInterval(() => {
        if (motion.matches || document.hidden || document.documentElement.dataset.perf === 'low' ||
          document.querySelector('dialog[open], .pk-appearance:popover-open')) return;
        setLine(rotator.next(copy.id) ?? '');
      }, 5000);
    };
    schedule();
    motion.addEventListener('change', schedule);
    document.addEventListener('visibilitychange', schedule);
    return () => {
      window.clearInterval(timer);
      motion.removeEventListener('change', schedule);
      document.removeEventListener('visibilitychange', schedule);
    };
  }, [copy, lowPerf, paused, rotator]);

  return <span className="quote-text">{line}</span>;
}

const ScrollingColumns = memo(function ScrollingColumns({ games }: { games: readonly GameView[] }) {
  return wallColumns(games).map((column, col) => (
    <div className="wall-col" data-col={col} key={col}>
      <div className="wall-track">
        {[false, true].map(clone => (
          <div className="wall-group" key={Number(clone)}>
            {column.map((game, row) => (
              <div className={clone ? 'wall-card wall-card-clone' : 'pool-print wall-card'}
                data-wall-clone={clone ? '1' : undefined} key={game.appid + '-' + row}>
                <PosterArt game={game} />
              </div>
            ))}
          </div>
        ))}
      </div>
    </div>
  ));
});

// The first (highest-weight) cover stays in the clear centre even in tiny libraries.
const slots = [[0, 0], [0, -1], [1, 0], [-1, 0], [0, 1], [1, -1], [-1, -1], [1, 1], [-1, 1]];
const CoverWall = memo(function CoverWall({ games, lowPerf, paused }: {
  games: readonly GameView[];
  lowPerf: boolean;
  paused: boolean;
}) {
  const [reducedMotion, setReducedMotion] = useState(() => typeof window !== 'undefined' && window.matchMedia(motionQuery).matches);
  const [hidden, setHidden] = useState(() => typeof document !== 'undefined' && document.hidden);
  useEffect(() => {
    const motion = window.matchMedia(motionQuery);
    const updateMotion = () => setReducedMotion(motion.matches);
    const updateVisibility = () => setHidden(document.hidden);
    motion.addEventListener('change', updateMotion);
    document.addEventListener('visibilitychange', updateVisibility);
    updateMotion();
    updateVisibility();
    return () => {
      motion.removeEventListener('change', updateMotion);
      document.removeEventListener('visibilitychange', updateVisibility);
    };
  }, []);
  const scroll = games.length >= 6 && !lowPerf && !reducedMotion;
  return (
    <div className="pool-wall poster-wall-wrap" aria-hidden="true">
      <div className="poster-wall" data-wall-mode={scroll ? 'scroll' : 'static'} data-wall-paused={paused || hidden}>
        {scroll ? <ScrollingColumns games={games} /> : slots.map(([x, y], i) => (
          <div className="pool-print wall-card" key={games[i]?.appid ?? 'blank-' + i}
            style={{ '--x': x, '--y': y } as CSSProperties}>
            {games[i] ? <PosterArt game={games[i]} /> : (
              <svg className="pool-blank" viewBox="0 0 160 92" fill="none" stroke="currentColor">
                <path d="M4 4H156V88H4ZM12 46H148M80 9V83M80 14L112 46L80 78L48 46Z" />
                <circle cx="80" cy="46" r="23" /><circle cx="80" cy="46" r="19" strokeDasharray="1 4" />
                <path fill="currentColor" d="M80 27Q81 45 95 46Q81 47 80 65Q79 47 65 46Q79 45 80 27Z"/>
              </svg>
            )}
          </div>
        ))}
      </div>
    </div>
  );
});

type Props = {
  pools: readonly Pool[];
  current?: Pool;
  prefs: Preferences;
  quotes: ReturnType<typeof createQuoteRotator>;
  groups?: Group[];
  games: GameView[];
  count: number;
  countLabel: '本轮可抽' | '本轮剩余' | '新一轮可抽';
  busy: boolean;
  paused?: boolean;
  date: string;
  onPool: (id: PoolId, group?: number) => void;
  onApply: (prefs: Preferences) => void;
  onOpen: (panel: 'scenes' | 'history' | 'filters' | 'empty') => void;
  children: ReactNode;
  context?: ReactNode;
};

export function PoolBanner({
  pools, current, prefs, quotes, groups, games, count, countLabel, busy, paused = false, date, onPool, onApply, onOpen, children, context,
}: Props) {
  const [dialog, show] = useState<'directory' | 'confessions' | 'odds' | null>(null);
  const markers = useRef<HTMLDivElement>(null);
  const close = () => show(null);
  const scene = currentScene(prefs);
  const id = current?.id ?? 'any';
  const daily = id === 'daily_fortune';
  const almanac = useAlmanac(daily ? date : undefined);
  // Midnight and pool switches can remove a focused suggestion. Space on the
  // unfocused page would draw a batch instead of activating a control.
  const summaryFocus = useRef<HTMLElement>(null);
  useLayoutEffect(() => {
    const previous = summaryFocus.current;
    if (busy || !previous || document.activeElement !== document.body) return;
    summaryFocus.current = null;
    const target = previous.isConnected ? previous : markers.current?.querySelector<HTMLButtonElement>('button[aria-current]');
    target?.focus({ preventScroll: true });
  }, [almanac, busy, id]);

  const { mood, accent, ink, tag, material, prefix, label } = poolArt[id];
  const previous = adjacentPool(pools, current, -1);
  const next = adjacentPool(pools, current, 1);
  const scope = id === 'custom_collection' ? '仅从所选分组中抽取'
    : prefs.equal && !scene.installed ? '当前筛选范围内等概率抽取'
    : current?.id === 'any' ? '不限游戏类型 · 未玩过权重 ×' + prefs.factors.fresh
    : scene.description || scene.rules.length + ' 条偏好';
  const index = pools.findIndex(pool => pool.id === current?.id);
  const missingGroup = id === 'custom_collection' && !groups?.some(g => g.id === prefs.scope?.include[0]);
  const jump = (target: PoolId) => {
    if (busy) return;
    close();
    if (current?.id !== target || missingGroup) onPool(target);
  };
  const empty = !count && countLabel !== '新一轮可抽' && (
    <div className="bl-empty">
      <strong>没有符合条件的游戏</strong>
      <button onClick={() => onOpen('filters')}>调整筛选</button>
      <button onClick={() => onOpen('empty')}>查看原因</button>
    </div>
  );
  const summary = (
    <span className="bl-count">{prefs.equal ? '完全随机' : '智能加权'} · {countLabel} <b>{count}</b> 款</span>
  );
  const hints = <div className="pool-context" aria-live="polite">{context}</div>;
  return (
    <>
      <section className="pool-banner" data-pool={current?.id ?? 'custom'} aria-label="卡池海报" tabIndex={-1}
        style={{ '--mood': mood, '--mood-2': accent, '--mood-ink': ink, '--mood-tag': tag } as CSSProperties}>
        <CoverWall games={games} lowPerf={!!prefs.lowPerf} paused={paused || dialog !== null} />
        <div className="pool-illustration" aria-hidden="true">
          <div className="fog-layer" />
          <div className="mood-aura" />
          <div className="beam-layer" />
          <PoolMotif id={id} />
        </div>
        <div className="pool-head">
          <nav aria-label="卡池导航">
            <button type="button" className="pool-index" aria-haspopup="dialog" onClick={() => show('directory')}>
              <Grid2X2 aria-hidden="true" />卡池目录
            </button>
            <span className="pool-number">{index < 0 ? (missingGroup ? '范围已空' : '自定义') : String(index + 1).padStart(2, '0') + ' / ' + pools.length}</span>
            <div className="pool-markers" ref={markers}>
              {pools.map(({ id: key, copy }) => (
                <button type="button" key={key} aria-current={current?.id === key ? 'page' : undefined}
                  title={copy.name + ' · ' + copy.subtitle} aria-label={copy.name} aria-disabled={busy}
                  onClick={() => jump(key)} />
              ))}
            </div>
          </nav>
          <button type="button" className="pool-log top-right-badge" data-testid="pool-confessions"
            aria-label="赛博忏悔录" aria-describedby="confession-hint" aria-haspopup="dialog" onClick={() => show('confessions')}>
            <span className="trb-sub" id="confession-hint"><Info aria-hidden="true" />跳过游戏的趣味规则</span>
            <span className="trb-pill">赛博忏悔录</span>
          </button>
        </div>
        <button type="button" className="pool-prev side-nav prev" aria-disabled={busy}
          aria-label="上一个卡池" aria-description={previous.copy.name} onClick={() => jump(previous.id)}>
          <ChevronsLeft aria-hidden="true" /><span className="side-nav-hint">{previous.copy.name}</span>
        </button>
        <div className="pool-copy left-hero">
          <div className="pool-sub-row">
            <span className="pool-eyebrow">{current?.copy.subtitle ?? '自定义情景'}</span>
            <span className="pool-style-label" lang="en">{current ? label : 'CUSTOM SCENE'}</span>
          </div>
          <PoolTitle id={current?.id} name={current?.copy.name ?? scene.name} officer={almanac?.officer} />
          <p className="pool-quote quote-box" data-qstyle={material}>
            {prefix && <span className="quote-prefix" aria-hidden="true">{prefix}</span>}
            {current ? <PoolQuote copy={current.copy} date={date} rotator={quotes} lowPerf={!!prefs.lowPerf} paused={!!dialog} /> :
              <span className="quote-text">{scene.description || scene.rules.length + ' 条偏好'}</span>}
          </p>
        </div>
        <button type="button" className="pool-next side-nav next" aria-disabled={busy}
          aria-label="下一个卡池" aria-description={next.copy.name} onClick={() => jump(next.id)}>
          <ChevronsRight aria-hidden="true" /><span className="side-nav-hint">{next.copy.name}</span>
        </button>
        <div className="pool-bottom"
          onFocus={e => { summaryFocus.current = e.target.closest('.pool-summary') ? e.target : null; }}
          onBlur={e => {
            // A native dialog can return focus while React events are suspended.
            if (e.relatedTarget instanceof HTMLElement && e.relatedTarget.closest('dialog')) return;
            if (e.target.isConnected && !e.target.matches(':disabled')) summaryFocus.current = null;
          }}>
          {daily ? (
            <TodaySlip data={almanac} busy={busy} onJump={jump} onOdds={() => show('odds')}>
              {summary}
              {empty}
              {hints}
            </TodaySlip>
          ) : (
            <div className="pool-summary bottom-left-card">
              <div className="bl-head">
                <span className="bl-tag">卡池范围</span>
                {summary}
              </div>
              {id === 'custom_collection' && !!groups?.length &&
                <select aria-label="切换自定义分组" aria-disabled={busy} value={missingGroup ? '' : prefs.scope?.include[0]}
                  onMouseDown={e => { if (busy) e.preventDefault(); }}
                  onKeyDown={e => { if (busy && e.key !== 'Tab') e.preventDefault(); }}
                  onChange={e => { if (!busy) onPool('custom_collection', Number(e.target.value)); }}>
                  {missingGroup && <option value="" disabled>请选择分组</option>}
                  {groups.map(g => <option key={g.id} value={g.id}>{g.name}</option>)}
                </select>}
              {missingGroup ? (
                <div className="bl-empty">
                  <strong>当前范围内没有本组游戏</strong>
                  <button disabled={busy} onClick={() => jump('any')}>移除分组范围</button>
                </div>
              ) : empty || <span className="bl-scope" title={scope}>{scope}</span>}
              {hints}
              <button type="button" className="pool-details bl-odds-btn" aria-haspopup="dialog" onClick={() => show('odds')}>
                <Play fill="currentColor" aria-hidden="true" />卡池详情与概率公示
              </button>
            </div>
          )}
          {children}
        </div>
      </section>
      {dialog === 'directory' && (
        <PoolDirectory pools={pools} current={current} prefs={prefs} onPool={jump} onClose={close}
          onManage={() => { close(); onOpen('scenes'); }}
          onApply={value => { close(); onApply(value); }} />
      )}
      {dialog === 'confessions' && (
        <PoolConfessions onClose={close} onHistory={() => { close(); onOpen('history'); }} />
      )}
      {dialog === 'odds' && <PoolOdds games={games} equal={prefs.equal} onClose={close}
        daily={daily} almanac={almanac} />}
    </>
  );
}
