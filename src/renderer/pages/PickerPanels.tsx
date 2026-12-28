import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Check, ChevronRight, X } from 'lucide-react';
import { type GameView, type UserStatePatch } from '../../shared/types';
import { normal, untilTime, type Item, type Personal, type Preferences } from '../../core/batch';
import { formatDateTime } from '../lib/format';
import { Labeled } from './PickerSettings';
import { getApi, cleanError } from '../api';
import { useToast } from '../components/Toast';

export function Panel({ title, close, children }: { title: string; close: () => void; children: ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const dialog = ref.current!;
    dialog.showModal();
    return () => dialog.close();
  }, []);
  return (
    <dialog
      ref={ref}
      className="pk-panel"
      onCancel={close}
      onClick={(e) => {
        if (e.target === ref.current) close();
      }}
    >
      <div className="pk-sheet">
        <header>
          <h2>{title}</h2>
          <button aria-label="关闭" onClick={close}>
            <X />
          </button>
        </header>
        {children}
      </div>
    </dialog>
  );
}
// The outer article owns geometry. A slow poster must never block interaction.
export function PosterArt({ game }: { game: GameView }) {
  const [poster, setPoster] = useState<'loading' | 'ready' | 'missing'>('loading');
  const [fallback, setFallback] = useState(false);
  const [wide, setWide] = useState<'capsule' | 'cover' | 'missing'>('capsule');
  const [wideReady, setWideReady] = useState(false);
  useEffect(() => {
    if (poster === 'ready') {
      const release = window.setTimeout(() => setFallback(false), 250);
      return () => clearTimeout(release);
    }
    if (poster !== 'loading') return;
    const timer = window.setTimeout(() => setFallback(true), 180);
    return () => clearTimeout(timer);
  }, [poster]);
  const wideUrl = 'steamcover://' + wide + '/' + game.appid;
  return (
    <span className="pk-art" aria-hidden="true">
      {!wideReady && poster !== 'ready' && <span className="pk-monogram">{Array.from(game.name)[0]}</span>}
      {fallback && wide !== 'missing' && (
        <>
          {wideReady && <img className="pk-blur" draggable={false} alt="" src={wideUrl} />}
          <img
            key={wide}
            className="pk-wide"
            alt=""
            draggable={false}
            src={wideUrl}
            style={{ opacity: wideReady ? 1 : 0 }}
            onLoad={() => setWideReady(true)}
            onError={() => setWide(wide === 'capsule' ? 'cover' : 'missing')}
          />
        </>
      )}
      {poster !== 'missing' && (
        <img
          className={'pk-poster' + (poster === 'ready' ? ' ready' : '')}
          alt=""
          draggable={false}
          fetchPriority="high"
          src={'steamcover://poster/' + game.appid}
          onLoad={() => setPoster('ready')}
          onError={() => {
            setPoster('missing');
            setFallback(true);
          }}
        />
      )}
    </span>
  );
}
export function Art({ game }: { game: GameView }) {
  const [step, fail] = useState(0);
  return (
    <div className="pk-art">
      {step === 2 ? (
        <span>{game.name.slice(0, 1)}</span>
      ) : (
        <img
          alt=""
          draggable={false}
          src={'steamcover://' + (step ? 'cover' : 'capsule') + '/' + game.appid}
          onError={() => fail(step + 1)}
        />
      )}
    </div>
  );
}
export function Skyline({ id, mode }: { id?: number; mode: Preferences['backdrop'] }) {
  const [url, set] = useState('');
  const [last, previous] = useState('');
  useEffect(() => {
    if (!url) return;
    const id = window.setTimeout(() => previous(url), 560);
    return () => clearTimeout(id);
  }, [url]);
  useEffect(() => {
    if (!id || mode !== 'dynamic') {
      set('');
      return;
    }
    const image = new Image();
    image.onload = () => set(image.src);
    image.onerror = () => set('');
    image.src = 'steamcover://hero/' + id;
    return () => {
      image.onload = null;
      image.onerror = null;
    };
  }, [id, mode]);
  if (mode === 'plain') return null;
  return (
    <div aria-hidden="true" className="pk-sky">
      <div className="pk-mountain" />
      {last && url && <div className="pk-horizon" style={{ backgroundImage: 'url(' + last + ')' }} />}
      <div
        key={url}
        className="pk-horizon pk-fade"
        style={{ backgroundImage: url ? 'url(' + url + ')' : undefined, opacity: url ? 1 : 0 }}
      />
    </div>
  );
}
export function Odds({ list, open }: { list: (Item & {chance:number})[]; open: (id: number) => void }) {
  const [q, set] = useState(''),
    [order, sort] = useState('high'),
    [limit, more] = useState(60);
  const total = list.reduce((a, b) => a + b.chance, 0);
  const result = list
    .filter((x) => x.name.toLowerCase().includes(q.toLowerCase()))
    .sort((a, b) =>
      order === 'name'
        ? a.name.localeCompare(b.name, 'zh')
        : order === 'high'
          ? b.chance - a.chance
          : a.chance - b.chance,
    );
  return (
    <>
      <p>
        下一次抽卡的候选共 {list.length} 款。概率已计入当前情景的偏好和你锁定的卡牌。每抽卡一款，剩余概率会重新计算。
      </p>
      <input type="search" value={q} placeholder="搜索游戏" onChange={(e) => set(e.target.value)} />
      <Labeled label="排序">
        <select value={order} onChange={(e) => sort(e.target.value)}>
          <option value="high">抽卡概率从高到低</option>
          <option value="low">抽卡概率从低到高</option>
          <option value="name">游戏名称</option>
        </select>
      </Labeled>
      {result.slice(0, limit).map((g) => (
        <details key={g.id}>
          <summary>
            {g.name} · {((g.chance / total) * 100).toLocaleString('zh', { maximumSignificantDigits: 4 })}%
          </summary>
          <p>
            基础 1 ·{' '}
            {g.parts.map(([name, m]) => name + ' ×' + Number(m.toFixed(3))).join(' · ') || '无额外倍率'}
          </p>
          <button onClick={() => open(g.id)}>
            基础权重 {Number(g.weight.toFixed(4))} · 查看详情 <ChevronRight />
          </button>
        </details>
      ))}
      {result.length > limit && <button onClick={() => more(limit + 60)}>显示更多</button>}
    </>
  );
}
export function Multiplier({ value, change }: { value: number; change: (n: number) => void }) {
  return (
    <Labeled label="个人推荐偏好">
      <select value={value} onChange={(e) => change(+e.target.value)}>
        {[0.25, 0.5, 1, 2, 5].map((n, i) => (
          <option value={n} key={n}>
            {['尽量不推荐', '减少推荐', '正常推荐', '优先推荐', '强烈推荐'][i]} ×{n}
          </option>
        ))}
      </select>
    </Labeled>
  );
}
export function DetailPreference({
  profile,
  appid,
  changed,
}: {
  profile: number;
  appid: number;
  changed: () => void;
}) {
  const [value, set] = useState<number | null>(null);
  const notify = useToast();
  useEffect(() => {
    let alive = true;
    getApi()
      .batchCommand(profile, { op: 'load' })
      .then((r) => {
        if (alive) set(r?.personal[appid]?.mult ?? 1);
      })
      .catch((e) => notify(cleanError(e), 'error'));
    return () => {
      alive = false;
    };
  }, [profile, appid]);
  if (value === null) return null;
  return (
    <Multiplier
      value={value}
      change={async (mult) => {
        try {
          await getApi().batchCommand(profile, { op: 'personal', ids: [appid], value: { mult } });
          set(mult);
          changed();
        } catch (e) {
          notify(cleanError(e), 'error');
        }
      }}
    />
  );
}
export type Feedback = (
  id: number,
  change: Partial<Personal>,
  patch?: UserStatePatch,
  skip?: boolean,
) => void;
export function FeedbackMenu({
  game,
  personal,
  save,
  detail,
  skip,
  now,
}: {
  game: GameView;
  personal: Personal;
  save: Feedback;
  detail: () => void;
  skip: () => void;
  now: number;
}) {
  const [date, set] = useState(''),
    id = game.appid;
  return (
    <>
      <button className="pk-link" onClick={detail}>
        游戏详情、安装与 Steam 商店 <ChevronRight />
      </button>
      <Multiplier value={personal.mult} change={(mult) => save(id, { mult })} />
      <h3>暂时不想玩</h3>
      <button className="pk-link" onClick={skip}>
        本轮跳过
      </button>
      {[0, 7, 30].map((days, i) => (
        <button key={days} className="pk-link" onClick={() => save(id, { until: untilTime(days, now) })}>
          {['今天不想玩', '7 天内不推荐', '30 天内不推荐'][i]}
          <small>{formatDateTime(untilTime(days, now))} 恢复</small>
        </button>
      ))}
      <div className="pk-split">
        <input
          aria-label="恢复时间"
          type="datetime-local"
          value={date}
          onChange={(e) => set(e.target.value)}
        />
        <button
          disabled={!(Date.parse(date) > Date.now())}
          onClick={() => save(id, { until: Math.floor(Date.parse(date) / 1000) })}
        >
          暂停到这个时间
        </button>
      </div>
      <h3>我的标记</h3>
      <button className="pk-link" onClick={() => save(id, {}, { completed: !game.completed })}>
        <Check />
        {game.completed ? '取消通关' : '我已经通关'}
      </button>
      <button className="pk-link negative" onClick={() => save(id, {}, { blacklisted: true })}>
        永久排除（加入黑名单）
      </button>
      <p>可在「排除与推荐管理」中恢复。临时暂停到期后保留个人偏好。</p>
    </>
  );
}
export function Manage({
  games,
  personal,
  now,
  save,
  reset,
}: {
  games: GameView[];
  personal: Record<number, Personal>;
  now: number;
  save: Feedback;
  reset: (ids: number[], key: Partial<Personal>) => void;
}) {
  const [q, set] = useState(''),
    [kind, pick] = useState('暂停中'),
    [editId, edit] = useState(0);
  const list = games.filter((g) => {
    const a = personal[g.appid] ?? normal;
    return (
      g.name.toLowerCase().includes(q.toLowerCase()) &&
      (kind === '暂停中'
        ? a.until > now
        : kind === '优先'
          ? a.mult > 1
          : kind === '减少'
            ? a.mult < 1
            : g.blacklisted)
    );
  });
  return (
    <>
      <div className="pk-tags">
        {['暂停中', '优先', '减少', '永久排除'].map((k) => (
          <button className={k === kind ? 'marked' : ''} key={k} onClick={() => pick(k)}>
            {k}
          </button>
        ))}
      </div>
      <input type="search" placeholder="按名称搜索" value={q} onChange={(e) => set(e.target.value)} />
      {kind !== '永久排除' && list.length > 0 && (
        <details>
          <summary>批量恢复筛选出的 {list.length} 款</summary>
          <button
            onClick={() =>
              reset(
                list.map((g) => g.appid),
                kind === '暂停中' ? { until: 0 } : { mult: 1 },
              )
            }
          >
            确认恢复
          </button>
        </details>
      )}
      {!list.length && <p>这里还没有匹配的游戏。</p>}
      {list.map((g) => {
        const id = g.appid,
          a = personal[id] ?? normal;
        return (
          <div className="pk-rule" key={id}>
            <div className="pk-split">
              <span>
                {g.name}
                <small>
                  {kind === '暂停中'
                    ? formatDateTime(a.until) + ' 恢复'
                    : kind === '永久排除'
                      ? '永久排除'
                      : '×' + a.mult}
                </small>
              </span>
              {kind === '暂停中' && <button onClick={() => edit(id)}>修改</button>}
              <button
                onClick={() =>
                  kind === '永久排除'
                    ? save(id, {}, { blacklisted: false })
                    : save(id, kind === '暂停中' ? { until: 0 } : { mult: 1 })
                }
              >
                恢复
              </button>
            </div>
            {editId === id && kind === '暂停中' && (
              <input
                type="datetime-local"
                aria-label="修改恢复日期"
                onChange={(e) => {
                  const t = Date.parse(e.target.value);
                  if (t > Date.now()) save(id, { until: Math.floor(t / 1000) });
                }}
              />
            )}
          </div>
        );
      })}
    </>
  );
}
