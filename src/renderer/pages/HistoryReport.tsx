import { useEffect, useRef, useState } from 'react';
import { ChevronLeft, ChevronRight, Snowflake, Sparkles } from 'lucide-react';
import type { Preferences } from '../../core/batch';
import { lastStoredDay, reportPeriod, type ReportUnit } from '../../core/reportPeriod';
import type { SteamPickerApi } from '../../shared/api';
import type { GameView } from '../../shared/types';
import { cleanError, getApi } from '../api';
import { lunarDate, useAlmanac } from '../components/Almanac';
import { getSceneCopy } from '../lib/sceneCopy';
import { Art } from './PickerPanels';
import './historyReport.css';

type BridgeReport = Awaited<ReturnType<SteamPickerApi['activityReport']>>;
// Array indexing in the bridge's inferred type misses the empty SR+ case.
export type Report = Omit<BridgeReport, 'luckiest'> & { luckiest: BridgeReport['luckiest'] | null };
type Games = { byId: ReadonlyMap<number, GameView>; onDetail: (id: number) => void };
type CalendarLink = { onCalendar: (day: string, selected: boolean) => void };
type Actions = Games & CalendarLink & {
  onDaily: () => void;
  busy: boolean;
  custom: Preferences['custom'];
};
type Props = Actions & { profile: number; today: string };

const units = [['week', '本周'], ['month', '本月'], ['year', '本年']] as const;
const firstDay = '1000-01-01';
const lastDay = '9999-12-31';

// The week at either storage limit may straddle a three- or five-digit year.
// Step between civil dates, never between local timestamps.
export function reportWindow(day: string, unit: ReportUnit, today: string) {
  const period = reportPeriod(day, unit);
  const start = period.start < firstDay ? firstDay : period.start;
  const end = lastStoredDay(period);
  const previous = new Date(start + 'T00:00:00Z');
  previous.setUTCDate(previous.getUTCDate() - 1);
  return {
    label: period.start + ' – ' + end,
    previous: start === firstDay ? null : previous.toISOString().slice(0, 10),
    next: end >= today || end >= lastDay ? null : period.endExclusive,
  };
}

export function HistoryReport({ profile, today, ...actions }: Props) {
  const [unit, setUnit] = useState<ReportUnit>('week');
  const [cursor, setCursor] = useState<string>();
  const activePeriod = useRef<HTMLButtonElement>(null);
  const day = cursor && cursor < today ? cursor : today;
  const { previous, next, label } = reportWindow(day, unit, today);
  return (
    <section className="hr-report" aria-label="抽卡回顾">
      <div className="hr-head">
        <div className="hr-switch" role="group" aria-label="选择回顾周期">
          {units.map(([key, text]) =>
            <button key={key} ref={unit === key ? activePeriod : undefined} aria-pressed={unit === key} onClick={() => {
              setUnit(key);
              setCursor(undefined);
            }}>{text}</button>)}
        </div>
        <div className="hr-nav">
          <button disabled={!previous} aria-label="上一周期" onClick={() => previous && setCursor(previous)}>
            <ChevronLeft aria-hidden="true" />
          </button>
          <strong aria-live="polite">{label}</strong>
          <button disabled={!next} aria-label="下一周期" onClick={() => {
            // Returning to the current period should keep following the local date at midnight.
            if (next) setCursor(next === reportPeriod(today, unit).start ? undefined : next);
          }}>
            <ChevronRight aria-hidden="true" />
          </button>
        </div>
      </div>
      <ReportPage key={[profile, unit, day].join('/')} {...actions} profile={profile} day={day} unit={unit}
        focusPeriod={() => activePeriod.current?.focus({ preventScroll: true })} />
    </section>
  );
}

type Query = { profile: number; unit: ReportUnit; day: string };
type Result = { data: Report } | { error: string };

