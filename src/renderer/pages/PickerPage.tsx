import { manualMembership } from '../../core/groups';
import { HistoryCalendar } from './HistoryCalendar';
import { localDay, rollRarity, type Rarity } from '../../core/cardRarity';
import { libraryPreferences, type LibraryDraw } from '../../core/libraryOverview';
import { PackReveal } from './PackReveal';
import { ImmersivePackModal } from './ImmersivePackModal';
import { EndfieldPassCanvas } from './EndfieldPassCanvas';
import { SceneQuoteBanner } from '../components/SceneQuoteBanner';
import { createQuoteRotator, getSceneCopy } from '../lib/sceneCopy';
import { badges, RatingBadge, type DetailContext } from '../components/Showcase';
import { THEME_BUNDLES, resolveActiveTheme, type ThemeBundle } from '../fx/themeBundles';
import { soundEngine } from '../fx/soundEngine.js';
import { runThemeRipple } from '../fx/themeRipple.js';
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode, type CSSProperties } from 'react';
import {
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Check,
  CircleHelp,
  Dices,
  Download,
  History,
  Lock,
  LockOpen,
  Monitor,
  MoreHorizontal,
  Play,
  RefreshCw,
  Settings2,
  Shuffle,
  SlidersHorizontal,
  Sparkles,
  Undo2,
  X,
} from 'lucide-react';
import {
  builtins,
  currentScene,
  emptyFilters,
  normal,
  rankPool,
  recentBatchLimit,
  retainBatches,
  sample,
  type Batch,
  type Command,
  type Item,
  type Personal,
  type PickState,
  type Preferences,
} from '../../core/batch';
import type { GameView, LibraryResponse, PickerMeta } from '../../shared/types';
import { getApi, cleanError } from '../api';
import { formatDateTime, formatPlaytime } from '../lib/format';
import { useToast } from '../components/Toast';
import { initialPreferences } from './pickerLegacy';
import { Settings } from './PickerSettings';
import { Art, PosterArt, Skyline, Panel, FeedbackMenu, Manage, type Feedback } from './PickerPanels';
import './picker.css';

