import type { Cloud } from './saves/manifest';

// Store support and the local sync switch are independent. An absent store
// category is not explicit evidence that cloud support is missing.
export function reconcileCloud(manifest: Cloud, store: Cloud): Cloud {
  if (manifest === 'unknown') return store;
  return store === 'unknown' || store === manifest ? manifest : 'unknown';
}
export const deckStates = { verified: '已验证', playable: '可玩', unsupported: '不支持', unknown: '未验证' };
export type Support = {
  manifest: Cloud;
  store: Cloud;
  local: 'on' | 'off' | 'unknown';
  linux: Cloud;
  deck: keyof typeof deckStates;
};
function checkId(id: number) {
  if (!Number.isInteger(id) || id < 1 || id > 0xffffffff || id === 480) throw Error('游戏编号无效');
}
export function platformLinks(id: number) {
  checkId(id);
  return { proton: 'https://www.protondb.com/app/' + id, steamdb: 'https://steamdb.info/app/' + id + '/' };
}

const variants = new Set(['experimental', 'ge', 'native', 'notListed', 'official', 'older']);
export type Community = { reports: number; native: number; unspecified: number };
// Count contributions in a *single* export. The exports overlap. Neither a
// report nor its variant means "works". Deliberately omit author and free text.
export function communityIndex(entries: Iterable<unknown>, byId = new Map<number, Community>()) {
  let rejected = 0;
  for (const entry of entries) {
    const { appId, variant } =
      entry && typeof entry === 'object' ? (entry as { appId?: unknown; variant?: unknown }) : {};
    if (
      typeof appId !== 'number' ||
      !Number.isInteger(appId) ||
      appId <= 0 ||
      appId > 0xffffffff ||
      appId === 480
    ) {
      rejected++;
      continue;
    }
    const tally = byId.get(appId) ?? { reports: 0, native: 0, unspecified: 0 };
    tally.reports++;
    if (variant === 'native') tally.native++;
    if (typeof variant !== 'string' || !variants.has(variant) || variant === 'notListed') tally.unspecified++;
    byId.set(appId, tally);
  }
  return { byId, rejected };
}

export function supportRow(game: Support, community?: Community) {
  return {
    ...game,
    cloud: reconcileCloud(game.manifest, game.store),
    conflict: game.manifest !== 'unknown' && game.store !== 'unknown' && game.manifest !== game.store,
    reports: community?.reports ?? null,
  };
}

// A manual check fills a gap only. A newly contradictory source invalidates it.
export function verifiedSupport(game: Support, checked: Cloud = 'unknown') {
  const editable = game.store === 'unknown' && game.manifest === 'unknown';
  const manual = editable && (checked === 'no' || checked === 'yes');
  return { editable, manual, cloud: manual ? checked : reconcileCloud(game.manifest, game.store) };
}

export type Tier = 'native' | 'platinum' | 'gold' | 'silver' | 'bronze' | 'borked' | 'pending';
type Reply = { status: number; tier?: Tier; retryMs?: number };
type Result = {
  source: 'fresh' | 'cache' | 'stale' | 'disabled' | 'paused' | 'unavailable';
  tier?: Tier;
  fetchedMs?: number;
};
const tiers = new Set<Tier>(['native', 'platinum', 'gold', 'silver', 'bronze', 'borked', 'pending']);

// No transport in the product. Tests inject a fake endpoint and virtual clock.
// Serialize requests across all ids, collapse duplicates, and stop queued work
// after a denial, a quota response, or revocation.
export class TrialQueue {
  private cache = new Map<number, { tier: Tier; fetchedMs: number }>();
  private inFlight = new Map<number, Promise<Result>>();
  private tail = Promise.resolve();
  private resume = 0;
  private next = 0;
  private generation = 0;
  private enabled = false;
  constructor(
    private request: (id: number) => Promise<Reply>,
    private now: () => number,
    private wait: (ms: number) => Promise<void>,
  ) {}
  allow() {
    this.enabled = true;
  }
  revoke() {
    this.generation++;
    this.enabled = false;
    this.cache.clear();
    this.inFlight.clear();
  }
  read(id: number): Promise<Result> {
    checkId(id);
    if (!this.enabled) return Promise.resolve({ source: 'disabled' });
    const task = this.inFlight.get(id);
    if (task) return task;
    const ticket = this.generation;
    const run = this.tail.then(() => this.lookup(id, ticket));
    this.tail = run.then(
      () => {},
      () => {},
    );
    this.inFlight.set(id, run);
    const cleanup = () => {
      if (this.inFlight.get(id) === run) this.inFlight.delete(id);
    };
    void run.then(cleanup, cleanup);
    return run;
  }
  private async lookup(id: number, ticket: number): Promise<Result> {
    const valid = () => this.enabled && ticket === this.generation;
    const prior = this.cache.get(id);
    const age = () => (prior ? this.now() - prior.fetchedMs : Infinity);
    const fallback = (source: 'paused' | 'unavailable'): Result =>
      prior && age() >= 0 && age() < 30 * 86400000 ? { ...prior, source: 'stale' } : { source };
    if (!valid()) return { source: 'disabled' };
    if (prior && age() >= 0 && age() < 86400000) return { ...prior, source: 'cache' };
    if (this.now() < this.resume) return fallback('paused');
    if (this.now() < this.next) await this.wait(this.next - this.now());
    if (!valid()) return { source: 'disabled' };
    this.next = this.now() + 1000;
    let result: Reply;
    try {
      result = await this.request(id);
    } catch {
      result = { status: 0 };
    }
    if (!valid()) return { source: 'disabled' };
    if (result.status === 429 || result.status === 403) {
      const retry = Number.isSafeInteger(result.retryMs) ? result.retryMs! : 0;
      this.resume = this.now() + Math.max(result.status === 403 ? 86400000 : 60000, retry);
      return fallback('paused');
    }
    if (result.status !== 200 || !result.tier || !tiers.has(result.tier)) return fallback('unavailable');
    const row = { tier: result.tier, fetchedMs: this.now() };
    this.cache.delete(id);
    this.cache.set(id, row);
    if (this.cache.size > 1000) this.cache.delete(this.cache.keys().next().value!);
    return { ...row, source: 'fresh' };
  }
}