export function loadReport({ profile, day, unit }: Query, deliver: (result: Result) => void) {
  let live = true;
  async function read() {
    try {
      const data = await getApi().activityReport(profile, day, unit);
      if (live) deliver({ data });
    } catch (error) {
      if (live) deliver({ error: cleanError(error) });
    }
  }
  void read();
  return () => { live = false; };
}

// Keying the page by the entire query also clears the old profile's view
// before paint. Focus a persistent control before removing the retry button.
function ReportPage({ profile, day, unit, focusPeriod, ...actions }: Query & Actions & { focusPeriod: () => void }) {
  const [result, setResult] = useState<Result>();
  const [attempt, retry] = useState(0);
  // The drawer may have been opened while a choice or launch was still saving.
  useEffect(() => loadReport({ profile, day, unit }, setResult), [profile, day, unit, attempt, actions.busy]);
  if (!result) return <div className="hr-card hr-blank" role="status">正在读取本机记录…</div>;
  if ('error' in result) return (
    <div className="hr-card hr-blank" role="alert">
      回顾读取失败 · {result.error}
      <button type="button" onClick={() => {
        focusPeriod();
        setResult(undefined);
        retry(n => n + 1);
      }}>重试</button>
    </div>
  );
  return <ReportBody {...actions} report={result.data} day={day} />;
}

function Funnel({ totals }: Pick<Report, 'totals'>) {
  const steps = [
    ['抽到新卡', totals.newCards, '张', '覆盖 ' + totals.drawnGames + ' 款'],
    ['拍板选定', totals.choices, '次', '定下 ' + totals.chosenGames + ' 款'],
    ['发起启动', totals.launchRequests, '次', '涉及 ' + totals.requestedGames + ' 款'],
  ] as const;
  const max = Math.max(1, totals.newCards, totals.choices, totals.launchRequests);
  return (
    <div className="hr-card hr-funnel">
      {steps.map(([name, n, unit, note]) =>
        <div key={name}>
          <span>{name}</span><strong>{n} <small>{unit}</small></strong>
          <span className="hr-note">{note}</span>
          <i aria-hidden="true"><i style={{ width: n / max * 100 + '%' }} /></i>
        </div>)}
      <span className="hr-note">仅记发起的请求，不代表游戏已运行。</span>
    </div>
  );
}

type Slice = { name: string; value: number };
const tiers = ['UR', 'SSR', 'SR', 'R', 'N'] as const;
function sceneSlices(scenes: Report['scenes'], custom: Preferences['custom']): Slice[] {
  const rows = scenes.slice(0, 5).map(({ scene, batches }) => ({
    name: getSceneCopy(scene)?.name ?? custom.find(s => s.id === scene)?.name ?? '已删情景',
    value: batches,
  }));
  if (scenes.length > 5) rows.push({
    name: '其他卡池', value: scenes.slice(5).reduce((sum, s) => sum + s.batches, 0),
  });
  return rows;
}

function arc(start: number, part: number) {
  const point = (turn: number) => {
    const angle = turn * Math.PI * 2;
    return [60 + 48 * Math.sin(angle), 60 - 48 * Math.cos(angle)].join(' ');
  };
  if (part === 1) return 'M60 12 A48 48 0 1 1 60 108 A48 48 0 1 1 60 12';
  return 'M' + point(start) + ' A48 48 0 ' + Number(part > .5) + ' 1 ' + point(start + part);
}

type ChartProps = { title: string; rows: Slice[]; unit: '张' | '批'; note?: string };

