import { useState, useMemo } from 'react';
import { CalendarDays, ChevronLeft, ChevronRight, Stars } from 'lucide-react';
import { gameAlmanac } from '../../core/gameAlmanac';
import { reportPeriod, type ReportUnit } from '../../core/reportPeriod';
import { day } from '../../../tests/lab/catalog';
import { type Entry } from '../../../tests/lab/yearbook';
import { data, nameOf, Figures, Note, Options, Section } from './parts';

const week = ['一', '二', '三', '四', '五', '六', '日'];
const { days, reports, actions } = data.book;
const weekday = (date: string) => (new Date(date + 'T00:00:00Z').getUTCDay() + 6) % 7;
function chapter(date: string, unit: ReportUnit) {
  return reports[unit + '/' + reportPeriod(date, unit).start];
}
function dateShort(date: string) {
  return Number(date.slice(5, 7)) + ' 月 ' + Number(date.slice(-2)) + ' 日';
}
function Landscape() {
  const ridges = [
    'M-10 123L41 109 77 119 129 93 153 98 225 53 252 66 280 47 293 54 326 26 354 41 367 39 414 83 450 55',
    'M-10 117L29 128 87 107 138 119 175 98 224 104 280 84 307 92 360 65 379 74 406 67 450 91',
    'M-10 154L57 139 115 150 170 134 226 143 281 107 300 119 340 100 365 101 412 80 450 95',
  ];
  return (
    <svg className="landscape" viewBox="0 0 440 165" preserveAspectRatio="xMaxYMax meet" aria-hidden>
      <circle cx="335" cy="65" r="48" fill="currentColor" opacity=".42" />
      {[56, 65, 84].map((r) => (
        <circle key={r} cx="335" cy="65" r={r} fill="none" stroke="currentColor" opacity=".36" />
      ))}
      {[65, 76, 88].map((y, i) => (
        <path key={y} d={'M' + (260 + i * 15) + ' ' + y + 'h145'} stroke="currentColor" opacity=".5" />
      ))}
      {ridges.map((d, i) => (
        <g key={i}>
          <path d={d + 'V175H-10Z'} fill="var(--panel)" />
          <path d={d + 'V175H-10Z'} fill="currentColor" opacity={0.22 - i * 0.06} />
          <path d={d} stroke="currentColor" fill="none" opacity=".64" />
        </g>
      ))}
      {Array.from({ length: 32 }, (_, i) => {
        const x = 186 + i * 9,
          h = 15 + Math.floor((Math.sin(i * 11) + 1) * 13),
          y = 148 - 0.16 * (x - 200) + Math.cos(i / 2) * 8;
        return (
          <path
            key={i}
            d="M0 0l-7 17h4l-7 13h5l-9 15h28L5 30h5L3 17h4Z"
            transform={'translate(' + x + ' ' + (y - h) + ')scale(' + h / 45 + ')'}
            fill="var(--panel)"
          />
        );
      })}
      <path d="M20 165Q215 149 318 128T450 105V180H20Z" fill="var(--panel)" />
      <path
        d="M213 42l7 3 7-4M229 32l5 2 5-4M250 40l4 2 4-3"
        stroke="currentColor"
        strokeWidth="1.6"
        strokeLinecap="round"
        fill="none"
      />
    </svg>
  );
}
function Almanac({ entry }: { entry: Entry }) {
  const d = useMemo(() => gameAlmanac(entry.day), [entry.day]);
  return (
    <section className="block almanac" aria-label="游戏黄历">
      <div className="almanac-top">
        <Landscape />
        <div className="kicker">
          <Stars size={16} />
          游戏黄历
        </div>
        <div className="date">
          <b>{entry.day.slice(-2)}</b>
          <div>
            星期{week[weekday(entry.day)]}
            <small>
              {d.dayGanZhi}日 · {d.officer}日
            </small>
          </div>
        </div>
        <div>
          {d.lunarYear}年 {d.lunarMonth}月{d.lunarDay} {d.solarTerm && ' · ' + d.solarTerm}
        </div>
      </div>
      <div className="fortune">
        <div>
          <b>宜</b>
          {d.recommended.map((r) => (
            <span title={'取自「' + r.source + '」'} key={r.scene}>
              {r.label}
            </span>
          ))}
        </div>
        <div>
          <b>忌</b>
          <span>{d.taboo.label}</span>
        </div>
      </div>
      <div className="daily">
        <h3>
          当日抽卡
          <small>{entry.cards.length ? entry.scene + ' · ' + entry.cards.length + ' 张' : '暂无记录'}</small>
        </h3>
        <div>
          {entry.cards.map((c) => (
            <span key={c.appid} className={entry.chosen === c.appid ? 'picked' : ''}>
              {nameOf(c.appid)}
              {entry.chosen === c.appid ? ' ✓' : ''}
            </span>
          ))}
        </div>
        <small>
          {entry.chosen
            ? '已选「' + nameOf(entry.chosen) + '」' + (entry.launched ? ' · 已请求启动' : '')
            : '黄历仅供娱乐，不影响抽卡概率。'}
        </small>
      </div>
    </section>
  );
}

