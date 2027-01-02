import { describe, expect, it } from 'vitest';
import { modSnapshot } from '../src/main/assistant/modInfo';
import { parseAppManifest } from '../src/core/vdf';
import { makeGame } from './helpers';

const game = makeGame({appid:1000,nameOriginal:'Fixture',name:'private alias',note:'private note',
  customTags:'private tags',installDir:'private directory',metadata:{
    developers:['Example Studio'],publishers:['https://private.example'],features:['Steam Workshop'],
  }});
const data = {games:[game],groups:[],now:1700000000,scanned:false};

describe('单款游戏完全权限',()=>{
  it('仅投影公开资料，安装版本未知时不推断，拒绝全库快照',()=>{
    const info = modSnapshot(data);
    expect(info).toMatchObject({appid:1000,name:'Fixture',developers:['Example Studio'],
      features:['Steam Workshop'],buildId:null,storeUrl:'https://store.steampowered.com/app/1000/'});
    expect(JSON.stringify(info)).not.toContain('private');
    expect(modSnapshot({...data,games:[game,makeGame({appid:1001})]})).toBeUndefined();
  });
  it('安装清单只接受有限长度的数字版本号',()=>{
    const parse=(id:string)=>parseAppManifest('"AppState" { "appid" "1000" "buildid" "'+id+'" }')?.buildId;
    expect(parse('12345678')).toBe('12345678');
    for (const input of ['','0','-42','76561197960265729','private','1.2']) expect(parse(input)).toBeUndefined();
  });
});