export function Distribution({ title, rows, unit, note }: ChartProps) {
  const [pie, setPie] = useState(unit === '张');
  const [chosen, choose] = useState<number>();
  const [hovered, hover] = useState<number>();
  const total = rows.reduce((sum, row) => sum + row.value, 0);
  const max = Math.max(...rows.map(row => row.value));
  const active = hovered ?? chosen ?? rows.findIndex(row => row.value === max);
  let cumulative = 0;
  const segments = rows.map(({ name, value }, i) => {
    const part = total ? value / total : 0;
    const start = total ? cumulative / total : 0;
    cumulative += value;
    const rounded = Number((100 * part).toFixed(1));
    const percent = rounded === 0 && value > 0 ? '<0.1%'
      : rounded === 100 && value < total ? '>99.9%' : rounded + '%';
    // A keyboard activation must take precedence over a stationary pointer on another slice.
    const select = () => { hover(undefined); choose(i); };
    const interaction = {
      'aria-label': name + ' ' + value + ' ' + unit + '，占 ' + percent,
      'aria-pressed': active === i,
      onMouseEnter: () => hover(i),
      onMouseLeave: () => hover(undefined),
      onFocus: select,
      onClick: select,
    };
    return { name, value, percent, part, start, interaction };
  });
  const selected = segments[active];
  return (
    <section className="hr-card hr-chart" aria-label={title}>
      <div className="hr-section-head">
        <h3>{title}</h3>
        <div role="group" aria-label={title + '图表类型'} className="hr-switch">
          <button aria-pressed={!pie} onClick={() => setPie(false)}>条形</button>
          <button aria-pressed={pie} onClick={() => setPie(true)}>饼图</button>
        </div>
      </div>
      {!total ? <span className="hr-note">本期暂无可统计的{unit === '张' ? '等级' : '卡池'}记录</span> :
        <div className={pie ? 'hr-chart-body is-pie' : 'hr-chart-body'}>
          {pie && <div className="hr-ring">
            <svg viewBox="0 0 120 120" role="group" aria-label={title + '饼图'}>
              {segments.map(({ part, start, interaction }, i) => part > 0 &&
                <path key={i} data-slice={i} d={arc(start, part)} role="button" tabIndex={0}
                  {...interaction} onKeyDown={e => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault();
                      interaction.onClick();
                    }
                  }} />)}
            </svg>
            <span aria-live="polite">
              <strong>{selected.percent}</strong>{selected.value} {unit}
            </span>
          </div>}
          <div className="hr-legend" role="group" aria-label={title + '图例'}>
            {segments.map(({ name, value, part, interaction }, i) =>
              <button key={i} data-slice={i} {...interaction} disabled={!value}>
                <i aria-hidden="true" /><span title={name}>{name}</span>
                {!pie && <i className="hr-track" aria-hidden="true"><i style={{ width: 100 * part + '%' }} /></i>}
                <b>{value} {unit}</b>
              </button>)}
          </div>
        </div>}
      {note && <div className="hr-note">{note}</div>}
    </section>
  );
}

function LuckyStamp({ luckiest, day, onCalendar }: Pick<Report, 'luckiest'> & CalendarLink & { day: string }) {
  const lunar = useAlmanac(luckiest?.day);
  return (
    <section className="hr-card hr-stamp hr-lucky">
      <h3><Sparkles aria-hidden="true" />本期最欧一天</h3>
      {luckiest ? <>
        <strong>{luckiest.day}</strong>
        {lunar && <span className="hr-note">农历{lunarDate(lunar)} · {lunar.officer}日</span>}
        <div className="hr-badges">{(['UR', 'SSR', 'SR'] as const).map((grade, i) =>
          <span key={grade} data-slice={i}>{grade} {luckiest[grade]}</span>)}</div>
        <span className="hr-note">依次比较 UR、SSR、SR 张数，持平时取最早一天。</span>
        {luckiest.day >= firstDay && <button onClick={() => onCalendar(luckiest.day, true)}>翻看当天日历 →</button>}
      </> : <>
        <span className="hr-note">本期暂无 SR 及以上记录</span>
        <button onClick={() => onCalendar(day, false)}>打开月历看看 →</button>
      </>}
    </section>
  );
}

