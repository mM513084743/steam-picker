import './picker.css';
import { manualMembership } from '../../core/groups';
import { initialHistoryView, PickerHistory } from './PickerHistory';
import { localDay, type Rarity } from '../../core/cardRarity';
import { libraryPreferences, type LibraryDraw } from '../../core/libraryOverview';
import { PackReveal } from './PackReveal';
import { ImmersivePackModal } from './ImmersivePackModal';
import { createStagePainter } from '../fx/stageBackdrop';
import { EndfieldPassCanvas } from './EndfieldPassCanvas';
import { SceneQuoteBanner } from '../components/SceneQuoteBanner';
import { PoolBanner, DrawControls } from '../components/PoolBanner';
import { activePool, adjacentPool, leadingGames, poolDirectory, savedDrawMode, selectPool, type DrawMode, type DrawPresentation, type PoolId } from '../lib/poolBanner';
import { advanceRound, applyBatch, drawRules, planDraw, restorePreferences, roundPool, visibleBatch } from '../../core/pickerRound';
import { createQuoteRotator, type createSceneQuoteSession } from '../lib/sceneCopy';
import { badges, RatingBadge, type DetailContext } from '../components/Showcase';
import { THEME_BUNDLES, resolveActiveTheme, type ThemeBundle } from '../fx/themeBundles';
import { soundEngine } from '../fx/soundEngine.js';
import { runThemeRipple } from '../fx/themeRipple.js';
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import {
  ArrowLeft,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Check,
  CircleHelp,
  Dices,
  Download,
  Search,
  Lock,
  LockOpen,
  Monitor,
  MoreHorizontal,
  Play,
  RefreshCw,
  Settings2,
  SlidersHorizontal,
  Sparkles,
  Undo2,
  X,
} from 'lucide-react';
import {
  currentScene,
  emptyFilters,
  normal,
  rankPool,
  recentBatchLimit,
  retainBatches,
  type Batch,
  type Command,
  type Personal,
  type PickState,
  type Preferences,
} from '../../core/batch';
import type { GameView, LibraryResponse, PickerMeta } from '../../shared/types';
import { getApi, cleanError } from '../api';
import { formatPlaytime, ownershipLabel } from '../lib/format';
import { useToast } from '../components/Toast';
import { usePickerShortcuts } from './pickerShortcuts';
import { initialPreferences } from './pickerLegacy';
import { Settings } from './PickerSettings';
import { Art, PosterArt, Skyline, Panel, FeedbackMenu, Manage, type Feedback } from './PickerPanels';

const titles = {
  filters: '筛选游戏',
  weights: '抽卡偏好',
  history: '抽卡历史',
  scenes: '情景管理',
  feedback: '更多操作',
  manage: '排除与推荐管理',
  empty: '为什么没有符合条件的游戏？',
  help: '键盘快捷键',
};
type Tab = keyof typeof titles;
type Props = {
  sceneQuotes: ReturnType<typeof createSceneQuoteSession>;
  dailyBatches: Set<string>;
  fromLibrary?: LibraryDraw;
  origin?: number;
  back?: () => void;
  library: LibraryResponse;
  refreshKey: number;
  onOpenGame: (context: DetailContext) => void;
  onGoSync: () => void;
  onMinimal: () => void;
  onSetPlaytimeTrusted: (trusted: boolean) => void;
  onChanged: () => void;
};
function lockCount(profile: number) {
  try { return Math.min(3, Math.max(0, Number(localStorage.getItem('picker.locks.' + profile)) || 0)); }
  catch { return 0; }
}
function savedMode(profile: number): DrawMode {
  try { return savedDrawMode(localStorage.getItem('picker.drawMode.' + profile)); }
  catch { return 'normal'; }
}

