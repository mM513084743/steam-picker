import { memo, useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { BookOpenText, ChevronsLeft, ChevronsRight, Grid2X2, Play, Sparkles, Zap } from 'lucide-react';
import { currentScene, type Preferences } from '../../core/batch';
import type { Group } from '../../core/groups';
import type { GameView } from '../../shared/types';
import type { createQuoteRotator, SceneCopy } from '../lib/sceneCopy';
import { adjacentPool, drawTiers, poolArt, type DrawMode, type Pool, type PoolId } from '../lib/poolBanner';
import { Art } from '../pages/PickerPanels';
import { PoolMotif, WaxSeal } from './PoolMotif';
import { PoolConfessions, PoolDirectory, PoolOdds } from './PoolModals';
import './poolBanner.css';

export function DrawControls({ mode, onMode, onDraw, disabled }: {
  mode: DrawMode;
  onMode: (mode: DrawMode) => void;
  onDraw: (size: number) => void;
  disabled: boolean;
}) {
  return (
    <div className="pool-draw">
      <div className="pool-mode" role="group" aria-label="抽卡模式">
        <button type="button" aria-pressed={mode === 'immersive'} onClick={() => onMode('immersive')}>
          <Sparkles aria-hidden="true" />沉浸
        </button>
        <button type="button" aria-pressed={mode === 'quick'} onClick={() => onMode('quick')}>
          <Zap aria-hidden="true" />快速
        </button>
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
    const motion = window.matchMedia('(prefers-reduced-motion: reduce)');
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

  return <p className="pool-quote">{line}</p>;
}

// The first (highest-weight) cover stays in the clear centre even in tiny libraries.
const slots = [[0, 0], [0, -1], [1, 0], [-1, 0], [0, 1], [1, -1], [-1, -1], [1, 1], [-1, 1]];
const CoverWall = memo(function CoverWall({ games }: { games: GameView[] }) {
  return (
    <div className="pool-wall" aria-hidden="true">
      <div className="pool-print-grid">
        {slots.map(([x, y], i) => (
          <div className="pool-print" key={games[i]?.appid ?? 'blank-' + i}
            style={{ '--x': x, '--y': y } as CSSProperties}>
            {games[i] ? <Art game={games[i]} /> : (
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
  date?: string;
  onPool: (id: PoolId, group?: number) => void;
  onApply: (prefs: Preferences) => void;
  onOpen: (panel: 'scenes' | 'history' | 'filters' | 'empty') => void;
  children: ReactNode;
  context?: ReactNode;
};

export function PoolBanner({
  pools, current, prefs, quotes, groups, games, count, countLabel, busy, date, onPool, onApply, onOpen, children, context,
}: Props) {
  const [dialog, show] = useState<'directory' | 'confessions' | 'odds' | null>(null);
  const close = () => show(null);
  const scene = currentScene(prefs);
  const id = current?.id ?? 'any';
  const { light, ink, glow, material, seal } = poolArt[id];
  const index = pools.findIndex(pool => pool.id === current?.id);
  const missingGroup = id === 'custom_collection' && !groups?.some(g => g.id === prefs.scope?.include[0]);
  const jump = (target: PoolId) => {
    if (busy) return;
    close();
    if (current?.id !== target || missingGroup) onPool(target);
  };
  const step = (by: -1 | 1) => jump(adjacentPool(pools, current, by).id);
  return (
    <>
      <section className="pool-banner" data-pool={current?.id ?? 'custom'} data-material={material}
        aria-label="卡池海报" tabIndex={-1} style={{ '--pool-light': light, '--pool-ink': ink, '--pool-glow': glow } as CSSProperties}>
        <div className="pool-illustration" aria-hidden="true" key={id}>
          <PoolMotif id={id} />
        </div>
        <CoverWall games={games} />
        <div className="pool-head">
          <nav aria-label="卡池导航">
            <button type="button" className="pool-index" aria-haspopup="dialog" onClick={() => show('directory')}>
              <Grid2X2 aria-hidden="true" />卡池目录
            </button>
            <span className="pool-number">{index < 0 ? (missingGroup ? '范围已空' : '自定义') : String(index + 1).padStart(2, '0') + ' / ' + pools.length}</span>
            <div className="pool-markers">
              {pools.map(({ id: key, copy }) => (
                <button type="button" key={key} aria-current={current?.id === key ? 'page' : undefined}
                  title={copy.name + ' · ' + copy.subtitle} aria-label={copy.name} aria-disabled={busy}
                  onClick={() => jump(key)} />
              ))}
            </div>
          </nav>
          <button type="button" className="pool-log" aria-haspopup="dialog" onClick={() => show('confessions')}>
            <BookOpenText aria-hidden="true" />赛博忏悔录
          </button>
        </div>
        <button type="button" className="pool-prev" aria-disabled={busy} aria-label="上一个卡池" onClick={() => step(-1)}>
          <ChevronsLeft />
        </button>
        <div className="pool-copy">
          <div className="pool-kicker">{current?.copy.subtitle ?? '自定义情景'}</div>
          <div className="pool-title" key={scene.id + id}>
            <h2 aria-live="polite" title={current ? undefined : scene.name}>{current?.copy.name ?? scene.name}</h2>
            {current && seal && <span className="pool-seal" aria-hidden="true">
              {id === 'custom_collection' && <WaxSeal />}{seal}
            </span>}
          </div>
          {current ? <PoolQuote copy={current.copy} date={date} rotator={quotes} lowPerf={!!prefs.lowPerf} paused={!!dialog} /> :
            <p className="pool-quote">{scene.description || scene.rules.length + ' 条偏好'}</p>}
          <div className="pool-summary">
            {current?.id === 'custom_collection' && !!groups?.length &&
              <select aria-label="切换自定义分组" aria-disabled={busy} value={missingGroup ? '' : prefs.scope?.include[0]}
                onMouseDown={e => { if (busy) e.preventDefault(); }}
                onKeyDown={e => { if (busy && e.key !== 'Tab') e.preventDefault(); }}
                onChange={e => { if (!busy) onPool('custom_collection', Number(e.target.value)); }}>
                {missingGroup && <option value="" disabled>请选择分组</option>}
                {groups.map(g => <option key={g.id} value={g.id}>{g.name}</option>)}
              </select>}
            {missingGroup ? (
              <>
                <strong>当前范围内没有本组游戏</strong>
                <button disabled={busy} onClick={() => jump('any')}>移除分组范围</button>
              </>
            ) : count || countLabel === '新一轮可抽' ? (
              <span>{prefs.equal ? '完全随机' : '智能加权'} <span aria-hidden="true">·</span> {countLabel} <b>{count}</b> 款</span>
            ) : (
              <>
                <strong>没有符合条件的游戏</strong>
                <button onClick={() => onOpen('filters')}>调整筛选</button>
                <button onClick={() => onOpen('empty')}>查看原因</button>
              </>
            )}
          </div>
          <div className="pool-context" aria-live="polite">{context}</div>
        </div>
        <button type="button" className="pool-next" aria-disabled={busy} aria-label="下一个卡池" onClick={() => step(1)}>
          <ChevronsRight />
        </button>
        <div className="pool-bottom">
          <button type="button" className="pool-details" aria-haspopup="dialog" onClick={() => show('odds')}>
            <Play fill="currentColor" aria-hidden="true" />卡池详情与概率公示
          </button>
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
      {dialog === 'odds' && <PoolOdds games={games} equal={prefs.equal} onClose={close} />}
    </>
  );
}
