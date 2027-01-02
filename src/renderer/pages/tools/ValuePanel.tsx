import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { ArrowUpRight, FileUp, RefreshCw } from 'lucide-react';
import { ValueHours } from './ValueHours';
import { owned, regions, unplayedForValue, valueHoursLabel, type Region } from '../../../core/value';
import type { PriceOptions } from './useToolNavigation';
import type { PriceAction, PriceProgress, PriceReport, PriceScope, PriceSource } from '../../../shared/value';
import type { GameView } from '../../../shared/types';
import { cleanError, getApi } from '../../api';
import { ToolConfirmation } from './ToolConfirmation';
import { HelpTip } from '../../components/HelpTip';

const labels = {CN:'中国大陆',HK:'中国香港',US:'美国',DE:'德国'};
const pageSize = 25;
type Filter = 'all' | 'untouched' | 'missing' | 'free';

export function ValueNotice() {
  return <div className="tool-notice">仅估算自有游戏，不代表实际花费或账号售价。
    <HelpTip label="估值依据" title="价格与覆盖范围">
      只计自己拥有的游戏，家庭共享不计入。默认仅 0 分钟算没玩过，可在本页调整时长上限。时长未知不算没玩过。
      {getApi().onlinePrices && <>Steam 商店只提供单款现价。IsThereAnyDeal 的「仅 Steam」只看所选区的 Steam 报价和历史记录。
      「跨店」取收录商店中无需优惠码的最低现价和地区历史低价，两者可能来自不同商店。</>}
      现价最多保留 24 小时，历史低价最多 30 天。缺价或过期的项目不计入合计。
      每个地区只在本次会话保留一份，切换档案或重开应用会清除。
    </HelpTip>
  </div>;
}