type GameRow = Report['oftenPassed'][number] | Report['observations']['starts'][number];
function GameRows({ rows, byId, onDetail }: Games & { rows: GameRow[] }) {
  const [limit, setLimit] = useState(4);
  return (
    <div className="hr-games">
      {rows.slice(0, limit).map(row => {
        const game = byId.get(row.appid);
        const name = game?.name ?? 'AppID ' + row.appid;
        return (
          <div key={row.appid} className="hr-game">
            {game && <Art game={game} />}
            <span className="hr-game-name" title={name}>{name}</span>
            {'views' in row ? <b>×{row.views} 未选</b> : <>
              <span className="hr-note">发现于 {row.day}</span><b>0h → 开玩</b>
            </>}
            {game && <button aria-label={name + ' 详情'} onClick={() => onDetail(row.appid)}>详情</button>}
          </div>
        );
      })}
      {rows.length > limit &&
        <button onClick={() => setLimit(n => n + 20)}>查看更多（余 {rows.length - limit} 款）</button>}
    </div>
  );
}

const baselineLabel = { invalid: '损坏', missing: '缺失', available: '可读' };
function SnapshotNotes({ observations }: Pick<Report, 'observations'>) {
  const { baseline, skipped, days } = observations;
  return (
    <>
      {(baseline !== 'available' || skipped > 0) && <div className="hr-warning">
        {baseline === 'invalid' && '期前基线损坏，未回溯更早的快照。'}
        {baseline === 'missing' && '没有期前快照，仅依据期内变化判断。'}
        {skipped > 0 && '已跳过 ' + skipped + ' 天损坏的快照。'}
        未读到时长的游戏保持未知。
      </div>}
      <div className="hr-note">本期可读快照 {days} 天 · 跳过 {skipped} 天 · 期前基线{baselineLabel[baseline]}</div>
    </>
  );
}

export function ReportBody({ report, day, custom, onCalendar, onDaily, busy, ...games }: Actions & {
  report: Report; day: string;
}) {
  const { totals, grades, scenes, unattributedSceneCards, observations, luckiest, oftenPassed } = report;
  const { starts } = observations;
  if (!totals.newCards && !totals.choices && !totals.launchRequests && !starts.length) return (
    <div className="hr-card hr-blank">
      <h3>这一页还空着</h3>
      <span>本机该周期暂无抽卡记录，不代表你在 Steam 上没玩过游戏。</span>
      <button disabled={busy} onClick={onDaily}>打开「日课宜忌」</button>
      <SnapshotNotes observations={observations} />
    </div>
  );
  return (
    <>
      <div className="hr-pair">
        <Funnel totals={totals} />
        <section className="hr-card hr-stamp hr-ice">
          <h3><Snowflake aria-hidden="true" />零时长破冰</h3>
          <div><strong>{starts.length}</strong> 款 <b>0h → 开玩</b></div>
          <span className="hr-note">本机首次记录到游玩时长从零开始增加</span>
        </section>
      </div>
      <div className="hr-pair">
        <Distribution title="卡面稀有度分布" unit="张" rows={tiers.map(name => ({ name, value: grades[name] }))}
          note={grades.unknown ? '另有旧版或未标等级 ' + grades.unknown + ' 张（不混入 N 卡）' : undefined} />
        <LuckyStamp luckiest={luckiest} day={day} onCalendar={onCalendar} />
      </div>
      <div className="hr-pair hr-collections">
        <Distribution title="最爱逛的卡池" unit="批" rows={sceneSlices(scenes, custom)}
          note={'按有新卡的批次数统计。' + (unattributedSceneCards ? '另有旧版未归因情景卡 ' + unattributedSceneCards + ' 张。' : '')} />
        <section className="hr-card">
          <h3>赛博忏悔常客</h3>
          {oftenPassed.length ? <GameRows rows={oftenPassed} {...games} /> :
            <span className="hr-note">本期没有反复抽到却未选的游戏。</span>}
        </section>
      </div>
      <section className="hr-card">
        <h3>本期破冰开玩</h3>
        <span className="hr-note">从零分钟到有游玩时长，发现日仅表示本机首次观测到变化的日期。</span>
        {starts.length ? <GameRows rows={starts} {...games} /> : <span>本期暂未观测到破冰记录。</span>}
        <SnapshotNotes observations={observations} />
      </section>
    </>
  );
}
