/** 标签字典 + 商店简中名 + 用户标签的批量同步（主进程服务层）。 */
import type { FetchLike } from '../core/familyGateway';
import type { TagSyncProgress, TagSyncSummary } from '../shared/types';
import type { AppDatabase, StoreItemUpdate } from './db';
import { fetchStoreItemsBatch, fetchTagList } from './storeApi';

const BATCH_SIZE = 50;
const CONCURRENCY = 3;

function chunk<T>(list: T[], size: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < list.length; i += size) out.push(list.slice(i, i + size));
  return out;
}

export interface StoreSyncDeps {
  db: AppDatabase;
  profileId: number;
  fetchImpl: FetchLike;
  countryCode: string;
  /** true 时重新同步全库；false 补齐缺失数据并刷新过期记录 */
  force: boolean;
  onProgress?: (progress: TagSyncProgress) => void;
  sleep?: (ms: number) => Promise<void>;
  nowSec?: () => number;
}

export async function syncStoreData(deps: StoreSyncDeps): Promise<TagSyncSummary> {
  const { db, profileId, fetchImpl, force, onProgress, sleep } = deps;
  const nowSec = deps.nowSec ?? (() => Math.floor(Date.now() / 1000));
  const startedMs = Date.now();
  const countryCode = /^[A-Za-z]{2}$/.test(deps.countryCode) ? deps.countryCode.toUpperCase() : 'US';
  const totalGames = db.countGames(profileId);
  const pending = db.getPendingTagAppIds(profileId, force);

  const emptySummary = (partial: Partial<TagSyncSummary>): TagSyncSummary => ({
    ok: false,
    totalGames,
    processed: 0,
    succeeded: 0,
    failed: 0,
    failedAppids: [],
    unavailable: 0,
    unavailableAppids: [],
    dictionaryCount: 0,
    dictionaryFallbackCount: 0,
    unknownTagIds: [],
    storeTypes: {},
    partial: false,
    durationMs: Date.now() - startedMs,
    withTags: 0,
    withoutTags: totalGames,
    tagsMissing: 0,
    zhNameAvailable: 0,
    missingZhName: totalGames,
    ...partial,
  });

  onProgress?.({ phase: 'dictionary', done: 0, total: 1, ok: 0, failed: 0, message: '获取简体中文与英文标签字典……' });

  let zhTags: { tagid: number; name: string }[];
  let zhHash: string | null;
  let enTags: { tagid: number; name: string }[] = [];
  let enHash: string | null = null;
  try {
    const zh = await fetchTagList(fetchImpl, 'schinese', { sleep, retries: 3, timeoutMs: 20000 });
    zhTags = zh.tags;
    zhHash = zh.versionHash;
  } catch (error) {
    const message = `标签字典同步失败：${error instanceof Error ? error.message : String(error)}`;
    onProgress?.({ phase: 'done', done: 0, total: pending.length, ok: 0, failed: 0, message });
    const summary = emptySummary({ ok: false, error: message, message });
    db.addSyncLog(profileId, 'tags', Math.floor(startedMs / 1000), nowSec(), false, { error: message });
    return summary;
  }
  try {
    const en = await fetchTagList(fetchImpl, 'english', { sleep, retries: 2, timeoutMs: 20000 });
    enTags = en.tags;
    enHash = en.versionHash;
  } catch {
    // 英文回退名不是关键路径：失败时仍保留中文名，未知标签显示 #id
    enTags = [];
    enHash = null;
  }
  const dict = db.upsertTagDictionary(zhTags, enTags);
  db.setMeta('tagDictionaryZhHash', zhHash ?? '');
  db.setMeta('tagDictionaryEnHash', enHash ?? '');
  db.setMeta('tagDictionaryUpdatedAt', String(nowSec()));
  onProgress?.({
    phase: 'dictionary',
    done: 1,
    total: 1,
    ok: 0,
    failed: 0,
    message: `标签字典就绪：${dict.count} 条（中文 ${zhTags.length}，英文回退 ${enTags.length}）`,
  });

  let processed = 0;
  let succeeded = 0;
  let failed = 0;
  let unavailable = 0;
  const failedAppids: number[] = [];
  const unavailableAppids: number[] = [];
  const unknownTagIds = new Set<number>();
  const storeTypes: Record<string, number> = {};
  let firstError = '';
  let fatal = false;
  const totalPending = pending.length;

  if (totalPending > 0) {
    const batches = chunk(pending, BATCH_SIZE);
    let cursor = 0;
    const emitProgress = () => {
      onProgress?.({
        phase: 'items',
        done: processed,
        total: totalPending,
        ok: succeeded,
        failed,
        message: `同步商店标签与中文名：${processed}/${totalPending}`,
      });
    };
    emitProgress();

    const runBatch = async (batch: number[]): Promise<void> => {
      if (fatal) {
        failed += batch.length;
        processed += batch.length;
        failedAppids.push(...batch);
        emitProgress();
        return;
      }
      try {
        const { items, unavailableAppids: batchUnavailable } = await fetchStoreItemsBatch(fetchImpl, batch, {
          countryCode,
          language: 'schinese',
          tagCount: 20,
          timeoutMs: 20000,
          retries: 2,
          sleep,
        });
        const batchSet = new Set(batch);
        const unavailableSet = new Set<number>();
        for (const id of batchUnavailable) {
          if (batchSet.has(id)) unavailableSet.add(id);
        }
        const returned = new Set<number>();
        const updates: StoreItemUpdate[] = [];
        for (const item of items) {
          if (!batchSet.has(item.appid) || returned.has(item.appid)) continue;
          returned.add(item.appid);
          updates.push({
            appid: item.appid,
            name: item.name,
            tagids: item.tagids,
            metadata: item.metadata,
            type: item.type,
            visible: item.visible,
          });
          const typeKey = item.type ?? 'unknown';
          storeTypes[typeKey] = (storeTypes[typeKey] ?? 0) + 1;
        }
        if (updates.length > 0) {
          const applied = db.applyStoreItems(profileId, updates, nowSec());
          for (const id of applied.unknownTagIds) unknownTagIds.add(id);
        }
        for (const appid of batch) {
          if (returned.has(appid)) succeeded++;
          else if (unavailableSet.has(appid)) {
            // 商店明确返回不可用（success≠1）：测试服/地区限制/已下架，不算网络失败
            unavailable++;
            unavailableAppids.push(appid);
          } else {
            failed++;
            failedAppids.push(appid);
          }
        }
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        if (!firstError) firstError = message;
        failed += batch.length;
        processed += batch.length;
        failedAppids.push(...batch);
        // 全部批次都在网络层失败时不再空转剩余批次
        if (/网络失败|请求超时/.test(message) && succeeded === 0) {
          fatal = true;
        }
        emitProgress();
        return;
      }
      processed += batch.length;
      emitProgress();
    };

    const worker = async (): Promise<void> => {
      for (;;) {
        const idx = cursor++;
        if (idx >= batches.length) return;
        await runBatch(batches[idx]);
      }
    };
    await Promise.all(Array.from({ length: Math.min(CONCURRENCY, batches.length) }, () => worker()));
  }

  const stats = db.getLibrary(profileId).stats;
  const allFailed = totalPending > 0 && succeeded === 0 && failed > 0;
  const partial = failed > 0 && succeeded > 0;
  const ok = !allFailed;
  let message: string | undefined;
  let error: string | undefined;
  if (allFailed) {
    error = `标签同步失败：${firstError || '所有批次均失败'}`;
    message = error;
  } else if (totalPending === 0) {
    message = '所有游戏都已同步过标签与中文名（可用「全部重新同步」重新拉取）。';
  } else {
    const parts: string[] = [];
    if (succeeded > 0) parts.push(`已同步 ${succeeded} 款游戏的标签与中文名`);
    if (unavailable > 0) parts.push(`${unavailable} 款在当前商店地区不可用（测试版、地区限制或已下架）`);
    if (failed > 0) parts.push(`${failed} 款网络失败，下次同步会自动重试`);
    message = parts.length > 0 ? `${parts.join('；')}。` : '同步完成。';
  }

  const finishedSec = nowSec();
  const summary: TagSyncSummary = {
    ok,
    error,
    totalGames,
    processed,
    succeeded,
    failed,
    failedAppids,
    unavailable,
    unavailableAppids,
    dictionaryCount: dict.count,
    dictionaryFallbackCount: dict.fallbackCount,
    unknownTagIds: [...unknownTagIds],
    storeTypes,
    partial,
    durationMs: Date.now() - startedMs,
    message,
    withTags: stats.gamesWithTags,
    withoutTags: stats.gamesWithoutTags,
    tagsMissing: stats.tagsMissing,
    zhNameAvailable: stats.zhNameSteam,
    missingZhName: stats.total - stats.zhNameSteam,
  };
  db.addSyncLog(profileId, 'tags', Math.floor(startedMs / 1000), finishedSec, ok, {
    totalGames,
    processed,
    succeeded,
    failed,
    unavailable,
    dictionaryCount: dict.count,
    unknownTagIdCount: unknownTagIds.size,
    partial,
    durationMs: summary.durationMs,
    error,
  });
  onProgress?.({
    phase: 'done',
    done: processed,
    total: totalPending,
    ok: succeeded,
    failed,
    message,
  });
  return summary;
}