function Summary({ date }: { date: string }) {
  const [unit, setUnit] = useState<ReportUnit>('month');
  const { period, totals: t, grades, scenes, luckiest, observations: o, oftenPassed } = chapter(date, unit);
  const inPeriod = (row: { day: string }) => row.day >= period.start && row.day < period.endExclusive;
  const slice = days.filter(inPeriod);
  const follow = actions.filter(inPeriod);
  const timeline =
    unit === 'year'
      ? Array.from({ length: 12 }, (_, i) => ({
          label: String(i + 1) + '月',
          cards: chapter('2026-' + String(i + 1).padStart(2, '0') + '-01', 'month').totals.newCards,
        }))
      : slice.map((r) => ({ label: String(Number(r.day.slice(-2))) + '日', cards: r.cards.length }));
  const max = Math.max(1, ...timeline.map((r) => r.cards));
  return (
    <Section
      title="这段时间，抽到了什么？"
      action={
        <Options<ReportUnit>
          label="回顾周期"
          items={[
            ['week', '周报'],
            ['month', '月报'],
            ['year', '年报'],
          ]}
          value={unit}
          change={setUnit}
        />
      }
    >
      <div className="muted">
        {dateShort(slice[0].day)}至{dateShort(slice.at(-1)!.day)} · {o.days} 天有库存记录
      </div>
      <Figures
        items={[
          ['抽到的游戏', t.drawnGames, '共 ' + t.newCards + ' 张新卡'],
          ['选中的游戏', t.chosenGames, '选定 ' + t.choices + ' 次'],
          ['请求启动', t.launchRequests + ' 次', '涉及 ' + t.requestedGames + ' 款'],
          ['首次观察到游玩', o.starts.length + ' 款', '时长从 0 变为正数'],
        ]}
      />
      <div className="histogram" data-unit={unit} role="group" aria-label="新卡数量">
        {timeline.map(({ label, cards }, i) => (
          <div
            key={label}
            role="img"
            title={label + ' · ' + cards + ' 张'}
            aria-label={label + '，' + cards + ' 张新卡'}
          >
            <i style={{ height: (cards * 100) / max + '%' }} />
            <small>{timeline.length < 15 || i % 5 === 0 ? label : ''}</small>
          </div>
        ))}
      </div>
      <div className="info-grid">
        <div>
          <h3>最常用的情景</h3>
          <p>{scenes[0] ? scenes[0].scene + ' · ' + scenes[0].batches + ' 批' : '本期没有情景记录'}</p>
        </div>
        <div>
          <h3>手气最好的一天</h3>
          <p>
            {luckiest
              ? dateShort(luckiest.day) +
                ' · ' +
                (luckiest.UR
                  ? 'UR × ' + luckiest.UR
                  : luckiest.SSR
                    ? 'SSR × ' + luckiest.SSR
                    : 'SR × ' + luckiest.SR)
              : '没有 SR 或更高等级'}
          </p>
        </div>
        <div>
          <h3>多次抽到还没选过</h3>
          <p>
            {oftenPassed[0]
              ? nameOf(oftenPassed[0].appid) + ' · ' + oftenPassed[0].views + ' 次'
              : '本期没有遗漏'}
          </p>
        </div>
      </div>
      <details>
        <summary>选中后，24 小时内玩了吗？</summary>
        <p>
          {follow.length} 次选定中，{follow.filter((r) => r.status === 'observed').length}{' '}
          次在窗口内观察到游玩，{follow.filter((r) => r.status === 'overlap').length} 次窗口重叠，
          {follow.filter((r) => r.status === 'pending').length} 次还在观察，其余缺少证据。
        </p>
        <p>
          这一期抽到 {grades.UR} 张 UR，另有 {grades.unknown} 张缺少稀有度记录。
          {o.starts.length
            ? '观察到首次游玩的游戏有 ' + o.starts.map((r) => nameOf(r.appid)).join('、') + '。'
            : ''}
        </p>
        <Note>
          启动请求不代表实际游玩。只核对最后游玩时间或窗口内两次记录的时长变化，不把时长算到某一次抽卡上。
        </Note>
      </details>
    </Section>
  );
}

export function Calendar() {
  const [date, setDate] = useState(day);
  const entry = days.find((d) => d.day === date)!;
  const month = Number(date.slice(5, 7));
  const slice = days.filter((row) => row.day.slice(0, 7) === date.slice(0, 7));
  const change = (offset: number) => {
    const target = days.filter((d) => Number(d.day.slice(5, 7)) === month + offset);
    if (target.length) setDate(target[Math.min(target.length, Number(date.slice(-2))) - 1].day);
  };
  return (
    <>
      <div className="twins calendar-pair">
        <Section className="calendar">
          <div className="bar">
            <h2>2026 年 {month} 月</h2>
            <div className="controls">
              <button onClick={() => setDate(day)}>
                <CalendarDays size={16} />
                回到 12 月 30 日
              </button>
              <button
                className="square"
                disabled={month === 1}
                aria-label="上个月"
                onClick={() => change(-1)}
              >
                <ChevronLeft />
              </button>
              <button
                className="square"
                disabled={month === 12}
                aria-label="下个月"
                onClick={() => change(1)}
              >
                <ChevronRight />
              </button>
            </div>
          </div>
          <div className="cal-grid" role="group" aria-label="选择回顾日期">
            {week.map((w) => (
              <b key={w}>{w}</b>
            ))}
            {Array.from({ length: weekday(slice[0].day) }, (_, i) => (
              <i key={i} />
            ))}
            {slice.map((r) => (
              <button
                key={r.day}
                aria-pressed={date === r.day}
                aria-label={dateShort(r.day) + '，' + r.cards.length + ' 张新卡'}
                className={r.cards.length ? 'busy' : ''}
                onClick={() => setDate(r.day)}
              >
                {Number(r.day.slice(-2))}
                <span aria-hidden>
                  {r.cards.length > 0 && <i />}
                  {r.chosen && <b />}
                </span>
              </button>
            ))}
            {month === 12 && (
              <button disabled title="样本截至 12 月 30 日">
                31
              </button>
            )}
          </div>
          <div className="legend">
            <span>
              <i />
              抽到新卡
            </span>
            <span>
              <b />
              已选游戏
            </span>
            <small>点日期看当天记录</small>
          </div>
        </Section>
        <Almanac entry={entry} />
      </div>
      <Summary date={date} />
    </>
  );
}
