import { Check, ChevronRight, Search, SlidersHorizontal } from 'lucide-react';
import type { Preferences } from '../../core/batch';
import type { GameView } from '../../shared/types';
import { rarityRates, type Pool, type PoolId } from '../lib/poolBanner';
import { Art } from '../pages/PickerPanels';
import { Modal } from './Modal';

type Close = { onClose: () => void };

export function PoolDirectory({ pools, current, prefs, onPool, onApply, onManage, onClose }: Close & {
  pools: readonly Pool[];
  current?: Pool;
  prefs: Preferences;
  onPool: (id: PoolId) => void;
  onApply: (value: Preferences) => void;
  onManage: () => void;
}) {
  return (
    <Modal title="全卡池目录" size="lg" onClose={onClose}>
      <div className="pool-dialog">
        <div className="pool-directory">
          {pools.map(({ id, copy }, index) => (
            <button key={id} type="button" data-pool-id={id} aria-pressed={id === current?.id}
              onClick={() => onPool(id)}>
              <span className="pool-ordinal">{String(index + 1).padStart(2, '0')}</span>
              <span><strong>{copy.name}</strong><small>{copy.subtitle}</small></span>
              {id === current?.id && <Check aria-hidden="true" />}
            </button>
          ))}
        </div>
        {!!prefs.plans?.length && (
          <div className="pool-shortcuts">
            <strong>快捷组合</strong>
            {prefs.plans.map(({ name, ...plan }) => (
              <button key={name} onClick={() => onApply({ ...prefs, scope: undefined, minScore: undefined, goal: 'any', ...plan })}>
                {name}
              </button>
            ))}
          </div>
        )}
        <div className="pool-shortcuts">
          <button onClick={onManage}><SlidersHorizontal />情景管理<ChevronRight /></button>
          {prefs.custom.filter(s => s.favorite).map(s => (
            <button key={s.id} onClick={() => onApply({ ...prefs, scene: s.id, size: s.size || prefs.size })}>{s.name}</button>
          ))}
        </div>
      </div>
    </Modal>
  );
}

const confessions = [
  ['N / R', 1, 3, 10],
  ['SR', 5, 15, 50],
  ['SSR', 10, 50, 100],
  ['UR', 50, 200, 999],
] as const;

export function PoolConfessions({ onClose, onHistory }: Close & { onHistory: () => void }) {
  return (
    <Modal title="【赛博忏悔录】产出规则" onClose={onClose}>
      <div className="pool-dialog">
        <div className="pool-confession-intro">
          <p>每次说「下次一定」，库存都记得。</p>
          <button type="button" onClick={onHistory}><Search aria-hidden="true" />抽卡历史</button>
        </div>
        <table>
          <thead><tr><th scope="col">卡面</th><th scope="col">初次跳过</th><th scope="col">又跳过了</th><th scope="col">屡次跳过</th></tr></thead>
          <tbody>
            {confessions.map(([grade, ...values]) => (
              <tr key={grade} data-grade={grade === 'N / R' ? 'R' : grade}>
                <th scope="row"><span className="pool-grade">{grade}</span></th>
                {values.map(value => <td key={value}><span className="pool-points">忏悔 ×{value}</span></td>)}
              </tr>
            ))}
          </tbody>
        </table>
        <p>趣味规则展示，暂不累计或保存。不会扣款，也不影响下一批抽卡。</p>
        <p>想和库存和好？点卡片上的「就玩这款」。</p>
      </div>
    </Modal>
  );
}

export function PoolOdds({ games, equal, onClose }: Close & { games: GameView[]; equal?: boolean }) {
  return (
    <Modal title="卡池概率公示" size="lg" onClose={onClose}>
      <div className="pool-dialog">
        <p className="pool-disclosure">每次抽卡消耗 <strong>¥0.00 Steam 钱包余额</strong>。只从当前游戏库抽取，可能包含家庭共享游戏。</p>
        <table className="pool-rates">
          <caption>卡面稀有度 · 基础概率</caption>
          <thead><tr>{Object.keys(rarityRates).map(grade => (
            <th key={grade} scope="col" data-grade={grade}><span className="pool-grade">{grade}</span></th>
          ))}</tr></thead>
          <tbody><tr>{Object.entries(rarityRates).map(([grade, rate]) =>
            <td key={grade}>{rate.toFixed(1)}%</td>)}</tr></tbody>
        </table>
        <p>稀有度在选定游戏后独立判定，仅影响卡面镀膜与特效，绝不暗改实际抽中哪款游戏。</p>
        <p>高好评大作的 SR、SSR、UR 概率会微幅上浮，最高 +10%（相对值，例如 UR 从 1.0% 到 1.1%）。好评率较低时也会小幅下调，差额由 R 调整，N 不变。</p>
        <h4>{equal ? '候选展示' : '本期权重靠前'}</h4>
        {games.length ? (
          <ol className="pool-leaders">
            {games.slice(0, 4).map(game => (
              <li key={game.appid}><Art game={game} /><span title={game.name}>{game.name}</span></li>
            ))}
          </ol>
        ) : <p>当前没有符合条件的游戏，试试放宽筛选。</p>}
      </div>
    </Modal>
  );
}
