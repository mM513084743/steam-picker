import { describe, expect, it } from 'vitest';
import { emptyGroup } from '../src/core/groups';
import { shelfGroups, validSelection, moveFocus, shelfTheme } from '../src/renderer/shelf/bridge';
import { makeGame } from './helpers';
import { columnFiles, fileAtSlot, fileLocation, records, setGroups } from '../vendor/rhine/data';

const games = [makeGame({appid:12, name:'游戏一', note:'私有备注'}),makeGame({appid:36, name:'游戏二'})];
const groups = shelfGroups([
  {...emptyGroup(),id:3,name:'甲'},
  {...emptyGroup(),id:4,name:'乙',mode:'auto'},
  {...emptyGroup(),id:7,name:'丙'},
],new Map([[3,new Set([12,36])],[4,new Set([36,99])]]),games);

describe('收藏架与宿主的接口', () => {
  it('只投影当前档案的最少字段，多组共享游戏，保留空组',()=>{
    expect(groups.map(g=>g.games.map(x=>x.appid))).toEqual([[12,36],[36],[]]);
    expect(groups[0].games[1].coverUrl).toBe('steamcover://poster/36');
    expect(groups[1].type).toBe('auto');
    expect(JSON.stringify(groups)).not.toContain('私有备注');
  });
  it('只接受确实属于该分组的游戏',()=>{
    expect(validSelection(groups,{groupId:4,appid:36})).toBe(true);
    for (const selection of [null, {groupId:4,appid:12},{groupId:3,appid:'36'},{groupId:7,appid:36},{groupId:8,appid:36}])
      expect(validSelection(groups,selection)).toBe(false);
  });
  it('跨组与组内移动循环，空组也可以切出',()=>{
    const a = {groupId:3,appid:12};
    const empty = {groupId:7,appid:0};
    expect(moveFocus(groups,a,'ArrowUp')).toEqual({groupId:3,appid:36});
    expect(moveFocus(groups,a,'ArrowRight')).toEqual({groupId:4,appid:36});
    expect(moveFocus(groups,a,'ArrowLeft')).toEqual(empty);
    expect(moveFocus(groups,empty,'ArrowDown')).toEqual(empty);
    expect(moveFocus(groups,empty,'ArrowRight')).toEqual(a);
  });
  it('六套主题与原型灯光一致',()=>{
    expect(shelfTheme('rhine')).toEqual({style:'default',theme:'day'});
    expect(shelfTheme('endfield')).toEqual({style:'endfield',theme:'day'});
    for(const style of ['apple','balatro','forest','prism'])
      expect(shelfTheme(style)).toEqual({style,theme:'night'});
  });
  it('跨组重复的 AppID 有独立盒子，长列索引可反查且刷新后无旧成员',()=>{
    const large = Array.from({length:1600},(_,i)=>({...groups[0].games[0],appid:i+1}));
    setGroups([{...groups[0], games:large},groups[1]]);
    expect(columnFiles(1)).toEqual([1600]);
    expect(records[35].id).not.toEqual(records[1600].id);
    for (const i of [0,35,1599,1600]) expect(fileAtSlot(fileLocation(i).slot)).toBe(i);
    setGroups([groups[1]]);
    expect(records.map(r=>r.album.appid)).toEqual([36]);
    expect(columnFiles(1)).toEqual([]);
  });
});