// Always put scope, coverage and source beside the totals. A missing amount
// displays as a dash. File import and network access are separate actions.
export function ValuePanel({profile,games,onOpen,options,setOptions}:{
  profile:number;games:GameView[];onOpen:(id:number)=>void;
  options: PriceOptions; setOptions: (options: PriceOptions) => void;
}) {
  const {region,scope,belowHours} = options;
  const online = getApi().onlinePrices;
  const mode = online ? options.mode : 'file';
  const needsKey = mode==='itad' || mode==='itad-steam';
  const [confirmClear,setConfirmClear] = useState(false);
  const regionSelect = useRef<HTMLSelectElement>(null);
  const refocus = useRef(false);
  const [filter,setFilter] = useState<Filter>('all');
  const [page,setPage] = useState(0);
  const [busy,setBusy] = useState(false);
  const [error,setError] = useState('');
  const [progress,setProgress] = useState<PriceProgress>();
  const [report,setReport] = useState<PriceReport|null>(null);
  const [showIds,setShowIds] = useState(false);
  useLayoutEffect(() => {
    // A timed refresh can also remove the report while its dialog is open.
    if (confirmClear && !report) {
      setConfirmClear(false);
      refocus.current = true;
    }
    if (refocus.current && !busy && !confirmClear) {
      regionSelect.current?.focus();
      refocus.current = false;
    }
  },[busy,confirmClear,report]);
  const key = useRef<HTMLInputElement>(null);
  useLayoutEffect(() => {
    const input = key.current;
    // Activity can hide a panel without removing its input from the DOM.
    return () => { if (input) input.value = ''; };
  },[mode,profile]);
  const request = useRef(0);
  const querying = useRef(false);
  const source = useMemo(()=>owned(games),[games]);
  const picks = useMemo(()=>scope === 'owned' ? source : source.filter(g => unplayedForValue(g,belowHours)),[source,scope,belowHours]);
  const priceFormat = useMemo(()=>new Intl.NumberFormat('zh-CN',{style:'currency',currency:regions[region],
    minimumFractionDigits:2,maximumFractionDigits:2}),[region]);
  const fmt = (n:number|null) => n == null ? '—' : priceFormat.format(n/100);
  const lowLabel = report?.source==='itad-steam' ? 'Steam 史低' : report?.source==='itad' ? '跨店史低' : '历史低价';
  const rows = useMemo(() => (report?.rows ?? []).filter(g =>
    filter === 'all' || (filter === 'untouched' && g.unplayed) || (filter === 'missing' && g.current == null) ||
    (filter === 'free' && g.current === 0)).sort((a,b) => (b.current ?? -1) - (a.current ?? -1) || a.appid-b.appid),
  [report,filter]);
  const pages = Math.max(1,Math.ceil(rows.length / pageSize));
  const current = Math.min(page,pages - 1);

  async function act(cmd: PriceAction) {
    const id = ++request.current;
    setBusy(true);
    setProgress(undefined);
    setError('');
    querying.current = cmd.op === 'query';
    try {
      const fresh = await getApi().prices(profile,cmd);
      if (request.current === id) {
        setReport(fresh);
        if (cmd.op !== 'read') setFilter('all');
        setPage(0);
      }
    } catch (e) {
      if (request.current === id) setError(cleanError(e));
    } finally {
      if (request.current === id) {
        setBusy(false);
        setProgress(undefined);
        querying.current = false;
      }
    }
  }
  useEffect(() => {
    setReport(null);
    void act({op:'read',region,belowHours});
    const off = getApi().onPriceProgress(p => { if (p.profile === profile && querying.current) setProgress(p); });
    return () => {
      off(); ++request.current;
      if (querying.current) void getApi().prices(profile,{op:'cancel'}).catch(()=>{});
    };
  },[region,profile,belowHours]);

  // Recalculate expiry from the local cache even if the panel stays open.
  // No network request is made by a timer or on mount.
  useEffect(() => {
    if (busy || !report?.nextReview || report.region !== region) return;
    const refresh = setTimeout(() => {
      const id = request.current;
      void getApi().prices(profile,{op:'read',region,belowHours}).then(fresh => {
        if (id === request.current) setReport(fresh);
      }).catch(() => { if (id === request.current) setReport(null); });
    },Math.min(2_000_000_000,Math.max(100,report.nextReview-Date.now())));
    return () => clearTimeout(refresh);
  },[busy,profile,region,report,belowHours]);

  const lookup = () => {
    if (mode === 'file') return void act({op:'file',region,belowHours});
    const secret = key.current?.value.trim();
    if (key.current) key.current.value = '';
    if (needsKey && !secret) return setError('请填写 IsThereAnyDeal 密钥。没有密钥可选择 Steam 商店或本地报价。');
    void act({op:'query',region,scope,belowHours,ids:picks.map(g => g.appid),source:mode,...(needsKey ? {key:secret} : {})});
  };
  return <div className="tool-stack" data-testid="price-tool">
    <section className="tool-card">
      <div className="tool-line price-controls">
        <select ref={regionSelect} aria-label="报价地区" className="select" value={region} disabled={busy}
          onChange={e=>{setOptions({...options,region:e.target.value as Region});setFilter('all');setReport(null);setShowIds(false);setConfirmClear(false);}}>
          {(Object.keys(regions) as Region[]).map(r=><option key={r} value={r}>{labels[r]} · {regions[r]}</option>)}
        </select>
        <select aria-label="报价来源" className="select" value={mode} disabled={busy}
          onChange={e=>{setOptions({...options,mode:e.target.value as PriceSource});setError('');setShowIds(false);}}>
          {online && <><option value="steam">Steam 商店 · 现价</option>
          <option value="itad-steam">IsThereAnyDeal · 仅 Steam 现价与史低</option>
          <option value="itad">IsThereAnyDeal · 跨店现价与史低</option></>}
          <option value="file">本地报价文件</option>
        </select>
        {mode !== 'file' && <select className="select" aria-label="查询哪些游戏" value={scope} disabled={busy}
          onChange={e=>{setOptions({...options,scope:e.target.value as PriceScope});setShowIds(false);}}>
          <option value="owned">全部自有游戏</option><option value="untouched">仅没玩过的自有游戏</option>
        </select>}
        <button className="lo-btn lo-btn-primary" disabled={busy || (mode !== 'file' && !picks.length)} onClick={lookup}>
          {mode === 'file' ? <><FileUp size={15} aria-hidden />导入报价</> :
            <><RefreshCw size={15} aria-hidden />联网查询 {picks.length} 款</>}
        </button>
        {progress && <button className="lo-btn" onClick={()=>void getApi().prices(profile,{op:'cancel'}).catch(()=>{})}>停止查询</button>}
      </div>
      {needsKey && <div className="tool-line">
        <input className="input" ref={key} type="password" autoComplete="off" maxLength={512} disabled={busy}
          aria-label="IsThereAnyDeal 密钥" placeholder="IsThereAnyDeal API Key" />
        <span className="tool-secondary">仅用本次应用 API Key，不保存。请勿填写 Steam 密码或密钥。</span>
        <a className="tool-link" href="https://docs.isthereanydeal.com/" target="_blank" rel="noreferrer">接口说明 ↗</a>
      </div>}
      <div className="tool-line">
        {mode !== 'file' ? <>
          <span className="tool-secondary">仅向 {mode === 'steam' ? 'Steam 商店' : 'IsThereAnyDeal'} 发送地区和游戏编号{needsKey ? '，另附本次密钥' : ''}。</span>
          <button className="tool-link" aria-expanded={showIds} onClick={()=>setShowIds(!showIds)}>
            {showIds ? '收起清单' : '查看发送清单'}
          </button>
        </> : <details className="tool-files tool-secondary">
          <summary>查看 JSON 格式 · 只在本机读取，不发送文件</summary>
          <p>时间使用 UTC。金额用所选币种的元，缺价填 null，明确免费填 0。每个 AppID 只填一次。</p>
          <pre>{JSON.stringify({format:'steam-picker-prices-v1',source:'个人记录',country:region,currency:regions[region],
            collectedAt:new Date().toISOString(),prices:[{appid:220,current:12.50,low:null}]},null,2)}</pre>
        </details>}
        <ValueHours hours={belowHours} games={source} busy={busy}
          onApply={hours=>setOptions({...options,belowHours:hours})} />
      </div>
      {mode !== 'file' && showIds && <div className="tool-identifiers" tabIndex={0}>
        {picks.map(g=>g.appid).join('、') || '没有符合条件的游戏'}
      </div>}
      {!busy && !error && mode !== 'file' && !picks.length && <p role="status">
        {source.length ? '没有符合当前时长条件的自有游戏。可调整上限或改选「全部自有游戏」。' : '没有可估价的自有游戏，家庭共享游戏不计入。'}
      </p>}
      {busy && <p role="status">{progress ?
        (progress.stage === 'lookup' ? '正在匹配游戏' : progress.stage==='storelow' ? '正在读取 Steam 史低' : '正在读取报价') + ' · ' + progress.current + ' / ' + progress.total :
        '正在准备…'}</p>}
      {error && <p className="tool-error" role="alert">{error}</p>}
    </section>
    {report ? <>
      <div className="tool-line price-source">
        <strong data-testid="price-report">
          上次报价 · {report.source === 'file' && '本地文件 · '}{report.label} · {report.currency} · {new Date(report.asOf).toLocaleString('zh-CN')}
        </strong>
        <span className="tool-grow tool-secondary">{report.scope === 'owned' ? '全部自有游戏' :
          '仅没玩过 · ' + valueHoursLabel(report.queriedBelowHours ?? 0)}</span>
        <button className="lo-btn lo-btn-outline tool-remove" disabled={busy} onClick={()=>setConfirmClear(true)}>清除本区报价</button>
        {confirmClear && <ToolConfirmation title={'清除' + labels[region] + '的报价？'} confirm="确认清除"
          busy={busy} onClose={()=>setConfirmClear(false)} onConfirm={()=>{
            refocus.current = true;
            setConfirmClear(false);
            void act({op:'clear',region});
          }}>
          清除后需要重新查询或导入。其他地区的报价和本地文件不受影响。
        </ToolConfirmation>}
      </div>
      {report.queriedBelowHours !== undefined && report.queriedBelowHours !== belowHours &&
        <p className="tool-secondary" role="status">已按「{valueHoursLabel(belowHours)}」在本机重算。
          {belowHours > report.queriedBelowHours && '调高上限后，新纳入但还没查过价的游戏暂计为缺价。重新查询可获取报价。'}</p>}
      {report.stale && <p className="tool-error">这份报价超过 24 小时，现价已失效。超过 30 天的历史低价也不计入。</p>}
      <div className="tool-value-grid">
        {(report.scope === 'owned' ? [report.owned,report.untouched] : [report.untouched]).map(group =>
          <section className="tool-card" key={group === report.owned ? 'owned' : 'untouched'}>
            <h2>{group === report.owned ? '自有游戏' : '自有且没玩过'} · {group.games} 款</h2>
            <div className="tool-line">{(['current','low'] as const).map(k =>
              <div key={k} className="tool-grow">
                <span className="tool-secondary">{k === 'current' ? '现价合计' : lowLabel+'合计'}</span>
                <strong className="tool-number">{fmt(group[k].minor)}</strong>
                <div className="price-coverage" aria-hidden="true">
                  <span style={{width:(group.games ? group[k].count / group.games * 100 : 0) + '%'}} />
                </div>
                <span className="tool-secondary">{k === 'low' && report.source === 'steam' ? 'Steam 未提供历史低价' :
                  '有报价 ' + group[k].count + ' 款 · 缺价 ' + group[k].missing + ' 款'}</span>
              </div>)}</div>
          </section>)}
      </div>
      <section className="tool-card price-details">
        <div className="tool-line">
          <h2 className="tool-grow">报价明细 · {rows.length} 款</h2>
          {(report.family > 0 || report.unknownTime > 0) && <span className="tool-secondary">
            {[report.family > 0 && '已排除仅家庭共享 ' + report.family + ' 款',
              report.unknownTime > 0 && '自有时长未知 ' + report.unknownTime + ' 款'].filter(Boolean).join(' · ')}
          </span>}
          <select className="select" aria-label="筛选报价明细" value={filter}
            onChange={e=>{setFilter(e.target.value as Filter);setPage(0);}}>
            <option value="all">全部明细</option><option value="untouched">没玩过</option>
            <option value="missing">缺现价</option><option value="free">现价为零</option>
          </select>
        </div>
        <table className="tool-table"><thead><tr><th>游戏</th><th>现价</th><th>{lowLabel}</th></tr></thead>
          <tbody>{rows.slice(current*pageSize,(current+1)*pageSize).map(row=>
            <tr key={row.appid}><td><button className="tool-link" onClick={()=>onOpen(row.appid)}>
              {row.name} <ArrowUpRight size={13} aria-hidden /></button>
              {row.ambiguous && ' · 编号冲突'}</td><td>{fmt(row.current)}
                {report.source==='itad-steam' && row.current!==null && row.low!==null &&
                  <div className="tool-secondary">{row.current===row.low ? '与史低持平' :
                    row.current>row.low ? '比史低高 '+fmt(row.current-row.low) : '低于已收录史低'}</div>}
              </td><td>{fmt(row.low)}
                {row.lowAt!==undefined && <div className="tool-secondary">{new Date(row.lowAt).toLocaleDateString('zh-CN')}</div>}
              </td></tr>)}</tbody>
        </table>
        {!rows.length && <p role="status">此筛选下没有游戏。可切换到「全部明细」。</p>}
        {pages > 1 && <div className="tool-line">
          <button className="lo-btn" disabled={!current} onClick={()=>setPage(current-1)}>上一页</button>
          第 {current+1} / {pages} 页
          <button className="lo-btn" disabled={current+1 >= pages} onClick={()=>setPage(current+1)}>下一页</button>
        </div>}
      </section>
    </> : !busy && !error && (mode === 'file' || picks.length > 0) && <div className="tool-empty">
      <strong>{labels[region]} · 暂无报价</strong>
      <p>{mode === 'file' ? '导入该地区的 JSON 报价文件，查看有报价的自有游戏。' :
        mode === 'steam' ? 'Steam 商店无需密钥。确认后才联网，缺价的游戏不计入合计。' :
        '填写自己的 IsThereAnyDeal 密钥，或切换到无需密钥的 Steam 商店。'}</p>
    </div>}
  </div>;
}