const seconds = () => Math.floor(Date.now() / 1000);
const noIds: number[] = [];
export function PickerPage(props: Props) {
  const api = getApi(),
    toast = useToast(),
    profile = props.library.profile.id;
  const [data, setData] = useState<{ state: PickState; meta: PickerMeta } | null>(null);
  const [error, fail] = useState('');
  useEffect(() => {
    let live = true;
    Promise.all([api.batchCommand(profile, { op: 'load' }), api.getPickerMeta()])
      .then(([state, meta]) => {
        if (!live || !state || meta.activeProfileId !== profile) return;
        if (!state.prefs) {
          state.prefs = initialPreferences(profile, true);
          void api
            .batchCommand(profile, { op: 'prefs', value: state.prefs })
            .catch((e) => toast(cleanError(e), 'error'));
        }
        setData({ state, meta });
      })
      .catch((e) => {
        if (live) fail(cleanError(e));
      });
    return () => {
      live = false;
    };
  }, [profile, props.refreshKey]);
  if (error)
    return (
      <div className="page-scroll">
        {error}
        <button
          className="btn"
          onClick={() => {
            fail('');
            props.onChanged();
          }}
        >
          重试
        </button>
      </div>
    );
  return data ? (
    <Picker {...props} initial={data.state} meta={data.meta} />
  ) : (
    <div className="page-scroll">正在读取抽卡偏好……</div>
  );
}
function Picker({
  sceneQuotes,
  dailyBatches,
  fromLibrary,
  origin,
  back,
  library,
  initial,
  meta,
  onOpenGame,
  onChanged,
  onGoSync,
  onMinimal,
  onSetPlaytimeTrusted,
}: Props & { initial: PickState; meta: PickerMeta }) {
  const api = getApi(),
    notify = useToast(),
    profile = library.profile.id;
  // Direct draws own their scope for this session. Plans still capture the displayed scope.
  const [store, setStore] = useState<PickState>(() =>
    fromLibrary ? {...initial, prefs: libraryPreferences(initial.prefs)} :
    origin
      ? { ...initial, prefs: { ...initial.prefs!, scope: { include: [origin], exclude: [], all: false } } }
      : initial,
  );
  useEffect(() => {
    setStore(prev => {
      const history = retainBatches(initial.history, prev.history.slice(recentBatchLimit));
      const prefs = fromLibrary ? prev.prefs : origin
        ? { ...initial.prefs!, scope: prev.prefs?.scope } : initial.prefs;
      return { ...initial, history, prefs };
    });
  }, [initial, origin, fromLibrary]);
  const persistent = (prefs: Preferences): Preferences => {
    const saved = initial.prefs!;
    if (fromLibrary) return {
      ...prefs, scope:saved.scope, filters:saved.filters, scene:saved.scene,
      minScore:saved.minScore, goal:saved.goal, time:saved.time,
    };
    return origin ? { ...prefs, scope: saved.scope } : prefs;
  };
  const p = store.prefs!,
    scene = currentScene(p);
  const [mode, setMode] = useState(() => savedMode(profile));
  const [browsing, browse] = useState(false);
  const [posterQuotes] = useState(() => createQuoteRotator());
  const [entering, setEntering] = useState(!!(fromLibrary || origin));
  // Migrate old immersive preferences without persisting a one-off pack opening.
  useEffect(() => {
    try { localStorage.setItem('picker.drawMode.' + profile, mode); } catch { /* session only */ }
  }, [profile, mode]);
  const [restoredOutside, setRestoredOutside] = useState(false);
  const rangeIds = useMemo(() => fromLibrary && !restoredOutside ? new Set(fromLibrary.ids) : null,
    [fromLibrary, restoredOutside]);
  const candidates = useMemo(() => rangeIds ? library.games.filter(g => rangeIds.has(g.appid)) : library.games,
    [library.games, rangeIds]);
  const { pools, collections } = useMemo(() => poolDirectory(candidates, store.groups), [candidates, store.groups]);
  const [almanacActive, setAlmanacActive] = useState(() =>
    !origin && !fromLibrary && activePool(p, true)?.id === 'daily_fortune');
  const current = activePool(p, almanacActive);
  function switchPool(id: PoolId, group?: number) {
    const value = selectPool(p, id, collections, group);
    // Keep the incoming group when layering a scene over a group-page draw.
    const keepOrigin = origin && current?.id === 'custom_collection' && value.scene !== 'any' &&
      collections.some(g => g.id === p.scope?.include[0]);
    apply(keepOrigin ? { ...value, scope: p.scope } : value, id === 'daily_fortune');
  }
  const [tab, open] = useState<Tab | null>(null),
    [menu, target] = useState(0);
  const [historyView, setHistoryView] = useState(initialHistoryView);
  const lockQueue = useRef<number[] | null>(null);
  const [lockUses, setLockUses] = useState(() => lockCount(profile));
  const [roundSeen, markSeen] = useState<number[]>([]);
  const [timeline, setTimeline] = useState<(string | null)[]>([]),
    [pos, go] = useState(-1);
  const [skips, skipIds] = useState<number[]>([]);
  const [selected, select] = useState(0),
    [final, finish] = useState(false),
    [hover, light] = useState(0);
  const [now, tick] = useState(seconds),
    [operation, setOperation] = useState<'write' | 'locks' | null>(null),
    pending = useRef(false);
  const busy = operation !== null;
  const lockBlocked = operation === 'write';
  const [undo, setUndo] = useState<{ msg: string; run: () => void } | null>(null);
  const [lockHintUntil, setLockHintUntil] = useState(0);
  const [motion, animate] = useState<boolean | ThemeBundle>(false),
    [revealPhase, setRevealPhase] = useState<'idle' | 'emerging' | 'fanning'>('idle'),
    [flippedIds, setFlippedIds] = useState<number[]>([]),
    [immersivePack, setImmersivePack] = useState<{ key: string; grades: Rarity[]; games: GameView[] }>();
  const immersiveClosed = useRef(false);
  const [paintStage] = useState(createStagePainter);
  const flipTimers = useRef<number[]>([]);
  const activeTheme = resolveActiveTheme(p.pack);
  const revealSpeed = Math.min(2, Math.max(0.25, p.revealSpeed ?? 0.85));
  const foilMode = p.foilMode ?? 'vivid';
  const timer = useRef(0),
    motionTimer = useRef(0);
  // Only batch keys belong to this round. A null entry marks an exhausted replacement.
  const batch = store.history.find(h => h.key === timeline[pos]);
  const batchKey = batch?.key;
  const sceneCopy = current?.copy ?? null;
  const today = localDay(new Date());
  const quoteDay = sceneCopy?.id === 'daily_fortune' && batch ? localDay(new Date(batch.at * 1000)) : undefined;
  const [quote, setQuote] = useState<string | null>(null);
  useLayoutEffect(() => {
    if (!browsing) setQuote(batchKey ? sceneQuotes.read(sceneCopy, batchKey, quoteDay) : null);
  }, [sceneQuotes, sceneCopy, batchKey, quoteDay, browsing]);
  const seen = pos >= 0 ? roundSeen : noIds;
  // History and game management always resolve against the full profile.
  const byId = useMemo(() => new Map(library.games.map((g) => [g.appid, g])), [library.games]);
  const { cards, locks: activeLocks } = useMemo(
    () => visibleBatch(batch, byId, p, store.personal, skips, now),
    [batch, byId, p, store.personal, skips, now],
  );
  const picked = byId.get(selected),
    selectedVisible = !!picked && cards.some((x) => x.id === selected);
  const lockHint = lockHintUntil && activeLocks.length
    ? '当前已锁定 ' + activeLocks.length + ' 张，可先解锁或选更多张数' : '';
  const pool = useMemo(
    () => rankPool(candidates, p, store.personal, store.recent, now, store.groups),
    [candidates, p, store.personal, store.recent, now, store.groups],
  );
  const { remaining, total, nextPool } = useMemo(
    () => roundPool(pool.items, seen, activeLocks), [pool.items, seen, activeLocks],
  );
  const poster = browsing || !cards.length;
  const newRound = pos >= 0 && !remaining.length && !!pool.items.length;
  const countLabel = newRound ? '新一轮可抽' : pos < 0 ? '本轮可抽' : '本轮剩余';
  const featured = useMemo(() => poster && !entering
    ? leadingGames(nextPool).map(item => byId.get(item.id)!)
    : [], [poster, entering, nextPool, byId]);
  const main = useRef<HTMLElement>(null);
  const view = immersivePack || entering ? 'pending' : final && selectedVisible ? 'final' : poster ? 'poster' : 'results';
  const previousView = useRef(view);
  useLayoutEffect(() => {
    if (previousView.current === view) return;
    previousView.current = view;
    if (view === 'pending') return;
    main.current?.querySelector<HTMLElement>('.pool-banner, .pk-stage, .pk-final')?.focus({ preventScroll: true });
  }, [view]);
  const menuGame = byId.get(menu);
  const bg =
    final && selectedVisible
      ? selected
      : cards.some((x) => x.id === hover)
        ? hover
        : selectedVisible
          ? selected
          : cards[0]?.id;
  const warm = p.backdrop === 'dynamic' ? cards.map((x) => x.id).join(',') : '';
  // Reuse detached loaders. Removing src on every draw creates fallback shadow DOM.
  const heroLoaders = useRef<HTMLImageElement[]>([]);
  useEffect(() => {
    const ids = warm ? warm.split(',') : [];
    const images = heroLoaders.current;
    ids.forEach((id, index) => {
      const img = images[index] ??= new Image();
      img.src = 'steamcover://hero/' + id + '?warm';
    });
    images.length = ids.length;
  }, [warm]);
  const range = [...(p.scope?.include ?? []), ...(p.scope?.exclude ?? [])];
  const filterCount =
    p.filters.tagIds.length +
    p.filters.excludeTagIds.length +
    [
      !!p.minScore,
      p.time !== '不限',
      p.goal && p.goal !== 'any',
      p.filters.source !== 'all',
      p.filters.install !== 'all',
      p.filters.play !== 'all',
      p.filters.includeCompleted,
      range.length,
    ].filter(Boolean).length;
  const reduced = !!p.lowPerf || window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  useEffect(() => {
    document.documentElement.dataset.theme = activeTheme;
    document.documentElement.dataset.perf = p.lowPerf ? 'low' : 'normal';
    document.body.dataset.theme = activeTheme;
    document.body.dataset.foil = foilMode;
    try {
      localStorage.setItem('steam-picker.perf.' + profile, document.documentElement.dataset.perf);
      localStorage.setItem('steam-picker.sound.' + profile, p.sound ? 'on' : 'off');
      localStorage.setItem('steam-picker.theme.' + profile, activeTheme);
      localStorage.setItem('steam-picker.foil.' + profile, foilMode);
    } catch {}
    soundEngine.setEnabled(p.sound);
    soundEngine.setTheme(activeTheme);
  }, [activeTheme, foilMode, p.sound, p.lowPerf, profile]);
  const clearFlipTimers = useCallback(() => {
    flipTimers.current.forEach((id) => window.clearTimeout(id));
    flipTimers.current = [];
  }, []);

  const settleAllCards = useCallback(() => {
    clearFlipTimers();
    setRevealPhase('idle');
    setFlippedIds([]);
  }, [clearFlipTimers]);

  const startCardFanAndFlip = useCallback(
    (cardIds: number[]) => {
      clearFlipTimers();
      if (!cardIds.length || reduced || !p.motion) {
        setRevealPhase('idle');
        setFlippedIds([]);
        return;
      }
      setRevealPhase('fanning');
      setFlippedIds([]);
      // Endfield standard pack keeps 1:2 sealed passes face-down until manually clicked (or skipped via button/Space)
      if (activeTheme === 'endfield' && p.motion >= 600) {
        return;
      }
      const cardInv = 1 / Math.max(0.25, revealSpeed);
      const motionScale = p.motion < 600 ? 0.28 : 1;
      const baseHold = Math.round(560 * cardInv * motionScale);
      const rawStep = Math.round(210 * cardInv * motionScale);
      const maxSpan = Math.round(760 * motionScale);
      const stepDelay =
        cardIds.length > 1 ? Math.min(rawStep, Math.round(maxSpan / (cardIds.length - 1))) : 0;
      const settleTail = Math.round(420 * cardInv * motionScale);
      cardIds.forEach((cid, idx) => {
        const tid = window.setTimeout(() => {
          setFlippedIds((prev) => (prev.includes(cid) ? prev : [...prev, cid]));
          if (p.sound) soundEngine.playCardFlip(activeTheme);
          if (idx === cardIds.length - 1) {
            const doneTid = window.setTimeout(() => {
              setRevealPhase('idle');
              setFlippedIds([]);
            }, settleTail);
            flipTimers.current.push(doneTid);
          }
        }, baseHold + idx * stepDelay);
        flipTimers.current.push(tid);
      });
    },
    [activeTheme, clearFlipTimers, p.motion, p.sound, reduced, revealSpeed],
  );

  const cardsRef = useRef<number[]>([]);
  cardsRef.current = cards.map((c) => c.id);

  const handlePackEmerge = useCallback(() => {
    startCardFanAndFlip(cardsRef.current);
  }, [startCardFanAndFlip]);

  const handlePackFinish = useCallback(
    (skipped?: boolean) => {
      animate(false);
      if (skipped) {
        settleAllCards();
      }
    },
    [settleAllCards],
  );

  useEffect(() => {
    const id = window.setInterval(() => tick(seconds()), 15000);
    return () => {
      clearInterval(id);
      clearTimeout(timer.current);
      clearTimeout(motionTimer.current);
      clearFlipTimers();
    };
  }, [clearFlipTimers]);
  useEffect(() => {
    if (!lockHintUntil) return;
    const id = window.setTimeout(() => setLockHintUntil(0), lockHintUntil - Date.now());
    return () => clearTimeout(id);
  }, [lockHintUntil]);
  useEffect(() => {
    if (!undo) return;
    const id = window.setTimeout(() => setUndo(null), 8000);
    return () => clearTimeout(id);
  }, [undo]);
  useEffect(() => {
    if (selected && !selectedVisible) {
      select(0);
      finish(false);
    }
  }, [selectedVisible, selected]);
  async function write(cmd: Command, failure: string) {
    try {
      await api.batchCommand(profile, cmd);
    } catch (error) {
      throw new Error(failure + cleanError(error));
    }
  }
  async function run(fn: () => Promise<void>, kind: 'write' | 'locks' = 'write') {
    if (pending.current) return;
    setOperation(kind);
    pending.current = true;
    try {
      await fn();
    } catch (e) {
      notify(cleanError(e), 'error');
    } finally {
      pending.current = false;
      setOperation(null);
    }
  }
  function resetSelection() {
    clearTimeout(motionTimer.current);
    setLockHintUntil(0);
    finish(false);
    browse(false);
    select(0);
    light(0);
    animate(false);
    settleAllCards();
    clearTimeout(timer.current);
    open(null);
  }
  function reset() {
    resetSelection();
    skipIds([]);
    markSeen([]);
    setTimeline([]);
    go(-1);
    setUndo(null);
  }
  function apply(value: Preferences, daily = almanacActive) {
    if (pending.current) return;
    const showDaily = daily && activePool(value, true)?.id === 'daily_fortune';
    function applied() {
      setAlmanacActive(showDaily);
      if (tab === 'history' && showDaily) {
        skipReveal();
        finish(false);
        browse(true);
      }
      open(null);
    }
    if (p === value || JSON.stringify(p) === JSON.stringify(value)) {
      applied();
      return;
    }
    const restart = drawRules(value) !== drawRules(p);
    void run(async () => {
      await write({ op: 'prefs', value: persistent(value) }, '设置未保存，请重试。');
      if (!p.sound && value.sound) {
        soundEngine.setEnabled(true);
        soundEngine.playUiClick(activeTheme);
      }
      setStore((s) => ({ ...s, prefs: value }));
      if (restart) reset();
      applied();
      tick(seconds());
    });
  }
  function visit(index: number) {
    if (pending.current) return;
    if (index < 0 || index >= timeline.length) return;
    setUndo(null);
    resetSelection();
    setAlmanacActive(dailyBatches.has(timeline[index] ?? ''));
    go(index);
  }
  function toggle(id: number) {
    if (!batch || motion || revealPhase !== 'idle' || (pending.current && !lockQueue.current)) return;
    setLockHintUntil(0);
    if (lockQueue.current) {
      lockQueue.current.push(id);
      return;
    }
    void run(async () => {
      const queue = [id];
      lockQueue.current = queue;
      let current = activeLocks;
      let uses = lockUses;
      try {
        // Each click builds on the last confirmed write, even before React renders it.
        while (queue.length) {
          const targetId = queue.shift()!;
          const next = !targetId ? [] : current.includes(targetId)
            ? current.filter(x => x !== targetId) : [...current, targetId];
          await write({ op: 'locks', key: batch.key, ids: next }, '锁定状态未保存，请重试。');
          current = next;
          setStore(s => ({ ...s, history: s.history.map(h => h.key === batch.key ? { ...h, locks: next } : h) }));
          if (targetId && next.includes(targetId) && uses < 3) {
            setLockUses(++uses);
            try { localStorage.setItem('picker.locks.' + profile, String(uses)); } catch { /* session only */ }
          }
        }
      } finally {
        lockQueue.current = null;
      }
    }, 'locks');
  }
  function reveal(full = false, nextIds: number[] = []) {
    if (p.sound) {
      soundEngine.setEnabled(true);
      soundEngine.setTheme(activeTheme);
      if (!full || reduced || p.motion < 600 || p.pack === 'off') {
        soundEngine.playThemeStage(activeTheme, 'reveal');
      }
    }
    if (!p.motion || reduced) return;
    clearTimeout(motionTimer.current);
    clearFlipTimers();
    if (full && p.motion >= 600 && p.pack !== 'off') {
      // Hold cards stacked back-facing behind the pack until onEmerge launches them outward!
      setRevealPhase('emerging');
      setFlippedIds([]);
      animate(activeTheme);
      return;
    }
    if (full && nextIds.length) {
      startCardFanAndFlip(nextIds);
      return;
    }
    animate(true);
    motionTimer.current = window.setTimeout(() => animate(false), Math.round(p.motion / revealSpeed));
  }
  async function draw({
    swap = 0, remove, presentation = 'normal', value = p,
  }: { swap?: number; remove?: 'feedback' | 'scene'; presentation?: DrawPresentation; value?: Preferences } = {}) {
    const plan = planDraw({
      candidates, byId, store, now, prefs: p, cards, locks: activeLocks, remaining, nextPool,
    }, { swap, remove: !!remove, value });
    if (plan.kind === 'locked') {
      setLockHintUntil(Date.now() + 4000);
      return;
    }
    if (plan.kind === 'exhausted') {
      notify('已没有新的候选游戏');
      return;
    }
    if (plan.kind === 'removed-last') {
      setTimeline((t) => [...t.slice(0, pos + 1), null]);
      go(pos + 1);
      resetSelection();
      return;
    }
    const { batch: next, shown, prefs } = plan;
    const note = remove === 'scene' ? '已从本情景排除，补卡未保存。可在「筛选 → 本情景的个人反馈」中恢复。'
      : remove === 'feedback' ? '补卡未保存，仍可撤销刚才的操作。'
      : batch ? '抽卡未保存，已保留原结果，请重试。' : '抽卡未保存，请重试。';
    await write({ op: 'batch', batch: next, shown, prefs: prefs && persistent(prefs) }, note);
    // The persisted scene remains "any". Remember the poster only for this
    // profile session, including history jumps after leaving the picker.
    const daily = activePool(value, almanacActive)?.id === 'daily_fortune';
    if (daily) dailyBatches.add(next.key);
    setAlmanacActive(daily);
    if (!remove) setUndo(null);
    const updated = advanceRound(plan, timeline, pos, seen);
    setStore(s => applyBatch(s, plan, updated.timeline));
    if (plan.restart) skipIds([]);
    markSeen(updated.seen);
    setTimeline(updated.timeline);
    go(updated.timeline.length - 1);
    resetSelection();
    tick(seconds());
    if (presentation === 'immersive') {
      if (!immersiveClosed.current) {
        setImmersivePack({ key: next.key, grades: next.items.map(x => x.rarity ?? 'N'), games: next.items.map(({ id }) => byId.get(id)!) });
      }
    } else if (presentation === 'quick') {
      if (value.sound) soundEngine.playThemeStage(resolveActiveTheme(value.pack), 'reveal');
    } else {
      reveal(!swap && !remove && !next.locks.length, next.items.map((x) => x.id));
    }
  }
  function choose(id: number) {
    if (pending.current) return;
    clearTimeout(timer.current);
    light(0);
    finish(false);
    select(selected === id ? 0 : id);
  }
  function decide() {
    if (!cards.length || pending.current) return;
    // R and the button share this path. Clearing the timers alone would leave the cards inert.
    if (motion || revealPhase !== 'idle') {
      clearTimeout(motionTimer.current);
      animate(false);
      settleAllCards();
    } else {
      reveal();
    }
    light(0);
    select(cards[Math.floor(Math.random() * cards.length)].id);
  }
  function closeImmersive() {
    immersiveClosed.current = true;
    setImmersivePack(undefined);
  }
  function confirm(id = selected) {
    if (!batch || !cards.some((x) => x.id === id)) return;
    void run(async () => {
      await write({ op: 'choose', id, key: batch.key }, '选择未保存，请重试。');
      setUndo(null);
      select(id);
      record('choose', id);
      // The zoomed game may differ from the one confirmed after paging in details.
      if (immersivePack?.key === batch.key) closeImmersive();
      finish(true);
    });
  }
  function record(kind: 'choose' | 'launch', id = selected) {
    if (!batch) return;
    const at = seconds();
    setStore((s) => ({
      ...s,
      recent: { ...s.recent, [id]: { ...s.recent[id], [kind]: at } },
      history: s.history.map((h) =>
        h.key === batch.key ? { ...h, [kind === 'choose' ? 'chosen' : 'launched']: id } : h,
      ),
    }));
  }
  function launchGameById(id: number, targetBatchKey = batch?.key) {
    const game = byId.get(id);
    if (!game) return;
    void run(async () => {
      const result = await api.launchGame(id, game.installed ? 'run' : 'install');
      if (!result.ok) throw Error(result.error || '无法调用 Steam');
      if (game.installed && targetBatchKey) {
        await write({ op: 'launch', id, key: targetBatchKey }, '已向 Steam 发送启动请求，但启动记录未保存。');
        record('launch', id);
      }
      notify(game.installed ? '已向 Steam 发送启动请求' : '已向 Steam 发送安装请求', 'success');
    });
  }
  function launch() {
    if (!batch || !selectedVisible) return;
    launchGameById(selected, batch.key);
  }
  function assignGroup(groupId: number) {
    const expected = manualMembership(store.groups ?? [], menu);
    const ids = expected.includes(groupId) ? expected.filter(id => id !== groupId) : [...expected, groupId];
    void run(async () => {
      const groups = await api.groups(profile, { op: 'assign', appid: menu, ids, expected }).catch(async error => {
        const latest = await api.groups(profile, { op: 'list' });
        setStore(s => ({ ...s, groups: latest }));
        throw error;
      });
      setStore((s) => ({ ...s, groups }));
      if (p.scope?.include.includes(groupId) || p.scope?.exclude.includes(groupId)) reset();
      notify('已更新所属分组');
    });
  }
  function more(id: number) {
    if (pending.current) return;
    target(id);
    open('feedback');
  }
  function rate(value: number) {
    const ratings = { ...p.votes?.[scene.id] };
    if (value) ratings[menu] = value;
    else delete ratings[menu];
    const prefs = { ...p, votes: { ...p.votes, [scene.id]: ratings } };
    void run(async () => {
      await write({ op: 'prefs', value: persistent(prefs) }, '情景偏好未保存，请重试。');
      setStore((state) => ({ ...state, prefs }));
      open(null);
      if (value === -1) {
        await draw({ swap: menu, remove: 'scene' });
        notify('已从「' + scene.name + '」排除，可在「筛选 → 本情景的个人反馈」中恢复');
      } else notify('已更新「' + scene.name + '」偏好，下次抽卡生效');
    });
  }
  function detail(id: number, compare = false) {
    open(null);
    onOpenGame(cards.some((c) => c.id === id) ? { id, items: cards, compare, pick: confirm } : { id });
  }
  function historyDetail(id: number, source?: Batch) {
    if (!byId.has(id)) return notify('游戏已移出本地库');
    open(null);
    onOpenGame({ id, items: source?.items, history: true });
  }
  const feedback: Feedback = (id, value, patch, skip = false) => {
    const game = byId.get(id)!;
    const previous = store.personal[id] ?? normal;
    const revert = patch
      ? {
          ...(patch.completed !== undefined ? { completed: game.completed } : {}),
          ...(patch.blacklisted !== undefined ? { blacklisted: game.blacklisted } : {}),
        }
      : undefined;
    const remove = skip || !!patch?.blacklisted || !!patch?.completed || (value.until ?? 0) > now;
    const change = async (v: Partial<Personal>, mark: typeof patch, failure: string) => {
      if (skip) return;
      await write({ op: 'personal', ids: [id], value: v, patch: mark }, failure);
      setStore((s) => ({ ...s, personal: { ...s.personal, [id]: { ...previous, ...v } } }));
      if (mark) await onChanged();
    };
    void run(async () => {
      await change(value, patch, '游戏状态未保存，请重试。');
      if (skip) skipIds((old) => [...old, id]);
      open(null);
      const action = {
        msg: skip ? '本轮跳过 · ' + game.name : game.name + (remove ? ' · 已移出本批' : ' · 已更新偏好'),
        run: () =>
          void run(async () => {
            await change(previous, revert, '未能撤销，刚才的操作仍然有效。');
            if (skip) skipIds(skips);
            setUndo(null);
            open(null);
            if (remove && cards.some((c) => c.id === id)) {
              const referenced = new Set(timeline);
              const prior = store.history.filter(h => referenced.has(h.key));
              setStore(s => ({ ...s, history: retainBatches(s.history, prior) }));
              markSeen(seen);
              setTimeline(timeline);
              go(pos);
              select(selected);
              finish(final);
            }
          }),
      };
      // Feedback already took effect. Start the full undo window after the
      // replacement finishes, even if that separate write fails.
      try {
        if (remove && cards.some((c) => c.id === id)) await draw({ swap: id, remove: 'feedback' });
      } finally {
        setUndo(action);
      }
    });
  };
  function outsideRange(h: Batch) {
    return !!rangeIds && h.items.some(x => byId.has(x.id) && !rangeIds.has(x.id));
  }
  function restore(h: Batch) {
    if (pending.current) return;
    const index = timeline.indexOf(h.key);
    if (index >= 0) return visit(index);
    if (!h.items.some((x) => byId.has(x.id))) return notify('这些游戏已不在当前库中');
    const config = restorePreferences(p, h);
    void run(async () => {
      await write({ op: 'prefs', value: persistent(config) }, '未能恢复这一批，请重试。');
      setUndo(null);
      if (outsideRange(h)) setRestoredOutside(true);
      setAlmanacActive(dailyBatches.has(h.key));
      setStore(s => ({ ...s, prefs: config, history: retainBatches(s.history, [h]) }));
      resetSelection();
      skipIds([]);
      markSeen(h.items.map((x) => x.id));
      setTimeline([h.key]);
      go(0);
      notify('已恢复这一批；被你移出或暂停推荐的游戏不会显示');
    });
  }
  // Both entry points consume a single real batch. Preference reloads must not draw again.
  const entered = useRef(false);
  useEffect(() => {
    if ((!fromLibrary && !origin) || entered.current) return;
    entered.current = true;
    if (!pool.items.length) {
      setEntering(false);
      return;
    }
    const presentation = fromLibrary ? (fromLibrary.immersive ? 'immersive' : 'normal') : mode;
    void run(() => draw({ presentation })).finally(() => setEntering(false));
  }, [fromLibrary, origin]);

  const revealing = !!motion || revealPhase !== 'idle';
  const canDrawImmersive = !busy && !revealing && !!pool.items.length && activeLocks.length < p.size;
  function drawNow(size: number, prefs = p, presentation: DrawPresentation = mode) {
    if (pending.current || revealing) return;
    if (presentation === 'immersive') {
      immersiveClosed.current = false;
      soundEngine.playUiClick(activeTheme);
    }
    const value = size === prefs.size ? prefs : { ...prefs, size };
    void run(() => draw({ value, presentation }));
  }
  function skipReveal() {
    clearTimeout(motionTimer.current);
    animate(false);
    settleAllCards();
  }
  const directDraw = (
    <DrawControls mode={mode} onMode={setMode} onDraw={size => drawNow(size)}
      disabled={busy || revealing || (!pool.items.length && !activeLocks.length)} />
  );
  usePickerShortcuts({
    blocked: !!tab || !!immersivePack || busy, poster, revealing, final,
    openHelp: () => open('help'),
    skip: skipReveal,
    cancel: () => { if (final) finish(false); else if (selected) select(0); },
    undo: undo?.run,
    draw: () => { if (pool.items.length) drawNow(p.size); },
    move: direction => {
      if (poster) switchPool(adjacentPool(pools, current, direction).id);
      else visit(pos + direction);
    },
    decide,
    choose: index => { if (cards[index]) choose(cards[index].id); },
  });
  const relaxations = () => {
    const options: [string, Preferences][] = [
      ['不限安装状态', { ...p, filters: { ...p.filters, install: 'all' } }],
      ['不限游玩状态', { ...p, filters: { ...p.filters, play: 'all' } }],
      ['放宽标签', { ...p, filters: { ...p.filters, tagIds: [], excludeTagIds: [] } }],
      ['自由抽卡', { ...p, scene: 'any' }],
      [
        '重置筛选',
        {
          ...p,
          scene: 'any',
          filters: emptyFilters,
          minScore: undefined,
          scope: undefined,
          goal: 'any',
          time: '不限',
        },
      ],
    ];
    return options.map(([label, v]) => {
      const n = rankPool(candidates, v, store.personal, store.recent, now, store.groups).items.length;
      return n ? (
        <button key={label} onClick={() => apply(v)}>
          {label} · 可抽卡 {n} 款
        </button>
      ) : null;
    });
  };
  const sceneBanner = sceneCopy && quote && (
    <SceneQuoteBanner variant="compact" copy={sceneCopy} quote={quote} />
  );
  const undoBar = undo && (
    <div className="pk-undo" role="status">
      <span title={undo.msg}>{undo.msg}</span>
      <button disabled={busy} onClick={undo.run}><Undo2 />撤销</button>
      <button aria-label="关闭" onClick={() => setUndo(null)}><X /></button>
    </div>
  );
  return (
    <div className="pk-page" data-testid="picker-page">
      {typeof motion === 'string' && (
        <PackReveal
          skin={motion}
          slow={p.motion === 1500}
          speed={revealSpeed}
          sound={p.sound}
          onEmerge={handlePackEmerge}
          finish={handlePackFinish}
        />
      )}
      {immersivePack && (
        <ImmersivePackModal
          paintStage={paintStage}
          initialTheme={activeTheme}
          batchKey={immersivePack.key}
          grades={immersivePack.grades}
          games={immersivePack.games}
          lowPerf={!!p.lowPerf}
          sound={p.sound}
          canDrawAgain={canDrawImmersive}
          drawSize={p.size}
          onDrawAgain={() => drawNow(p.size, p, 'immersive')}
          onLaunchGame={(id) => launchGameById(id, immersivePack.key)}
          onOpenDetail={(id) => detail(id)}
          onClose={closeImmersive}
        />
      )}
      <Skyline id={poster ? undefined : bg} mode={p.backdrop} />
      <main className="pk-main" ref={main}>
        <header className="pk-top">
          {!poster && !final && (
            <button className="pk-back-pool" disabled={busy} onClick={() => {
              skipReveal();
              light(0);
              browse(true);
            }}><ArrowLeft />换卡池</button>
          )}
          {(poster || final || rangeIds) && (
            <h1 className="pk-title" title={rangeIds ? fromLibrary!.label : undefined}>
              {final && selectedVisible ? '就玩这款' : rangeIds ? fromLibrary!.label : '今天玩什么？'}
            </h1>
          )}
          {!final && (
            <button type="button" className="pk-immersive-draw" data-testid="draw-immersive"
              title={`3D 沉浸撕包 · 当前 ${p.size} 连`} disabled={!canDrawImmersive}
              onClick={() => drawNow(p.size, p, 'immersive')}>
              <Sparkles aria-hidden="true" /><span>沉浸开包</span>
            </button>
          )}
          <div className="pk-toolbar">
            {fromLibrary && back && <button type="button" data-testid="return-library" title={fromLibrary.label} onClick={back}>
              <ChevronLeft />返回游戏库
            </button>}
            {back && !fromLibrary && <button onClick={back}><ChevronLeft />返回分组</button>}
            {!final && (
              <>
                {poster && !!cards.length && <button onClick={() => {
                  setAlmanacActive(!!batchKey && dailyBatches.has(batchKey));
                  browse(false);
                }}>返回本批</button>}
                {!!range.length && (
                  <button className="pk-scope" title="移除范围" disabled={busy} onClick={() => apply({ ...p, scope: undefined })}>
                    <span>{range.length === 1
                      ? (p.scope?.exclude.length ? '排除 ' : '') +
                        (store.groups?.find((g) => g.id === range[0])?.name ?? '分组已删除')
                      : range.length + ' 个分组'}</span> ×
                  </button>
                )}
                {!poster && cards.length > 1 && (
                  <button disabled={busy} onClick={() => detail(selectedVisible ? selected : cards[0].id, true)}>对比候选</button>
                )}
                <button className="pk-outline" aria-label="筛选" title="调整抽卡范围" onClick={() => open('filters')}>
                  <SlidersHorizontal />筛选 · <span data-testid="candidate-count" title={countLabel}>
                    {newRound && '新一轮 '}<span className="candidate-num">{nextPool.length}</span> 款
                  </span>
                  {filterCount > 0 && <span className="pk-filter-mark" title="已筛选" aria-hidden="true" />}
                </button>
              </>
            )}
            <button type="button" className="mode-shortcut" data-testid="enter-minimal"
              disabled={busy || !!motion || revealPhase !== 'idle' || !!immersivePack}
              title="切换到极简模式" onClick={onMinimal}>极简</button>
            <button type="button" className="pk-appearance-trigger" popoverTarget="picker-appearance" aria-label="外观">
              <span className="pk-theme-dot" aria-hidden="true" />
              {THEME_BUNDLES.find(b => b.key === activeTheme)?.label} <ChevronDown />
            </button>
            <div id="picker-appearance" popover="auto" className="pk-appearance">
                <div className="pk-theme-bar" role="group" aria-label="主题套装">
                  {THEME_BUNDLES.map((b) => (
                    <button
                      key={b.key}
                      type="button"
                      disabled={busy}
                      aria-pressed={activeTheme === b.key}
                      title={`${b.label} 主题与卡包`}
                      onClick={(e) => {
                        if (activeTheme === b.key && p.pack !== 'off') return;
                        settleAllCards();
                        soundEngine.playUiClick(b.key);
                        runThemeRipple(b.key, e.currentTarget, () => apply({ ...p, pack: b.key }), reduced);
                      }}
                    >
                      {b.shortLabel}
                    </button>
                  ))}
                </div>
                <label className="pk-badge">
                  角标{' '}
                  <select
                    aria-label="卡牌角标"
                    value={p.badge ?? 'total'}
                    disabled={busy}
                    onChange={(e) => apply({ ...p, badge: e.target.value as Preferences['badge'] })}
                  >
                    {Object.entries(badges).map(([id, label]) => (
                      <option key={id} value={id}>
                        {label}
                      </option>
                    ))}
                  </select>
                </label>
                <label title="同时控制沉浸开包和 3D 收藏架音效">抽卡音效<input type="checkbox" disabled={busy} checked={p.sound}
                  onChange={e => apply({ ...p, sound: e.target.checked })} /></label>
                <label>低性能模式<input type="checkbox" disabled={busy} checked={!!p.lowPerf}
                  onChange={e => apply({ ...p, lowPerf: e.target.checked })} /></label>
            </div>
            <button onClick={() => open('weights')}><Settings2 />抽卡偏好</button>
            <button onClick={() => open('history')}><Search />抽卡历史</button>
            <button
              type="button"
              aria-label="快捷键与帮助"
              title="键盘快捷键"
              onClick={() => open('help')}
            >
              <CircleHelp />
            </button>
          </div>
        </header>
        {final && selectedVisible ? (
          <div className="pk-final" tabIndex={-1} role="region" aria-label="本次选择">
            <div className="pk-feature">
              <Art key={selected} game={picked} />
              <div>
                <small>{batch?.scene.name} · 本次选择</small>
                <h2>{picked.name}</h2>
                <p>{picked.nameOriginal !== picked.name ? picked.nameOriginal : ''}</p>
                <p>
                  {picked.installed ? '已安装' : '未安装'} ·{' '}
                  {formatPlaytime(picked.playtimeMinutes, picked.playtimeSource)}
                </p>
                <p>{cards.find((x) => x.id === selected)?.reasons.join(' · ')}</p>
              </div>
            </div>
            <div className="pk-actions">
              <button className="pk-primary" disabled={busy} onClick={launch}>
                {picked.installed ? <><Play />启动游戏</> : <><Download />安装游戏</>}
              </button>
              <button className="pk-outline" onClick={() => detail(selected)}>
                查看详情
              </button>
              <button onClick={() => finish(false)}>返回本批</button>
            </div>
            {undoBar}
          </div>
        ) : poster && entering ? (
          <p role="status">正在抽卡……</p>
        ) : poster ? (
          <PoolBanner pools={pools} current={current} prefs={p} quotes={posterQuotes} groups={collections}
            games={featured} count={nextPool.length} countLabel={countLabel} date={today} busy={busy}
            onPool={switchPool} onApply={value => apply(value, false)} onOpen={open}
            context={
              lockHint || undoBar || (cards.length && activeLocks.length ? <span>已锁定 {activeLocks.length} 款，切换卡池或更改抽卡条件将开始新一轮</span>
                : !cards.length && pos >= 0 ? <>
                    <span>本批已没有可选游戏</span>
                    {pos > 0 && <button onClick={() => visit(pos - 1)}>上一批</button>}
                    {pos < timeline.length - 1 && <button onClick={() => visit(pos + 1)}>下一批</button>}
                  </>
                : pool.missingTags ? (
                    <button onClick={onGoSync}>
                      {pool.missingTags} 款缺少标签 · {p.strength === 'exact' ? '精准模式已排除' : '已纳入探索候选'} · 去同步
                    </button>
                  )
                : !p.equal && scene.rules.length > 0 && !meta.tags.length ?
                  <button onClick={onGoSync}>尚无标签，去同步以启用情景偏好 <ChevronRight /></button> : null)
            }>
            {directDraw}
          </PoolBanner>
        ) : (
          <>
            {sceneBanner}
            <div className="pk-stage" tabIndex={-1} role="region" aria-label="抽卡结果">
                <div
                  data-batch-key={batchKey}
                  className={
                    'pk-cards ' + (cards.length > 5 ? 'two-rows ' : '') +
                    (cards.length === 1 ? 'one' : cards.length > 3 ? 'many' : '') +
                    (motion || revealPhase !== 'idle' ? ' revealing' : '') +
                    (revealPhase === 'emerging' ? ' is-emerging-stage' : '') +
                    (revealPhase === 'fanning' ? ' is-fanning-stage' : '')
                  }
                  style={
                    {
                      '--cols': Math.min(5, cards.length),
                      '--speed': Math.round(p.motion / revealSpeed) + 'ms',
                    } as CSSProperties
                  }
                >
                  {cards.map((item, index) => {
                    const id = item.id,
                      g = byId.get(id)!,
                      locked = activeLocks.includes(id),
                      chosen = selected === id,
                      rarity = item.rarity ?? 'N',
                      isEndfieldPass = activeTheme === 'endfield',
                      isBackShown =
                        revealPhase === 'emerging' ||
                        (revealPhase === 'fanning' && !flippedIds.includes(id)),
                      midIdx = (cards.length - 1) / 2,
                      emergeDx = activeTheme === 'rhine' ? '0px' : `${((midIdx - index) * 108).toFixed(1)}%`;
                    return (
                      <article
                        key={id}
                        className={
                          (chosen ? 'picked' : '') +
                          (revealPhase === 'emerging' ? ' is-emerging' : '') +
                          (isBackShown ? ' is-back-facing' : '') +
                          (revealPhase === 'fanning' && flippedIds.includes(id) ? ' is-just-flipped' : '')
                        }
                        data-locked={locked}
                        data-testid="pick-card"
                        data-appid={id}
                        data-rarity={rarity}
                        data-pass={isEndfieldPass ? '1' : '0'}
                        style={
                          {
                            '--delay': (index * (p.motion / revealSpeed) * 0.36) / cards.length + 'ms',
                            '--stagger': `${index * 70}ms`,
                            '--emerge-dx': emergeDx,
                          } as CSSProperties
                        }
                        onPointerMove={(e) => {
                          if (reduced || p.lowPerf || revealPhase !== 'idle' || motion) return;
                          const el = e.currentTarget;
                          if ((e.target as HTMLElement | null)?.closest('.pk-lock, .pk-confirm-card, .pk-foot')) {
                            el.classList.remove('is-tilting');
                            el.style.setProperty('--rx', '0deg');
                            el.style.setProperty('--ry', '0deg');
                            return;
                          }
                          const r = el.getBoundingClientRect();
                          const px = (e.clientX - r.left) / Math.max(1, r.width);
                          const py = (e.clientY - r.top) / Math.max(1, r.height);
                          const maxDeg = activeTheme === 'balatro' ? 9 : 6;
                          el.style.setProperty('--mx', `${(px * 100).toFixed(1)}%`);
                          el.style.setProperty('--my', `${(py * 100).toFixed(1)}%`);
                          el.style.setProperty('--ry', `${((px - 0.5) * maxDeg * 2).toFixed(2)}deg`);
                          el.style.setProperty('--rx', `${((0.5 - py) * maxDeg * 2).toFixed(2)}deg`);
                          el.classList.add('is-tilting');
                        }}
                        onPointerLeave={(e) => {
                          const el = e.currentTarget;
                          el.classList.remove('is-tilting');
                          el.style.setProperty('--rx', '0deg');
                          el.style.setProperty('--ry', '0deg');
                          clearTimeout(timer.current);
                        }}
                        onMouseEnter={() => {
                          clearTimeout(timer.current);
                          timer.current = window.setTimeout(() => light(id), 300);
                        }}
                        onContextMenu={(e) => {
                          e.preventDefault();
                          more(id);
                        }}
                        onFocus={() => light(id)}
                      >
                        <div className="pk-card-3d">
                          <div
                            className="pk-card-back"
                            aria-hidden={!isBackShown}
                            onClick={() => {
                              if (revealPhase === 'fanning' && !flippedIds.includes(id)) {
                                const nextFlipped = flippedIds.includes(id) ? flippedIds : [...flippedIds, id];
                                setFlippedIds(nextFlipped);
                                if (p.sound) soundEngine.playCardFlip(activeTheme);
                                if (nextFlipped.length >= cards.length) {
                                  const settleTid = window.setTimeout(() => {
                                    setRevealPhase('idle');
                                    setFlippedIds([]);
                                  }, 420);
                                  flipTimers.current.push(settleTid);
                                }
                              }
                            }}
                          />
                          <div className="pk-card-edge" aria-hidden="true" />
                          <div className="pk-card-front" inert={isBackShown}>
                            <div className="pk-foil-sheen" aria-hidden="true" />
                            <button className="pk-pick" disabled={lockBlocked} onClick={() => toggle(id)} aria-pressed={locked} aria-label={g.name + (locked ? "，点击解锁" : "，点击锁定")}>
                              <PosterArt key={id} game={g} />
                              {isEndfieldPass && <EndfieldPassCanvas game={g} index={index} />}
                              <span className="pk-info">
                            <strong title={g.name}>{g.name}</strong>
                            <small title={formatPlaytime(g.playtimeMinutes, g.playtimeSource)}>
                              {item.rarity && <b title="卡面稀有度，不影响游戏抽中概率">{item.rarity} · </b>}
                              <Monitor />
                              {g.installed ? '已安装' : '未安装'}
                              {g.tags[0] ? ' · ' + g.tags[0].name : ''} · {ownershipLabel(g)}
                            </small>
                            <span
                              title={
                                '基础权重 ' +
                                Number(item.weight.toFixed(4)) +
                                ' · ' +
                                item.parts.map(([key, m]) => key + ' ×' + m.toFixed(2)).join(' · ')
                              }
                            >
                              {item.reasons.join(' · ')}
                            </span>
                            {(g.metadata?.features || (g.metadata?.reviews ?? 0) >= 10000) && (
                              <span className="pk-support-row">
                                {g.metadata?.features && (() => {
                                  const f = g.metadata.features;
                                  const padMode = f.includes('完全支持手柄')
                                    ? 'full'
                                    : f.includes('部分支持手柄')
                                      ? 'partial'
                                      : 'none';
                                  const hasWorkshop = f.includes('创意工坊');
                                  const hasCloud = f.includes('云存档');
                                  const gradId = `sgp-half-${id}`;
                                  const padPath =
                                    'M7.2 6.5h9.6c2.6 0 4.3 1.4 4.8 4l.8 4.4c.4 2.1-.6 3.7-2.2 4-1.3.2-2.4-.5-3.1-1.9l-.9-1.7H7.8l-.9 1.7c-.7 1.4-1.8 2.1-3.1 1.9-1.6-.3-2.6-1.9-2.2-4l.8-4.4c.5-2.6 2.2-4 4.8-4Z';
                                  return (
                                    <>
                                      <span
                                        className={'pk-sup-icon pk-sup-pad' + (padMode === 'none' ? ' is-off' : '')}
                                        title={
                                          padMode === 'full'
                                            ? '完全支持手柄'
                                            : padMode === 'partial'
                                              ? '部分支持手柄'
                                              : '不支持手柄（仅键鼠）'
                                        }
                                      >
                                        <svg width="15" height="13" viewBox="0 0 24 24" aria-hidden="true">
                                          {padMode === 'partial' ? (
                                            <>
                                              <defs>
                                                <linearGradient id={gradId} x1="0%" y1="0%" x2="100%" y2="0%">
                                                  <stop offset="50%" stopColor="currentColor" stopOpacity="0.34" />
                                                  <stop offset="50%" stopColor="currentColor" stopOpacity="1" />
                                                </linearGradient>
                                              </defs>
                                              <path d={padPath} fill={`url(#${gradId})`} />
                                            </>
                                          ) : (
                                            <path d={padPath} fill="currentColor" />
                                          )}
                                          <circle cx="7.4" cy="10.2" r="1.25" fill="#0b0f17" />
                                          <path d="M9.6 12.1h1.1v1.1h1.1v1.1h-1.1v1.1H9.6v-1.1H8.5v-1.1h1.1z" fill="#0b0f17" />
                                          <circle cx="16.8" cy="9.2" r="0.85" fill="#0b0f17" />
                                          <circle cx="18.2" cy="10.6" r="0.85" fill="#0b0f17" />
                                          <circle cx="15.4" cy="10.6" r="0.85" fill="#0b0f17" />
                                          <circle cx="16.8" cy="12" r="0.85" fill="#0b0f17" />
                                          <circle cx="14.2" cy="13.8" r="1.2" fill="#0b0f17" />
                                        </svg>
                                      </span>
                                      <span
                                        className={'pk-sup-icon' + (hasWorkshop ? ' is-workshop' : ' is-off')}
                                        title={hasWorkshop ? '支持 Steam 创意工坊' : '不支持 Steam 创意工坊'}
                                      >
                                        <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
                                          <path d="M14.7 6.3a1 1 0 0 0 0 1.4l1.6 1.6a1 1 0 0 0 1.4 0l3.77-3.77a6 6 0 0 1-7.94 7.94l-6.91 6.91a2.12 2.12 0 0 1-3-3l6.91-6.91a6 6 0 0 1 7.94-7.94l-3.76 3.76z" />
                                        </svg>
                                      </span>
                                      <span
                                        className={'pk-sup-icon' + (hasCloud ? '' : ' is-off')}
                                        title={hasCloud ? '支持 Steam 云存档' : '不支持 Steam 云存档'}
                                      >
                                        <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
                                          <path d="M17.5 19H9a7 7 0 1 1 6.71-9h1.79a4.5 4.5 0 1 1 0 9Z" />
                                        </svg>
                                      </span>
                                    </>
                                  );
                                })()}
                                {(g.metadata?.reviews ?? 0) >= 10000 && (() => {
                                  const rev = g.metadata!.reviews!;
                                  const tier = rev >= 300000 ? 'mega' : rev >= 50000 ? 'high' : 'mid';
                                  const wan = rev >= 100000 ? Math.round(rev / 10000) + '万' : (rev / 10000).toFixed(1) + '万';
                                  return (
                                    <span
                                      className="pk-heat"
                                      data-heat={tier}
                                      title={`热度 · 约 ${rev.toLocaleString()} 篇 Steam 总体评价`}
                                    >
                                      <svg width="10" height="10" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
                                        <path d="M12 2c.7 3.2 2.9 5.1 4.8 7.1 1.6 1.7 2.7 3.7 2.7 6.1A7.5 7.5 0 0 1 12 22.7 7.5 7.5 0 0 1 4.5 15.2c0-2.6 1.4-4.7 3-6.6.1 1.8.8 3 1.9 3.6C9.1 8.6 10.2 5 12 2Z" />
                                      </svg>
                                      {wan}
                                    </span>
                                  );
                                })()}
                              </span>
                            )}
                          </span>
                        </button>
                        <RatingBadge
                          game={g}
                          index={index}
                          mode={p.badge ?? 'total'}
                          choose={() => toggle(id)}
                        />
                        <button
                          className="pk-lock"
                          disabled={lockBlocked}
                          aria-label={(locked ? '解锁' : '锁定') + g.name}
                          title={locked ? '解锁' : '换批时保留'}
                          aria-pressed={locked}
                          onClick={(e) => {
                            e.stopPropagation();
                            toggle(id);
                          }}
                        >
                          {locked ? <Lock /> : <LockOpen />}
                        </button>
                        <button className="pk-confirm-card" disabled={busy} aria-label={'就玩这款 ' + g.name} onClick={(e) => { e.stopPropagation(); confirm(id); }}>就玩这款</button>
                        <div className="pk-foot" onClick={e => e.stopPropagation()}>
                          <button
                            aria-label={"换一个 " + g.name}
                            title={locked ? '请先解锁' : remaining.length ? '更换此游戏' : '这一轮已经抽完'}
                            disabled={locked || !remaining.length || busy}
                            onClick={() => void run(() => draw({ swap: id }))}
                          >
                            <RefreshCw />
                            换一个
                          </button>
                          <button
                            className="pk-details"
                            disabled={busy}
                            aria-label={'详情 ' + g.name}
                            onClick={() => detail(id)}
                          >
                            详情
                          </button>
                          <button
                            title="详情和反馈"
                            disabled={busy}
                            aria-label={'更多操作 ' + g.name}
                            onClick={() => more(id)}
                          >
                            <MoreHorizontal />
                            <span>更多</span>
                          </button>
                        </div>
                          </div>
                        </div>
                      </article>
                    );
                  })}
                </div>
            </div>
            <div className="pk-decision">
              <div className="pk-actions">
                <button disabled={busy || pos < 1} onClick={() => visit(pos - 1)}><ChevronLeft />上一批</button>
                <button disabled={busy || pos >= timeline.length - 1} onClick={() => visit(pos + 1)}>下一批<ChevronRight /></button>
                {revealing && <button className="pk-outline" onClick={skipReveal}>跳过动画</button>}
                {selectedVisible ? (
                  <>
                    <button className="pk-primary" disabled={busy} onClick={() => confirm()}><Check />就玩这款</button>
                    <button disabled={busy} onClick={() => choose(selected)}>取消选择</button>
                  </>
                ) : (
                  <>
                    {cards.length > 1 ? (
                      <button className="pk-outline" disabled={busy} onClick={decide}><Dices />帮我决定</button>
                    ) : (
                      <button className="pk-primary" disabled={busy || revealing} onClick={() => confirm(cards[0].id)}>
                        <Check />就玩这款
                      </button>
                    )}
                    {!!activeLocks.length && <button disabled={busy || revealing} onClick={() => toggle(0)}>全部解锁</button>}
                  </>
                )}
              </div>
              <p aria-live="polite">
                {lockHint || (selectedVisible ? '已选中「' + picked.name + '」'
                  : activeLocks.length ? '已锁定 ' + activeLocks.length + ' 款，换批时保留'
                  : !remaining.length ? '这一轮已经抽完，再抽将开始新一轮'
                  : lockUses < 3 ? '点击卡片锁定，换一批时保留' : '')}
              </p>
              {undoBar}
              {directDraw}
            </div>
            <footer>
              <span title="本轮剩余不含已经看过的游戏，新一轮可抽数不含锁定的游戏">
                本轮看过 {seen.length} / {total} 款 · 本轮剩余 {remaining.length} 款
                {newRound && <> · 新一轮可抽 {nextPool.length} 款</>}
              </span>
            </footer>
          </>
        )}
      </main>
      {tab && (
        <Panel
          wide={tab === 'history' && historyView.tab === 'report'}
          key={tab === 'manage' ? 'weights' : tab}
          title={tab === 'feedback' && menuGame ? menuGame.name : titles[tab]}
          close={() => open(null)}
        >
          {(tab === 'weights' || tab === 'manage') && (
            <div className="pk-tags" role="group" aria-label="偏好分类">
              <button aria-pressed={tab === 'weights'} onClick={() => open('weights')}>抽卡权重偏好</button>
              <button aria-pressed={tab === 'manage'} onClick={() => open('manage')}>排除与推荐管理</button>
            </div>
          )}
          {['weights', 'manage', 'filters', 'scenes'].includes(tab) && (
            <div hidden={tab === 'manage'}>
            <Settings
              tab={tab === "manage" ? "weights" : tab}
              initial={p}
              store={store}
              games={candidates}
              meta={meta}
              now={now}
              apply={value => apply(value, tab !== 'scenes' && almanacActive)}
              onDraw={value => drawNow(value.size, value)}
              drawBusy={busy || revealing}
              locks={activeLocks}
              onSync={onGoSync}
              onTrust={() => onSetPlaytimeTrusted(!meta.playtimeTrusted)}
            />
            </div>
          )}
          {tab === 'weights' && <button className="pk-link" onClick={() => open('help')}>键盘快捷键（?）</button>}
          {tab === 'empty' && (
            <>
              <p>
                {rangeIds ? '本次范围' : '游戏库'} {candidates.length} 款 · 符合条件 {pool.base} 款 ·
                已暂停推荐 {pool.snoozed} 款 · 冷却中 {pool.blocked} 款
              </p>
              <p>{pool.unknown ? '其中 ' + pool.unknown + ' 款游玩时长未知。' : ''}{scene.description}</p>
              {pool.rejected > 0 && (
                <>
                  <p>当前情景的个人反馈排除了 {pool.rejected} 款游戏。</p>
                  <button onClick={() => {
                    const ratings = { ...p.votes?.[scene.id] };
                    for (const id of Object.keys(ratings))
                      if (ratings[Number(id)] === -1) delete ratings[Number(id)];
                    apply({ ...p, votes: { ...p.votes, [scene.id]: ratings } });
                  }}>恢复本情景全部排除项</button>
                </>
              )}
              <div className="pk-tags">{relaxations()}</div>
              <button onClick={() => open('weights')}>冷却设置</button>
              <button onClick={() => open('manage')}>排除与推荐管理</button>
            </>
          )}
          {tab === 'feedback' && menuGame && (
            <>
              <p>{cards.find((c) => c.id === menu)?.reasons.join(' · ')}</p>
              <div className="pk-tags">
                <button
                  disabled={busy}
                  onClick={() => {
                    choose(menu);
                    open(null);
                  }}
                >
                  {selected === menu ? '取消选择' : '选中'}
                </button>
                <button
                  disabled={lockBlocked}
                  onClick={() => {
                    toggle(menu);
                    open(null);
                  }}
                >
                  {activeLocks.includes(menu) ? '解锁' : '锁定'}
                </button>
                <button
                  disabled={busy || activeLocks.includes(menu) || !remaining.length}
                  onClick={() => {
                    open(null);
                    void run(() => draw({ swap: menu }));
                  }}
                >
                  换一个
                </button>
                {cards.length > 1 && <button onClick={() => detail(menu, true)}>对比候选</button>}
              </div>
              <div className="pk-tags">
                <a href={'https://store.steampowered.com/app/' + menu + '/'} target="_blank" rel="noreferrer">
                  Steam 商店 ↗
                </a>
                {menuGame.metadata?.features?.includes('创意工坊') && (
                  <a
                    href={'https://steamcommunity.com/app/' + menu + '/workshop/'}
                    target="_blank"
                    rel="noreferrer"
                  >
                    创意工坊 ↗
                  </a>
                )}
              </div>
              {!!store.groups?.some((g) => g.mode === 'manual' && !g.steam) && (
                <details>
                  <summary>管理手动分组</summary>
                  {store.groups
                    .filter((g) => g.mode === 'manual' && !g.steam)
                    .map((g) => (
                      <label key={g.id} className="pk-field">
                        {g.name}
                        <input
                          type="checkbox"
                          disabled={busy}
                          checked={g.members.includes(menu)}
                          onChange={() => assignGroup(g.id)}
                        />
                      </label>
                    ))}
                </details>
              )}
              {!p.equal && scene.id !== 'any' && (
                <>
                  <h3>符合「{scene.name}」吗？</h3>
                  <div className="pk-tags">
                    <button
                      className={p.votes?.[scene.id]?.[menu] === 1 ? 'marked' : ''}
                      onClick={() => rate(1)}
                    >
                      很符合
                    </button>
                    <button onClick={() => rate(-1)}>此情景不再抽卡</button>
                    <button onClick={() => rate(0)}>恢复默认判断</button>
                  </div>
                </>
              )}
              <FeedbackMenu
                game={menuGame}
                personal={store.personal[menu] ?? normal}
                save={feedback}
                detail={() => detail(menu)}
                now={now}
                skip={() => feedback(menu, {}, undefined, true)}
              />
            </>
          )}
          {tab === 'manage' && (
            <Manage
              personal={store.personal}
              games={library.games}
              now={now}
              save={feedback}
              reset={(ids, value) =>
                void run(async () => {
                  await write({ op: 'personal', ids, value }, '未能批量恢复，请重试。');
                  setStore((s) => {
                    const personal = { ...s.personal };
                    for (const id of ids) personal[id] = { ...personal[id], ...value };
                    return { ...s, personal };
                  });
                  notify('已恢复 ' + ids.length + ' 款游戏', 'success');
                })
              }
            />
          )}
          {tab === 'history' && (
            <PickerHistory
              profile={profile} view={historyView} onView={setHistoryView}
              today={today} custom={p.custom} onDaily={() => switchPool('daily_fortune')}
              recent={store.history} legacy={meta.history} byId={byId}
              current={batchKey} timeline={timeline} outsideRange={outsideRange}
              busy={busy} onDetail={historyDetail} onRestore={restore}
            />
          )}
          {tab === 'help' &&
            [
              '空格 · 按上次张数抽卡，动画中可跳过',
              '1–9、0 · 选择卡片，0 代表第十款',
              'R · 帮我决定',
              '← / → · 切换卡池，出卡后查看上一批 / 下一批',
              'Esc · 关闭面板或返回',
              'Ctrl + Z · 8 秒内撤销反馈',
            ].map((t) => <p key={t}>{t}</p>)}
        </Panel>
      )}
    </div>
  );
}
