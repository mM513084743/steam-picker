import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Check,
  CheckCheck,
  CircleSlash,
  Loader2,
  PenLine,
  RefreshCw,
  Search,
  Sparkles,
  Square,
  TriangleAlert,
} from 'lucide-react';
import type {
  NameCandidateStatus,
  NameCandidateView,
  NameGapGame,
  NameProbeProgress,
  NameQueueResponse,
  NameSourceId,
} from '../../shared/types';
import { cleanError, getApi } from '../api';
import { HelpTip } from '../components/HelpTip';
import { useToast } from '../components/Toast';
import { aliasSourceLabel, formatPlaytime } from '../lib/format';

type FilterId = 'all' | 'pending' | 'consensus' | 'conflict' | 'unresolved' | 'unprobed' | 'accepted';

const SOURCE_LABELS: Record<NameSourceId, string> = {
  xiaoheihe: '小黑盒',
  bangumi: 'Bangumi',
  wikidata: 'Wikidata',
};

const ALL_SOURCES: NameSourceId[] = ['xiaoheihe', 'bangumi', 'wikidata'];

const DECISION_LABELS: Record<NameGapGame['decision'], string> = {
  consensus: '多个来源一致',
  single: '单一来源候选',
  conflict: '译名冲突',
  unresolved: '无中文候选',
  unprobed: '未查询',
};

const DECISION_CLASS: Record<NameGapGame['decision'], string> = {
  consensus: 'badge-ok',
  single: 'badge-alias',
  conflict: 'badge-warn',
  unresolved: 'badge-dim',
  unprobed: 'badge-dim',
};

const FILTERS: { id: FilterId; label: string }[] = [
  { id: 'all', label: '全部缺少中文名' },
  { id: 'pending', label: '待确认' },
  { id: 'consensus', label: '多个来源一致' },
  { id: 'conflict', label: '译名冲突' },
  { id: 'unresolved', label: '无候选' },
  { id: 'unprobed', label: '未查询' },
];

interface Props {
  refreshKey: number;
  onOpenGame: (appid: number) => void;
  onChanged: () => void;
}

