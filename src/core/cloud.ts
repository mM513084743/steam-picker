import type { GameView, StoreMetadata } from '../shared/types';

export type CloudSupport = 'yes' | 'no' | 'unknown';
type Game = Pick<GameView, 'metadata' | 'cloudCheck'>;
export function storeCloud(metadata?: StoreMetadata) {
  return Array.isArray(metadata?.features) && metadata.features.includes('云存档');
}

// The store only provides affirmative evidence. An omitted category cannot
// prove a negative. A manual check is valid for this profile and title only.
export function cloudInfo(game: Game) {
  const store = storeCloud(game.metadata);
  const manual = game.cloudCheck?.value;
  const support: CloudSupport = store ? 'yes' : manual === 'yes' || manual === 'no' ? manual : 'unknown';
  const label = support === 'yes' ? '支持 Steam 云存档' :
    support === 'no' ? '已确认无 Steam 云存档' : 'Steam 云存档支持情况未知';
  const source = store ? 'Steam 商店标注' : support !== 'unknown' ? '本人确认' :
    Array.isArray(game.metadata?.features) ? '商店未标注' : '暂无商店资料';
  return { support, label, source, store, title: label + ' · ' + source + '。本机同步状态请在 Steam 中查看。' };
}
