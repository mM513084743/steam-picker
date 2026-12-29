import { useMemo, useState } from 'react';
import { RotateCcw, Dices, Shuffle, Star, Sparkles } from 'lucide-react';
import { emptyStreak } from '../../core/rarityTrial';
import { back, type Pack } from '../skin';
import { odds, presets, ratingTrials, trialSize } from '../odds';
import { approaches, eligible, explore, sessionPool, seeded, type Vote } from '../discovery';
import type { CloudProps } from './cloud';
import type { Inventory } from './organize';
import { noon, votes } from '../../../tests/lab/catalog';
import { data, games, Options, Section, Note, Measure, Check, Empty, nameOf } from './parts';

type Rule = (typeof presets)[number];
const seed = 20261230;
function Trial({ rule, pack, rating }: { rule: Rule; pack: Pack; rating: number }) {
  const [cursor, setCursor] = useState(seed);
  const [turns, setTurns] = useState(0);
  const [streak, setStreak] = useState(emptyStreak);
  const [face, setFace] = useState(false);
  const [example, setExample] = useState(false);
  const current = useMemo(
    () => odds(rule.rules, 10, cursor, ratingTrials[rating].quality, streak),
    [rule, cursor, rating, streak],
  );
  function more() {
    setStreak(current.state);
    setCursor(current.seed);
    setTurns(turns + 1);
    setFace(false);
    setExample(false);
  }
  function reset() {
    setStreak(emptyStreak());
    setCursor(seed);
    setTurns(0);
    setFace(false);
    setExample(false);
  }
  return (
    <Section className="draw-table">
      <div className="bar">
        <div>
          <h2>第 {turns + 1} 组</h2>
          <small>
            已试抽 {(turns + 1) * 10} 张 · 连续 {current.state.belowUr} 张未出 UR
          </small>
        </div>
        <div className="controls">
          <button onClick={reset}>
            <RotateCcw size={16} />
            重置
          </button>
          <button className="primary" onClick={more}>
            <Dices size={18} />
            再抽 10 张
          </button>
        </div>
      </div>
      <div className="card-strip" aria-live="polite">
        {current.last.map(({ grade, promoted }, i) => {
          const key = back(pack, grade);
          return (
            <div key={i} className={'tier tier-' + grade}>
              <div className="card" data-back={key}>
                {face ? (
                  <b>{grade}</b>
                ) : key === 'builtin' ? (
                  <Star />
                ) : (
                  <img src={data.art[key]} alt={key === 'compass' ? '罗盘' : '皇帝'} />
                )}
              </div>
              <strong>{grade}</strong>
              {promoted && <small>保底</small>}
            </div>
          );
        })}
      </div>
      <div className="bar">
        <p>
          {rule.rules.urBy
            ? '最多再抽 ' +
              (rule.rules.urBy - current.state.belowUr) +
              ' 张会出 UR，最多 ' +
              (10 - current.state.belowSr) +
              ' 张出 SR 或以上。'
            : '每张独立判定，没有保底上限。'}
        </p>
        <button onClick={() => setFace(!face)}>{face ? '查看卡背' : '翻到正面'}</button>
      </div>
      {rule.rules.urBy && (
        <details open={example} onToggle={(e) => setExample(e.currentTarget.open)}>
          <summary>看看连续 {rule.rules.urBy - 1} 张没有 UR 时会怎样</summary>
          <div className="inline-demo">
            {back(pack, 'UR') === 'emperor' ? (
              <img src={data.art.emperor} width="72" height="108" alt="皇帝卡背" />
            ) : (
              <Star />
            )}
            <p>第 {rule.rules.urBy} 张必出 UR。若这张本来就抽到 UR，不重复发卡。这个示例不计入试抽。</p>
          </div>
        </details>
      )}
    </Section>
  );
}
export function Draw({ pack }: { pack: Pack }) {
  const [key, setKey] = useState<Rule['key']>('long');
  const [rating, setRating] = useState(0);
  const rule = presets.find((r) => r.key === key)!;
  return (
    <>
      <div className="bar">
        <Options<Rule['key']>
          label="保底方案"
          value={key}
          change={setKey}
          items={presets.map((p) => [p.key, p.label])}
        />
        <select
          aria-label="评分对概率的影响"
          value={rating}
          onChange={(e) => setRating(Number(e.target.value))}
        >
          {ratingTrials.map(({ label }, i) => (
            <option value={i} key={label}>
              {label}
            </option>
          ))}
        </select>
      </div>
      <Trial key={key + rating} rule={rule} pack={pack} rating={rating} />
      <Section
        title={'每种方案试抽 ' + trialSize / 10000 + ' 万张'}
        action={<small>同一组随机数 · {ratingTrials[rating].label}</small>}
      >
        <div className="scroll">
          <table>
            <thead>
              <tr>
                <th>规则</th>
                <th>UR 占比</th>
                <th>UR 总数</th>
                <th>保底补出的 UR</th>
                <th>最长连续未出 UR</th>
              </tr>
            </thead>
            <tbody>
              {data.forecasts[rating].map((f) => (
                <tr key={f.key} className={key === f.key ? 'selected-row' : ''}>
                  <th>{f.label}</th>
                  <td data-label="UR 占比">{((100 * f.totals.UR) / f.count).toFixed(3)}%</td>
                  <td data-label="UR 总数">{f.totals.UR}</td>
                  <td data-label="保底补出的 UR">{f.extra}</td>
                  <td data-label="最长连续未出 UR">{f.longest} 张</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <Note>
          正式版的 UR 基础概率为 1%，评分最多上下浮动 0.1 个百分点。这里按新卡逐张计数，两种保底方案都保证 10
          张内至少 1 张 SR 或以上。切换规则或评分会重新试抽。
        </Note>
      </Section>
    </>
  );
}

const filters = [
  ['any', '不限'],
  ['15', '15 分钟'],
  ['30', '30 分钟'],
  ['60', '1 小时'],
] as const;
export function Discover({ support, model }: CloudProps & { model: Inventory }) {
  const { inventory, plans } = model;
  const noCloud = new Set(support.list.filter((g) => g.cloud === 'no').map((g) => g.appid));
  const [limit, setLimit] = useState<string>('any');
  const [trialSeed, setTrialSeed] = useState(seed);
  const [marked, setMarked] = useState<Vote[]>(votes);
  const [install, setInstall] = useState(false);
  const [noSync, setNoSync] = useState(false);
  const { games: choices, unknown } = sessionPool(inventory, plans, limit === 'any' ? null : Number(limit));
  const pool = choices.filter((g) => (!install || g.fullyInstalled) && (!noSync || noCloud.has(g.appid)));
  const results = explore(pool, marked, noon / 1000, trialSeed, 3, 200);
  return (
    <>
      <div className="bar">
        <div className="controls">
          <Options label="单局时长" value={limit} items={filters} change={setLimit} />
          <Check label="仅已安装" active={install} onChange={setInstall} />
          <Check label="确认无云存档" active={noSync} onChange={setNoSync} />
        </div>
        <button
          className="primary"
          disabled={!pool.length}
          onClick={() => {
            // Move past the same 200 x 3 rolls used by every group.
            const next = seeded(trialSeed);
            for (let i = 0; i < 600; i++) next();
            setTrialSeed(next.cursor());
          }}
        >
          <Shuffle size={17} />
          三组一起换
        </button>
      </div>
      <Section
        title="今晚想玩哪类？"
        action={
          <button onClick={() => setMarked([])} disabled={!marked.length}>
            清空偏好
          </button>
        }
      >
        <div className="feedback">
          {votes.map((v) => (
            <label key={v.appid}>
              <span>
                {nameOf(v.appid)}
                <small>
                  {games
                    .find((g) => g.appid === v.appid)
                    ?.tags.map((t) => t.name)
                    .join(' · ')}
                </small>
              </span>
              <select
                aria-label={nameOf(v.appid) + '的偏好'}
                value={marked.find((m) => m.appid === v.appid)?.vote ?? 0}
                onChange={(e) =>
                  setMarked([
                    ...marked.filter((m) => m.appid !== v.appid),
                    { appid: v.appid, vote: Number(e.target.value) as Vote['vote'] },
                  ])
                }
              >
                <option value="1">喜欢</option>
                <option value="0">随缘</option>
                <option value="-1">少推荐</option>
              </select>
            </label>
          ))}
        </div>
        <Note>
          单局时间可在「库存整理」修改。{unknown}{' '}
          款没有时长，限定时间后先跳过。偏好仅参考本次候选里的标记，清空后可和当前推荐对照。
        </Note>
      </Section>
      {pool.length ? (
        <div className="compare">
          {results.map((r) => (
            <Section
              key={r.key}
              title={approaches[r.key]}
              action={r.key === 'taste' ? <Sparkles size={18} /> : undefined}
            >
              <ol className="picks">
                {r.first.map((item) => (
                  <li key={item.id}>
                    <strong>{item.name}</strong>
                    <small>{item.reasons[0] ?? '随机抽中'}</small>
                  </li>
                ))}
              </ol>
              <div className="lines">
                <span>符合喜欢的标签</span>
                <Measure n={r.liked} of={r.cards} />
                <span>没玩过</span>
                <Measure n={r.unplayed} of={r.cards} />
                <span>覆盖</span>
                <b>
                  {r.exposed} / {r.pool} 款
                </b>
              </div>
            </Section>
          ))}
        </div>
      ) : (
        <Empty>
          {!eligible(inventory).length
            ? '当前没有可抽的游戏，请在「库存整理」查看通关标记。'
            : install || noSync
              ? '没有同时符合条件的游戏，试试减少筛选条件。'
              : limit !== 'any'
                ? '这段时间里没有合适的游戏，试试放宽时长。'
                : '当前没有可抽的游戏。'}
        </Empty>
      )}
      <Note>
        三组都用同样的随机数试抽 200 批，显示第一批和全部 {results[0].cards}{' '}
        张的统计。同批没有重复。每种偏好的影响限制在原权重的 0.5 至 2 倍。
      </Note>
    </>
  );
}
