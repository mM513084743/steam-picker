import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { makeApp, makeGame, makeSnapshot, ME, OTHER } from './helpers';
import { mergeMetadata } from '../src/shared/ratings';
import { cloudInfo } from '../src/core/cloud';
import { AppDatabase } from '../src/main/db';
import { parseMetadata } from '../src/main/storeApi';

describe('Steam 云存档', () => {
  let db: AppDatabase, id: number;
  const create = (owner:string) => db.importSnapshot(makeSnapshot(owner, [makeApp({appid:17})]), {source:'test'}).profileId;
  const state = () => cloudInfo(db.getGameDetail(id,17)!.game);
  const sync = (ids: number[]) => db.applyStoreItems(id, [{
    appid:17, name:'游戏', visible:1, type:'game', tagids:[],
    metadata:parseMetadata({categories:{feature_categoryids:ids}}),
  }], 99999);
  beforeEach(() => { db = new AppDatabase(':memory:'); id = create(ME); });
  afterEach(() => db.close());

  it('treats absent and unlisted support as unknown until explicitly verified', () => {
    expect(state()).toMatchObject({support:'unknown', source:'暂无商店资料'});
    sync([22,1]);
    expect(state()).toMatchObject({support:'unknown', source:'商店未标注'});
    db.setCloudCheck(id,17,'no');
    expect(state()).toMatchObject({support:'no',source:'本人确认'});
    db.setCloudCheck(id,17,'yes');
    expect(state()).toMatchObject({support:'yes',source:'本人确认'});
    db.setCloudCheck(id,17,'unknown');
    expect(state().support).toBe('unknown');
    expect(db.getLibrary(id).games[0].cloudCheck).toBeUndefined();
  });

  it('prioritizes category 23 over old manual checks and never claims local sync', () => {
    db.setCloudCheck(id,17,'no');
    sync([23]);
    expect(state()).toMatchObject({support:'yes',store:true});
    expect(state().title).toContain('本机同步状态请在 Steam 中查看');
    expect(() => db.setCloudCheck(id,17,'no')).toThrow('商店');
    sync([]);
    expect(state().support).toBe('unknown');
    const malformed = { ...makeGame({appid:17}), metadata:{ features:'云存档' } };
    expect(cloudInfo(malformed as never).support).toBe('unknown');
  });

  it('can refresh a feature without overwriting the rating or reviving older categories', () => {
    const store = {positive:99, updated:10, features:['成就']};
    const live = {metadata:{features:['云存档'], positive:45},updated:11000};
    expect(mergeMetadata(store,live)).toEqual({...store,features:['云存档']});
    expect(mergeMetadata(store,{...live,updated:9000})).toBe(store);
    expect(mergeMetadata(store,{...live,updated:10999})).toBe(store);
  });

  it('does not revive old detail features after a newer inventory update without categories', () => {
    for (const base of [{updated:20}, {positive:90,updated:20}]) {
      const metadata = mergeMetadata(base,{updated:9000,metadata:{features:['云存档']}});
      expect(cloudInfo({metadata})).toMatchObject({support:'unknown',source:'商店未标注'});
    }
  });

  it('invalidates obsolete checks when another profile refreshes global support', () => {
    db.setCloudCheck(id,17,'no');
    const old = id;
    id = create(OTHER);
    sync([23]);
    sync([]);
    db.setActiveProfile(old);
    expect(cloudInfo(db.getLibrary(old).games[0]).support).toBe('unknown');
    db.setCloudCheck(old,17,'no');
    db.deleteProfile(old);
    expect(db.raw().prepare('SELECT * FROM cloud_checks').all()).toHaveLength(0);
  });

  it('refuses invalid requests, stale profiles and other games', () => {
    for (const appid of [0,-5,1.1,'17',18,480,NaN,0x100000000])
      expect(() => db.setCloudCheck(id,appid,'no')).toThrow();
    for (const value of [true,0,'NO',{},null]) expect(() => db.setCloudCheck(id,17,value)).toThrow();
    db.setCloudCheck(id,17,'no');
    const next = create(OTHER);
    expect(() => db.setCloudCheck(id,17,'yes')).toThrow('切换');
    expect(cloudInfo(db.getLibrary(next).games[0]).support).toBe('unknown');
    expect(state().support).toBe('no');
  });
});
