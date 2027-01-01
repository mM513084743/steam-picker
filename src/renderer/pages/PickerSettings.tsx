import { useMemo, useState } from 'react';
import { ChevronDown, ChevronUp, Copy, Star, Trash2 } from 'lucide-react';
import {
  goals,
  builtins,
  currentScene,
  defaults,
  emptyFilters,
  scales,
  timeTags,
  type Factor,
  type PickState,
  type Preferences,
  type Scenario,
} from '../../core/batch';
import type { GameView, PickerFilters, PickerMeta } from '../../shared/types';
import { rankDrawDraft } from '../../core/pickerRound';
import { getSceneCopy } from '../lib/sceneCopy';

export function Select<T extends string>({
  value,
  options,
  onChange,
}: {
  value: T;
  options: Record<T, string>;
  onChange: (n: T) => void;
}) {
  return (
    <select value={value} onChange={(e) => onChange(e.target.value as T)}>
      {Object.entries(options).map(([key, label]) => (
        <option key={key} value={key}>
          {String(label)}
        </option>
      ))}
    </select>
  );
}
export function Labeled({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <label className="pk-field">
      <span>{label}</span>
      {children}
    </label>
  );
}
const keys = Object.keys(scales) as Factor[];
export function Settings({
  tab,
  initial,
  meta,
  games,
  store,
  now,
  apply,
  onDraw,
  drawBusy,
  locks,
  onTrust,
  onSync,
}: {
  tab: string;
  initial: Preferences;
  meta: PickerMeta;
  games: GameView[];
  store: PickState;
  now: number;
  apply: (p: Preferences, pickedScene?: boolean) => void;
  onDraw: (p: Preferences) => void;
  drawBusy: boolean;
  locks: number[];
  onTrust: () => void;
  onSync: () => void;
}) {
  const [p, set] = useState(initial),
    [search, find] = useState(''),
    [editing, edit] = useState<Scenario | null>(null);
  // Both full-library posters use 'any'. Only an explicit scene choice selects the ordinary poster.
  const [pickedScene, setPickedScene] = useState(false);
  const [advanced, advancedMode] = useState(false);
  const size = p.size < 2 ? 4 : p.size;
  const f = p.filters;
  const put = (patch: Partial<Preferences>) => set({ ...p, ...patch });
  const filter = (patch: Partial<PickerFilters>) => put({ filters: { ...f, ...patch } });
  const adjust = (k: Factor, n: number) => put({ factors: { ...p.factors, [k]: n } });
  const preview = useMemo(() => {
    const config = editing ? { ...p, scene: 'preview', custom: [{ ...editing, id: 'preview' }] } : p;
    return rankDrawDraft(games, initial, config, store, now, tab === 'weights' ? locks : []);
  }, [p, initial, games, store, now, editing, tab, locks]);
  const retained = preview.locks.length;
  const dropped = locks.length - retained;
  const chosenTags = new Set([...f.tagIds, ...f.excludeTagIds]);
  const available = meta.tags.filter((t) => t.name.toLowerCase().includes(search.trim().toLowerCase()));
  const active = currentScene(p);
  const choose = (s: Scenario) => apply({ ...p, scene: s.id, size: s.size || p.size }, true);
  const start = (s: Scenario, copy = true) =>
    edit({ ...s, id: copy ? crypto.randomUUID() : s.id, name: copy ? s.name + ' 副本' : s.name });
  const update = (patch: Partial<Scenario>) => editing && edit({ ...editing, ...patch });
  const manage = (s: Scenario, remove = false, move = 0) => {
    const arr = p.custom.filter((a) => a.id !== s.id);
    const idx = p.custom.findIndex((a) => a.id === s.id);
    if (!remove) arr.splice(idx < 0 ? arr.length : Math.max(0, idx + move), 0, s);
    put({
      custom: arr,
      plans: remove ? p.plans?.filter((plan) => plan.scene !== s.id) : p.plans,
      scene: remove && s.id === p.scene ? 'any' : p.scene,
    });
  };
  const [title, setTitle] = useState('');
  const scope = p.scope ?? { include: [], exclude: [], all: false };
  const ids = [...scope.include, ...scope.exclude];
  const reset = () => {
    setPickedScene(false);
    put({
      filters: emptyFilters,
      minScore: undefined,
      time: '不限',
      scene: 'any',
      scope: undefined,
      goal: 'any',
    });
  };
  return (
    <>
      {tab === 'filters' && (
        <>
          <p>当前范围 {games.length} 款 · 符合条件 {preview.items.length} 款</p>
          <details>
            <summary>为什么有 {games.length - preview.items.length} 款不参与？</summary>
            <p>暂停推荐 {preview.snoozed} 款 · 冷却中 {preview.blocked} 款 · 其他筛选和游戏状态限制 {games.length - preview.items.length - preview.snoozed - preview.blocked} 款</p>
            <p>筛选条件变化时开始新一轮，已抽过的游戏可再次出现。</p>
          </details>
          <div className="pk-tags">
            {[...builtins, ...p.custom].map((s) => (
              <button
                className={p.scene === s.id ? 'marked' : ''}
                key={s.id}
                onClick={() => { setPickedScene(true); put({ scene: s.id }); }}
              >
                {s.name}
              </button>
            ))}
          </div>
          <p>{active.description}</p>
          {!!Object.keys(p.votes?.[p.scene] ?? {}).length && (
            <details>
              <summary>本情景的个人反馈</summary>
              {Object.entries(p.votes![p.scene]).map(([id, v]) => (
                <div className="pk-split" key={id}>
                  <span>
                    {games.find((g) => g.appid === Number(id))?.name ?? id} · {v === 1 ? '很符合' : '不再抽卡'}
                  </span>
                  <button
                    onClick={() => {
                      const next = { ...p.votes![p.scene] };
                      delete next[Number(id)];
                      put({ votes: { ...p.votes, [p.scene]: next } });
                    }}
                  >
                    恢复默认
                  </button>
                </div>
              ))}
            </details>
          )}
          <Labeled label="游玩目标">
            <select
              disabled={p.equal}
              value={p.goal || 'any'}
              onChange={(e) => put({ goal: e.target.value as Preferences['goal'] })}
            >
              {Object.entries(goals).map(([id, label]) => (
                <option key={id} value={id}>
                  {label}
                </option>
              ))}
            </select>
          </Labeled>
          <details open={ids.length > 0 || undefined}>
            <summary>抽卡范围 · {ids.length ? ids.length + ' 个分组' : '全部游戏库'}</summary>
            <div className="pk-tags">
              {[false, true].map((all) => (
                <button
                  key={String(all)}
                  className={scope.all === all ? 'marked' : ''}
                  onClick={() => put({ scope: { ...scope, all } })}
                >
                  {all ? '同时满足' : '满足任一'}
                </button>
              ))}
            </div>
            <p>排除优先，重复游戏只计一次。没有勾选任何分组时从整个游戏库抽卡。</p>
            {ids.some((id) => !store.groups?.some((g) => g.id === id)) && (
              <button onClick={() => put({ scope: undefined })}>分组已删除 · 清空范围</button>
            )}
            {!store.groups?.length && <p>先在游戏库新建分组或导入 Steam 收藏夹。</p>}
            <div className="pk-group-list">
              {store.groups?.map((g) => (
                <Labeled key={g.id} label={g.name}>
                  <select
                    value={
                      scope.include.includes(g.id)
                        ? 'include'
                        : scope.exclude.includes(g.id)
                          ? 'exclude'
                          : 'none'
                    }
                    onChange={(e) => {
                      const next = {
                        ...scope,
                        include: scope.include.filter((id) => id !== g.id),
                        exclude: scope.exclude.filter((id) => id !== g.id),
                      };
                      if (e.target.value === 'include' || e.target.value === 'exclude')
                        next[e.target.value].push(g.id);
                      put({ scope: next });
                    }}
                  >
                    <option value="none">不限</option>
                    <option value="include">包含</option>
                    <option value="exclude">排除</option>
                  </select>
                </Labeled>
              ))}
            </div>
          </details>
          <Labeled label="最低好评率 · Steam 总体">
            <select value={p.minScore ?? 0} onChange={(e) => put({ minScore: Number(e.target.value) })}>
              {[0, 60, 70, 80, 85, 90, 95].map((n) => (
                <option key={n} value={n}>
                  {n ? n + '%（排除未知）' : '不限'}
                </option>
              ))}
            </select>
          </Labeled>
          <Labeled label="游戏来源">
            <Select
              value={f.source}
              options={{
                all: games.some(g => !g.ownedByMe && !g.familyOnly) ? '全部来源（含归属未知）' : '全部来源',
                owned: '自己拥有', family: '仅家庭共享',
              }}
              onChange={(source) => filter({ source })}
            />
          </Labeled>
          <Labeled label="安装状态">
            <Select
              value={f.install}
              options={{ all: '全部', installed: '已安装', uninstalled: '未安装' }}
              onChange={(install) => filter({ install })}
            />
          </Labeled>
          <Labeled label="游玩状态">
            <Select
              value={f.play}
              options={{ all: '不限', unplayed: '没玩过', lt2h: '少于 2 小时', not30d: '30 天没玩' }}
              onChange={(play) => filter({ play })}
            />
          </Labeled>
          <Labeled label="包含已通关">
            <input
              type="checkbox"
              checked={f.includeCompleted}
              onChange={(e) => filter({ includeCompleted: e.target.checked })}
            />
          </Labeled>
          <Labeled label="可用时间 · 实验性">
            <select disabled={p.equal} value={p.time} onChange={(e) => put({ time: e.target.value })}>
              {Object.keys(timeTags).map((t) => (
                <option key={t}>{t}</option>
              ))}
            </select>
          </Labeled>
          <p>根据常见标签调整偏好，不能保证单局时长。</p>
          <details>
            <summary>首页快捷组合 · {(p.plans ?? []).length}/4</summary>
            {(p.plans ?? []).map((plan) => (
              <div className="pk-split" key={plan.name}>
                <span>{plan.name}</span>
                <button onClick={() => put({ plans: p.plans?.filter((a) => a !== plan) })}>移除</button>
              </div>
            ))}
            <input
              type="search"
              maxLength={10}
              placeholder="例如 下班半小时"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
            />
            <button
              disabled={
                !title.trim() || (p.plans?.length ?? 0) >= 4 || p.plans?.some((x) => x.name === title.trim())
              }
              onClick={() => {
                const { scene, time, scope, filters, goal, minScore } = p;
                put({
                  plans: [...(p.plans ?? []), { name: title.trim(), scene, time, scope, filters, goal, minScore }],
                });
                setTitle('');
              }}
            >
              保存当前组合
            </button>
          </details>
          <details>
            <summary>兼容旧版预设和时长设置</summary>
            {meta.presets.map((t) => (
              <button
                key={t.id}
                data-testid={'preset-' + t.id}
                title={t.description}
                onClick={() => {
                  setPickedScene(false);
                  put({
                    scene: 'any',
                    filters: {
                      ...emptyFilters,
                      tagIds: t.tagIds,
                      play: t.play,
                      source: t.source,
                      install: t.install,
                      mode: t.mode,
                    },
                  });
                }}
              >
                {t.label}
                {t.missingTags.length ? '（缺部分标签）' : ''}
              </button>
            ))}
            <Labeled label="把家庭共享时长算作我的">
              <input type="checkbox" checked={meta.playtimeTrusted} onChange={onTrust} />
            </Labeled>
            <p>确认这些时长是你自己玩的再打开。</p>
          </details>
          <Labeled label="包含标签">
            <Select
              value={f.mode}
              options={{ and: '同时符合', or: '任意符合' }}
              onChange={(mode) => filter({ mode })}
            />
          </Labeled>
          <p>点击依次切换为包含、排除和不限制。</p>
          <input
            type="search"
            placeholder="搜索 Steam 标签"
            value={search}
            onChange={(e) => find(e.target.value)}
          />
          <div className="pk-tags">
            {[...available]
              .sort((a, b) => Number(chosenTags.has(b.tagid)) - Number(chosenTags.has(a.tagid)))
              .slice(0, 100)
              .map((t) => {
                const id = t.tagid,
                  inc = f.tagIds.includes(id),
                  exc = f.excludeTagIds.includes(id);
                return (
                  <button
                    key={id}
                    data-tag={id}
                    className={inc ? 'marked' : exc ? 'negative' : ''}
                    onClick={() =>
                      filter({
                        tagIds: inc || exc ? f.tagIds.filter((i) => i !== id) : [...f.tagIds, id],
                        excludeTagIds: inc
                          ? [...f.excludeTagIds, id]
                          : f.excludeTagIds.filter((i) => i !== id),
                      })
                    }
                  >
                    {inc ? '＋ ' : exc ? '− ' : ''}
                    {t.name} · {t.count}
                  </button>
                );
              })}
          </div>
          {!meta.tags.length && <button onClick={onSync}>去同步标签</button>}
          {preview.unknown > 0 && <p>时长未知，已略过 {preview.unknown} 款</p>}
          <button onClick={reset}>重置筛选和情景</button>
        </>
      )}
      {tab === 'weights' && (
        <>
          <div className="pk-custom-draw">
            <Labeled label="自定义抽卡张数（2–10 款）">
              <select value={size} onChange={e => put({ size: Number(e.target.value) })}>
                {Array.from({ length: 9 }, (_, i) => i + 2).map(n => <option key={n} value={n}>{n} 款</option>)}
              </select>
            </Labeled>
            <button className="pk-primary" disabled={drawBusy || !preview.canAdd || retained >= size}
              onClick={() => onDraw({ ...p, size })}>保存并抽 {size} 款</button>
            <small>{retained >= size ? '当前已锁定 ' + retained + ' 张，可先解锁或选更多张数'
              : !preview.canAdd ? '已没有新的候选游戏'
              : dropped ? '有 ' + dropped + ' 款锁定的游戏不符合新条件，本次不保留。'
              : '候选不足时只抽剩余游戏。'}</small>
          </div>
          <Labeled label="抽卡方式">
            <Select
              value={p.equal ? 'equal' : 'smart'}
              options={{ equal: '完全随机', smart: '智能加权' }}
              onChange={(v) => put({ equal: v === 'equal' })}
            />
          </Labeled>
          {p.equal ? (
            <p>忽略所有偏好权重。筛选条件、禁止推荐和本轮不重复仍然生效。</p>
          ) : (
            <>
              <Labeled label="高好评率优先 · 至少 50 条、80% 好评">
                <input
                  type="checkbox"
                  checked={!!p.scoreBonus}
                  onChange={(e) => put({ scoreBonus: e.target.checked })}
                />
              </Labeled>
              <Labeled label="情景匹配">
                <Select
                  value={p.strength ?? 'balanced'}
                  options={{ exact: '精准推荐', balanced: '均衡推荐', explore: '探索惊喜' }}
                  onChange={(strength) => put({ strength })}
                />
              </Labeled>
              <Labeled label="同批优先不同类型">
                <input
                  type="checkbox"
                  checked={p.diverse !== false}
                  onChange={(e) => put({ diverse: e.target.checked })}
                />
              </Labeled>
              <div className="pk-split">
                <h3>推荐偏好</h3>
                <button onClick={() => advancedMode(!advanced)}>{advanced ? '简单设置' : '高级设置'}</button>
              </div>
              {keys
                .filter((k) => k !== 'cool' && (advanced || ['fresh', 'installed', 'stale'].includes(k)))
                .map((k) => {
                  const [title, min, max] = scales[k];
                  return (
                    <Labeled key={k} label={title}>
                      {advanced ? (
                        <>
                          <input
                            aria-label={title}
                            type="range"
                            min={min}
                            max={max}
                            step=".1"
                            value={p.factors[k]}
                            onChange={(e) => adjust(k, e.target.valueAsNumber)}
                          />
                          <b>×{p.factors[k].toFixed(1)}</b>
                        </>
                      ) : (
                        <select value={p.factors[k]} onChange={(e) => adjust(k, +e.target.value)}>
                          {![1, 1.5, 3].includes(p.factors[k]) && (
                            <option value={p.factors[k]}>自定 ×{p.factors[k]}</option>
                          )}
                          <option value="1">关闭</option>
                          <option value="1.5">适中 ×1.5</option>
                          <option value="3">强烈 ×3</option>
                        </select>
                      )}
                    </Labeled>
                  );
                })}
            </>
          )}
          <h3>冷却与去重</h3>
          <Labeled label="长期冷却">
            <Select
              value={p.cooling}
              options={{ off: '允许重复', reduce: '降低概率', exclude: '禁止推荐' }}
              onChange={(cooling) => put({ cooling })}
            />
          </Labeled>
          {p.cooling !== 'off' && (
            <>
              <Labeled label="触发条件">
                <Select
                  value={p.trigger}
                  options={{ view: '出现在结果中', choose: '确认选择', launch: '发起启动' }}
                  onChange={(trigger) => put({ trigger })}
                />
              </Labeled>
              <Labeled label="冷却天数（1–365）">
                <input
                  type="number"
                  min={1}
                  max={365}
                  value={p.days}
                  onChange={(e) => put({ days: Math.max(1, Math.min(365, Math.round(+e.target.value))) })}
                />
              </Labeled>
              {p.cooling === 'reduce' && !p.equal && (
                <Labeled label="冷却期降权">
                  <input
                    type="range"
                    min=".1"
                    max="1"
                    step=".1"
                    value={p.factors.cool}
                    onChange={(e) => adjust('cool', +e.target.value)}
                  />
                  ×{p.factors.cool}
                </Labeled>
              )}
            </>
          )}
          <h3>抽卡体验</h3>
          <Labeled label="动画">
            <select value={p.motion} onChange={(e) => put({ motion: +e.target.value })}>
              {[0, 200, 600, 1500].map((v, i) => (
                <option value={v} key={v}>
                  {['关闭', '快速 · 0.2 秒', '标准 · 0.6 秒', '仪式 · 1.5 秒'][i]}
                </option>
              ))}
            </select>
          </Labeled>
          <Labeled label="主题套装与卡包（标准 / 仪式播放）">
            <select
              value={p.pack ?? 'forest'}
              onChange={(e) => put({ pack: e.target.value as typeof p.pack })}
            >
              <option value="forest">暮色 · 金箔卡包</option>
              <option value="prism">极光 · 极光箔包</option>
              <option value="balatro">像素 · 复古扑克与 CRT</option>
              <option value="endfield">终末 · 工业通行证与装甲门</option>
              <option value="rhine">莱茵 · 光学档案盒</option>
              <option value="apple">流体 · 空间液态玻璃</option>
              <option value="off">关闭卡包动画</option>
            </select>
          </Labeled>
          <Labeled label="出卡与开包速度">
            <input
              aria-label="出卡与开包速度"
              type="range"
              min="0.25"
              max="2"
              step="0.05"
              value={p.revealSpeed ?? 0.85}
              onChange={(e) => put({ revealSpeed: e.target.valueAsNumber })}
            />
            <b>{(p.revealSpeed ?? 0.85).toFixed(2)}×</b>
          </Labeled>
          <Labeled label="稀有度光效强度">
            <Select
              value={p.foilMode ?? 'vivid'}
              options={{ vivid: '炫目稀有（明显外框光环）', soft: '柔和稀有（克制不刺眼）' }}
              onChange={(foilMode) => put({ foilMode })}
            />
          </Labeled>
          <Labeled label="抽卡音效">
            <input type="checkbox" checked={p.sound} onChange={(e) => put({ sound: e.target.checked })} />
          </Labeled>
          <Labeled label="背景">
            <Select
              value={p.backdrop}
              options={{ dynamic: '跟随游戏', fixed: '暮色山林', plain: '纯深灰' }}
              onChange={(backdrop) => put({ backdrop })}
            />
          </Labeled>
          <button
            onClick={() =>
              set({
                ...defaults(),
                custom: p.custom,
                size: p.size,
                filters: p.filters,
                scene: p.scene,
                badge: p.badge,
                lowPerf: p.lowPerf,
                minScore: p.minScore,
                plans: p.plans,
                votes: p.votes,
                scope: p.scope,
                goal: p.goal,
              })
            }
          >
            恢复默认偏好
          </button>
        </>
      )}
      {tab === 'scenes' && !editing && (
        <>
          <button
            className="pk-outline"
            type="button"
            onClick={() =>
              edit({ ...builtins[0], id: crypto.randomUUID(), name: '', icon: '★', description: '' })
            }
          >
            ＋ 新建情景
          </button>
          <p>点名称立即应用。编辑、排序或删除后点底部保存。</p>
          {[...p.custom, ...builtins].map((s) => {
            const own = p.custom.includes(s);
            const copy = own ? null : getSceneCopy(s.id);
            return (
              <div className="pk-split pk-rule" key={s.id}>
                <button className="pk-stack" onClick={() => choose(s)}>
                  <b>
                    {s.icon} {s.name}
                    {s.id === p.scene ? ' ✓' : ''}
                    {copy && <span className="pk-scene-badge">{copy.name}</span>}
                  </b>
                  <small>{s.description || s.rules.length + ' 条偏好'}</small>
                </button>
                <button title="复制" onClick={() => start(s)}>
                  <Copy />
                </button>
                {own && (
                  <>
                    <button onClick={() => start(s, false)}>编辑</button>
                    <button title="收藏到常用" onClick={() => manage({ ...s, favorite: !s.favorite })}>
                      <Star fill={s.favorite ? 'currentColor' : 'none'} />
                    </button>
                    <button title="上移" onClick={() => manage(s, false, -1)}>
                      <ChevronUp />
                    </button>
                    <button title="下移" onClick={() => manage(s, false, 1)}>
                      <ChevronDown />
                    </button>
                    <button title="删除" onClick={() => manage(s, true)}>
                      <Trash2 />
                    </button>
                  </>
                )}
              </div>
            );
          })}
        </>
      )}
      {tab === 'scenes' && editing && (
        <>
          <Labeled label="名称">
            <input
              placeholder="例如 周五晚上"
              maxLength={22}
              value={editing.name}
              onChange={(e) => update({ name: e.target.value })}
            />
          </Labeled>
          <Labeled label="图标">
            <input maxLength={6} value={editing.icon} onChange={(e) => update({ icon: e.target.value })} />
          </Labeled>
          <Labeled label="描述">
            <input
              maxLength={52}
              value={editing.description}
              onChange={(e) => update({ description: e.target.value })}
            />
          </Labeled>
          <Labeled label="默认数量">
            <select value={editing.size} onChange={(e) => update({ size: +e.target.value })}>
              {Array.from({ length: 11 }, (_, n) => (
                <option key={n} value={n}>
                  {n || '沿用当前'}
                </option>
              ))}
            </select>
          </Labeled>
          <Labeled label="必须已安装">
            <input
              type="checkbox"
              checked={editing.installed}
              onChange={(e) => update({ installed: e.target.checked })}
            />
          </Labeled>
          <Labeled label="必须没玩过">
            <input
              type="checkbox"
              checked={editing.fresh}
              onChange={(e) => update({ fresh: e.target.checked })}
            />
          </Labeled>
          {editing.kind && (
            <button onClick={() => update({ kind: undefined })}>
              移除继承的「{goals[editing.kind]}」加成
            </button>
          )}
          <h3>标签规则</h3>
          <select
            aria-label="添加标签"
            value=""
            onChange={(e) => update({ rules: [...editing.rules, [e.target.value, 1.5]] })}
          >
            <option disabled value="">
              ＋ 选择游戏库标签
            </option>
            {meta.tags
              .filter(
                (t) =>
                  ![...editing.require, ...editing.forbid, ...editing.rules.map((a) => a[0])].includes(
                    t.name,
                  ),
              )
              .map((t) => (
                <option key={t.tagid}>{t.name}</option>
              ))}
          </select>
          {[...new Set([...editing.require, ...editing.forbid, ...editing.rules.map((a) => a[0])])].map(
            (tag) => {
              const v = editing.require.includes(tag)
                ? 'must'
                : editing.forbid.includes(tag)
                  ? 'no'
                  : String(editing.rules.find((x) => x[0] === tag)?.[1]);
              return (
                <Labeled key={tag} label={tag}>
                  <select
                    value={v}
                    onChange={(e) => {
                      const value = e.target.value,
                        require = editing.require.filter((t) => t !== tag),
                        forbid = editing.forbid.filter((t) => t !== tag),
                        rules = editing.rules.filter((a) => a[0] !== tag);
                      if (value === 'must') require.push(tag);
                      else if (value === 'no') forbid.push(tag);
                      else if (+value) rules.push([tag, +value]);
                      update({ require, forbid, rules });
                    }}
                  >
                    <option value="must">必须包含</option>
                    <option value="no">完全排除</option>
                    {[0.1, 0.25, 0.4, 0.5, 0.75, 1.3, 1.5, 2, 3, 4].map((n) => (
                      <option key={n} value={n}>
                        {n > 1 ? '优先' : '避免'} ×{n}
                      </option>
                    ))}
                    <option value="0">移除规则</option>
                  </select>
                </Labeled>
              );
            },
          )}
          <button onClick={() => edit(null)}>取消编辑</button>
        </>
      )}
      <div className="pk-apply">
        <small>符合 {preview.items.length} 款 · 新条件将重开本轮</small>
        <button
          className="pk-primary"
          disabled={!!editing && !editing.name.trim()}
          onClick={() => {
            if (!editing) return apply(p, pickedScene);
            const custom = p.custom.some((s) => s.id === editing.id)
              ? p.custom.map((s) => (s.id === editing.id ? editing : s))
              : [...p.custom, editing];
            apply({ ...p, custom, scene: editing.id, size: editing.size || p.size }, true);
          }}
        >
          {editing ? '保存并应用' : tab === 'filters' ? '应用筛选' : '保存设置'}
        </button>
      </div>
    </>
  );
}
