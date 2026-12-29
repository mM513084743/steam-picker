import { makeGame } from '../helpers';
import type { Companion, Seats, SharedGame } from '../../src/lab/party';
import type { Session, Vote } from '../../src/lab/discovery';
import { regions, type Region, type Feed } from '../../src/lab/value';
import { communityIndex, supportRow, type Support } from '../../src/lab/compatibility';

export const day = '2026-12-30';
export const noon = Date.parse(day + 'T12:00:00+08:00');
const names = [
  '纸上花园',
  '远行笔记',
  '余烬档案',
  '月光邮局',
  '夜班电台',
  '城堡迷雾',
  '边界以南',
  '流星港口',
  '雨后的空岛',
  '深海信标',
  '群山回声',
  '星野修理铺',
  '风车谷',
  '猫咪列车',
  '落日车队',
  '明日之环',
  '云端商店',
  '霜灯之下',
  '远洋事务所',
  '彩色剧场',
  '繁星码头',
  '日落之后',
  '小小行星',
  '万里同风',
];
const tags = ['建造', '探索', '策略', '解谜', '叙事', '冒险', '合作', '动作'];
export function catalog(n = names.length) {
  return Array.from({ length: n }, (_, i) => {
    const appid = i === 0 ? 901 : 902 + i;
    const name = names[i] ?? '试验游戏 ' + appid;
    const minutes = i % 8 === 7 ? null : i % 4 < 2 ? 0 : 35 + ((i * 61) % 1234);
    const shared = i % 11 === 6;
    const installed = i % 3 !== 1;
    return makeGame({
      appid,
      name,
      nameOriginal: name,
      nameFamily: name,
      ownedByMe: !shared,
      familyOnly: shared,
      fullyInstalled: installed,
      installed,
      sizeOnDisk: installed && i % 7 !== 5 ? (300 + i * 191) * 1048576 : null,
      lastPlayed: minutes
        ? Math.floor(noon / 1000) - (i === 2 ? 2 : 1 + ((i * 31) % 315)) * 86400 - 7200
        : null,
      playtimeMinutes: minutes,
      playtimeSource: minutes === null ? 'unknown' : 'family',
      metadata: { positive: 78 + (i % 22), reviews: 125 + i * 63 },
      blacklisted: i % 24 === 22,
      completed: i % 24 === 23,
      tags: [i % 8, (i * 3 + 1) % 8].map((tag, idx) => ({
        tagid: 1 + tag,
        rank: 1 + idx,
        name: tags[tag],
        weight: 50 - idx,
      })),
    });
  });
}
export const votes: Vote[] = [
  { appid: 901, vote: 1 },
  { appid: 908, vote: 1 },
  { appid: 907, vote: -1 },
];
export function sessions(games = catalog()) {
  return new Map<number, Session>(
    games.map((g, i) => [
      g.appid,
      {
        minutes: [15, 30, 60, undefined, 90][i % 5],
        stage: g.completed ? 'finished' : !g.playtimeMinutes ? undefined : i % 3 === 1 ? 'paused' : 'playing',
      },
    ]),
  );
}
export function squad(): Companion[] {
  const member = (label: string, items: [number, number, number, boolean?][]): Companion => ({
    label,
    status: 'visible',
    list: {
      format: 'pickdeck-party-1',
      date: day,
      games: items.map(([appid, minutes, recent, installed]): SharedGame => ({
        appid,
        minutes,
        recent,
        installed,
      })),
    },
  });
  return [
    member('阿橘', [
      [901, 300, 100, true],
      [903, 0, 0],
      [904, 1250, 10, true],
      [906, 330, 60, true],
      [908, 30, 30],
      [910, 0, 0, true],
      [912, 520, 0],
      [915, 5, 5],
    ]),
    member('南风', [
      [901, 200, 80, true],
      [903, 0, 0],
      [905, 110, 10],
      [906, 550, 12],
      [908, 325, 10],
      [910, 0, 0, true],
      [912, 90, 0],
      [915, 0, 0],
    ]),
    member('拾光', [
      [901, 30, 30, true],
      [903, 15, 15],
      [904, 0, 0],
      [905, 73, 32],
      [907, 250, 50],
      [910, 0, 0, true],
      [911, 2200, 180],
    ]),
    { label: '星尘', status: 'private' },
  ];
}
export const seats = new Map<number, Seats>([
  [901, { coop: 4, remote: 4 }],
  [903, { coop: null }],
  [904, { coop: 4, local: 4 }],
  [905, { pvp: 8 }],
  [906, { coop: 3 }],
  [907, { remote: 4 }],
  [908, { coop: 4 }],
  [910, { coop: 6, pvp: 6 }],
  [911, { pvp: 8 }],
  [912, { coop: 2 }],
  [915, { local: 4 }],
]);

export function sampleFeed(country: Region, games = catalog()): Feed {
  const currency = regions[country];
  const feed: Feed = { country, collectedMs: noon - 3600000, lookup: {}, prices: [] };
  const quote = (amountInt: number) => ({ amount: amountInt / 100, amountInt, currency });
  games.forEach((g, i) => {
    if (!g.ownedByMe || i % 9 === 3) return;
    const id = '10000000-0000-4000-8000-' + String(g.appid).padStart(12, '0');
    feed.lookup['app/' + g.appid] = id;
    const price = i % 13 === 5 ? 0 : [0, 1, 2, 3].includes(i % 7) ? 1200 + i * 145 : 7800 + i * 90;
    const local = Math.round(price * { CN: 1, HK: 1.1, DE: 0.23, US: 0.2 }[country]);
    feed.prices.push({
      id,
      historyLow: { all: i % 12 === 0 ? null : quote(Math.floor(local * 0.6)) },
      deals:
        i % 10 === 7
          ? []
          : [
              { price: quote(local), expiry: null },
              { price: quote(local + 900), expiry: null },
            ],
    });
  });
  return feed;
}
export function platform(games = catalog()) {
  const entries = games.flatMap((g, i) =>
    Array.from({ length: (i * 29) % 39 }, (_, k) => ({ appId: g.appid, variant: k % 4 ? 'official' : 'ge' })),
  );
  const counts = communityIndex(entries).byId;
  return games.map(({ appid, name }, i) => {
    const row: Support = {
      manifest:
        i < 7
          ? (['unknown', 'yes', 'no', 'unknown', 'unknown', 'unknown', 'yes'] as const)[i]
          : i % 6 === 2
            ? 'unknown'
            : i % 3
              ? 'no'
              : 'yes',
      store: i < 7 ? (i === 3 || i === 6 ? 'no' : 'unknown') : i % 4 === 0 ? 'yes' : 'unknown',
      local: i === 1 ? 'off' : i % 3 === 0 && i > 6 ? 'on' : 'unknown',
      linux: i % 4 === 0 ? 'yes' : i % 4 === 1 ? 'unknown' : 'no',
      deck: (['playable', 'unsupported', 'unknown', 'verified'] as const)[i % 4],
    };
    return { appid, name, ...supportRow(row, counts.get(appid)) };
  });
}