const titles = {
  filters: '筛选游戏',
  weights: '抽卡偏好',
  history: '抽卡历史',
  scenes: '情景管理',
  feedback: '更多操作',
  manage: '排除与推荐管理',
  size: '自定义抽卡数量',
  help: '键盘快捷键',
};
type Tab = keyof typeof titles;
type Props = {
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
  const [tab, open] = useState<Tab | null>(null),
    [menu, target] = useState(0);
  const [calendar, showCalendar] = useState(false);
  const [month, setMonth] = useState(() => localDay(new Date()).slice(0, 7));
  const [date, setDate] = useState('');
  const [offset, setOffset] = useState(0);
  const [archive, setArchive] = useState<PickState | null>(null);
  const [archiveError, setArchiveError] = useState('');
  useEffect(() => {
    if (tab !== 'history' || !calendar) return;
    let live = true;
    setArchive(null);
    setArchiveError('');
    api.batchCommand(profile, {op:'load', month, date, offset})
      .then(result => { if (live) setArchive(result); })
      .catch(error => { if (live) setArchiveError(cleanError(error)); });
    return () => { live = false; };
  }, [profile, tab, calendar, month, date, offset]);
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
    [busy, wait] = useState(false),
    pending = useRef(false);
  const [undo, setUndo] = useState<{ msg: string; run: () => void } | null>(null);
  const [motion, animate] = useState<boolean | ThemeBundle>(false),
    [revealPhase, setRevealPhase] = useState<'idle' | 'emerging' | 'fanning'>('idle'),
    [flippedIds, setFlippedIds] = useState<number[]>([]),
    [immersivePack, setImmersivePack] = useState<{ key: string; grades: Rarity[]; games: GameView[] }>(),
    [custom, setCustom] = useState(4);
  const immersiveClosed = useRef(false);
  const flipTimers = useRef<number[]>([]);
  const activeTheme = resolveActiveTheme(p.pack);
  const revealSpeed = Math.min(2, Math.max(0.25, p.revealSpeed ?? 0.85));
  const foilMode = p.foilMode ?? 'vivid';
  const timer = useRef(0),
    motionTimer = useRef(0);
  // Only batch keys belong to this round. A null entry marks an exhausted replacement.
  const batch = store.history.find(h => h.key === timeline[pos]);
  const batchKey = batch?.key;
  const sceneCopy = builtins.includes(scene) ? getSceneCopy(scene.id) : null;
  const quoteDay = sceneCopy?.id === 'daily_fortune' ? localDay(new Date(now * 1000)) : undefined;
  const rotatorRef = useRef<ReturnType<typeof createQuoteRotator>>(null);
  const previousQuote = useRef({ scene: p.scene, batchKey });
  const [quote, setQuote] = useState<string | null>(null);
  useLayoutEffect(() => {
    // A repeated mount effect or clearing the current batch must not consume another quote.
    const previous = previousQuote.current;
    previousQuote.current = { scene: p.scene, batchKey };
    if (!sceneCopy) {
      setQuote(null);
      return;
    }
    const rotator = rotatorRef.current ??= createQuoteRotator();
    const advance = previous.scene !== p.scene || (batchKey !== undefined && previous.batchKey !== batchKey);
    setQuote(advance ? rotator.next(sceneCopy.id, quoteDay) : rotator.current(sceneCopy.id, quoteDay));
  }, [p.scene, batchKey, sceneCopy, quoteDay]);
  const locks = batch?.locks ?? noIds;
  const seen = pos >= 0 ? roundSeen : noIds;
  // History and game management always resolve against the full profile.
  const [restoredOutside, setRestoredOutside] = useState(false);
  const rangeIds = useMemo(() => fromLibrary && !restoredOutside ? new Set(fromLibrary.ids) : null,
    [fromLibrary, restoredOutside]);
  const candidates = useMemo(() => rangeIds ? library.games.filter(g => rangeIds.has(g.appid)) : library.games,
    [library.games, rangeIds]);
  const byId = useMemo(() => new Map(library.games.map((g) => [g.appid, g])), [library.games]);
  const safe = (id: number) => {
    const g = byId.get(id);
    return (
      !!g &&
      (p.equal || p.votes?.[scene.id]?.[id] !== -1) &&
      !skips.includes(id) &&
      g.playable &&
      !g.blacklisted &&
      (p.filters.includeCompleted || !g.completed) &&
      (store.personal[id]?.until ?? 0) <= now
    );
  };
  const cards = (batch?.items ?? []).filter((x) => safe(x.id));
  const picked = byId.get(selected),
    selectedVisible = !!picked && cards.some((x) => x.id === selected);
  const activeLocks = locks.filter((id) => cards.some((x) => x.id === id));
  const pool = useMemo(
    () => rankPool(candidates, p, store.personal, store.recent, now, store.groups),
    [candidates, p, store.personal, store.recent, now, store.groups],
  );
  const remaining = useMemo(() => {
    const ids = new Set(seen);
    return pool.items.filter((x) => !ids.has(x.id));
  }, [pool, seen]);
  const total = new Set([...pool.items.map((x) => x.id), ...seen]).size;
  const allLocked = cards.length > 0 && activeLocks.length === cards.length && cards.length === p.size;
  const count = Math.min(p.size - activeLocks.length, remaining.length);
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
  const tabs = [...p.custom.filter((x) => x.favorite), ...builtins].slice(0, 6 - (p.plans?.length ?? 0));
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
  const included = tabs.some((s) => s.id === scene.id);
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
  useEffect(() => {
    if (p.lowPerf || activeTheme !== 'apple' || typeof window.LiquidGlass !== 'function') return;
    const mounted: Array<{ destroy?: () => void }> = [];
    ['.pk-modes'].forEach((sel) => {
      const el = document.querySelector<HTMLElement>(sel);
      if (!el || el.classList.contains('liquid-glass')) return;
      try {
        mounted.push(
          new window.LiquidGlass!(el, {
            radius: 'auto',
            refraction: 20,
            edgeWidth: 16,
            blur: 6,
            saturate: 1.5,
            brightness: 1.05,
            chromatic: 0.016,
            draggable: false,
          }),
        );
      } catch {
        /* Liquid glass is progressive enhancement */
      }
    });
    return () => {
      mounted.forEach((inst) => {
        try {
          inst.destroy?.();
        } catch {}
      });
    };
  }, [activeTheme, p.lowPerf]);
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
  const write = (cmd: Command) => api.batchCommand(profile, cmd);
  async function run(fn: () => Promise<void>) {
    if (pending.current) return;
    wait(true);
    pending.current = true;
    try {
      await fn();
    } catch (e) {
      notify(cleanError(e), 'error');
    } finally {
      pending.current = false;
      wait(false);
    }
  }
  function resetSelection() {
    clearTimeout(motionTimer.current);
    finish(false);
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
  function apply(value: Preferences) {
    if (JSON.stringify(p) === JSON.stringify(value)) {
      open(null);
      return;
    }
    const rules = (cfg: Preferences) => {
      const { lowPerf, sound, motion, pack, revealSpeed: _rs, foilMode: _fm, backdrop, custom, plans, badge, ...other } = cfg;
      return JSON.stringify([other, currentScene(cfg)]);
    };
    const restart = rules(value) !== rules(p);
    void run(async () => {
      await write({ op: 'prefs', value: persistent(value) });
      if (!p.sound && value.sound) {
        soundEngine.setEnabled(true);
        soundEngine.playUiClick(activeTheme);
      }
      setStore((s) => ({ ...s, prefs: value }));
      if (restart) reset();
      else open(null);
      tick(seconds());
    });
  }
  function switchMode(size: number) {
    if (size === p.size) open(null);
    else apply({ ...p, size });
  }
  function visit(index: number) {
    if (pending.current) return;
    if (index < 0 || index >= timeline.length) return;
    setUndo(null);
    resetSelection();
    go(index);
  }
  function toggle(id: number) {
    if (!batch || motion || revealPhase !== 'idle') return;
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
          await write({ op: 'locks', key: batch.key, ids: next });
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
    });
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
  async function draw(swap = 0, restart = false, remove = false, presentation: 'normal' | 'immersive' = 'normal') {
    if (!remove) setUndo(null);
    const keep = new Set(
      restart ? [] : swap ? cards.map((x) => x.id).filter((id) => id !== swap) : activeLocks,
    );
    const { items, shown, count } = sample(
      restart ? pool.items : remaining,
      swap ? cards.length : p.size,
      cards,
      keep,
    );
    if (!shown.length && !remove) {
      notify('已没有新的候选游戏');
      return;
    }
    if (!items.length) {
      setTimeline((t) => [...t.slice(0, pos + 1), null]);
      go(pos + 1);
      resetSelection();
      return;
    }
    const { custom, plans, votes, badge, lowPerf, ...options } = p;
    const fresh = new Set(shown);
    const next: Batch = {
      key: crypto.randomUUID(),
      at: seconds(),
      scene,
      options,
      count,
      items: items.map(item => {
        if (!fresh.has(item.id)) return item;
        const meta = byId.get(item.id)?.metadata;
        return { ...item, rarity: rollRarity(meta?.positive ?? undefined, meta?.reviews ?? 0) };
      }),
      locks: restart ? [] : activeLocks.filter((id) => id !== swap),
    };
    await write({ op: 'batch', batch: next, shown });
    const previous = restart ? [] : timeline.slice(0, pos + 1);
    const updated = [...previous, next.key].slice(-recentBatchLimit);
    const activeKeys = new Set(updated);
    setStore((s) => {
      const recent = { ...s.recent };
      for (const id of shown) recent[id] = { ...recent[id], view: next.at };
      const history = retainBatches([next, ...s.history], s.history.filter(h => activeKeys.has(h.key)));
      return { ...s, recent, history };
    });
    if (restart) skipIds([]);
    const viewed = [...(restart ? [] : seen), ...shown];
    markSeen(viewed);
    setTimeline(updated);
    go(updated.length - 1);
    resetSelection();
    tick(seconds());
    if (presentation === 'immersive') {
      if (!immersiveClosed.current) {
        setImmersivePack({ key: next.key, grades: next.items.map(x => x.rarity ?? 'N'), games: next.items.map(({ id }) => byId.get(id)!) });
      }
    } else {
      reveal(!swap && !remove && !keep.size, next.items.map((x) => x.id));
    }
  }
  function choose(id: number) {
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
    setUndo(null);
    void run(async () => {
      await write({ op: 'choose', id, key: batch.key });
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
        await write({ op: 'launch', id, key: targetBatchKey });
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
    target(id);
    open('feedback');
  }
  function rate(value: number) {
    const ratings = { ...p.votes?.[scene.id] };
    if (value) ratings[menu] = value;
    else delete ratings[menu];
    const prefs = { ...p, votes: { ...p.votes, [scene.id]: ratings } };
    void run(async () => {
      await write({ op: 'prefs', value: persistent(prefs) });
      setStore((state) => ({ ...state, prefs }));
      open(null);
      if (value === -1) {
        await draw(menu, false, true);
        notify('已从「' + scene.name + '」排除，可在「筛选游戏 → 本情景的个人反馈」中恢复');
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
    const change = async (v: Partial<Personal>, mark = patch) => {
      if (skip) return;
      await write({ op: 'personal', ids: [id], value: v, patch: mark });
      setStore((s) => ({ ...s, personal: { ...s.personal, [id]: { ...previous, ...v } } }));
      if (mark) await onChanged();
    };
    void run(async () => {
      await change(value);
      if (skip) skipIds((old) => [...old, id]);
      open(null);
      setUndo({
        msg: game.name + (remove ? ' · 已移出本批' : ' · 已更新偏好'),
        run: () =>
          void run(async () => {
            await change(previous, revert);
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
      });
      if (remove && cards.some((c) => c.id === id)) await draw(id, false, true);
    });
  };
  function outsideRange(h: Batch) {
    return !!rangeIds && h.items.some(x => byId.has(x.id) && !rangeIds.has(x.id));
  }
  function restore(h: Batch) {
    setUndo(null);
    const index = timeline.indexOf(h.key);
    if (index >= 0) return visit(index);
    if (!h.items.some((x) => byId.has(x.id))) return notify('这些游戏已不在当前库中');
    const config = {
      ...p,
      minScore: undefined,
      scoreBonus: undefined,
      scope: undefined,
      goal: 'any' as const,
      strength: undefined,
      diverse: undefined,
      ...h.options,
      pack: p.pack, sound: p.sound, badge: p.badge, lowPerf: p.lowPerf,
      foilMode: p.foilMode, revealSpeed: p.revealSpeed, backdrop: p.backdrop, motion: p.motion,
      scene: h.scene.id,
    };
    if (!builtins.some((s) => s.id === h.scene.id)) {
      // Keep any current edit to the scenario, restore a separate copy if needed.
      const original = p.custom.find((s) => s.id === h.scene.id);
      if (!original || JSON.stringify(h.scene) !== JSON.stringify(original)) {
        const copy = {
          ...h.scene,
          id: crypto.randomUUID(),
          name: h.scene.name + '（历史）',
          favorite: false,
        };
        config.custom = [...p.custom, copy];
        config.scene = copy.id;
      }
    }
    void run(async () => {
      await write({ op: 'prefs', value: persistent(config) });
      if (outsideRange(h)) setRestoredOutside(true);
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
    if (!fromLibrary || entered.current) return;
    entered.current = true;
    if (pool.items.length) void run(() => draw(0,false,false,fromLibrary.immersive ? 'immersive' : 'normal'));
  }, [fromLibrary]);
  const canDrawImmersive = !busy && !allLocked && !motion && revealPhase === 'idle' && !!pool.items.length;
  function drawImmersive() {
    if (!canDrawImmersive || pending.current) return;
    immersiveClosed.current = false;
    soundEngine.playUiClick(activeTheme);
    void run(() => draw(0, !remaining.length, false, 'immersive'));
  }
  const immersiveButton = (
    <button type="button" className="pk-immersive-btn" disabled={!canDrawImmersive} onClick={drawImmersive}>
      <Sparkles />
      沉浸开包
    </button>
  );
  const button = () => {
    if (motion || revealPhase !== 'idle') {
      animate(false);
      settleAllCards();
      return;
    }
    if (final && selectedVisible) return launch();
    if (selectedVisible) return confirm();
    if (allLocked) return cards.length === 1 ? confirm(cards[0].id) : decide();
    if (!pool.items.length) {
      open('filters');
      return;
    }
    void run(() => draw(0, !remaining.length));
  };
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (
        tab || immersivePack || document.querySelector('dialog[open], .pk-appearance:popover-open') ||
        busy ||
        e.repeat ||
        e.altKey ||
        e.metaKey ||
        document.querySelector('.drawer-overlay,.modal-overlay') ||
        (e.target as HTMLElement)?.closest('input,textarea,select,[contenteditable=true]')
      )
        return;
      if (e.key === '?' && !e.ctrlKey) { e.preventDefault(); open('help'); return; }
      if (e.key === 'Escape') {
        if (motion || revealPhase !== 'idle') {
          animate(false);
          settleAllCards();
        } else if (final) finish(false);
        else if (selected) select(0);
        return;
      }
      if (e.ctrlKey) {
        if (e.key.toLowerCase() === 'z' && undo) {
          e.preventDefault();
          undo.run();
        }
        return;
      }
      if (final) return;
      if (e.code === 'Space') {
        if ((e.target as HTMLElement)?.matches('button:focus-visible')) return;
        e.preventDefault();
        if (motion || revealPhase !== 'idle') {
          animate(false);
          settleAllCards();
        } else if (!allLocked && pool.items.length) void run(() => draw(0, !remaining.length));
      }
      if (e.key === 'ArrowLeft') visit(pos - 1);
      if (e.key === 'ArrowRight') visit(pos + 1);
      if (e.key.toLowerCase() === 'r') decide();
      if (/^[0-9]$/.test(e.key)) {
        const item = cards[(+e.key || 10) - 1];
        if (item) choose(item.id);
      }
    };
    window.addEventListener('keydown', key);
    return () => window.removeEventListener('keydown', key);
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
  const label = motion
    ? '跳过动画'
    : revealPhase !== 'idle'
      ? '跳过动画'
      : selectedVisible
      ? '就玩这款'
      : allLocked
        ? cards.length === 1 ? '就玩这款' : '帮我决定'
        : !pool.items.length
          ? '调整筛选'
          : !remaining.length
            ? '新一轮抽卡'
            : activeLocks.length
              ? '换掉其余 ' + count + ' 款'
              : p.size === 1
                ? '再抽卡一次'
                : count < p.size
                  ? '抽完剩余 ' + count + ' 款'
                  : '换一批';
  const primary = (text: string, icon: ReactNode) => (
    <button className="pk-primary" data-testid="draw-btn" disabled={busy} onClick={button}>
      {icon}
      {text}
    </button>
  );
  const sceneBanner = !final && sceneCopy && quote && (cards.length > 0 || pool.items.length > 0) ? (
    <SceneQuoteBanner variant={cards.length ? 'compact' : 'empty'} copy={sceneCopy} quote={quote} />
  ) : null;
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
          initialTheme={activeTheme}
          batchKey={immersivePack.key}
          grades={immersivePack.grades}
          games={immersivePack.games}
          lowPerf={!!p.lowPerf}
          sound={p.sound}
          canDrawAgain={canDrawImmersive}
          onDrawAgain={drawImmersive}
          onLaunchGame={(id) => launchGameById(id, immersivePack.key)}
          onOpenDetail={(id) => detail(id)}
          onClose={closeImmersive}
        />
      )}
      <Skyline id={bg} mode={p.backdrop} />
      <main className="pk-main">
        <header>
          <h1>{final && selectedVisible ? '就玩这款' : rangeIds ? fromLibrary!.label : '今天玩什么？'}</h1>
          <div className="pk-toolbar">
            {fromLibrary && back && <button type="button" data-testid="return-library" title={fromLibrary.label} onClick={back}>
              <ChevronLeft /> 返回游戏库
            </button>}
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
            <button onClick={() => open('history')}><History />抽卡历史</button>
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
          <div className="pk-final">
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
              {primary(
                picked.installed ? '启动游戏' : '安装游戏',
                picked.installed ? <Play /> : <Download />,
              )}
              <button className="pk-outline" onClick={() => detail(selected)}>
                查看详情
              </button>
              <button onClick={() => finish(false)}>返回本批</button>
            </div>
          </div>
        ) : (
          <>
              <div className="pk-controls">
                <div className="pk-tabs">
                  {p.plans?.map(({ name, ...plan }) => (
                    <button
                      key={'plan' + name}
                      onClick={() => apply({ ...p, scope: undefined, minScore: undefined, goal: 'any', ...plan })}
                    >
                      {name}
                    </button>
                  ))}
                  {tabs.map((s) => (
                    <button
                      aria-pressed={s.id === p.scene}
                      title={s.description}
                      key={s.id}
                      onClick={() => {
                        if (s.id !== p.scene) apply({ ...p, scene: s.id, size: s.size || p.size });
                      }}
                    >
                      {s.name}
                    </button>
                  ))}
                  <button aria-pressed={!included} onClick={() => open('scenes')}>
                    {included ? '更多情景' : scene.name}
                    <ChevronDown />
                  </button>
                </div>
                <div className="pk-tools">
                  <select className="pk-compact-size" aria-label="抽卡数量" value={p.size}
                    onChange={e => Number(e.target.value) ? switchMode(Number(e.target.value)) : open('size')}>
                    <option value="1">单款</option>
                    <option value="3">三选一</option>
                    <option value="5">五选一</option>
                    {![1,3,5].includes(p.size) && <option value={p.size}>{p.size} 款</option>}
                    <option value="0">自定义</option>
                  </select>
                  <div className="pk-modes">
                    {[1, 3, 5, 0].map((n, i) => (
                      <button
                        key={n}
                        aria-pressed={n ? p.size === n : ![1, 3, 5].includes(p.size)}
                        onClick={() => (n ? switchMode(n) : open('size'))}
                      >
                        {
                          [
                            '单款',
                            '三选一',
                            '五选一',
                            [1, 3, 5].includes(p.size) ? '自定义' : p.size + ' 款',
                          ][i]
                        }
                      </button>
                    ))}
                  </div>
                  <div className="pk-toolbar">
                    {back && !fromLibrary && <button onClick={back}>返回分组</button>}
                    {!!range.length && (
                      <button
                        className="pk-scope"
                        title="移除范围"
                        onClick={() => apply({ ...p, scope: undefined })}
                      >
                        {range.length === 1
                          ? (p.scope?.exclude.length ? '排除 ' : '') +
                            (store.groups?.find((g) => g.id === range[0])?.name ?? '分组已删除')
                          : range.length + ' 个分组'}{' '}
                        ×
                      </button>
                    )}
                    {cards.length > 1 && (
                      <button onClick={() => detail(selectedVisible ? selected : cards[0].id, true)}>
                        对比候选
                      </button>
                    )}
                    <button className="pk-outline" aria-label="筛选" title="调整抽卡范围" onClick={() => open('filters')}>
                      <SlidersHorizontal /> 筛选 · <span data-testid="candidate-count"><span className="candidate-num">{remaining.length}</span> 款</span>{filterCount > 0 ? '（已筛选）' : ''}
                    </button>
                  </div>
                </div>
              </div>
            {!cards.length ? (
              <div className="pk-empty">
                {pos > 0 && <button onClick={() => visit(pos - 1)}>上一批</button>}
                {pos < timeline.length - 1 && <button onClick={() => visit(pos + 1)}>下一批</button>}
                <Dices size={48} />
                {sceneBanner ?? (
                  <h2>
                    {!pool.items.length
                      ? '没有符合条件的游戏'
                      : batch ? '本批已没有可选游戏' : '准备好挑一款游戏了吗？'}
                  </h2>
                )}
                {pool.missingTags > 0 && (
                  <button onClick={onGoSync}>
                    {pool.missingTags} 款缺少标签 ·{' '}
                    {p.strength === 'exact' ? '精准模式已排除' : '已纳入探索候选'} · 去同步
                  </button>
                )}
                {pool.items.length ? (
                  <>
                    <p>
                      {!sceneBanner && scene.name + ' · '}
                      {sceneBanner && batch && '本批已没有可选游戏 · '}
                      {p.equal ? '完全随机' : '智能加权'} ·{' '}
                      {remaining.length
                        ? '本次抽卡 ' + Math.min(p.size, remaining.length) + ' 款'
                        : '这一轮已经抽完'}
                    </p>
                    {!p.equal && scene.rules.length > 0 && !meta.tags.length && (
                      <button onClick={onGoSync}>
                        尚无标签，去同步以启用情景偏好 <ChevronRight />
                      </button>
                    )}
                    <div className="pk-actions">
                      {primary(remaining.length ? '开始抽卡' : '新一轮抽卡', <Shuffle />)}
                      {immersiveButton}
                    </div>
                  </>
                ) : (
                  <>
                    <p>
                      {rangeIds ? '本次范围' : '游戏库'} {candidates.length} 款 · 符合条件 {pool.base} 款 · 已暂停推荐 {pool.snoozed} 款 ·
                      冷却中 {pool.blocked} 款
                    </p>
                    <p>
                      {pool.unknown ? '其中 ' + pool.unknown + ' 款游玩时长未知。' : ''}
                      {scene.description}
                    </p>

                    {pool.rejected > 0 && (
                      <>
                        <p>当前情景的个人反馈排除了 {pool.rejected} 款游戏。</p>
                        <button
                          onClick={() => {
                            const ratings = { ...p.votes?.[scene.id] };
                            for (const id of Object.keys(ratings))
                              if (ratings[Number(id)] === -1) delete ratings[Number(id)];
                            apply({ ...p, votes: { ...p.votes, [scene.id]: ratings } });
                          }}
                        >
                          恢复本情景全部排除项
                        </button>
                      </>
                    )}
                    {primary('调整筛选', <SlidersHorizontal />)}
                    <div>{relaxations()}</div>
                    <div>
                      <button onClick={() => open('weights')}>冷却设置</button>
                      <button onClick={() => open('manage')}>排除与推荐管理</button>
                    </div>
                  </>
                )}
              </div>
            ) : (
              <>
                {sceneBanner}
                <div className="pk-stage">
                <div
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
                            <button className="pk-pick" onClick={() => toggle(id)} aria-pressed={locked} aria-label={g.name + (locked ? "，点击解锁" : "，点击锁定")}>
                              <PosterArt key={id} game={g} />
                              {isEndfieldPass && <EndfieldPassCanvas game={g} index={index} />}
                              <span className="pk-info">
                            <strong title={g.name}>{g.name}</strong>
                            <small title={formatPlaytime(g.playtimeMinutes, g.playtimeSource)}>
                              {item.rarity && <b title="卡面稀有度，不影响游戏抽中概率">{item.rarity} · </b>}
                              <Monitor />
                              {g.installed ? '已安装' : '未安装'}
                              {g.tags[0] ? ' · ' + g.tags[0].name : ''} · {g.ownedByMe ? '自己拥有' : '家庭共享'}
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
                        <button className="pk-confirm-card" aria-label={'就玩这款 ' + g.name} onClick={(e) => { e.stopPropagation(); confirm(id); }}>就玩这款</button>
                        <div className="pk-foot" onClick={e => e.stopPropagation()}>
                          <button
                            aria-label={"换一个 " + g.name}
                            title={locked ? '请先解锁' : remaining.length ? '更换此游戏' : '这一轮已经抽完'}
                            disabled={locked || !remaining.length || busy}
                            onClick={() => void run(() => draw(id))}
                          >
                            <RefreshCw />
                            换一个
                          </button>
                          <button
                            className="pk-details"
                            aria-label={'详情 ' + g.name}
                            onClick={() => detail(id)}
                          >
                            详情
                          </button>
                          <button
                            title="详情和反馈"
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
                    <button disabled={pos < 1} onClick={() => visit(pos - 1)}><ChevronLeft />上一批</button>
                    {primary(label, selectedVisible ? <Check /> : allLocked ? <Dices /> : <Shuffle />)}
                    {immersiveButton}
                    <button disabled={pos >= timeline.length - 1} onClick={() => visit(pos + 1)}><ChevronRight />下一批</button>
                    {selectedVisible ? (
                      <button className="pk-outline" onClick={() => choose(selected)}>
                        取消选择
                      </button>
                    ) : (
                      <>
                        {!allLocked && cards.length > 1 && (
                          <button className="pk-outline" onClick={decide}>
                            <Dices />
                            帮我决定
                          </button>
                        )}
                        {activeLocks.length > 0 && <button onClick={() => toggle(0)}>全部解锁</button>}
                      </>
                    )}
                  </div>
                  <p aria-live="polite">
                    {selectedVisible
                      ? '已选中「' + picked.name + '」'
                      : !remaining.length
                        ? '这一轮已经抽完，重开会清除锁定'
                        : activeLocks.length
                          ? '已锁定 ' + activeLocks.length + ' 款，换批时保留'
                          : lockUses < 3 ? '点击卡片锁定，换一批时保留' : ''}
                  </p>
                </div>
              </>
            )}
              <footer>

                <span title="候选数指本轮尚未展示、下一次可抽卡的游戏数">
                  本轮看过 {seen.length} / {total} 款 · 剩余 {remaining.length} 款
                </span>
              </footer>
          </>
        )}
      </main>
      {undo && (
        <div className="pk-undo" role="status">
          {undo.msg}
          <button onClick={undo.run}>
            <Undo2 />
            撤销
          </button>
          <button aria-label="关闭" onClick={() => setUndo(null)}>
            <X />
          </button>
        </div>
      )}
      {tab && (
        <Panel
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
              apply={apply}
              onSync={onGoSync}
              onTrust={() => onSetPlaytimeTrusted(!meta.playtimeTrusted)}
            />
            </div>
          )}
          {tab === 'weights' && <button className="pk-link" onClick={() => open('help')}>键盘快捷键（?）</button>}
          {tab === 'size' && (
            <>
              <p>每批抽卡 2–10 款。候选不足时只展示剩余游戏。</p>
              <div className="pk-tags">
                {[2, 3, 4, 5, 6, 7, 8, 9, 10].map((n) => (
                  <button key={n} className={n === custom ? 'marked' : ''} onClick={() => setCustom(n)}>
                    {n} 款
                  </button>
                ))}
              </div>
              <button className="pk-primary" onClick={() => switchMode(custom)}>
                每批抽卡 {custom} 款
              </button>
            </>
          )}
          {tab === 'feedback' && menuGame && (
            <>
              <p>{cards.find((c) => c.id === menu)?.reasons.join(' · ')}</p>
              <div className="pk-tags">
                <button
                  onClick={() => {
                    choose(menu);
                    open(null);
                  }}
                >
                  {selected === menu ? '取消选择' : '选中'}
                </button>
                <button
                  onClick={() => {
                    toggle(menu);
                    open(null);
                  }}
                >
                  {activeLocks.includes(menu) ? '解锁' : '锁定'}
                </button>
                <button
                  disabled={activeLocks.includes(menu) || !remaining.length}
                  onClick={() => {
                    open(null);
                    void run(() => draw(menu));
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
                  await write({ op: 'personal', ids, value });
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
            <>
              <div className="pk-tags">
                <button aria-pressed={!calendar} onClick={() => showCalendar(false)}>最近记录</button>
                <button aria-pressed={calendar} onClick={() => showCalendar(true)}>日历</button>
              </div>
              {calendar ? <>
                <HistoryCalendar month={month} selected={date} days={archive?.days ?? {}}
                  onMonth={m => { setMonth(m); setDate(''); setOffset(0); }}
                  onSelect={d => { setDate(d === date ? '' : d); setOffset(0); }} />
                <p>按抽卡日期统计批次，记录按时间从新到旧排列。</p>
                {archiveError || (!archive ? '读取中……' : !archive.history.length ? '这段时间没有抽卡记录。' : null)}
                {(offset > 0 || archive?.more) && <div className="pk-tags">
                  <button disabled={!offset} onClick={() => setOffset(offset-50)}>上一页</button>
                  <span>第 {1 + offset/50} 页</span>
                  <button disabled={!archive?.more} onClick={() => setOffset(offset+50)}>下一页</button>
                </div>}
              </> : <p>最近 200 批 · 恢复其他批次会载入当时的抽卡条件。</p>}
              {!calendar && !store.history.length && !meta.history.length && <p>还没有抽卡记录。</p>}
              {(calendar ? archive?.history ?? [] : store.history.slice(0, recentBatchLimit)).map((h) => (
                <div className="pk-rule" data-batch-key={h.key} key={h.key}>
                  <small>
                    {formatDateTime(h.at)} · {h.scene.name} · 参与抽卡 {h.count} 款
                  </small>
                  <div className="pk-tags">
                    {h.items.map((x) => (
                      <button
                        title={'权重 ' + x.weight.toFixed(2)}
                        className={h.chosen === x.id ? 'marked' : ''}
                        key={x.id}
                        onClick={() => historyDetail(x.id, h)}
                      >
                        {x.name}
                        {x.rarity && ' · ' + x.rarity}{h.launched === x.id ? ' · 已发起启动' : h.chosen === x.id ? ' · 已选' : ''}
                      </button>
                    ))}
                  </div>
                  <button className="pk-outline" onClick={() => restore(h)}>
                    {h.key === batch?.key ? "当前批次" : timeline.includes(h.key) ? "跳至本批" :
                      outsideRange(h) ? "退出筛选并恢复本批" : "恢复本批"}
                  </button>
                </div>
              ))}
              {!calendar && !!meta.history.length && <h3>旧版单款抽卡</h3>}
              {!calendar && meta.history.map((x) => (
                <button
                  key={x.id}
                  className="pk-link"
                  disabled={!byId.has(x.appid)}
                  onClick={() => historyDetail(x.appid)}
                >
                  {x.name}
                  <small>{formatDateTime(x.drawnAt)}</small>
                </button>
              ))}
            </>
          )}
          {tab === 'help' &&
            [
              '空格 · 开始或换批，动画中可跳过',
              '1–9、0 · 选择卡片，0 代表第十款',
              'R · 帮我决定',
              '← / → · 上一批 / 下一批',
              'Esc · 关闭面板或返回',
              'Ctrl + Z · 8 秒内撤销反馈',
            ].map((t) => <p key={t}>{t}</p>)}
        </Panel>
      )}
    </div>
  );
}
