import { useState } from 'react';
import type { CloudProps } from './cloud';
import type { Cloud } from '../saves/manifest';
import { noon, sampleFeed } from '../../../tests/lab/catalog';
import { estimate, regions, type Region } from '../value';
import { deckStates } from '../compatibility';
import { games, Options, Figures, Check, Section, Note, cloudLabels } from './parts';

const tabs = [
  ['price', '库存估值'],
  ['platform', '平台支持'],
] as const;
const countries: Record<Region, string> = { CN: '中国大陆', HK: '中国香港', US: '美国', DE: '德国' };
const support = { yes: '支持', no: '未标注支持', unknown: '未知' };
const local = { on: '开启', off: '关闭', unknown: '未知' };
const cloudOptions = [
  ['all', '全部游戏'],
  ['no', '确认无云'],
  ['yes', '支持云存档'],
  ['unknown', '待核实'],
] as const;
export function Market({ support: check }: CloudProps) {
  const { list } = check;
  const [view, setView] = useState<(typeof tabs)[number][0]>('price');
  const [region, setRegion] = useState<Region>('CN');
  const [subset, setSubset] = useState(false);
  const [stale, setStale] = useState(false);
  const [editing, setEditing] = useState<number | null>(null);
  const [filter, setFilter] = useState<(typeof cloudOptions)[number][0]>('all');
  const quote = estimate(games, sampleFeed(region), region, noon + (stale ? 86400000 : 0));
  const total = subset ? quote.untouched : quote.owned;
  const money = (n: number | null) =>
    n === null
      ? '暂无报价'
      : (n / 100).toLocaleString('zh-CN', { style: 'currency', currency: regions[region] });
  const rows = list.filter((r) => filter === 'all' || filter === r.cloud || r.appid === editing);
  return (
    <>
      <div className="bar">
        <Options label="库存视图" items={tabs} value={view} change={setView} />
        {view === 'price' ? (
          <select aria-label="报价地区" value={region} onChange={(e) => setRegion(e.target.value as Region)}>
            {(Object.keys(regions) as Region[]).map((k) => (
              <option key={k} value={k}>
                {countries[k]} · {regions[k]}
              </option>
            ))}
          </select>
        ) : (
          <small>Steam 商店与社区信息分别列出</small>
        )}
      </div>
      {view === 'price' ? (
        <>
          <Section
            title={subset ? '没玩过的自有游戏' : '自有游戏'}
            action={
              <div className="controls">
                <Check label="只看没玩过" active={subset} onChange={setSubset} />
                <Check label="模拟报价过期" active={stale} onChange={setStale} />
              </div>
            }
          >
            <Figures
              items={[
                ['现价估值', money(total.current.minor), total.current.count + ' 款有报价'],
                ['历史低价合计', money(total.low.minor), total.low.count + ' 款有记录'],
                ['缺少现价', total.current.missing + ' 款', '共 ' + total.games + ' 款自有游戏'],
              ]}
            />
            <Note>
              按 IsThereAnyDeal 接口格式生成的模拟报价，采集时间设为 2026 年 12 月 30 日 11 时。
              {stale
                ? '现价超过 24 小时已停用，历史低价最多保留 30 天。'
                : '实际购买支出需另查交易记录。'}{' '}
              免费计 0 元，未报价不计入合计。
            </Note>
          </Section>
          <Section title="逐款查看" action={<small>{regions[region]} · 不含家庭共享</small>}>
            <div className="scroll">
              <table>
                <thead>
                  <tr>
                    <th>游戏</th>
                    <th>游玩记录</th>
                    <th>现价</th>
                    <th>历史最低</th>
                  </tr>
                </thead>
                <tbody>
                  {quote.rows
                    .filter((g) => !subset || g.unplayed)
                    .map((g) => (
                      <tr key={g.appid}>
                        <th>{g.name}</th>
                        <td data-label="游玩记录">
                          {g.unplayed
                            ? '没玩过'
                            : games.find((r) => r.appid === g.appid)?.playtimeSource === 'unknown'
                              ? '未知'
                              : '玩过'}
                        </td>
                        <td data-label="现价">{money(g.current)}</td>
                        <td data-label="历史最低">{money(g.low)}</td>
                      </tr>
                    ))}
                </tbody>
              </table>
            </div>
          </Section>
        </>
      ) : (
        <Section
          title={'平台资料 · ' + rows.length + ' 款'}
          action={<Options label="云支持筛选" items={cloudOptions} value={filter} change={setFilter} />}
        >
          <Note>
            社区报告数来自模拟样本，不能推断 ProtonDB
            评级。本机开关不代表云端已有备份。两处资料都缺失时可手动核实，来源冲突的游戏暂不纳入无云筛选。
          </Note>
          <div className="bar cloud-manual">
            <span className="muted" role="status">
              手动核实 {check.count} 款 · 同时更新推荐和存档范围
            </span>
            <button disabled={!check.count} onClick={check.reset}>
              撤销全部标记
            </button>
          </div>
          <div className="scroll">
            <table>
              <thead>
                <tr>
                  <th>游戏</th>
                  <th>Steam 云存档</th>
                  <th>本机同步</th>
                  <th>原生 Linux</th>
                  <th>Deck 验证</th>
                  <th>社区报告</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((g) => (
                  <tr key={g.appid}>
                    <th>{g.name}</th>
                    <td data-label="Steam 云存档">
                      {g.editable ? (
                        <select
                          aria-label={g.name + '云支持'}
                          value={g.cloud}
                          onFocus={() => setEditing(g.appid)}
                          onBlur={() => setEditing(null)}
                          onChange={(e) => check.set(g.appid, e.target.value as Cloud)}
                        >
                          <option value="unknown">待核实</option>
                          <option value="yes">手动 · 支持</option>
                          <option value="no">手动 · 无云</option>
                        </select>
                      ) : g.conflict ? (
                        '信息冲突'
                      ) : (
                        cloudLabels[g.cloud]
                      )}
                    </td>
                    <td data-label="本机同步">{local[g.local]}</td>
                    <td data-label="原生 Linux">{support[g.linux]}</td>
                    <td data-label="Deck 验证">{deckStates[g.deck]}</td>
                    <td data-label="社区报告">{g.reports === null ? '暂无样本' : g.reports + ' 份'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Section>
      )}
    </>
  );
}
