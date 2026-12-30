import { odds, presets, ratingTrials, trialSize } from '../../src/lab/odds';

// Keep the full 45M-roll comparison off the renderer's main thread.
// Use the same single random stream as the independent "lab rarity" command.
export function forecasts(count = trialSize) {
  return ratingTrials.map(({ quality }) =>
    presets.map(({ key, label, rules }) => {
      const { totals, longest, extra } = odds(rules, count, 0x1a2b3c4d, quality);
      return { key, label, count, totals, longest, extra };
    }),
  );
}
