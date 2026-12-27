import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { day, defaults, rankPool, type PickState } from '../src/core/batch';
import { emptyGroup, groupFilter } from '../src/core/groups';
import { drawSummary, libraryPreferences, overviewOf } from '../src/core/libraryOverview';
import { AppDatabase } from '../src/main/db';
import { scanInstalledGames, scanSteamLibraries } from '../src/main/installScanner';
import { groupCommand } from '../src/main/groups';
import { pickerCommand } from '../src/main/pickerStore';
import { makeApp, makeGame, makeSnapshot, ME, OTHER } from './helpers';

const now = day * 20000;
const state = (): PickState => ({prefs: defaults(), personal:{}, recent:{}, history:[]});
describe('库存洞察', () => {
  it('keeps buckets disjoint, separates unknown from zero and deduplicates by appid', () => {
    const games = [null, 0, 1, 119, 120, 599, 600].map((playtimeMinutes,i) =>
      makeGame({appid:i+1, playtimeMinutes, completed:i===3}));
    const result = overviewOf([...games,games[0]],new Set([2]),now);
    expect(result.panels[0].items.map(x=>x.count)).toEqual([1,1,2,2,1]);
    expect(result.panels[0].summary).toContain('83.3%');
    expect(result.panels[3].summary).toContain('14.3%');
    expect(result.matches.get('zero')).toEqual(new Set([2]));
    expect(result.matches.get('ungrouped')).toEqual(new Set([2]));
    expect(result.metrics[3].value).toBe('—');
    expect(overviewOf([],undefined,now).panels[0].summary).toContain('—');
    expect(overviewOf([makeGame({appid:10, playtimeSource:'unknown'})],undefined,now).treasures).toEqual([]);
  });

  it('ranks credible installed games first, allows dormant trials and excludes invalid recommendations', () => {
    const games = [
      makeGame({appid:1}), makeGame({appid:2,blacklisted:true}), makeGame({appid:3,completed:true}),
      makeGame({appid:4,installed:true,metadata:{positive:95,reviews:520}}),
      makeGame({appid:5,playtimeMinutes:119,lastPlayed:now - 90*day}),
      makeGame({appid:6,playtimeMinutes:10,lastPlayed:null}),
      makeGame({appid:7,metadata:{positive:35,reviews:1200}}),
    ];
    const t = overviewOf(games,undefined,now).treasures;
    expect(t.map(x=>x.game.appid)).toEqual([4,5,1]);
    expect(t[0].reason).toContain('520');
    expect(t[1].reason).toContain('90 天');
    expect(t[2].reason).toContain('资料不足');
  });

  it('uses identical preview and draw pools without inheriting stale picker filters', () => {
    const games = Array.from({length:1200},(_,i)=>makeGame({appid:i+1,completed:i===3,blacklisted:i===4}));
    const s = state();
    const prefs = s.prefs!;
    prefs.cooling = 'exclude';
    prefs.filters = {...prefs.filters,install:'installed'};
    prefs.scene='ready';
    prefs.scope={include:[12],exclude:[],all:false};
    prefs.minScore=99;
    s.personal[1]={mult:1,until:now+day};
    s.recent[2]={choose:now-1};
    prefs.votes={any:{3:-1}};
    const summary=drawSummary(games,s,now);
    expect(summary.drawable).toBe(1195);
    expect(summary.reason).toContain('冷却 1');
    expect(drawSummary(games.slice(0,5),s,now).drawable).toBe(0);
    expect(drawSummary(games,null,now).drawable).toBeNull();
    const items=rankPool(games,libraryPreferences(prefs),s.personal,s.recent,now).items;
    expect(items.length).toBe(summary.drawable);
    expect(prefs.filters.install).toBe('installed');
    expect(prefs.scene).toBe('ready');
  });

  it('propagates reliable install bytes and prefers a complete manifest with usable size', () => {
    const root=fs.mkdtempSync(path.join(os.tmpdir(),'picker-libs-'));
    const other=path.join(root,'second');
    const db=new AppDatabase(':memory:');
    try {
      for (const p of [root,other]) fs.mkdirSync(path.join(p,'steamapps'),{recursive:true});
      fs.writeFileSync(path.join(root,'steamapps/libraryfolders.vdf'),
        '"libraryfolders" { "1" { "path" "'+other.replaceAll('\\','/')+'" } }');
      const manifest=(p:string,id:number,size:string,flags=4)=>fs.writeFileSync(
        path.join(p,'steamapps/appmanifest_'+id+'.acf'),
        '"AppState" { "appid" "'+id+'" "StateFlags" "'+flags+'" "SizeOnDisk" "'+size+'" }');
      manifest(root,101,'');
      manifest(other,101,'1073741824');
      manifest(root,102,'-30');
      manifest(root,103,'124',2);
      const {entries}=scanSteamLibraries(root);
      expect(entries.length).toBe(3);
      const profile=db.importSnapshot(makeSnapshot(ME,[101,102,103].map(appid=>makeApp({appid}))),{source:'import'}).profileId;
      db.replaceInstallState(entries,now);
      const result=overviewOf(db.getLibrary(profile).games,undefined,now);
      expect(result.metrics[3]).toMatchObject({value:'1 GiB',count:1});
      expect(result.metrics[3].hint).toContain('1/2');
      expect(result.matches.get('missingDisk')).toEqual(new Set([102]));
      expect(result.panels[2].items[0].key).toBe('game:101');
    } finally {db.close(); fs.rmSync(root,{recursive:true,force:true});}
  });

  it('round-trips only supported dynamic conditions and applies all of them', () => {
    const db=new AppDatabase(':memory:');
    try {
      const id=db.importSnapshot(makeSnapshot(ME,[makeApp({appid:10})]),{source:'import'}).profileId;
      const [saved]=groupCommand(db,id,{op:'save',group:{...emptyGroup(),mode:'auto',name:'今晚',
        libraryRules:['zero','owned','installed','high']}});
      const matches=groupFilter(saved);
      const game=makeGame({appid:10,installed:true,metadata:{positive:90}});
      expect(matches(game)).toBe(true);
      expect(matches({...game,installed:false})).toBe(false);
      expect(matches({...game,playtimeSource:'unknown'})).toBe(false);
      expect(matches({...game,metadata:undefined})).toBe(false);
      expect(()=>groupCommand(db,id,{op:'save',group:{...saved,libraryRules:['toString' as never]}})).toThrow('库存条件');
      expect(pickerCommand(db,id,{op:'preview'})?.history).toEqual([]);
    } finally {db.close();}
  });

  it('keeps a bounded daily observation per profile and removes it with the profile', () => {
    const db=new AppDatabase(':memory:');
    try {
      const create=(steamid:string)=>db.importSnapshot(makeSnapshot(steamid,[makeApp({appid:10})]),{source:'import'}).profileId;
      const a=create(ME), b=create(OTHER);
      const lib=db.getLibrary(a);
      db.recordLibraryDay(lib,new Date(2024,0,1));
      db.recordLibraryDay(lib,new Date(2026,0,1,1));
      lib.games[0].completed=true;
      db.recordLibraryDay(lib,new Date(2026,0,1,23));
      db.recordLibraryDay(db.getLibrary(b),new Date(2026,0,1));
      const rows=()=>db.raw().prepare('SELECT * FROM library_daily ORDER BY profile_id').all() as {snapshot:string;profile_id:number}[];
      expect(rows()).toHaveLength(2);
      expect(JSON.parse(rows()[0].snapshot)[0][3]).toBe(1);
      db.deleteProfile(a);
      expect(rows().map(x=>x.profile_id)).toEqual([b]);
      expect(()=>pickerCommand(db,a,{op:'preview'})).toThrow('账号已切换');
    } finally {db.close();}
  });
});

