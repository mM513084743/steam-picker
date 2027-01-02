import type Database from 'better-sqlite3';
import type { FetchLike } from '../core/familyGateway';
import type { Insight, InsightKind } from '../shared/types';
import { fetchStoreItemsBatch, STORE_BROWSER_USER_AGENT } from './storeApi';

export function recentSummary(html: string): Insight {
  const match = html.match(/(\d{1,3})% of the ([\d,]+) user reviews in the last 30 days are positive/i);
  if (!match || Number(match[1]) > 100) throw Error('暂无近期评价');
  const count = Number(match[2].replaceAll(',', ''));
  if (!Number.isSafeInteger(count) || count <= 0) throw Error('评价数量无效');
  return { recent: Number(match[1]), count };
}
export function parseDetails(json: unknown, id: number): Insight {
  const row = (json as Record<number, any>)?.[id];
  const d = row?.data;
  if (row?.success !== true || d?.steam_appid !== id) throw Error('商店数据不可用');
  const score = d.metacritic?.score;
  const screenshots: string[] = [];
  if (Array.isArray(d.screenshots))
    for (const s of d.screenshots) {
      const url = s?.path_thumbnail;
      if (
        typeof url === 'string' &&
        /^https:\/\/(?:[a-z0-9-]+\.)*(?:steamstatic\.com|akamaihd\.net)\//i.test(url) &&
        url.includes('/apps/' + id + '/')
      )
        screenshots.push(url);
      if (screenshots.length === 6) break;
    }
  return {
    mc: Number.isInteger(score) && score > 0 && score <= 100 ? score : undefined,
    description: typeof d.short_description === 'string' ? d.short_description.slice(0, 1200) : undefined,
    released: typeof d.release_date?.date === 'string' ? d.release_date.date : undefined,
    chinese:
      typeof d.supported_languages === 'string'
        ? /简体中文|Simplified Chinese/i.test(d.supported_languages)
        : undefined,
    screenshots,
  };
}
export async function requestInsight(request: FetchLike, id: number, kind: InsightKind): Promise<Insight> {
  if (kind === 'total') {
    const data = await fetchStoreItemsBatch(request, [id], { timeoutMs: 8000, retries: 0 });
    const metadata = data.items.find((x) => x.appid === id)?.metadata;
    if (!metadata) throw Error('无商店信息');
    return { metadata };
  }
  const path =
    kind === 'recent'
      ? 'app/' + id + '/?l=english&cc=us'
      : 'api/appdetails?appids=' + id + '&l=schinese&cc=us';
  const response = await request('https://store.steampowered.com/' + path, {
    headers: { 'User-Agent': STORE_BROWSER_USER_AGENT },
    signal: AbortSignal.timeout(8000),
    redirect: 'error',
  });
  if (!response.ok) throw Error('商店暂不可用');
  return kind === 'recent' ? recentSummary(await response.text()) : parseDetails(await response.json(), id);
}
export function createInsights(db: Database.Database, load: (id: number, kind: InsightKind) => Promise<Insight>,
  onStored?: (id: number, data: Insight, updated: number) => void) {
  db.exec(
    'CREATE TABLE IF NOT EXISTS game_insights(appid INTEGER,kind TEXT,payload TEXT,updated INTEGER,PRIMARY KEY(appid,kind))',
  );
  const pending = new Map<string, Promise<Insight>>();
  const retry = new Map<string, number>();
  const queue: Array<() => void> = [];
  let active = 0;
  return async (profile: number, id: number, kind: unknown, refresh: boolean): Promise<Insight> => {
    if (
      !Number.isSafeInteger(id) ||
      id <= 0 ||
      !(kind === 'mc' || kind === 'recent' || kind === 'total') ||
      !db.prepare('SELECT 1 FROM games WHERE profile_id=? AND appid=?').get(profile, id)
    )
      throw Error('无效的游戏或数据类型');
    const row = db
      .prepare('SELECT payload,updated FROM game_insights WHERE appid=? AND kind=?')
      .get(id, kind) as { payload: string; updated: number } | undefined;
    let cached: Insight = {};
    if (row)
      try {
        cached = { ...JSON.parse(row.payload), updated: row.updated };
      } catch {}
    const key = kind + id,
      now = Date.now();
    if (cached.updated && now - cached.updated < 86400000 * { recent: 1, mc: 30, total: 7 }[kind])
      return cached;
    if (!refresh || (retry.get(key) ?? 0) > now) return { ...cached, stale: true };
    const current = pending.get(key);
    if (current) return current;
    const task = (async () => {
      if (active >= 3) await new Promise<void>((resolve) => queue.push(resolve));
      else active++;
      try {
        const data = await load(id, kind);
        db.transaction(() => {
          db.prepare('INSERT OR REPLACE INTO game_insights VALUES(?,?,?,?)').run(id, kind, JSON.stringify(data), now);
          if (kind === 'total') onStored?.(id,data,now);
        })();
        retry.delete(key);
        return { ...data, updated: now };
      } catch {
        retry.set(key, Date.now() + 300000);
        return { ...cached, stale: true };
      } finally {
        const next = queue.shift();
        if (next) next();
        else active--;
      }
    })();
    pending.set(key, task);
    try {
      return await task;
    } finally {
      pending.delete(key);
    }
  };
}
