import { expect, it } from 'vitest';
import { checkedSquad, emptySquad, filteredParty, memberName, partyCandidates, squadMatches,
  storeSeats, type Member, type PartyFilter } from '../src/core/party';
import { parseMetadata } from '../src/main/storeApi';
import { familyGame, makeGame } from './helpers';

const date = '2027-01-01';
const makeMember = (label:string, ids:number[]):Member=>({label,active:true,
  list:{format:'pickdeck-party-1',date,games:ids.map(appid=>({appid,minutes:0,installed:true}))}});
const group = [makeMember('小林',[10,20,40]),makeMember('阿风',[10,30,40])];
const games = [
  makeGame({appid:10,fullyInstalled:true,metadata:{features:['在线合作']}}),
  makeGame({appid:20,metadata:{features:['本地合作','远程同乐']}}),
  makeGame({appid:30,metadata:{features:['在线对战']}}),
  familyGame({appid:40,metadata:{features:['在线合作']}}),
];
it('本地称呼、人数、玩法和数据字段严格验证',()=>{
  const squad = {...emptySquad(),members:group};
  expect(checkedSquad(squad)).toEqual(squad);
  for (const value of ['我',' ',null,'\u202e称呼','a'.repeat(25)]) expect(()=>memberName(value)).toThrow();
  for (const bad of [{mode:'constructor'},{ownership:'host',mode:'coop'},{members:[...group,group[0]]},
    {members:[{...group[0],list:{...group[0].list,secret:1}}]},{members:Array(16).fill(group[0])}])
    expect(()=>checkedSquad({...squad,...bad})).toThrow();
});
it('不能根据普通多人、合作标签猜测在线、本地或人数上限',()=>{
  const full = parseMetadata({categories:{supported_player_categoryids:[1,9,24,36,37,38,39],feature_categoryids:[44]}});
  const base = parseMetadata({categories:{supported_player_categoryids:[1,9]}});
  const modes = storeSeats([makeGame({appid:10,metadata:full}),makeGame({appid:20,metadata:base})]);
  expect(modes.get(10)).toEqual({coop:null,local:null,pvp:null,remote:null});
  expect(modes.get(20)).toBeUndefined();
});
it('一人未列出只供查看，本地/远程同乐由我主持才允许突破交集',()=>{
  const rows = squadMatches(games,group,date);
  const all = emptySquad();
  const candidates = (filter:PartyFilter,scanned=true)=>
    partyCandidates(games,filteredParty(rows,filter,scanned),filter).map(g=>g.appid);
  expect(candidates(all)).toEqual([10]);
  expect(candidates({...all,mode:'pvp'})).toEqual([]);
  expect(filteredParty(rows,{...all,ownership:'oneShort'},true).map(row=>row.missing))
    .toEqual([['阿风'],['小林'],['我']]);
  expect(candidates({...all,ownership:'oneShort'})).toEqual([]);
  expect(candidates({...all,ownership:'host'})).toEqual([20]);
  expect(candidates({ownership:'host',mode:'remote'})).toEqual([20]);
  expect(candidates({...all,ownership:'fresh'})).toEqual([10]);
  expect(candidates({...all,ownership:'installedTogether'})).toEqual([10]);
  expect(candidates({...all,ownership:'installedTogether'},false)).toEqual([]);
});
it('未提供时长或安装状态不视为已确认，未勾选的成员不参与',()=>{
  const member = makeMember('其他',[10]);
  member.list.games[0] = {appid:10};
  const rows = squadMatches(games,[group[0],member],date);
  expect(rows[0]).toMatchObject({all:true,fresh:false,installedTogether:false});
  const reduced = squadMatches(games,[group[0],{...member,active:false}],date);
  expect(reduced.filter(r=>r.all).map(r=>r.appid)).toEqual([10,20]);
  expect(squadMatches(games,[],date)).toEqual([]);
});