it('reads inventory-only and mixed groups as legacy manual snapshots without losing live rules', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(),'picker-compat-'));
  const file = path.join(dir,'test.db');
  let db = new AppDatabase(file);
  try {
    const profile = db.importSnapshot(makeSnapshot(ME,[makeApp({appid:15})]),{source:'import'}).profileId;
    const group = {...emptyGroup(),name:'拥有',mode:'auto' as const,libraryRules:['owned' as const]};
    const [saved] = groupCommand(db,profile,{op:'save',group});
    const raw = () => JSON.parse((db.raw().prepare('SELECT config FROM library_groups WHERE id=?').get(saved.id) as {config:string}).config);
    expect(raw()).toMatchObject({mode:'manual',members:[15]});
    groupCommand(db,profile,{op:'save',group:{...saved,tags:[123]}});
    expect(raw()).toMatchObject({mode:'manual',members:[]});
    expect(groupCommand(db,profile,{op:'list'})[0].tags).toEqual([123]);
    // Simulate an existing v0.5.10 development database, then reopen twice.
    db.raw().prepare('UPDATE library_groups SET config=? WHERE id=?').run(JSON.stringify(saved),saved.id);
    for (let i=0;i<2;i++) {
      db.close();
      db = new AppDatabase(file);
      expect(groupCommand(db,profile,{op:'list'})).toEqual([saved]);
      expect(raw()).toMatchObject({mode:'manual',members:[15]});
    }
    db.importSnapshot(makeSnapshot(ME,[makeApp({appid:15}),makeApp({appid:16})]),{source:'import'});
    const restored = groupCommand(db,profile,{op:'list'})[0];
    expect(db.getLibrary(profile).games.filter(groupFilter(restored))).toHaveLength(2);
    expect(raw().members).toEqual([15]);
    expect(pickerCommand(db,profile,{op:'load'})?.groups).toEqual([saved]);
  } finally {
    db.close();
    fs.rmSync(dir,{recursive:true,force:true});
  }
});

