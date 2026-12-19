import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Ban,
  Check,
  ChevronDown,
  Clock,
  Dices,
  Download,
  ExternalLink,
  Info,
  LibraryBig,
  Play,
  RefreshCw,
  RotateCcw,
  Search,
  Shuffle,
  Sparkles,
  Tag,
  X,
} from 'lucide-react';
import type {
  DrawHistoryItem,
  DrawResult,
  GameView,
  LibraryResponse,
  PickerFilters,
  PickerMeta,
  PickerMode,
  PickerOptions,
  PickerPreview,
  PresetView,
} from '../../shared/types';
import { cleanError, getApi } from '../api';
import { formatDateTime, formatPlaytime, isNonGame } from '../lib/format';
import { GameCover } from '../components/GameCover';
import { useToast } from '../components/Toast';

const FILTERS_KEY = 'steam-picker.filters.v1';
const OPTIONS_KEY = 'steam-picker.options.v1';

const DEFAULT_FILTERS: PickerFilters = {
  mode: 'and',
  tagIds: [],
  excludeTagIds: [],
  source: 'all',
  install: 'all',
  play: 'all',
  includeCompleted: false,
};

interface StoredOptions {
  fullyRandom: boolean;
  unplayedBonus: boolean;
  cooldown: boolean;
}

const DEFAULT_OPTIONS: StoredOptions = { fullyRandom: false, unplayedBonus: true, cooldown: true };

const EMPTY_PREVIEW: PickerPreview = {
  count: 0,
  basePool: 0,
  unknownPlaytimeExcluded: 0,
  familyExcludedFromPool: 0,
  recentDrawn: 0,
};

function loadFilters(): PickerFilters {
  try {
    const raw = JSON.parse(localStorage.getItem(FILTERS_KEY) ?? 'null') as Partial<PickerFilters> | null;
    if (!raw || typeof raw !== 'object') return { ...DEFAULT_FILTERS };
    const ints = (v: unknown): number[] =>
      Array.isArray(v) ? v.map(Number).filter((n) => Number.isInteger(n) && n > 0) : [];
    const mode: PickerMode = raw.mode === 'or' ? 'or' : 'and';
    return {
      mode,
      tagIds: ints(raw.tagIds).slice(0, 60),
      excludeTagIds: ints(raw.excludeTagIds).slice(0, 60),
      source: raw.source === 'owned' || raw.source === 'family' ? raw.source : 'all',
      install: raw.install === 'installed' || raw.install === 'uninstalled' ? raw.install : 'all',
      play: raw.play === 'unplayed' || raw.play === 'lt2h' || raw.play === 'not30d' ? raw.play : 'all',
      includeCompleted: raw.includeCompleted === true,
    };
  } catch {
    return { ...DEFAULT_FILTERS };
  }
}

function loadOptions(): StoredOptions {
  try {
    const raw = JSON.parse(localStorage.getItem(OPTIONS_KEY) ?? 'null') as Partial<StoredOptions> | null;
    if (!raw || typeof raw !== 'object') return { ...DEFAULT_OPTIONS };
    return {
      fullyRandom: raw.fullyRandom === true,
      unplayedBonus: raw.unplayedBonus !== false,
      cooldown: raw.cooldown !== false,
    };
  } catch {
    return { ...DEFAULT_OPTIONS };
  }
}

function fmtWeight(value: number | undefined): string {
  if (value === undefined || !Number.isFinite(value)) return '—';
  return value.toFixed(2).replace(/\.?0+$/, '') || '0';
}

function Segmented<T extends string>({
  value,
  options,
  onChange,
}: {
  value: T;
  options: { value: T; label: string }[];
  onChange: (value: T) => void;
}) {
  return (
    <div className="segmented" role="group">
      {options.map((opt) => (
        <button
          key={opt.value}
          type="button"
          className={`segmented-item ${value === opt.value ? 'active' : ''}`}
          aria-pressed={value === opt.value}
          onClick={() => onChange(opt.value)}
        >
          {opt.label}
        </button>
      ))}
    </div>
  );
}

