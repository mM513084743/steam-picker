import { expect, it } from 'vitest';
import { explorationOf } from '../src/core/exploration';
import { readExploration } from '../src/main/activityReport';
import { AppDatabase } from '../src/main/db';
import { makeApp, makeGame, makeSnapshot, ME, OTHER } from './helpers';

it('only reads cumulative activity for the active profile, including pre-calendar records', () => {
  const db = new AppDatabase(':memory:');
  const seed = (owner:string) => db.importSnapshot(makeSnapshot(owner, [makeApp({appid: 11})]), {source:'test'}).profileId;
  try {
    const profile = seed(ME);
    const put = db.raw().prepare("INSERT INTO picker_activity VALUES(?,11,?,1,'2000-02-02')");
    for (let i = 0; i < 231; i++) put.run(profile, 'view');
    put.run(profile, 'choose');
    put.run(profile, 'launch');
    const entries = readExploration(db, profile);
    expect(entries).toEqual([{appid:11, views:231, choices:1, launchRequests:1}]);
    expect(() => readExploration(db, String(profile))).toThrow();
    const next = seed(OTHER);
    expect(() => readExploration(db, profile)).toThrow();
    expect(readExploration(db, next)).toEqual([]);
  } finally { db.close(); }
});

it('keeps unknown, never drawn, passed over, launched, and played independent', () => {
  const games = [0,1,0,null,NaN,Infinity,-2,0].map((playtimeMinutes,i) => makeGame({
    appid:i+1, playtimeMinutes, installed:i!==2, playtimeSource:i===7?'unknown':'family',
  }));
  const stats = explorationOf([...games, games[0], makeGame({appid:480}), makeGame({appid:11,storeType:'dlc'})], [
    {appid:1, views:3, choices:0, launchRequests:1},
    {appid:2, views:2, choices:0, launchRequests:0},
    {appid:3, views:2, choices:1, launchRequests:0},
    {appid:4, views:1, choices:0, launchRequests:0},
    {appid:999, views:3, choices:1, launchRequests:1},
  ], true);
  expect(stats.total).toBe(8);
  expect(stats.played.games).toEqual([games[1]]);
  expect(stats.zero.games).toEqual([games[0], games[2]]);
  expect(stats.unknown.games).toHaveLength(5);
  expect(stats.drawn.games).toHaveLength(4);
  expect(stats.launched.games).toEqual([games[0]]);
  expect(stats.chosen.games).toEqual([games[2]]);
  expect(stats.opportunities.map(s => s.games)).toEqual([[games[0]],games.slice(4),[games[1]]]);
  expect(explorationOf(games,[],false).opportunities[0].games).toEqual(stats.zero.games);
});

it('deduplicates each tag and counts only games in scope', () => {
  const tags = Array.from({length:8},(_,n) => ({ tagid:n+1,name:'类型'+n,rank:n,weight:1 }));
  const report = explorationOf([
    makeGame({appid:1,tags:[...tags,tags[7]]}),
    makeGame({appid:2,tags:[tags[7]],playtimeMinutes:21}),
    makeGame({appid:3,tags:[tags[7]],playtimeSource:'unknown'}),
    makeGame({appid:4}),
  ],[],false);
  expect(report.missingTags).toBe(1);
  expect(report.tags).toHaveLength(6);
  expect(report.tags[0]).toMatchObject({key:'tag-8', played:1, zero:1, unknown:1});
  expect(report.tags[0].games).toHaveLength(3);
  expect(explorationOf([],[],true)).toMatchObject({total:0, tags:[]});
});
