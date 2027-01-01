import type { Insight, StoreMetadata } from './types';

// Keep the entire rating snapshot together. Inventory timestamps use seconds.
export function mergeMetadata(base?: StoreMetadata, insight?: Insight): StoreMetadata | undefined {
  const extra = insight?.metadata;
  if (!extra || !insight.updated || (base?.insightUpdatedMs ?? 0) >= insight.updated) return base;
  // Features are independent of ratings. A newer affirmative flag must not be
  // dropped just because the inventory already had a score.
  if (Array.isArray(extra.features) && base && (base.updated == null || Math.floor(insight.updated / 1000) > base.updated)) {
    base = { ...base, features: extra.features };
  }
  const inventoryRated = base?.positive != null && !base.insightUpdatedMs;
  if (base && inventoryRated) return base.description || !extra.description
    ? base : { ...base, description: extra.description };
  const merged = { ...extra, ...base, features: base ? base.features : extra.features,
    description: base?.description || extra.description };
  if (base?.positive != null && extra.positive == null) return base;
  return {
    ...merged,
    positive: extra.positive, reviews: extra.reviews, label: extra.label,
    zhPositive: extra.zhPositive, zhCount: extra.zhCount,
    updated: Math.floor(insight.updated / 1000),
    insightUpdatedMs: insight.updated,
  };
}