it('skips unknown inventory rules without rewriting them or blocking other groups', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(),'picker-unknown-'));
  const file = path.join(dir,'test.db');
  let db = new AppDatabase(file);
  try {
    const profile = db.importSnapshot(makeSnapshot(ME,[makeApp({appid:15})]),{source:'import'}).profileId;
    const base = {...emptyGroup(),mode:'auto',libraryRules:['owned']};
    const unknown = JSON.stringify({...base,libraryRules:['future-rule']});
    const insert = db.raw().prepare('INSERT INTO library_groups(profile_id,name,config) VALUES(?,?,?)');
    insert.run(profile,'未知',unknown);
    insert.run(profile,'正常',JSON.stringify(base));
    db.close();
    db = new AppDatabase(file);
    expect(pickerCommand(db,profile,{op:'load'})?.groups).toMatchObject([{name:'正常',mode:'auto'}]);
    expect(db.raw().prepare('SELECT config FROM library_groups WHERE name=?').get('未知')).toEqual({config:unknown});
  } finally {
    db.close();
    fs.rmSync(dir,{recursive:true,force:true});
  }
});

it('clears failed-scan legacy rows before migrating installed-group snapshots', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(),'picker-stale-'));
  const file = path.join(dir,'test.db');
  let db = new AppDatabase(file);
  try {
    const profile = db.importSnapshot(makeSnapshot(ME,[makeApp({appid:15})]),{source:'import'}).profileId;
    fs.mkdirSync(path.join(dir,'steamapps'));
    fs.writeFileSync(path.join(dir,'steamapps/appmanifest_15.acf'),'"AppState" { "appid" "15" "StateFlags" "4" }');
    const good = scanInstalledGames({steamRootOverride:dir});
    db.storeInstallScan(good);
    expect(db.getLibrary(profile).games[0].installed).toBe(true);
    db.saveInstallSummary(scanInstalledGames({steamRootOverride:path.join(dir,'missing')}).summary);
    db.raw().prepare('INSERT INTO library_groups(profile_id,name,config) VALUES(?,?,?)')
      .run(profile,'已安装',JSON.stringify({...emptyGroup(),mode:'auto',libraryRules:['installed']}));
    db.close();
    db = new AppDatabase(file);
    expect(db.getLibrary(profile).games[0].installed).toBe(false);
    const row = db.raw().prepare('SELECT config FROM library_groups').get() as {config:string};
    expect(JSON.parse(row.config)).toMatchObject({mode:'manual',members:[]});
    db.storeInstallScan(good);
    expect(db.getLibrary(profile).games[0].installed).toBe(true);
  } finally {
    db.close();
    fs.rmSync(dir,{recursive:true,force:true});
  }
});

it('drops stale drive information on scan failure and recovers on a successful rescan', () => {
  const old = makeGame({appid:2, installed:true, sizeOnDisk:123, libraryPath:'D:/games',lastPlayed:now-100*day});
  const current = overviewOf([old],undefined,now);
  expect(current.matches.get('drive:D:')).toEqual(new Set([2]));
  expect(current.matches.get('idle')).toEqual(new Set([2]));
  const failed = overviewOf([old],undefined,now,false);
  expect(failed.metrics.slice(2).map(m=>m.value)).toEqual(['—','—']);
  expect(failed.matches.has('drive:D:')).toBe(false);
  expect(failed.matches.has('idle')).toBe(false);
  expect(failed.panels[2].items).toEqual([]);
  expect(failed.panels[2].summary).toContain('不可用');
});

it('previews first-time legacy preferences without claiming another profile’s settings', async () => {
  const {initialPreferences} = await import('../src/renderer/pages/pickerLegacy');
  const storage = new Map([['steam-picker.options.v1',JSON.stringify({fullyRandom:true,cooldown:false})]]);
  const {vi} = await import('vitest');
  vi.stubGlobal('localStorage',{getItem:(k:string)=>storage.get(k),setItem:(k:string,v:string)=>storage.set(k,v)});
  try {
    const preview = initialPreferences(1);
    expect(storage.has('steam-picker.legacyOwner')).toBe(false);
    expect(preview).toMatchObject({equal:true,cooling:'off'});
    expect(initialPreferences(1,true)).toEqual(preview);
    expect(initialPreferences(2)).toEqual(defaults());
    const s = {...state(),prefs:{...preview,votes:{any:{1:-1}}}};
    const games = [makeGame({appid:1})];
    expect(drawSummary(games,s,now).drawable).toBe(1);
    expect(rankPool(games,libraryPreferences(initialPreferences(1)),s.personal,s.recent,now).items.length).toBe(1);
  } finally { vi.unstubAllGlobals(); }
});
