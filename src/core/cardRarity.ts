export type Rarity = 'N' | 'R' | 'SR' | 'SSR' | 'UR';

// Roll after sampling, so the cosmetic tier never changes game selection.
// Confidence-weighted ratings vary the baseline rare odds by at most 10%.
export function rollRarity(positive?: number, reviews = 0, random = Math.random): Rarity {
  const quality = positive == null ? 0 : Math.max(-1, Math.min(1, (positive - 80) / 20));
  const boost = 1 + 0.1 * quality * Math.min(1, Math.max(0, reviews) / 1000);
  const roll = random() * 100;
  return roll < boost ? 'UR' : roll < 5 * boost ? 'SSR' : roll < 18 * boost ? 'SR' : roll < 50 ? 'R' : 'N';
}

export function localDay(date: Date) {
  // SQLite day keys sort as text. A three- or five-digit year breaks ranges.
  const year = date.getFullYear();
  if (!Number.isFinite(year) || year < 0 || year > 9999) throw Error('日期超出范围');
  return [year, date.getMonth() + 1, date.getDate()]
    .map((value, i) => String(value).padStart(i === 0 ? 4 : 2, '0'))
    .join('-');
}
