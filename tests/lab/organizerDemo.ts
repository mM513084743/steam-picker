import { GiB, type Receipt } from '../../src/lab/organizer';

// Explicit additional disk needs for one simulated Steam library volume.
// No inference from a game's installed footprint or a similarly named game.
export const needs = new Map(
  [
    [903, 4],
    [906, 7.5],
    [912, 1.25],
    [915, 12],
    [918, 0.5],
    [921, 58],
    [924, 19],
  ].map(([id, gb]) => [id, gb * GiB]),
);
export const receipts: Receipt[] = [
  { id: 1, kind: 'self', appid: 901, currency: 'CNY', minor: 3600 },
  { id: 2, kind: 'self', appid: 903, currency: 'CNY', minor: 2400 },
  { id: 3, kind: 'self', appid: 904, currency: 'CNY', minor: 6800 },
  { id: 4, kind: 'wallet', currency: 'CNY', minor: 20000 },
  { id: 5, kind: 'gift', currency: 'CNY', minor: 5800 },
  { id: 6, kind: 'bundle', currency: 'CNY', minor: 13800 },
  { id: 7, kind: 'refund', against: 2, currency: 'CNY', minor: 2400 },
  { id: 8, kind: 'self', appid: 909, currency: 'CNY', minor: 4200 },
  { id: 9, kind: 'self', appid: 901, currency: 'HKD', minor: 3000 },
  { id: 10, kind: 'refund', against: 9, currency: 'HKD', minor: 500 },
  { id: 11, kind: 'self', appid: 905, currency: 'HKD', minor: 8800 },
];
