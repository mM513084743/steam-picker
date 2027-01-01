import { useEffect, useState, type ReactNode } from 'react';
import { parseCalendarDay } from '../../core/reportPeriod';
import type { SteamPickerApi } from '../../shared/api';
import { getApi } from '../api';
import { recommendedPool, type PoolId } from '../lib/poolBanner';
import { getSceneCopy } from '../lib/sceneCopy';
import './almanac.css';

export type Almanac = Awaited<ReturnType<SteamPickerApi['gameAlmanac']>>;
export type AlmanacResult = Almanac | null | undefined;

export function supportsAlmanac(day: string) {
  if (day < '1901-01-01' || day > '2100-12-31') return false;
  try {
    parseCalendarDay(day);
    return true;
  } catch {
    return false;
  }
}

// undefined means loading, null means unavailable. Never show an earlier
// day's suggestions while the next IPC request is in flight.
export function useAlmanac(day?: string): AlmanacResult {
  const supportedDay = day && supportsAlmanac(day) ? day : undefined;
  const [result, setResult] = useState<{ day: string; data: Almanac | null }>();
  useEffect(() => {
    if (!supportedDay) return;
    let live = true;
    async function read(key: string) {
      try {
        const data = await getApi().gameAlmanac(key);
        if (live) setResult({ day: key, data: data?.day === key ? data : null });
      } catch {
        if (live) setResult({ day: key, data: null });
      }
    }
    void read(supportedDay);
    return () => { live = false; };
  }, [supportedDay]);
  if (!supportedDay) return null;
  return result?.day === supportedDay ? result.data : undefined;
}

export function lunarDate(data: Almanac) {
  // lunar-typescript already includes 闰 in some editions.
  const month = data.lunarMonth.replace(/^闰/, '');
  return (data.leapMonth ? '闰' : '') + month + '月' + data.lunarDay;
}

function AlmanacDate({ data, compact }: { data: Almanac; compact?: boolean }) {
  return (
    <span className="al-date">
      {compact ? data.day.slice(5) : data.day} · 农历{!compact && data.lunarYear + '年'}{lunarDate(data)}
      {' · '}{!compact && data.dayGanZhi + '日 · '}{data.officer}日
      {data.solarTerm && <b className="al-term">{data.solarTerm}</b>}
    </span>
  );
}

function AlmanacLines({ data, onJump, busy }: {
  data: Almanac; onJump?: (id: PoolId) => void; busy?: boolean;
}) {
  return (
    <>
      <div className="al-line">
        <b>宜</b>
        {data.recommended.map(item => {
          const pool = recommendedPool(item.scene);
          const text = (pool?.copy.name ?? '自由抽卡') + ' · ' + item.label;
          return pool && onJump
            ? <button key={item.scene} type="button" disabled={busy} onClick={() => onJump(pool.id)}
                title="切换到该卡池，不会直接抽卡" aria-description="切换到该卡池，不会直接抽卡">
                <span aria-hidden="true">★</span>{text}
              </button>
            : <span key={item.scene}>{text}</span>;
        })}
      </div>
      <div className="al-line al-avoid">
        <b>忌</b><span>{data.taboo.label}</span>
        <span title="「冲」仅供娱乐，仍可从这个卡池抽卡">冲 {getSceneCopy(data.clashScene)?.name ?? '自由抽卡'}（仍可抽）</span>
      </div>
    </>
  );
}

function AlmanacStatus({ data, day }: { data: AlmanacResult; day?: string }) {
  return <span role="status">{data === undefined ? '正在读取黄历…' :
    day && !supportsAlmanac(day) ? '该日期超出黄历范围（1901–2100 年）' : '黄历暂不可用，仍可正常抽卡'}</span>;
}

export function TodaySlip({ data, onJump, busy, onOdds, children }: {
  data: AlmanacResult; onJump: (id: PoolId) => void; busy: boolean; onOdds: () => void; children: ReactNode;
}) {
  return (
    <div className="pool-summary bottom-left-card al-slip al-today">
      <div className="al-head">
        <strong className="al-seal">今日历签</strong>
        {data ? <AlmanacDate data={data} compact /> : <AlmanacStatus data={data} />}
      </div>
      {data && <AlmanacLines data={data} busy={busy} onJump={onJump} />}
      {children}
      <div className="al-foot">
        <span>{data ? '宜忌不改概率，点「宜」只换池' : '黄历不影响抽卡概率'}</span>
        <button type="button" className="pool-details" onClick={onOdds} aria-haspopup="dialog">
          <span aria-hidden="true">▶</span>完整黄历与概率
        </button>
      </div>
    </div>
  );
}

export function FullAlmanac({ data }: { data: AlmanacResult }) {
  return (
    <section className="al-slip al-full" aria-label="今日完整黄历">
      <div className="al-head">
        <h4 className="al-seal">今日完整黄历</h4>
        {data ? <AlmanacDate data={data} /> : <AlmanacStatus data={data} />}
      </div>
      {data && <AlmanacLines data={data} />}
      <div className="al-foot">黄历在本机生成。宜忌和「冲」仅供娱乐，不改变候选游戏或抽卡概率，闭日也可正常抽卡。</div>
    </section>
  );
}

export function CalendarSlip({ day, selected, busy, onDaily }: {
  day?: string; selected: boolean; busy: boolean; onDaily: () => void;
}) {
  const data = useAlmanac(day);
  if (!day) return <p>点选上方任意日期查看当日黄历与批次</p>;
  return (
    <section className="al-slip al-calendar" aria-label="当日黄历签条">
      <div className="al-head">
        <strong className="al-seal">{selected ? '当日黄历' : '今日黄历'}</strong>
        {data ? <AlmanacDate data={data} /> : <AlmanacStatus data={data} day={day} />}
      </div>
      {data && <AlmanacLines data={data} />}
      <button type="button" disabled={busy} onClick={onDaily}>看今日的「日课宜忌」→</button>
    </section>
  );
}
