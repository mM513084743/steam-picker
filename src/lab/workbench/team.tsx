import { useState, useMemo, useRef, useEffect } from 'react';
import { Dices, Check as Tick, Users } from 'lucide-react';
import {
  parseShare,
  shareSelected,
  modes,
  partyReport,
  type Share,
  type Companion,
  type Mode,
} from '../party';
import { day, seats, squad } from '../../../tests/lab/catalog';
import { eligible, seeded } from '../discovery';
import { games, Note, Options, Section, Check, Empty } from './parts';

const example = squad();
const current = '导入的清单';
const sample = JSON.stringify((example[0] as Companion & { list: Share }).list);
const ranks = [
  ['popular', '列出人数'],
  ['active', '近两周玩过'],
  ['recent', '近两周时长'],
  ['lifetime', '累计时长'],
] as const;
const matchTypes = [
  ['match', '可以试试'],
  ['oneShort', '差一人'],
  ['fresh', '大家都没玩过'],
  ['gems', '好友在玩我没玩'],
] as const;

function Lists({
  update,
  clear,
  exists,
  active,
}: {
  update: (s: Share) => void;
  clear: () => void;
  exists: boolean;
  active: boolean;
}) {
  const [raw, setRaw] = useState('');
  const [preview, setPreview] = useState<Share>();
  const [error, setError] = useState('');
  const [selected, setSelected] = useState([901, 903]);
  const [install, setInstall] = useState(false);
  const [minutes, setMinutes] = useState(false);
  const mine = shareSelected(games, selected, day, { installed: install, minutes });
  function check() {
    try {
      const parsed = parseShare(raw);
      setPreview(parsed);
      setError('');
    } catch (e) {
      setPreview(undefined);
      setError((e as Error).message);
    }
  }
  function input(v: string) {
    setRaw(v);
    setPreview(undefined);
    setError('');
  }
  return (
    <Section>
      <details>
        <summary>分享与导入清单</summary>
        <div className="twins inputs">
          <div>
            <h3>勾选要分享的游戏</h3>
            <div className="choices">
              {games
                .filter((g) => g.ownedByMe)
                .map((g) => (
                  <Check
                    key={g.appid}
                    label={g.name}
                    active={selected.includes(g.appid)}
                    onChange={(b) =>
                      setSelected(b ? [...selected, g.appid] : selected.filter((id) => id !== g.appid))
                    }
                  />
                ))}
            </div>
            <div className="controls">
              <Check label="含安装状态" active={install} onChange={setInstall} />
              <Check label="含已知时长" active={minutes} onChange={setMinutes} />
            </div>
            <label>
              我的清单 · {selected.length} 款
              <textarea
                aria-label="我的清单"
                readOnly
                value={JSON.stringify(mine)}
                onFocus={(e) => e.target.select()}
              />
            </label>
          </div>
          <div>
            <div className="bar">
              <h3>试读另一份清单</h3>
              <button onClick={() => input(sample)}>填入示例</button>
            </div>
            <label>
              粘贴清单内容
              <textarea
                aria-label="导入清单"
                value={raw}
                placeholder="只接受约定格式的 JSON 清单"
                onChange={(e) => input(e.target.value)}
              />
            </label>
            <div className="controls">
              <button disabled={!raw} onClick={check}>
                检查清单
              </button>
              {exists && (
                <button
                  onClick={() => {
                    clear();
                    input('');
                  }}
                >
                  移除清单
                </button>
              )}
            </div>
            <p role="status">
              {error ||
                (preview
                  ? preview.date +
                    ' · 列出 ' +
                    preview.games.length +
                    ' 款 · 样本库中匹配 ' +
                    games.filter((g) => preview.games.some((r) => r.appid === g.appid)).length +
                    ' 款'
                  : exists
                    ? active
                      ? '已加入当前小队。'
                      : '已导入，未选入当前小队。'
                    : '粘贴内容只保留在此页，刷新后清空。')}
            </p>
            {preview && (
              <button
                onClick={() => {
                  update(preview);
                  input('');
                }}
              >
                {exists ? '替换已导入的清单' : '加入小队'}
              </button>
            )}
          </div>
        </div>
        <Note>
          这里只生成模拟游戏清单。默认只有日期和游戏编号，安装状态与游玩时长可单独勾选。请勿粘贴账号、凭据或
          Steam 原始档案。
        </Note>
      </details>
    </Section>
  );
}
export function Team({ inventory }: { inventory: typeof games }) {
  const [added, setAdded] = useState<Share>();
  const [labels, setLabels] = useState(example.slice(0, 2).map((f) => f.label));
  const [mode, setMode] = useState<'any' | Mode>('any');
  const [view, setView] = useState<(typeof matchTypes)[number][0]>('match');
  const [rank, setRank] = useState<(typeof ranks)[number][0]>('active');
  const [draw, setDraw] = useState(0);
  const random = useRef(seeded(7741));
  const [fixed, setFixed] = useState<{ labels: string[]; mode: typeof mode; view: typeof view }>();
  const people = useMemo<Companion[]>(
    () => (added ? [...example, { label: current, status: 'visible', list: added }] : example),
    [added],
  );
  const report = useMemo(
    () =>
      labels.length
        ? partyReport(
            inventory,
            people.filter((f) => labels.includes(f.label)),
            seats,
            day,
          )
        : null,
    [inventory, people, labels],
  );
  const selected =
    report?.rows.flatMap((row) => {
      const matches = row.match.filter((m) => mode === 'any' || mode === m.mode);
      const choices = view === 'oneShort' ? matches.filter((m) => !m.host) : matches.filter((m) => m.canTry);
      const show =
        view === 'oneShort'
          ? row.oneShort
          : view === 'fresh'
            ? row.fresh
            : view === 'gems'
              ? row.hiddenGem
              : true;
      return show && choices.length ? [{ ...row, choices }] : [];
    }) ?? [];
  // Preserve the chosen game, never its index in a changing candidate list.
  const lottery = selected.find((g) => g.appid === draw);
  useEffect(() => {
    if (draw && !lottery) setDraw(0);
  }, [draw, lottery]);
  const board = report?.[rank].slice(0, 5) ?? [];
  function toggle(label: string, on: boolean) {
    setLabels([...labels.filter((n) => n !== label), ...(on ? [label] : [])]);
    setDraw(0);
  }
  return (
    <>
      <Section
        title={'小队成员 · ' + (labels.length + 1) + ' 人'}
        action={
          <div className="controls">
            {fixed && (
              <button
                onClick={() => {
                  setLabels(fixed.labels);
                  setMode(fixed.mode);
                  setView(fixed.view);
                  setDraw(0);
                }}
              >
                恢复小队
              </button>
            )}
            <button disabled={!labels.length} onClick={() => setFixed({ labels, mode, view })}>
              记住这队
            </button>
          </div>
        }
      >
        <div className="people">
          <span>
            <Users size={17} />我
          </span>
          {people.map((c) => (
            <button
              key={c.label}
              aria-pressed={labels.includes(c.label)}
              onClick={() => toggle(c.label, !labels.includes(c.label))}
            >
              {labels.includes(c.label) && <Tick size={15} />}
              {c.label}
              {c.status !== 'visible' && ' · 私密'}
            </button>
          ))}
        </div>
        <small>
          {report
            ? '已读 ' +
              report.visible +
              ' 份清单' +
              (report.dates.length ? ' · ' + [...new Set(report.dates)].sort().join(' / ') : '')
            : '请选择至少一位好友。'}
          {fixed ? ' · 小队已记在此页' : ''}
        </small>
        {!!report?.otherPeriods.length && (
          <Note>
            {report.otherPeriods.join('、')} 的清单日期不同。近两周统计只采用截至 {report.recentAsOf}{' '}
            的记录，仍保留其列出的游戏和累计时长。
          </Note>
        )}
        {!!report?.unavailable.length && (
          <Note>
            {report.unavailable.join('、')}{' '}
            的清单不可见。无法确认全员在线联机，本地多人及远程同乐仍可由房主尝试。
          </Note>
        )}
      </Section>
      {report && (
        <>
          <div className="bar">
            <div className="controls">
              <Options
                label="匹配范围"
                items={matchTypes}
                value={view}
                change={(v) => {
                  setView(v);
                  setDraw(0);
                }}
              />
              <select
                aria-label="联机方式"
                value={mode}
                onChange={(e) => {
                  setMode(e.target.value as typeof mode);
                  setDraw(0);
                }}
              >
                <option value="any">所有玩法</option>
                {Object.entries(modes).map(([value, label]) => (
                  <option key={value} value={value}>
                    {label}
                  </option>
                ))}
              </select>
            </div>
            {view !== 'oneShort' && (
              <button
                disabled={!selected.length}
                className="primary"
                onClick={() => {
                  if (selected.length)
                    setDraw(selected[Math.floor(random.current() * selected.length)].appid);
                }}
              >
                <Dices size={17} />从 {selected.length} 款里抽
              </button>
            )}
          </div>
          {!!lottery && (
            <div className="notice" role="status">
              这次试试「{lottery.name}」 · {lottery.choices.map((m) => modes[m.mode]).join(' / ')}
            </div>
          )}
          <div className="twins team-pair">
            <Section title={'匹配结果 · ' + selected.length + ' 款'}>
              {selected.length ? (
                <div className="games-list">
                  {selected.map((g) => (
                    <div key={g.appid}>
                      <div>
                        <strong>{g.name}</strong>
                        <small>
                          {g.choices
                            .map(
                              (m) =>
                                modes[m.mode] +
                                (m.capacity ? ' · 最多 ' + m.capacity + ' 人' : ' · 人数待确认'),
                            )
                            .join(' / ')}
                        </small>
                      </div>
                      <span>
                        {g.installedTogether
                          ? '全员已安装'
                          : g.all
                            ? '全员列出'
                            : view === 'oneShort'
                              ? g.missing[0] + (g.shared ? '仅共享' : '没列出')
                              : '房主可尝试'}
                      </span>
                    </div>
                  ))}
                </div>
              ) : (
                <Empty>
                  {view !== 'oneShort' && !eligible(inventory).length
                    ? '当前没有可抽的游戏，请在「库存整理」查看通关标记。'
                    : '这里没有符合条件的游戏，可以调整玩法或小队人数。'}
                </Empty>
              )}
              <Note>
                没列出也可能是没分享。在线联机要各自核对许可，家庭共享不按独立副本计算。人数未知时请先确认。
              </Note>
            </Section>
            <Section
              title="大家常玩"
              action={
                <select
                  aria-label="好友排行"
                  value={rank}
                  onChange={(e) => setRank(e.target.value as typeof rank)}
                >
                  {ranks.map(([id, label]) => (
                    <option value={id} key={id}>
                      {label}
                    </option>
                  ))}
                </select>
              }
            >
              {board.length ? (
                <ol className="picks">
                  {board.map((g) => (
                    <li key={g.appid}>
                      <strong>{g.name}</strong>
                      <small>
                        {rank === 'popular'
                          ? g.listed + ' 人列出'
                          : rank === 'active'
                            ? g.players + ' 人玩过 · ' + g.recentSamples + ' 人提供时长'
                            : (rank === 'recent' ? g.recent : g.minutes) +
                              ' 分钟 · ' +
                              (rank === 'recent' ? g.recentSamples : g.lifetimeSamples) +
                              ' 人提供时长'}
                      </small>
                    </li>
                  ))}
                </ol>
              ) : (
                <Empty>没有可见的排行数据。</Empty>
              )}
              <Note>只统计队友主动分享的数据，缺失的时长不记为 0。列出人数不能证明购买人数。</Note>
            </Section>
          </div>
        </>
      )}
      <Lists
        update={(list) => {
          setAdded(list);
          toggle(current, true);
          if (fixed?.labels.includes(current)) setFixed(undefined);
        }}
        clear={() => {
          setAdded(undefined);
          toggle(current, false);
          if (fixed?.labels.includes(current)) setFixed(undefined);
        }}
        exists={!!added}
        active={labels.includes(current)}
      />
    </>
  );
}
