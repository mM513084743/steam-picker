import { it, expect } from 'vitest';
import { AppDatabase } from '../src/main/db';
import { parseMetadata } from '../src/main/storeApi';
import { searchRank } from '../src/core/librarySearch';
import { ME, makeApp, makeSnapshot } from './helpers';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

it('ranks exact titles, abbreviations and tags without losing broad matches', () => {
  const g = {
    appid: 1,
    name: '黑暗之魂',
    nameOriginal: 'Dark Souls',
    nameFamily: null,
    nameSchinese: null,
    note: '',
    customTags: '黑魂',
    tags: [],
  };
  expect(searchRank(g, '黑暗之魂')).toBe(5);
  expect(searchRank(g, '黑魂')).toBe(2);
  expect(searchRank({ ...g, name: '别的', nameOriginal: '' }, '黑魂')).toBe(1);
  expect(searchRank({ ...g, name: '别的' }, '黑魂')).toBe(2);
  expect(searchRank({ ...g, name: '黑魂：外传', nameFamily: '黑魂' }, '黑魂')).toBe(5);
  expect(searchRank({ ...g, nameSchinese: '黑魂重制版' }, '黑魂')).toBe(4);
  expect(searchRank({ ...g, name: '魂系黑魂' }, '黑魂')).toBe(3);
  expect(searchRank({ ...g, note: 'Co-Op' }, 'co-op')).toBe(1);
});
it('does not invent scores when data is missing', () => {
  expect(parseMetadata({ reviews: { summary_filtered: { percent_positive: 99, review_count: 0 } } })).toEqual(
    {},
  );
});
it('upgrades old libraries, caches store data and excludes Spacewar', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'picker-meta-'));
  const file = path.join(dir, 'test.db');
  let db = new AppDatabase(file);
  try {
    const id = db.importSnapshot(
      makeSnapshot(ME, [
        makeApp({ appid: 480, name: 'Spacewar' }),
        makeApp({ appid: 220, name: 'Half-Life' }),
      ]),
      { source: 'import' },
    ).profileId;
    db.raw().exec('DROP TABLE store_metadata');
    db.close();
    db = new AppDatabase(file);
    expect(db.getPendingTagAppIds(id, false)).toEqual([220]);
    const metadata = parseMetadata({
      reviews: { summary_filtered: { percent_positive: 98, review_count: 100 } },
      categories: { feature_categoryids: [30, 23], controller_categoryids: [28] },
    });
    db.applyStoreItems(
      id,
      [{ appid: 220, name: '半衰期', tagids: [], type: 'game', visible: 1, metadata }],
      Math.floor(Date.now() / 1000),
    );
    db.close();
    db = new AppDatabase(file);
    expect(db.getPendingTagAppIds(id, false)).toEqual([]);
    expect(db.getLibrary(id).games).toMatchObject([
      {
        appid: 220,
        name: '半衰期',
        metadata: { positive: 98, reviews: 100, features: ['创意工坊', '完全支持手柄', '云存档'] },
      },
    ]);
    expect(db.imageIds()).toEqual([220]);
  } finally {
    db.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
