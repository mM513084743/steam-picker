import type { GameView } from '../shared/types';
import { timeBucket, diskBytes } from '../core/libraryOverview';
import { isGameLike } from '../core/picker';
import type { Session } from './discovery';
import { regions } from './value';

export type Progress = Session & { note?: string };
export const stages = { playing: '在玩', finished: '已通关', paused: '搁置', endless: '无尽型' };
export const GiB = 1024 ** 3;
const appId = (n: number) => Number.isInteger(n) && n > 0 && n <= 0xffffffff && n !== 480;
const numberOK = (n: unknown): n is number => typeof n === 'number' && Number.isSafeInteger(n) && n >= 0;
function add(...numbers: number[]) {
  const sum = numbers.reduce((x, y) => x + y, 0);
  if (!numberOK(sum)) throw Error('合计超出可用范围');
  return sum;
}
function libraryOf(games: readonly GameView[]) {
  return new Map(games.filter((g) => appId(g.appid) && isGameLike(g)).map((g) => [g.appid, g]));
}

export function applyProgress(games: readonly GameView[], plans: ReadonlyMap<number, Progress>) {
  const changed = games.map((g) => {
    const progress = plans.get(g.appid);
    if (!progress) return g;
    if (
      (progress.stage !== undefined && !Object.hasOwn(stages, progress.stage)) ||
      (progress.minutes !== undefined &&
        (!Number.isInteger(progress.minutes) || progress.minutes < 1 || progress.minutes > 1440)) ||
      (progress.note !== undefined && (typeof progress.note !== 'string' || progress.note.length > 80))
    )
      throw Error('进度标记无效');
    const completed = progress.stage === 'finished';
    // Notes never enter GameView, recommendation reasons or sharing payloads.
    return completed === g.completed ? g : { ...g, completed };
  });
  return changed;
}

// A plan is for one simulated target volume. Installed sizes across the
// library are reported separately and never added back to its free space.
export function diskPlan(
  games: readonly GameView[],
  needs: ReadonlyMap<number, number>,
  free: number,
  reserve: number,
  selection: readonly number[],
) {
  if (!numberOK(free) || !numberOK(reserve)) throw Error('空间参数无效');
  const catalog = libraryOf(games);
  const selected = new Set(selection);
  for (const id of selected)
    if (!catalog.has(id) || catalog.get(id)!.fullyInstalled) throw Error('只能勾选库存里未装好的游戏');
  const available = Math.max(0, free - reserve);
  let occupied = 0,
    hidden = 0,
    installed = 0,
    required = 0,
    missing = 0;
  const rows = [];
  for (const g of catalog.values()) {
    if (g.installed || g.fullyInstalled) {
      installed++;
      const size = diskBytes(g);
      if (size === null) hidden++;
      else occupied = add(occupied, size);
    }
    if (g.fullyInstalled) continue;
    const raw = needs.get(g.appid);
    const bytes = numberOK(raw) && raw > 0 ? raw : null;
    const picked = selected.has(g.appid);
    if (picked) {
      if (bytes !== null) required = add(required, bytes);
      else missing++;
    }
    rows.push({
      appid: g.appid,
      name: g.name,
      picked,
      bytes,
      partial: g.installed,
      fit: bytes === null ? null : bytes <= available,
    });
  }
  const gap = selected.size ? Math.max(0, add(required, reserve) - free) : 0;
  const status = selected.size === 0 ? 'empty' : gap ? 'short' : missing ? 'unknown' : 'fits';
  return { installed, occupied, hidden, available, required, missing, gap, status, rows };
}

export type Currency = (typeof regions)[keyof typeof regions];
type Entry = { id: number; currency: Currency; minor: number };
export type Receipt = Entry &
  (
    | { kind: 'self'; appid: number }
    | { kind: 'gift' | 'bundle' | 'wallet' }
    | { kind: 'refund'; against: number }
  );

function signature(r: Receipt) {
  return [
    r.kind,
    r.currency,
    r.minor,
    r.kind === 'self' ? r.appid : r.kind === 'refund' ? r.against : 0,
  ].join('/');
}

// Each purchase is a synthetic receipt, never a market quote or the value of
// a license. Attribute only unambiguous single-game purchases to the backlog.
export function spending(games: readonly GameView[], receipts: readonly Receipt[], currency: Currency) {
  if (!Object.values(regions).includes(currency)) throw Error('不支持该币种');
  const unique = new Map<number, Receipt>();
  for (const r of receipts) {
    if (
      !numberOK(r.id) ||
      r.id === 0 ||
      !numberOK(r.minor) ||
      !Object.values(regions).includes(r.currency) ||
      !['self', 'gift', 'bundle', 'wallet', 'refund'].includes(r.kind) ||
      (r.kind === 'self' && !appId(r.appid))
    )
      throw Error('交易信息无效');
    const earlier = unique.get(r.id);
    if (earlier && signature(earlier) !== signature(r)) throw Error('重复交易信息不一致');
    unique.set(r.id, r);
  }
  const returns = new Map<number, number>();
  for (const r of unique.values()) {
    if (r.kind !== 'refund') continue;
    const origin = unique.get(r.against);
    if (!origin || origin.kind === 'refund' || origin.kind === 'wallet' || origin.currency !== r.currency)
      throw Error('退款找不到同币种的原消费');
    const paidBack = add(returns.get(r.against) ?? 0, r.minor);
    if (paidBack > origin.minor) throw Error('累计退款超过原消费');
    returns.set(r.against, paidBack);
  }
  const catalog = libraryOf(games);
  let personal = 0,
    unplayed = 0,
    gifts = 0,
    bundles = 0,
    wallet = 0,
    refunded = 0;
  const unseen = new Set<number>();
  const rows = [];
  for (const r of unique.values()) {
    if (r.currency !== currency || r.kind === 'refund') continue;
    const refund = returns.get(r.id) ?? 0;
    const net = r.minor - refund;
    const game = r.kind === 'self' ? catalog.get(r.appid) : undefined;
    let label = '';
    switch (r.kind) {
      case 'self': {
        personal = add(personal, net);
        if (!game?.ownedByMe) label = '不在自有库中';
        else if (timeBucket(game) === 'unknown') label = '时长未知';
        else if (timeBucket(game) === 'zero') {
          label = '没玩过';
          if (net > 0) {
            unplayed = add(unplayed, net);
            unseen.add(r.appid);
          }
        } else label = '玩过';
        break;
      }
      case 'wallet':
        wallet = add(wallet, net);
        label = '不计入消费';
        break;
      case 'bundle':
        bundles = add(bundles, net);
        label = '不拆分单价';
        break;
      case 'gift':
        gifts = add(gifts, net);
        label = '送给好友';
        break;
    }
    refunded = add(refunded, refund);
    rows.push({
      id: r.id,
      kind: r.kind,
      name:
        r.kind === 'self'
          ? (game?.name ?? '未匹配游戏')
          : { gift: '礼物', bundle: '组合包', wallet: '钱包充值' }[r.kind],
      paid: r.minor,
      refund,
      net,
      label,
    });
  }
  return { personal, unplayed, count: unseen.size, gifts, bundles, wallet, refunded, rows };
}
