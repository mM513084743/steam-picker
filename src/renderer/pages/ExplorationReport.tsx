import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { ArrowRight, ChevronRight, Dices } from 'lucide-react';
import type { GameView } from '../../shared/types';
import type { PickState } from '../../core/batch';
import { explorationOf, type ExplorationActivity, type ExplorationSlice } from '../../core/exploration';
import { drawSummary } from '../../core/libraryOverview';
import { cleanError, getApi } from '../api';
import { HelpTip } from '../components/HelpTip';
import './exploration.css';

type Props = {
  profile: number; games: GameView[]; scanned: boolean; ready: boolean; failed: boolean;
  refreshKey: number; suspended: boolean; pick: PickState | null; error: string; now: number;
  onOpen: (slice: ExplorationSlice, drawNow: boolean) => void;
};

function Breakdown({ played, zero, unknown }: { played: number; zero: number; unknown: number }) {
  return <span className="xp-breakdown" aria-hidden="true">
    <i style={{flexGrow:played}} /><i style={{flexGrow:zero}} /><i style={{flexGrow:unknown}} />
  </span>;
}

// First show played games, then useful pools to draw from, then details by tag.
// One primary draw. Keep the library's 13px labels, theme tokens and 16px panel spacing.
export function ExplorationReport({ profile, games, scanned, ready, failed, refreshKey,
  suspended, pick, error, now, onOpen }: Props) {
  const returnTo = useRef<string | null>(null);
  const [retry, setRetry] = useState(0);
  const [record, setRecord] = useState<ExplorationActivity[] | null>(null);
  const [problem, setProblem] = useState('');
  useEffect(() => {
    let live = true;
    setRecord(null);
    setProblem('');
    if (suspended) return;
    getApi().exploration(profile).then(rows => { if (live) setRecord(rows); })
      .catch(e => { if (live) setProblem(cleanError(e)); });
    return () => { live = false; };
  }, [profile, suspended, refreshKey, retry]);
  const report = useMemo(() => record && explorationOf(games, record, scanned), [games, record, scanned]);
  const pools = useMemo(() => report?.opportunities.map(slice =>
    ({ slice, ...drawSummary(slice.games, pick, now) })) ?? [], [report, pick, now]);
  const primary = pools.find(item => item.drawable);
  // The report refreshes after a draw and recreates the buttons. Restore
  // by pool, falling back to the selected tab if nothing remains eligible.
  useLayoutEffect(() => {
    if (!returnTo.current || suspended || (!ready && !failed) ||
        (!problem && ready && (!report || (!pick && !error)))) return;
    const button = document.getElementById(returnTo.current);
    const target = button && !button.matches(':disabled') ? button :
      document.querySelector<HTMLElement>('.lo-tab[aria-pressed=true]');
    target?.focus({preventScroll:true});
    returnTo.current = null;
  },[suspended, ready, failed, problem, report, pick, error]);

  if (problem) return <div role="alert" className="xp-state">{problem}
    <button className="lo-btn" onClick={() => setRetry(n => n + 1)}>重新读取</button></div>;
  if (!ready || !report) return <div role="status" className="xp-state">
    {failed && !ready ? '分组未能加载，请切换到全部游戏。' : '正在读取本机记录…'}</div>;
  if (!report.total) return <div role="status" className="xp-state">这个范围里还没有可统计的游戏。</div>;
  const { total, played, zero, unknown, drawn, chosen, launched, tags } = report;
  return <div className="xp-report" data-testid="library-exploration">
    <section className="xp-summary">
      <div className="xp-columns">
        <div>
          <h2>游玩进度 <HelpTip label="游玩进度怎么算" title="按当前游戏库统计">
            按游戏去重，跳过已知的非游戏和测试应用。时长大于零算玩过，只有明确为零才算没玩过。
            总数包含时长未知的游戏。游戏库概览的玩过比例只统计时长已知的游戏。数据取自上次同步，包含家庭共享游戏。
          </HelpTip></h2>
          <div className="xp-lead"><strong data-testid="explore-total">{played.games.length} / {total}</strong> 款玩过</div>
          <Breakdown played={played.games.length} zero={zero.games.length} unknown={unknown.games.length} />
          <div className="xp-key">
            {[played, zero, unknown].map(item => <button key={item.key} disabled={!item.games.length}
              onClick={() => onOpen(item, false)} data-testid={'explore-' + item.key}>
              <i />{item.title} {item.games.length}{!!item.games.length && <ChevronRight size={13} aria-hidden />}
            </button>)}
          </div>
        </div>
        <div className="xp-record">
          <h2>本机抽卡记录 <HelpTip label="本机抽卡怎么统计" title="仅统计本机当前档案">
            每项按游戏去重。没有抽卡记录也可能玩过。选定和发起启动都不代表已经游玩。
            「多次抽到未选定」指至少抽到两次，且在本机没有选定或请求启动记录。
          </HelpTip></h2>
          <div className="xp-numbers">
            {[drawn, chosen, launched].map(item => <button key={item.key} disabled={!item.games.length}
              onClick={() => onOpen(item, false)} data-testid={'explore-' + item.key}>
              <strong>{item.games.length}</strong>
              <span>{item.title}{!!item.games.length && <ChevronRight size={14} aria-hidden />}</span>
            </button>)}
          </div>
        </div>
      </div>
    </section>
    <div className="xp-options">
      {pools.map(item => {
        const { slice, drawable, reason } = item;
        return <section key={slice.key} data-testid={'explore-pool-' + slice.key}>
          <h2>{slice.title}</h2>
          <p>{slice.games.length} 款 · {error ? '无法读取抽卡偏好' : drawable == null ? '计算中…' : '可抽 ' + drawable + ' 款'}
            {(error || reason) && <HelpTip label={slice.title + '的可抽范围'}>{error || reason}</HelpTip>}
          </p>
          <div className="xp-actions">
            <button className={'lo-btn' + (item === primary ? ' lo-btn-primary' : '')} id={'explore-draw-' + slice.key}
              title="立即抽一批并记入抽卡历史" disabled={!drawable || suspended} onClick={event => {
                returnTo.current = event.currentTarget.id;
                onOpen(slice, true);
              }}
              aria-label={'从「' + slice.title + '」抽一批'}>
              <Dices size={15} aria-hidden />抽一批
            </button>
            <button className="btn btn-ghost btn-sm" disabled={!slice.games.length}
              aria-label={'查看「' + slice.title + '」列表'} onClick={() => onOpen(slice, false)}>
              查看列表<ArrowRight size={14} aria-hidden />
            </button>
          </div>
        </section>;
      })}
    </div>
    <section className="xp-tags">
      <h2>常见标签 <HelpTip label="标签怎么统计">
        游玩进度的统计方式与上方相同。显示游戏最多的 6 个标签。一款游戏可以有多个标签，同一标签下只计一次。
        {report.missingTags > 0 && '另有 ' + report.missingTags + ' 款游戏没有可用标签。'}
      </HelpTip></h2>
      {!tags.length ? <p>这个范围里还没有标签，同步标签后再来看看。</p> :
        <div className="xp-table">
          <div><span>标签</span><span>共计</span><span aria-hidden="true"/><span>玩过</span><span>没玩过</span><span>时长未知</span></div>
          {tags.map(tag => <button key={tag.key} onClick={() => onOpen(tag, false)}
            aria-label={`${tag.title}，共 ${tag.games.length} 款，玩过 ${tag.played}，没玩过 ${tag.zero}，时长未知 ${tag.unknown}。查看列表`}>
            <span className="xp-tag"><span title={tag.title}>{tag.title}</span><ChevronRight size={14} aria-hidden /></span><span>{tag.games.length}</span>
            <Breakdown {...tag} /><span>{tag.played}</span><span>{tag.zero}</span><span>{tag.unknown}</span>
          </button>)}
        </div>}
    </section>
  </div>;
}
