import { useState, useMemo } from 'react';
import { RotateCcw } from 'lucide-react';
import { sessions } from '../../../tests/lab/catalog';
import { receipts, needs } from '../../../tests/lab/organizerDemo';
import { applyProgress, type Progress, stages, diskPlan, spending, GiB } from '../organizer';
import { sessionPool } from '../discovery';
import { games, Section, Options, Figures, Note, Check, Empty } from './parts';

const views = [
  ['progress', '游玩进度'],
  ['disk', '空间试算'],
  ['bills', '模拟账单'],
] as const;
type Stage = keyof typeof stages;
const stageName = (v?: Stage) => (v ? stages[v] : '未标记');
const minutes = (n?: number) => (n ? n + ' 分钟' : '待补充');
export function useInventory() {
  const [plans, setPlans] = useState<Map<number, Progress>>(() => sessions());
  const inventory = useMemo(() => applyProgress(games, plans), [plans]);
  function change(id: number, patch: Partial<Progress>) {
    setPlans((prev) => new Map(prev).set(id, { ...prev.get(id), ...patch }));
  }
  return { inventory, plans, change, reset: () => setPlans(sessions()) };
}
export type Inventory = ReturnType<typeof useInventory>;
function ProgressView({ model }: { model: Inventory }) {
  const { inventory, plans, change, reset } = model;
  const [selected, select] = useState(games[0].appid);
  const [filter, setFilter] = useState<Stage | 'all' | 'unset'>('all');
  const current = plans.get(selected)!;
  const visible = inventory.filter((g) => {
    const stage = plans.get(g.appid)?.stage;
    return filter === 'all' || (filter === 'unset' ? !stage : stage === filter);
  });
  const marked = inventory.filter((g) => plans.get(g.appid)?.stage);
  const done = marked.filter((g) => g.completed).length;
  const ready = sessionPool(inventory, plans, 30).games.length;
  return (
    <>
      <Section
        title="这款玩到哪了？"
        action={
          <button onClick={reset}>
            <RotateCcw size={16} />
            还原样本
          </button>
        }
      >
        <div className="organize-form">
          <label>
            游戏
            <select
              aria-label="选择要标记的游戏"
              value={selected}
              onChange={(e) => select(Number(e.target.value))}
            >
              {games.map((g) => (
                <option key={g.appid} value={g.appid}>
                  {g.name}
                </option>
              ))}
            </select>
          </label>
          <label>
            进度
            <select
              aria-label="游戏进度"
              value={current.stage ?? ''}
              onChange={(e) =>
                change(selected, { stage: (e.target.value || undefined) as Stage | undefined })
              }
            >
              <option value="">未标记</option>
              {Object.entries(stages).map(([k, l]) => (
                <option key={k} value={k}>
                  {l}
                </option>
              ))}
            </select>
          </label>
          <label>
            一局大约多久
            <select
              aria-label="手动单局时长"
              value={current.minutes ?? ''}
              onChange={(e) => change(selected, { minutes: Number(e.target.value) || undefined })}
            >
              <option value="">待补充</option>
              {[15, 30, 60, 90, 120].map((n) => (
                <option value={n} key={n}>
                  {minutes(n)}
                </option>
              ))}
            </select>
          </label>
          <label className="remark">
            短评（仅本页，最多 80 字）
            <textarea
              rows={2}
              maxLength={80}
              aria-label="本次短评"
              value={current.note ?? ''}
              placeholder="例如，下次从第二章继续"
              onChange={(e) => change(selected, { note: e.target.value })}
            />
          </label>
        </div>
        <Note>
          已通关的游戏会退出偏好推荐和联机试抽，取消标记即可恢复。单局时长用于「偏好推荐」。短评不会加入分享清单，刷新后所有标记都会还原。
        </Note>
      </Section>
      <Section
        title="整理进度"
        action={
          <select
            aria-label="按进度查看"
            value={filter}
            onChange={(e) => setFilter(e.target.value as typeof filter)}
          >
            <option value="all">所有进度</option>
            <option value="unset">未标记</option>
            {Object.entries(stages).map(([k, l]) => (
              <option key={k} value={k}>
                {l}
              </option>
            ))}
          </select>
        }
      >
        <Figures
          items={[
            ['手动通关', done + ' 款', '全库 ' + inventory.length + ' 款'],
            ['还未标记', inventory.length - marked.length + ' 款', '不根据成就推断'],
            ['半小时能玩', ready + ' 款', '已排除通关和不推荐'],
          ]}
        />
        {visible.length ? (
          <div className="scroll">
            <table>
              <thead>
                <tr>
                  <th>游戏</th>
                  <th>进度</th>
                  <th>单局时长</th>
                </tr>
              </thead>
              <tbody>
                {visible.map((g) => {
                  const mark = plans.get(g.appid);
                  return (
                    <tr className={selected === g.appid ? 'selected-row' : ''} key={g.appid}>
                      <th>{g.name}</th>
                      <td data-label="进度">{stageName(mark?.stage)}</td>
                      <td data-label="单局时长">{minutes(mark?.minutes)}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        ) : (
          <Empty>还没有标为这类进度的游戏。</Empty>
        )}
      </Section>
    </>
  );
}
function gb(bytes: number) {
  return +(bytes / GiB).toFixed(2) + ' GiB';
}
function DiskView() {
  const [free, space] = useState(16);
  const [reserve, setReserve] = useState(true);
  const [selection, setSelection] = useState([903, 906]);
  const plan = diskPlan(games, needs, free * GiB, reserve ? 4 * GiB : 0, selection);
  const message = {
    fits: '已知需求在可用范围内',
    short: '至少还差 ' + gb(plan.gap),
    unknown: '有游戏缺少空间数据，暂时无法判断',
    empty: '勾选要一起安装的游戏',
  }[plan.status];
  return (
    <>
      <Section
        title="目标盘还能装下吗？"
        action={
          <div className="controls">
            <select value={free} aria-label="目标盘剩余空间" onChange={(e) => space(Number(e.target.value))}>
              {[8, 16, 32, 64, 128].map((n) => (
                <option key={n} value={n}>
                  剩余 {n} GiB
                </option>
              ))}
            </select>
            <Check label="预留 4 GiB" active={reserve} onChange={setReserve} />
          </div>
        }
      >
        <Figures
          items={[
            ['可用于安装', gb(plan.available), '目标盘剩余 ' + free + ' GiB'],
            [
              '已选 ' + selection.length + ' 款',
              gb(plan.required),
              plan.missing ? '另有 ' + plan.missing + ' 款大小未知' : '只计新增需求',
            ],
            ['已安装占用', gb(plan.occupied), '共 ' + plan.installed + ' 款，' + plan.hidden + ' 款大小未知'],
          ]}
        />
        <div className="notice" role="status">
          {message}
        </div>
        <Note>
          使用模拟的额外安装空间，未读取电脑磁盘。安装需求、下载流量和已安装占用分开计算。Steam
          更新和解压还可能需要临时空间。
        </Note>
      </Section>
      <Section
        title="还没装好的游戏"
        action={
          <button disabled={!selection.length} onClick={() => setSelection([])}>
            清空勾选
          </button>
        }
      >
        <div className="scroll">
          <table>
            <thead>
              <tr>
                <th>游戏</th>
                <th>还需空间</th>
                <th>单独安装</th>
              </tr>
            </thead>
            <tbody>
              {plan.rows.map((g) => (
                <tr key={g.appid}>
                  <th>
                    <Check
                      label={g.name}
                      active={g.picked}
                      onChange={(yes) =>
                        setSelection(yes ? [...selection, g.appid] : selection.filter((id) => id !== g.appid))
                      }
                    />
                  </th>
                  <td data-label="还需空间">{g.bytes === null ? '未知' : gb(g.bytes)}</td>
                  <td data-label="单独安装">{g.fit === null ? '待核实' : g.fit ? '预计够用' : '空间不足'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Section>
    </>
  );
}

function BillsView() {
  const [currency, change] = useState<'CNY' | 'HKD'>('CNY');
  const result = spending(games, receipts, currency);
  const fmt = (minor: number) => (minor / 100).toLocaleString('zh-CN', { style: 'currency', currency });
  return (
    <>
      <Section
        title="单款自购净支出"
        action={
          <Options
            label="账单币种"
            items={[
              ['CNY', '人民币'],
              ['HKD', '港币'],
            ]}
            value={currency}
            change={change}
          />
        }
      >
        <Figures
          items={[
            ['模拟支出', fmt(result.personal), '仅单款自购，已扣退款'],
            ['买了没玩', fmt(result.unplayed), result.count + ' 款仍自有、时长为零'],
            ['已退回', fmt(result.refunded), '此币种全部退款'],
          ]}
        />
        <Note>
          按模拟交易计算，和「估值与平台」中的商店报价分开。礼物、钱包充值和组合包单列，不拆价格。时长未知的游戏不计入「买了没玩」。
        </Note>
      </Section>
      <Section title="模拟交易明细" action={<small>{currency} · 不跨币种换算</small>}>
        <div className="scroll">
          <table>
            <thead>
              <tr>
                <th>项目</th>
                <th>原金额</th>
                <th>退款</th>
                <th>净额</th>
                <th>说明</th>
              </tr>
            </thead>
            <tbody>
              {result.rows.map((r) => (
                <tr key={r.id}>
                  <th>{r.name}</th>
                  <td data-label="原金额">{fmt(r.paid)}</td>
                  <td data-label="退款">{r.refund ? fmt(r.refund) : '—'}</td>
                  <td data-label="净额">{fmt(r.net)}</td>
                  <td data-label="说明">{r.refund > 0 && r.net === 0 ? '已全额退款' : r.label}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Section>
    </>
  );
}

export function Organize({ model }: { model: Inventory }) {
  const [view, setView] = useState<(typeof views)[number][0]>('progress');
  return (
    <>
      <Options label="整理工具" items={views} value={view} change={setView} />
      <div hidden={view !== 'progress'}>
        <ProgressView model={model} />
      </div>
      <div hidden={view !== 'disk'}>
        <DiskView />
      </div>
      <div hidden={view !== 'bills'}>
        <BillsView />
      </div>
    </>
  );
}