export function PickerPage({
  library,
  refreshKey,
  onOpenGame,
  onGoSync,
  onSetPlaytimeTrusted,
  onChanged,
}: {
  library: LibraryResponse;
  refreshKey: number;
  onOpenGame: (appid: number) => void;
  onGoSync: () => void;
  onSetPlaytimeTrusted: (trusted: boolean) => Promise<void> | void;
  onChanged: () => void;
}) {
  const api = getApi();
  const notify = useToast();
  const profileId = library.profile.id;
  const stats = library.stats;

  const [filters, setFilters] = useState<PickerFilters>(() => loadFilters());
  const [options, setOptions] = useState<StoredOptions>(() => loadOptions());
  const [meta, setMeta] = useState<PickerMeta | null>(null);
  const [preview, setPreview] = useState<PickerPreview>(EMPTY_PREVIEW);
  const [result, setResult] = useState<DrawResult | null>(null);
  const [lastDrawnAppid, setLastDrawnAppid] = useState<number | null>(null);
  const [history, setHistory] = useState<DrawHistoryItem[]>([]);
  const [drawing, setDrawing] = useState(false);
  const [tagQuery, setTagQuery] = useState('');
  const [tagTarget, setTagTarget] = useState<'include' | 'exclude'>('include');
  const [trusting, setTrusting] = useState(false);
  const [previewLoading, setPreviewLoading] = useState(true);
  const [quickBusy, setQuickBusy] = useState<string | null>(null);
  const [collapsed, setCollapsed] = useState<{ tags: boolean; scope: boolean; options: boolean }>({
    tags: false,
    scope: false,
    options: false,
  });

  useEffect(() => {
    try {
      localStorage.setItem(FILTERS_KEY, JSON.stringify(filters));
    } catch {
      /* ignore */
    }
  }, [filters]);

  useEffect(() => {
    try {
      localStorage.setItem(OPTIONS_KEY, JSON.stringify(options));
    } catch {
      /* ignore */
    }
  }, [options]);

  useEffect(() => {
    let alive = true;
    api
      .getPickerMeta()
      .then((m) => {
        if (!alive) return;
        setMeta(m);
        setHistory(m.history);
      })
      .catch((error) => {
        if (alive) notify(cleanError(error), 'error');
      });
    return () => {
      alive = false;
    };
  }, [profileId, refreshKey]);

  useEffect(() => {
    let alive = true;
    setPreviewLoading(true);
    const timer = window.setTimeout(() => {
      api
        .previewPicker(filters)
        .then((p) => {
          if (!alive) return;
          setPreview(p);
          setPreviewLoading(false);
        })
        .catch(() => {
          /* 忽略预览瞬时错误 */
          if (alive) setPreviewLoading(false);
        });
    }, 50);
    return () => {
      alive = false;
      window.clearTimeout(timer);
    };
  }, [filters, profileId, refreshKey]);

  const tagNameById = useMemo(() => {
    const map = new Map<number, string>();
    for (const t of meta?.tags ?? []) map.set(t.tagid, t.name);
    for (const p of meta?.presets ?? []) {
      p.tagIds.forEach((id, index) => {
        if (!map.has(id)) map.set(id, p.tagNames[index] ?? `#${id}`);
      });
    }
    return map;
  }, [meta]);

  const tagById = useMemo(() => new Map((meta?.tags ?? []).map((t) => [t.tagid, t])), [meta]);

  const filteredTags = useMemo(() => {
    const list = meta?.tags ?? [];
    const q = tagQuery.trim().toLowerCase();
    if (!q) return list;
    return list.filter(
      (t) => t.name.toLowerCase().includes(q) || t.fallback.toLowerCase().includes(q) || String(t.tagid) === q,
    );
  }, [meta, tagQuery]);

  const activeProfileTag = (tagid: number): 'include' | 'exclude' | null => {
    if (filters.tagIds.includes(tagid)) return 'include';
    if (filters.excludeTagIds.includes(tagid)) return 'exclude';
    return null;
  };

  const toggleTag = (tagid: number) => {
    setFilters((f) => {
      if (tagTarget === 'include') {
        const has = f.tagIds.includes(tagid);
        return {
          ...f,
          tagIds: has ? f.tagIds.filter((id) => id !== tagid) : [...f.tagIds, tagid],
          excludeTagIds: has ? f.excludeTagIds : f.excludeTagIds.filter((id) => id !== tagid),
        };
      }
      const has = f.excludeTagIds.includes(tagid);
      return {
        ...f,
        excludeTagIds: has ? f.excludeTagIds.filter((id) => id !== tagid) : [...f.excludeTagIds, tagid],
        tagIds: has ? f.tagIds : f.tagIds.filter((id) => id !== tagid),
      };
    });
  };

  const removeTag = (tagid: number, from: 'include' | 'exclude') => {
    setFilters((f) => ({
      ...f,
      tagIds: from === 'include' ? f.tagIds.filter((id) => id !== tagid) : f.tagIds,
      excludeTagIds: from === 'exclude' ? f.excludeTagIds.filter((id) => id !== tagid) : f.excludeTagIds,
    }));
  };

  const clearAllFilters = () => {
    setFilters({ ...DEFAULT_FILTERS, mode: filters.mode });
    notify('已清空筛选条件', 'info');
  };

  const applyPreset = (preset: PresetView) => {
    setFilters((f) => ({
      ...f,
      mode: preset.mode,
      tagIds: [...preset.tagIds],
      excludeTagIds: [],
      source: preset.source,
      install: preset.install,
      play: preset.play,
      includeCompleted: false,
    }));
    notify(
      `已应用预设「${preset.label}」${preset.missingTags.length > 0 ? `（标签字典缺少：${preset.missingTags.join('、')}，已忽略）` : ''}`,
      'info',
    );
  };

  const setStoredOption = (key: keyof StoredOptions, value: boolean) => {
    setOptions((o) => ({ ...o, [key]: value }));
  };

  const doDraw = useCallback(
    async (excludePrev: boolean) => {
      if (drawing) return;
      setDrawing(true);
      try {
        const drawOptions: PickerOptions = {
          ...options,
          excludeAppid: excludePrev ? lastDrawnAppid : null,
        };
        const res = await api.draw(filters, drawOptions);
        if (res.ok && res.game) {
          setResult(res);
          setLastDrawnAppid(res.game.appid);
          setHistory(await api.getHistory());
        } else if (res.reason === 'only_one') {
          notify('只有一款符合当前条件的候选游戏，无法“不重复上一款”重抽。', 'info');
        } else if (res.reason === 'profile_missing') {
          notify('还没有账号档案，请先导入家庭库快照。', 'error');
        } else {
          notify('当前筛选条件下没有候选游戏，请放宽标签或筛选条件。', 'info');
        }
      } catch (error) {
        notify(cleanError(error), 'error');
      } finally {
        setDrawing(false);
      }
    },
    [api, drawing, filters, lastDrawnAppid, notify, options],
  );

  const enableTrust = async () => {
    if (trusting) return;
    setTrusting(true);
    try {
      await onSetPlaytimeTrusted(true);
      notify('已启用“家庭共享时长可信”：家庭独有游戏的 rt_playtime_raw 现在视为你的游玩时长。', 'success');
    } finally {
      setTrusting(false);
    }
  };

  // 键盘快捷键：空格 / Enter 抽一款，R 重抽。输入框内不触发。
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.metaKey || e.ctrlKey || e.altKey) return;
      const target = e.target as HTMLElement | null;
      if (target) {
        const tag = target.tagName;
        if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || target.isContentEditable) return;
        // 焦点在按钮/链接上时交给浏览器自身的键盘激活，避免劫持。
        if (target.closest('button, a, [role="button"], .drawer, .modal')) return;
      }
      if (e.key === ' ' || e.key === 'Enter') {
        if (drawing || preview.count === 0) return;
        e.preventDefault();
        void doDraw(false);
      } else if (e.key === 'r' || e.key === 'R') {
        if (drawing || !lastDrawnAppid || preview.count === 0) return;
        e.preventDefault();
        void doDraw(true);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [doDraw, drawing, lastDrawnAppid, preview.count]);

  const resultGame: GameView | null = result?.game
    ? (library.games.find((g) => g.appid === result.game!.appid) ?? result.game)
    : null;

  /** 解释这次权重由哪些因子构成（只做展示，不参与计算）。 */
  const weightFactors = useMemo(() => {
    if (!resultGame || options.fullyRandom) return [] as string[];
    const out: string[] = [];
    if (filters.tagIds.length > 0) {
      const hit = resultGame.tags.filter((t) => filters.tagIds.includes(t.tagid)).length;
      out.push(
        filters.mode === 'and'
          ? `标签 AND（命中 ${hit}/${filters.tagIds.length}，不加权）`
          : `标签 OR（命中 ${hit} 个，按排名加权）`,
      );
    }
    if (options.unplayedBonus && resultGame.playtimeMinutes === 0 && resultGame.playtimeSource !== 'unknown') {
      out.push('未玩过加成 ×1.5');
    }
    if (options.cooldown) {
      // 服务端按「本次抽选之前」的 7 天历史判定冷却，必须排除刚刚写入的这条
      const sevenDaysAgo = Math.floor(Date.now() / 1000) - 7 * 24 * 3600;
      const currentId = result?.historyId;
      const cooledBefore = history.some(
        (h) =>
          h.appid === resultGame.appid &&
          h.id !== currentId &&
          (result?.drawnAt ? h.drawnAt < result.drawnAt : true) &&
          h.drawnAt >= sevenDaysAgo,
      );
      if (cooledBefore) out.push('7 天冷却 ×0.2');
    }
    return out;
  }, [resultGame, options, filters, history, result]);

  const hasActiveFilters =
    filters.tagIds.length > 0 ||
    filters.excludeTagIds.length > 0 ||
    filters.source !== 'all' ||
    filters.install !== 'all' ||
    filters.play !== 'all' ||
    filters.includeCompleted;

  const presetActive = (preset: PresetView): boolean => {
    if (filters.mode !== preset.mode || filters.play !== preset.play) return false;
    if (filters.source !== preset.source || filters.install !== preset.install) return false;
    if (filters.includeCompleted) return false;
    if (filters.excludeTagIds.length > 0) return false;
    if (filters.tagIds.length !== preset.tagIds.length) return false;
    return preset.tagIds.every((id) => filters.tagIds.includes(id));
  };

  /** 逐步放宽筛选：一次只动一项，让用户看清是哪个条件把候选清空的。 */
  const relaxStep = useMemo(() => {
    if (filters.tagIds.length > 0 || filters.excludeTagIds.length > 0) {
      return { label: '去掉全部标签', apply: (f: PickerFilters): PickerFilters => ({ ...f, tagIds: [], excludeTagIds: [] }) };
    }
    if (filters.play !== 'all') {
      return { label: '放宽游玩状态', apply: (f: PickerFilters): PickerFilters => ({ ...f, play: 'all' }) };
    }
    if (filters.install !== 'all') {
      return { label: '放宽安装状态', apply: (f: PickerFilters): PickerFilters => ({ ...f, install: 'all' }) };
    }
    if (filters.source !== 'all') {
      return { label: '放宽来源', apply: (f: PickerFilters): PickerFilters => ({ ...f, source: 'all' }) };
    }
    if (filters.includeCompleted) {
      return { label: '包含已完成', apply: (f: PickerFilters): PickerFilters => ({ ...f, includeCompleted: false }) };
    }
    return null;
  }, [filters]);

  const relaxFilters = () => {
    if (!relaxStep) return;
    setFilters((f) => relaxStep.apply(f));
    notify(`已${relaxStep.label}`, 'info');
  };

  const quickLaunch = async (appid: number, installed: boolean) => {
    setQuickBusy('launch');
    try {
      const res = await api.launchGame(appid, installed ? 'run' : 'install');
      if (!res.ok) notify(res.error ?? '操作失败', 'error');
      else notify(installed ? '已请求 Steam 启动游戏' : '已请求 Steam 安装游戏', 'success');
    } catch (error) {
      notify(cleanError(error), 'error');
    } finally {
      setQuickBusy(null);
    }
  };

  const quickState = async (appid: number, patch: { completed?: boolean; blacklisted?: boolean }, message: string) => {
    setQuickBusy(patch.blacklisted ? 'blacklist' : 'completed');
    try {
      await api.setUserState(appid, patch);
      notify(message, 'success');
      onChanged();
    } catch (error) {
      notify(cleanError(error), 'error');
    } finally {
      setQuickBusy(null);
    }
  };

  return (
    <div className="page-scroll picker-page" data-testid="picker-page">
      <header className="page-head">
        <div>
          <h1>
            <Dices size={26} className="text-blue" /> 抽选
          </h1>
          <p className="page-sub">
            {library.profile.steamid.slice(0, 5)}…{library.profile.steamid.slice(-4)} · 当前共有 {stats.total}{' '}
            个应用，其中 <strong className="text-green">{stats.playable}</strong> 个可玩
            {stats.familyPlayable > 0 ? `（含家庭独有可玩 ${stats.familyPlayable}）` : ''}。
          </p>
        </div>
        <div className="head-stats">
          <span className="chip" title="已安装且可玩">
            已安装可玩 <strong>{stats.installedPlayable}</strong>
          </span>
          <span className="chip" title="已同步标签与商店数据的应用">
            标签已同步 <strong>{stats.tagsSynced}</strong>/{stats.total}
          </span>
          <span className="chip" title="有效显示名包含中文">
            中文名覆盖 <strong>{stats.total > 0 ? Math.round((stats.zhName / stats.total) * 100) : 0}%</strong>
          </span>
        </div>
      </header>

      {!meta?.playtimeTrusted && stats.familyPlaytimeUnknown > 0 && (
        <div className="alert alert-info small-alert" data-testid="unknown-playtime-hint">
          <Info size={16} />
          <div className="grow">
            家庭共享独有游戏（{stats.familyPlaytimeUnknown} 个）的游玩时长目前<strong>未知</strong>：它们不会出现在“未玩过 / 少于 2 小时”筛选中，也不享受未玩过加成。
            如果你确认 <code>rt_playtime_raw</code> 就是自己的时长，可以启用可信标记，或通过可选 Web API 交叉验证。
          </div>
          <div className="row gap-6">
            <button type="button" className="btn btn-secondary btn-sm" disabled={trusting} onClick={() => void enableTrust()}>
              <Check size={14} /> 启用家庭时长可信
            </button>
            <button type="button" className="btn btn-ghost btn-sm" onClick={onGoSync}>
              去验证
            </button>
          </div>
        </div>
      )}

      <div className="preset-row">
        <span className="preset-label">
          <Sparkles size={14} /> 快速预设
        </span>
        {(meta?.presets ?? []).map((preset) => (
          <button
            key={preset.id}
            type="button"
            className={`preset-chip ${presetActive(preset) ? 'active' : ''}`}
            title={preset.description}
            data-testid={`preset-${preset.id}`}
            onClick={() => applyPreset(preset)}
          >
            {preset.label}
            {preset.tagIds.length > 0 && <em>{preset.tagIds.length}</em>}
          </button>
        ))}
      </div>

      <div className="picker-layout">
        <div className="picker-main">
          <div className="draw-stage card">
            <div className="draw-controls">
              <button
                type="button"
                className="btn btn-draw"
                data-testid="draw-button"
                disabled={drawing || (!previewLoading && preview.count === 0)}
                onClick={() => void doDraw(false)}
              >
                {drawing ? <RefreshCw size={22} className="spin" /> : <Dices size={22} />}
                <span className="draw-btn-text">
                  <strong>{drawing ? '正在抽选…' : '抽一款'}</strong>
                  <small>
                    {preview.count > 0
                      ? `从 ${preview.count} 款候选中按当前权重抽取`
                      : previewLoading
                        ? '正在计算候选…'
                        : '当前筛选没有候选游戏'}
                  </small>
                </span>
              </button>
              <button
                type="button"
                className="btn btn-secondary btn-lg"
                data-testid="redraw-button"
                disabled={drawing || !lastDrawnAppid || (!previewLoading && preview.count === 0)}
                onClick={() => void doDraw(true)}
                title="排除上一款抽中的游戏后再抽（候选仅剩上一款时会提示）"
              >
                <Shuffle size={16} /> 重抽（不重复上一款）
              </button>
            </div>
            <div className="muted small draw-hint">
              快捷键：<kbd>空格</kbd> / <kbd>Enter</kbd> 抽一款，<kbd>R</kbd> 重抽（焦点不在输入框或按钮上时生效）
            </div>

            {resultGame ? (
              <div className="result-card" data-testid="draw-result" data-appid={resultGame.appid}>
                <div className="result-hero">
                  <GameCover appid={resultGame.appid} name={resultGame.name} className="cover-result" eager />
                  <div className="result-title">
                    <div className="result-eyebrow">
                      <Check size={14} /> 本次抽中
                    </div>
                    <h2 data-testid="draw-result-name">{resultGame.name}</h2>
                    {resultGame.nameOriginal && resultGame.nameOriginal !== resultGame.name && (
                      <div className="muted small">{resultGame.nameOriginal}</div>
                    )}
                    <div className="badge-row">
                      {resultGame.ownedByMe && <span className="badge badge-owned">自有</span>}
                      {resultGame.familyOnly && <span className="badge badge-family">家庭共享</span>}
                      {resultGame.both && <span className="badge badge-both">多人共有</span>}
                      {resultGame.installed ? (
                        <span className="badge badge-installed">已安装</span>
                      ) : (
                        <span className="badge badge-dim">未安装</span>
                      )}
                      {resultGame.completed && <span className="badge badge-ok">已完成</span>}
                      {isNonGame(resultGame.storeType) && <span className="badge badge-dim">非游戏</span>}
                    </div>
                    <div className="result-meta">
                      <span>
                        <Clock size={13} /> {formatPlaytime(resultGame.playtimeMinutes, resultGame.playtimeSource)}
                      </span>
                      <span>
                        <Tag size={13} /> {resultGame.tags.length} 个商店标签
                      </span>
                    </div>
                  </div>
                </div>

                {resultGame.tags.length > 0 && (
                  <div className="tag-cloud result-tags">
                    {resultGame.tags.slice(0, 12).map((tag) => (
                      <span key={tag.tagid} className="tag-pill">
                        {tag.name}
                      </span>
                    ))}
                    {resultGame.tags.length > 12 && (
                      <span className="tag-more">+{resultGame.tags.length - 12}</span>
                    )}
                  </div>
                )}

                <div className="result-weight muted small" data-testid="draw-result-weight">
                  {options.fullyRandom
                    ? `完全随机模式：每款候选等概率。本次权重 1 / 总权重 ${fmtWeight(result?.totalWeight)}；候选 ${result?.candidateCount ?? 0} 款。`
                    : `本次权重 ${fmtWeight(result?.weight)} / 总权重 ${fmtWeight(result?.totalWeight)}${
                        result?.weight && result?.totalWeight ? `（抽中概率 ${((result.weight / result.totalWeight) * 100).toFixed(1)}%）` : ''
                      }；候选 ${result?.candidateCount ?? 0} 款。`}
                  {!options.fullyRandom && weightFactors.length > 0 && (
                    <span className="weight-factors">
                      {weightFactors.map((f) => (
                        <span key={f} className="badge badge-dim">
                          {f}
                        </span>
                      ))}
                    </span>
                  )}
                </div>

                <div className="result-actions">
                  <button
                    type="button"
                    className="btn btn-primary"
                    onClick={() => onOpenGame(resultGame.appid)}
                  >
                    <LibraryBig size={15} /> 查看详情
                  </button>
                  <button
                    type="button"
                    className="btn btn-secondary"
                    data-testid="result-launch"
                    disabled={quickBusy !== null}
                    onClick={() => void quickLaunch(resultGame.appid, resultGame.installed)}
                    title={resultGame.installed ? '通过 Steam 启动游戏' : '通过 Steam 请求安装'}
                  >
                    {resultGame.installed ? <Play size={14} /> : <Download size={14} />}
                    {resultGame.installed ? '启动游戏' : '安装游戏'}
                  </button>
                  <button
                    type="button"
                    className="btn btn-ghost"
                    data-testid="result-complete"
                    disabled={quickBusy !== null || resultGame.completed}
                    onClick={() => void quickState(resultGame.appid, { completed: true }, `已标记「${resultGame.name}」为已完成`)}
                  >
                    <Check size={14} /> {resultGame.completed ? '已完成' : '标记已完成'}
                  </button>
                  <button
                    type="button"
                    className="btn btn-danger-ghost"
                    data-testid="result-blacklist"
                    disabled={quickBusy !== null || resultGame.blacklisted}
                    onClick={() =>
                      void quickState(
                        resultGame.appid,
                        { blacklisted: true },
                        `已把「${resultGame.name}」加入黑名单，之后不会再被抽中`,
                      )
                    }
                    title="加入黑名单后不会进入抽选候选（可在详情页撤销）"
                  >
                    <Ban size={14} /> {resultGame.blacklisted ? '已在黑名单' : '不想玩'}
                  </button>
                  <a
                    className="btn btn-ghost"
                    href={`https://store.steampowered.com/app/${resultGame.appid}/`}
                    target="_blank"
                    rel="noreferrer"
                  >
                    <ExternalLink size={14} /> 商店页面
                  </a>
                </div>
              </div>
            ) : (
              <div className="result-empty">
                <div className="result-empty-art">
                  <Dices size={44} />
                </div>
                <div className="result-empty-title">今天玩点什么？</div>
                <div className="muted">
                  先用右侧的标签、来源、安装状态与游玩状态缩小范围，再点“抽一款”（或按空格）。
                  <br />
                  同一套筛选下每次抽选都是独立事件；需要换个口味时点“重抽（不重复上一款）”或按 R。
                </div>
              </div>
            )}
          </div>

          <div className="card history-card">
            <div className="card-head-row">
              <h3>
                <Clock size={15} /> 最近抽选
              </h3>
              <span className="muted small">本机历史（仅当前账号档案）</span>
            </div>
            {history.length === 0 ? (
              <div className="muted small">还没有抽选记录。</div>
            ) : (
              <div className="history-list" data-testid="draw-history">
                {history.slice(0, 16).map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    className="history-row"
                    onClick={() => onOpenGame(item.appid)}
                    title="查看游戏详情"
                  >
                    <span className="history-time">{formatDateTime(item.drawnAt)}</span>
                    <span className="history-name">{item.name}</span>
                    <span className="history-weight">权重 {fmtWeight(item.weight)}</span>
                    {item.fullyRandom && <span className="badge badge-dim">完全随机</span>}
                  </button>
                ))}
              </div>
            )}
          </div>
        </div>

        <aside className="picker-side card">
          <div className="side-title">
            <Search size={15} /> 筛选条件
            {hasActiveFilters && (
              <button type="button" className="btn btn-ghost btn-sm" onClick={clearAllFilters}>
                <RotateCcw size={13} /> 清空筛选
              </button>
            )}
          </div>

          <div className="candidate-box" data-testid="candidate-count">
            <div className="candidate-num">{preview.count}</div>
            <div>
              <div className="candidate-label">款候选游戏</div>
              <div className="muted small">
                基础池 {preview.basePool} · 7 天内抽过 {preview.recentDrawn}
                {preview.familyExcludedFromPool > 0 ? ` · 共享排除 ${preview.familyExcludedFromPool}` : ''}
                {preview.unknownPlaytimeExcluded > 0 ? ` · 时长未知被筛掉 ${preview.unknownPlaytimeExcluded}` : ''}
              </div>
            </div>
          </div>

          {preview.count === 0 && !previewLoading && (
            <div className="alert alert-warn small-alert">
              <AlertTriangle size={15} />
              <div className="grow">
                没有候选游戏。
                {filters.play !== 'all' && stats.familyPlaytimeUnknown > 0 && !stats.familyPlaytimeTrusted ? '可以启用家庭共享时长可信，' : ''}
                或放宽下面的条件。注意：黑名单、已完成（未勾选包含时）、非游戏、共享排除都不会进入候选。
              </div>
              {relaxStep && (
                <button type="button" className="btn btn-secondary btn-sm" data-testid="relax-filters" onClick={relaxFilters}>
                  <RotateCcw size={13} /> {relaxStep.label}
                </button>
              )}
            </div>
          )}

          <div className="filter-section">
            <div className="filter-head">
              <span>标签</span>
              <button
                type="button"
                className="icon-btn icon-btn-sm"
                aria-expanded={!collapsed.tags}
                aria-label={collapsed.tags ? '展开标签筛选' : '折叠标签筛选'}
                onClick={() => setCollapsed((c) => ({ ...c, tags: !c.tags }))}
              >
                <ChevronDown size={14} className={collapsed.tags ? 'rot-90' : ''} />
              </button>
            </div>
            {collapsed.tags ? (
              <div className="muted small">
                已折叠 · 包含 {filters.tagIds.length} 个标签、排除 {filters.excludeTagIds.length} 个
              </div>
            ) : (
              <>
            <div className="filter-head">
              <span>标签匹配方式</span>
              <Segmented<PickerMode>
                value={filters.mode}
                options={[
                  { value: 'and', label: '全部满足 AND' },
                  { value: 'or', label: '任一满足 OR' },
                ]}
                onChange={(mode) => setFilters((f) => ({ ...f, mode }))}
              />
            </div>
            <div className="muted small">
              {filters.mode === 'and'
                ? 'AND：游戏必须同时拥有所有已选“包含标签”（无包含标签时不按标签加权，权重为 1）。'
                : 'OR：命中任一“包含标签”即可；命中排名越高（1/rank 衰减）权重越高：0.5 + 0.5 × 归一化命中分。'}
              “排除标签 NOT” 始终生效，命中任意一个即被排除。
            </div>

            <div className="tag-target-row">
              <button
                type="button"
                className={`tag-target ${tagTarget === 'include' ? 'active-include' : ''}`}
                onClick={() => setTagTarget('include')}
              >
                包含标签 <em>{filters.tagIds.length}</em>
              </button>
              <button
                type="button"
                className={`tag-target ${tagTarget === 'exclude' ? 'active-exclude' : ''}`}
                onClick={() => setTagTarget('exclude')}
              >
                排除标签 NOT <em>{filters.excludeTagIds.length}</em>
              </button>
            </div>

            {(filters.tagIds.length > 0 || filters.excludeTagIds.length > 0) && (
              <div className="selected-tags">
                {filters.tagIds.map((id) => (
                  <button
                    key={`in-${id}`}
                    type="button"
                    className="tag-chip tag-chip-include"
                    title="点击移除包含标签"
                    onClick={() => removeTag(id, 'include')}
                  >
                    {tagNameById.get(id) ?? `#${id}`} <X size={12} />
                  </button>
                ))}
                {filters.excludeTagIds.map((id) => (
                  <button
                    key={`ex-${id}`}
                    type="button"
                    className="tag-chip tag-chip-exclude"
                    title="点击移除排除标签"
                    onClick={() => removeTag(id, 'exclude')}
                  >
                    NOT {tagNameById.get(id) ?? `#${id}`} <X size={12} />
                  </button>
                ))}
              </div>
            )}

            <div className="tag-search">
              <Search size={14} />
              <input
                type="text"
                placeholder="搜索 Steam 用户标签（中文 / 英文回退名）"
                value={tagQuery}
                onChange={(e) => setTagQuery(e.target.value)}
              />
              {tagQuery && (
                <button type="button" className="icon-btn icon-btn-sm" onClick={() => setTagQuery('')} aria-label="清空搜索">
                  <X size={13} />
                </button>
              )}
            </div>

            <div className="tag-picker" data-testid="tag-picker">
              {!meta || meta.tags.length === 0 ? (
                <div className="muted small">
                  {meta ? (
                    <>
                      本档案还没有任何标签数据。请先到“同步与设置 → 标签与简中名同步”执行同步。
                    </>
                  ) : (
                    '正在加载标签…'
                  )}
                </div>
              ) : filteredTags.length === 0 ? (
                <div className="muted small">没有匹配“{tagQuery}”的标签。</div>
              ) : (
                filteredTags.map((tag) => {
                  const state = activeProfileTag(tag.tagid);
                  return (
                    <button
                      key={tag.tagid}
                      type="button"
                      className={`tag-option ${state === 'include' ? 'selected-include' : state === 'exclude' ? 'selected-exclude' : ''}`}
                      title={`${tag.name}（${tag.fallback}）· 本档案中 ${tag.count} 款游戏拥有`}
                      onClick={() => toggleTag(tag.tagid)}
                    >
                      {tag.name}
                      <em>{tag.count}</em>
                    </button>
                  );
                })
              )}
            </div>
            {!tagQuery && (meta?.tags.length ?? 0) > 0 && (
              <div className="muted small">按本档案中出现次数排序；数字为拥有该标签的游戏数。</div>
            )}
              </>
            )}
          </div>

          <div className="filter-section">
            <div className="filter-head">
              <span>范围</span>
              <button
                type="button"
                className="icon-btn icon-btn-sm"
                aria-expanded={!collapsed.scope}
                aria-label={collapsed.scope ? '展开范围筛选' : '折叠范围筛选'}
                onClick={() => setCollapsed((c) => ({ ...c, scope: !c.scope }))}
              >
                <ChevronDown size={14} className={collapsed.scope ? 'rot-90' : ''} />
              </button>
            </div>
            {collapsed.scope ? (
              <div className="muted small">已折叠 · 来源 / 安装状态 / 游玩状态</div>
            ) : (
              <>
            <div className="filter-head">
              <span>来源</span>
            </div>
            <Segmented
              value={filters.source}
              options={[
                { value: 'all', label: '全部' },
                { value: 'owned', label: '我拥有的' },
                { value: 'family', label: '家庭共享' },
              ]}
              onChange={(source) => setFilters((f) => ({ ...f, source }))}
            />
            <div className="filter-head">
              <span>安装状态</span>
            </div>
            <Segmented
              value={filters.install}
              options={[
                { value: 'all', label: '全部' },
                { value: 'installed', label: '已安装' },
                { value: 'uninstalled', label: '未安装' },
              ]}
              onChange={(install) => setFilters((f) => ({ ...f, install }))}
            />
            <div className="filter-head">
              <span>游玩状态</span>
            </div>
            <Segmented
              value={filters.play}
              options={[
                { value: 'all', label: '全部' },
                { value: 'unplayed', label: '未玩过' },
                { value: 'lt2h', label: '少于 2 小时' },
                { value: 'not30d', label: '30 天没玩' },
              ]}
              onChange={(play) => setFilters((f) => ({ ...f, play }))}
            />
            <label className="check-row">
              <input
                type="checkbox"
                checked={filters.includeCompleted}
                onChange={(e) => setFilters((f) => ({ ...f, includeCompleted: e.target.checked }))}
              />
              <span>包含已标记“已完成”的游戏</span>
            </label>
            {(filters.play === 'unplayed' || filters.play === 'lt2h') && (
              <div className="muted small">
                “未玩过 / 少于 2 小时”只统计时长已知的游戏；时长未知的家庭共享独有游戏会被跳过
                {preview.unknownPlaytimeExcluded > 0 ? `（当前被跳过 ${preview.unknownPlaytimeExcluded} 款）` : ''}。
              </div>
            )}
              </>
            )}
          </div>

          <div className="filter-section">
            <div className="filter-head">
              <span>抽选选项</span>
              <button
                type="button"
                className="icon-btn icon-btn-sm"
                aria-expanded={!collapsed.options}
                aria-label={collapsed.options ? '展开抽选选项' : '折叠抽选选项'}
                onClick={() => setCollapsed((c) => ({ ...c, options: !c.options }))}
              >
                <ChevronDown size={14} className={collapsed.options ? 'rot-90' : ''} />
              </button>
            </div>
            {collapsed.options ? (
              <div className="muted small">已折叠 · 权重与加成设置</div>
            ) : (
              <>
            <label className="check-row">
              <input
                type="checkbox"
                checked={options.fullyRandom}
                onChange={(e) => setStoredOption('fullyRandom', e.target.checked)}
              />
              <span>
                完全随机（忽略所有权重，每款候选等概率）
              </span>
            </label>
            <label className={`check-row ${options.fullyRandom ? 'dimmed' : ''}`}>
              <input
                type="checkbox"
                checked={options.unplayedBonus}
                disabled={options.fullyRandom}
                onChange={(e) => setStoredOption('unplayedBonus', e.target.checked)}
              />
              <span>未玩过加成：时长已知且为 0 的游戏权重 ×1.5</span>
            </label>
            <label className={`check-row ${options.fullyRandom ? 'dimmed' : ''}`}>
              <input
                type="checkbox"
                checked={options.cooldown}
                disabled={options.fullyRandom}
                onChange={(e) => setStoredOption('cooldown', e.target.checked)}
              />
              <span>7 天冷却：最近 7 天抽中过的游戏权重 ×0.2</span>
            </label>
            <div className="muted small">
              权重公式：标签分（AND / 无标签 = 1；OR = 0.5 + 0.5 × 命中分）× 未玩过加成 × 冷却系数。完全随机时权重恒为 1。
            </div>
              </>
            )}
          </div>
        </aside>
      </div>
    </div>
  );
}