export function NameFixPage({ refreshKey, onOpenGame, onChanged }: Props) {
  const api = getApi();
  const notify = useToast();
  const [queue, setQueue] = useState<NameQueueResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [filter, setFilter] = useState<FilterId>('all');
  const [query, setQuery] = useState('');
  const [sources, setSources] = useState<NameSourceId[]>(ALL_SOURCES);
  const [progress, setProgress] = useState<NameProbeProgress | null>(null);
  const [probing, setProbing] = useState(false);
  const [busyId, setBusyId] = useState<number | null>(null);
  const [batchBusy, setBatchBusy] = useState(false);
  const [editing, setEditing] = useState<number | null>(null);
  const [picked, setPicked] = useState<Record<number,number>>({});
  const pickedIds = (queue?.candidates ?? []).filter(c=>c.status==='pending' && picked[c.appid]===c.id).map(c=>c.id);
  const [drafts, setDrafts] = useState<Record<number,string>>({});
  const entries = Object.entries(drafts).filter(([,v])=>v.trim());
  const batchManual = async () => {
    setBatchBusy(true);
    const saved = new Set<number>();
    try {
      for (const [id,name] of entries) {
        try {
          if ((await api.setAlias(Number(id),name.trim())).ok) saved.add(Number(id));
        } catch { /* Keep failed drafts for retry. */ }
      }
      setDrafts(prev=>Object.fromEntries(Object.entries(prev).filter(([id])=>!saved.has(Number(id)))));
      notify('已保存 '+saved.size+' 条手动译名，未保存 '+(entries.length-saved.size)+' 条',saved.size===entries.length?'success':'error');
      await load();
      onChanged();
    } finally { setBatchBusy(false); }
  };

  const load = useCallback(async () => {
    try {
      const [q, s] = await Promise.all([api.getNameQueue(), api.getNameSettings()]);
      setQueue(q);
      setSources(s.sources.length > 0 ? s.sources : ALL_SOURCES);
      setError('');
    } catch (e) {
      setError(cleanError(e));
    } finally {
      setLoading(false);
    }
  }, [api]);

  useEffect(() => {
    void load();
  }, [load, refreshKey]);

  useEffect(() => {
    const off = api.onNameProbeProgress((p) => {
      setProgress(p);
      if (p.finished) setProbing(false);
    });
    return off;
  }, [api]);

  const candidatesByApp = useMemo(() => {
    const map = new Map<number, NameCandidateView[]>();
    for (const c of queue?.candidates ?? []) {
      const list = map.get(c.appid) ?? [];
      list.push(c);
      map.set(c.appid, list);
    }
    return map;
  }, [queue]);

  const games = useMemo(() => {
    const all = queue?.games ?? [];
    const q = query.trim().toLowerCase();
    return all.filter((g) => {
      if (filter === 'pending' && g.pendingCount === 0) return false;
      if (filter === 'consensus' && g.decision !== 'consensus') return false;
      if (filter === 'conflict' && g.decision !== 'conflict') return false;
      if (filter === 'unresolved' && g.decision !== 'unresolved') return false;
      if (filter === 'unprobed' && g.decision !== 'unprobed') return false;
      if (!q) return true;
      const cands = candidatesByApp.get(g.appid) ?? [];
      return (
        g.currentName.toLowerCase().includes(q) ||
        g.nameOriginal.toLowerCase().includes(q) ||
        String(g.appid).includes(q) ||
        cands.some((c) => c.nameZh.toLowerCase().includes(q))
      );
    });
  }, [queue, filter, query, candidatesByApp]);

  const toggleSource = async (id: NameSourceId) => {
    const next = sources.includes(id) ? sources.filter((s) => s !== id) : [...sources, id];
    if (next.length === 0) {
      notify('至少要保留一个来源', 'error');
      return;
    }
    setSources(next);
    try {
      await api.updateNameSettings({ sources: next });
    } catch (e) {
      notify(cleanError(e), 'error');
    }
  };

  const startProbe = async (appids?: number[], force = false) => {
    if (probing) return;
    setProbing(true);
    try {
      const res = await api.probeNames({ appids, sources, force });
      if (!res.ok) notify(res.error ?? '查询失败', 'error');
      else if (res.blockedSources.length > 0) {
        notify(`查询完成，但 ${res.blockedSources.map((s) => SOURCE_LABELS[s]).join('、')} 访问太频繁，本轮已停用`, 'error');
      } else {
        notify(`查询完成：${res.probed} 款，找到 ${res.hits} 款`, 'success');
      }
      await load();
      onChanged();
    } catch (e) {
      notify(cleanError(e), 'error');
    } finally {
      setProbing(false);
    }
  };

  const accept = async (ids: number[]) => {
    if (ids.length === 0) return;
    setBusyId(ids[0]);
    try {
      const res = await api.acceptNameCandidates(ids);
      if (!res.ok) notify(res.error ?? '采用失败', 'error');
      else notify(`已采用 ${res.accepted} 条译名`, 'success');
      await load();
      onChanged();
    } catch (e) {
      notify(cleanError(e), 'error');
    } finally {
      setBusyId(null);
    }
  };

  const setStatus = async (ids: number[], status: NameCandidateStatus) => {
    setBusyId(ids[0]);
    try {
      const res = await api.setNameCandidateStatus(ids, status);
      if (!res.ok) notify(res.error ?? '操作失败', 'error');
      await load();
    } catch (e) {
      notify(cleanError(e), 'error');
    } finally {
      setBusyId(null);
    }
  };

  const saveManual = async (appid: number) => {
    const name = drafts[appid]?.trim();
    if (!name) {
      notify('请输入中文名', 'error');
      return;
    }
    setBusyId(appid);
    try {
      const res = await api.setAlias(appid, name);
      if (!res.ok) return notify(res.error ?? '保存失败', 'error');
      else notify(`已保存手动别名「${name}」`, 'success');
      setEditing(null);
      setDrafts(prev=>({...prev,[appid]:''}));
      await load();
      onChanged();
    } catch (e) {
      notify(cleanError(e), 'error');
    } finally {
      setBusyId(null);
    }
  };

  const batchAcceptable = useMemo(() => {
    const out: number[] = [];
    for (const g of queue?.games ?? []) {
      const cands = candidatesByApp.get(g.appid) ?? [];
      const suggested = cands.find((c) => c.isSuggested && c.status === 'pending');
      if (suggested && suggested.consensus) out.push(suggested.id);
    }
    return out;
  }, [queue, candidatesByApp]);

  const batchAccept = async () => {
    if (batchAcceptable.length === 0) return;
    setBatchBusy(true);
    try {
      const res = await api.acceptNameCandidates(batchAcceptable);
      if (!res.ok) notify(res.error ?? '批量采用失败', 'error');
      else notify(`已批量采用 ${res.accepted} 条多源共识译名`, 'success');
      await load();
      onChanged();
    } catch (e) {
      notify(cleanError(e), 'error');
    } finally {
      setBatchBusy(false);
    }
  };

  const summary = queue?.summary;
  const pct = progress && progress.total > 0 ? Math.round((progress.done / progress.total) * 100) : 0;

  return (
    <div className="page-scroll name-page" data-testid="name-page">
      <div className="page-head">
        <div>
          <h1>
            中文名补全
            <HelpTip label="中文名补全说明与隐私" title="中文名补全说明">
              <p>对缺少中文名的游戏，从公开接口查找社区译名候选。<strong>候选永远不会自动写入</strong>——只有你逐条确认后才会成为别名，且不会覆盖手动别名与 Steam 官方中文名。</p>
              <p>查询结果缓存在本机。不会发送 SteamID、家庭成员信息、完整游戏库或登录凭据。</p>
            </HelpTip>
          </h1>
        </div>
        <div className="head-stats">
          <span className="chip">
            缺少中文名 <strong>{summary?.gapTotal ?? '—'}</strong>
          </span>
          <span className="chip">
            待确认 <strong>{summary?.pendingApps ?? '—'}</strong>
          </span>
          <span className="chip">
            多个来源一致 <strong>{summary?.consensusApps ?? '—'}</strong>
          </span>
          <span className="chip">
            冲突 <strong>{summary?.conflictApps ?? '—'}</strong>
          </span>
          <span className="chip">
            已采用 <strong>{summary?.acceptedTotal ?? '—'}</strong>
          </span>
        </div>
      </div>

      <div className="card name-toolbar">
        <p className="muted small">联网补全会向你选择的来源发送游戏编号或原名，可能透露你查询过哪些游戏。不会发送账号或密钥。</p>
        <div className="name-toolbar-row">
          <div className="row gap-8">
            <span className="muted small">查询来源</span>
            {ALL_SOURCES.map((id) => (
              <button
                key={id}
                type="button"
                className={`btn btn-sm ${sources.includes(id) ? 'btn-secondary' : 'btn-ghost'}`}
                data-testid={`name-source-${id}`}
                onClick={() => void toggleSource(id)}
                disabled={probing}
              >
                {sources.includes(id) ? <Check size={13} /> : <CircleSlash size={13} />} {SOURCE_LABELS[id]}
              </button>
            ))}
          </div>
          <div className="row gap-8">
            <button
              type="button"
              className="btn btn-primary"
              data-testid="name-probe-all"
              onClick={() => void startProbe()}
              disabled={probing || (summary?.gapTotal ?? 0) === 0}
            >
              {probing ? <Loader2 size={15} className="spin" /> : <Sparkles size={15} />}
              {probing ? '查询中……' : '查询全部缺少中文名的游戏'}
            </button>
            <button
              type="button"
              className="btn btn-secondary"
              data-testid="name-probe-refresh"
              onClick={() => void startProbe(undefined, true)}
              disabled={probing || (summary?.gapTotal ?? 0) === 0}
              title="忽略本地缓存重新查询（请求量更大，可能访问太频繁）"
            >
              <RefreshCw size={15} /> 强制重新查询
            </button>
            {probing && (
              <button type="button" className="btn btn-ghost" onClick={() => void api.cancelNameProbe()}>
                <Square size={14} /> 取消
              </button>
            )}
            <button type="button" className="btn btn-secondary" disabled={batchBusy || busyId !== null || !pickedIds.length}
              onClick={()=>void accept(pickedIds)}>批量采用所选（{pickedIds.length}）</button>
            <button
              type="button" className="btn btn-secondary" disabled={batchBusy || busyId !== null || !entries.length} onClick={()=>void batchManual()}>
              批量保存手动译名（{entries.length}）
            </button>
            <button
              type="button"
              className="btn btn-green"
              data-testid="name-batch-accept"
              onClick={() => void batchAccept()}
              disabled={batchBusy || batchAcceptable.length === 0}
              title="只采用「多个来源一致且为默认显示名」的候选"
            >
              {batchBusy ? <Loader2 size={15} className="spin" /> : <CheckCheck size={15} />} 一键采用一致的译名（{batchAcceptable.length}）
            </button>
          </div>
        </div>

        {progress && (progress.running || progress.finished) && (
          <div className="progress-box" data-testid="name-probe-progress">
            <div className="progress-head">
              <span>{progress.message}</span>
              <span className="muted">
                {progress.total > 0 ? `${progress.done}/${progress.total}（${pct}%）` : ''}
                {progress.hits > 0 ? ` · 找到 ${progress.hits}` : ''}
              </span>
            </div>
            <div className="progress-track">
              <div
                className={`progress-fill ${progress.total === 0 && progress.running ? 'progress-indeterminate' : ''}`}
                style={{ width: progress.total > 0 ? `${pct}%` : '30%' }}
              />
            </div>
            {progress.blockedSources.length > 0 && (
              <div className="small-alert alert-warn">
                <TriangleAlert size={14} />
                <span>
                  {progress.blockedSources.map((s) => SOURCE_LABELS[s]).join('、')} 访问太频繁，本轮已停用。可稍后重试或在设置中关闭该来源。
                </span>
              </div>
            )}
          </div>
        )}
      </div>

      <div className="name-filter-row">
        <div className="segmented segmented-sm" role="tablist">
          {FILTERS.map((f) => (
            <button
              key={f.id}
              type="button"
              className={`segmented-item ${filter === f.id ? 'active' : ''}`}
              data-testid={`name-filter-${f.id}`}
              onClick={() => setFilter(f.id)}
            >
              {f.label}
            </button>
          ))}
        </div>
        <div className="name-search">
          <Search size={14} className="muted" />
          <input
            className="input input-sm"
            placeholder="搜索原名 / 候选译名 / AppID"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            data-testid="name-search"
          />
        </div>
      </div>

      {error && (
        <div className="alert alert-error">
          <TriangleAlert size={16} />
          <span>{error}</span>
        </div>
      )}

      {loading ? (
        <div className="empty-state">
          <Loader2 size={28} className="spin text-blue" />
          <p className="muted">正在读取缺少中文名的游戏……</p>
        </div>
      ) : games.length === 0 ? (
        <div className="empty-state">
          <Sparkles size={36} className="text-green" />
          <h2>{(summary?.gapTotal ?? 0) === 0 ? '没有缺少中文名的游戏了' : '当前筛选下没有游戏'}</h2>
          <p className="muted">
            {(summary?.gapTotal ?? 0) === 0
              ? '所有游戏都已有中文名。'
              : '换一个筛选条件，或点击「查询全部缺少中文名的游戏」获取候选。'}
          </p>
        </div>
      ) : (
        <div className="name-list">
          {games.map((game) => {
            const cands = candidatesByApp.get(game.appid) ?? [];
            const pending = cands.filter((c) => c.status === 'pending');
            const accepted = cands.filter((c) => c.status === 'accepted');
            return (
              <div className="card name-row" key={game.appid} data-testid={`name-row-${game.appid}`}>
                <div className="name-row-head">
                  <div className="name-row-title">
                    <button type="button" className="link-btn" onClick={() => onOpenGame(game.appid)} title="查看游戏详情">
                      {game.currentName}
                    </button>
                    <span className={`badge ${DECISION_CLASS[game.decision]}`}>{DECISION_LABELS[game.decision]}</span>
                    {game.installed && <span className="badge badge-installed">已安装</span>}
                    {game.playtimeMinutes !== null && game.playtimeMinutes > 0 && (
                      <span className="badge badge-dim">{formatPlaytime(game.playtimeMinutes)}</span>
                    )}
                    <span className="muted small">AppID {game.appid}</span>
                  </div>
                  <div className="row gap-6">
                    <button
                      type="button"
                      className="btn btn-sm btn-ghost"
                      onClick={() => {
                        setEditing(editing === game.appid ? null : game.appid);

                      }}
                    >
                      <PenLine size={13} /> 手动填名
                    </button>
                    <button
                      type="button"
                      className="btn btn-sm btn-ghost"
                      onClick={() => void startProbe([game.appid], true)}
                      disabled={probing}
                      title="只重新查询这一款"
                    >
                      <RefreshCw size={13} /> 重新查询
                    </button>
                  </div>
                </div>

                {editing === game.appid && (
                  <div className="name-manual-row">
                    <input
                      className="input input-sm"
                      placeholder="输入中文名（保存为手动别名，优先级最高）"
                      disabled={batchBusy} value={drafts[game.appid] ?? ''}
                      autoFocus
                      onChange={(e) => setDrafts({...drafts,[game.appid]:e.target.value})}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') void saveManual(game.appid);
                        if (e.key === 'Escape') setEditing(null);
                      }}
                      data-testid={`name-manual-input-${game.appid}`}
                    />
                    <button
                      type="button"
                      className="btn btn-sm btn-primary"
                      onClick={() => void saveManual(game.appid)}
                      disabled={batchBusy || busyId === game.appid}
                    >
                      保存
                    </button>
                    <button type="button" className="btn btn-sm btn-ghost" onClick={() => setEditing(null)}>
                      取消
                    </button>
                  </div>
                )}

                {cands.length === 0 ? (
                  <div className="muted small name-empty">
                    {game.decision === 'unprobed' ? '尚未查询。' : '所有来源都没有给出中文译名。'}
                  </div>
                ) : (
                  <div className="name-cands">
                    {cands.map((cand) => (
                      <div
                        className={`name-cand ${cand.status} ${cand.isSuggested ? 'suggested' : ''}`}
                        key={cand.id}
                        data-testid={`name-cand-${cand.id}`}
                      >
                        <div className="name-cand-main">
                          <span className="name-cand-text">{cand.nameZh}</span>
                          <span className={`badge badge-src-${cand.source === 'xiaoheihe' ? 'community' : 'import'}`}>
                            {SOURCE_LABELS[cand.source]}
                          </span>
                          {cand.consensus && <span className="badge badge-ok">多个来源一致</span>}
                          {cand.isSuggested && <span className="badge badge-alias">建议显示名</span>}
                          {cand.status === 'accepted' && <span className="badge badge-ok">已采用</span>}
                          {cand.status === 'ignored' && <span className="badge badge-dim">已忽略</span>}
                        </div>
                        <div className="row gap-6">
                          {cand.status === 'pending' ? (
                            <>
                              <label><input type="checkbox" checked={picked[game.appid]===cand.id}
                                onChange={e=>setPicked({...picked,[game.appid]:e.target.checked?cand.id:0})} /> 采用</label>
                              <button
                                type="button"
                                className="btn btn-sm btn-primary"
                                onClick={() => void accept([cand.id])}
                                disabled={busyId === cand.id}
                                data-testid={`name-accept-${cand.id}`}
                              >
                                <Check size={13} /> 采用
                              </button>
                              <button
                                type="button"
                                className="btn btn-sm btn-ghost"
                                onClick={() => void setStatus([cand.id], 'ignored')}
                                disabled={busyId === cand.id}
                              >
                                忽略
                              </button>
                            </>
                          ) : (
                            <button
                              type="button"
                              className="btn btn-sm btn-ghost"
                              onClick={() => void setStatus([cand.id], 'pending')}
                              disabled={busyId === cand.id}
                            >
                              撤回
                            </button>
                          )}
                        </div>
                      </div>
                    ))}
                  </div>
                )}

                {pending.length > 1 && (
                  <div className="name-row-foot">
                    <span className="muted small">这一款有 {pending.length} 条待确认候选。</span>
                  </div>
                )}
                {accepted.length > 0 && (
                  <div className="name-row-foot">
                    <span className="muted small">
                      已采用：{accepted.map((c) => c.nameZh).join('、')}（{aliasSourceLabel('community')}）
                    </span>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
