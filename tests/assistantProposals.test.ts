import { describe, expect, it, vi } from 'vitest';
import { groupFilter } from '../src/core/groups';
import { ProposalBox } from '../src/main/assistant/proposals';
import type { AssistantRight } from '../src/shared/assistant';
import { makeGame } from './helpers';

const group = 'propose_dynamic_group';
const pool = 'propose_draw_pool';
const tag = {tagid:1,name:'合作',rank:1,weight:1};
const game = makeGame({appid:12,installed:true,tags:[tag]});
const other = makeGame({appid:14,tags:[{...tag,tagid:2,name:'探索'}]});
const data = {games:[game,other],groups:[],now:1,scanned:true};
const box = (...access:AssistantRight[])=>new ProposalBox(data,access);
const title = {name:'周末'};
describe('本机助手提案',()=>{
  it('旧授权不包含新操作，两个新权限互相独立',()=>{
    const previous = box('groups','draw','activity','installation','launch');
    expect(previous.list()).toEqual([]);
    expect(previous.submit(group,{...title,tags:['合作']})).toBe('denied');
    expect(previous.submit(pool,{appids:[12]})).toBe('denied');
    expect(box('proposeGroup').list().map(t=>t.name)).toEqual([group]);
    expect(box('proposePool').list().map(t=>t.name)).toEqual([pool]);
  });
  it('条件遵守读取权限，未知安装情况不能作未安装处理',()=>{
    const proposal = box('proposeGroup');
    expect(proposal.submit(group,{...title,rules:['owned']})).toBe('invalid');
    expect(proposal.submit(group,{...title,rules:['installed']})).toBe('invalid');
    const missing = new ProposalBox({...data,scanned:false},['proposeGroup','installation']);
    expect(missing.submit(group,{...title,rules:['uninstalled']})).toBe('invalid');
    expect(proposal.submit(group,{...title,tags:['探索','合作'],match:'any'})).toBe('ok');
    const draft = proposal.current!.draft;
    if (!('group' in draft)) throw Error();
    expect(data.games.filter(groupFilter(draft.group))).toHaveLength(2);
  });
  it('创建新动态条件而非静态名单，不接受组号和自定义成员',()=>{
    const proposal=box('proposeGroup','installation');
    expect(proposal.submit(group,{...title,tags:['合作'],rules:['installed']})).toBe('ok');
    const draft = proposal.current!.draft;
    if (!('group' in draft)) throw Error();
    expect(draft.group).toMatchObject({id:0,mode:'auto',members:[],tags:[1],libraryRules:['installed']});
    const test=groupFilter(draft.group);
    expect(test(game)).toBe(true);
    expect(test({...game,installed:false})).toBe(false);
    expect(test({...game,appid:73})).toBe(true);
  });
  it.each([{}, {tags:[]}, {tags:['不存在']}, {tags:['合作','合作']}, {tags:['合作'],id:3},
    {tags:['合作'],members:[12]}, {rules:['owned','family']}, {rules:['installed','uninstalled']},
    {rules:['zero','zero']}, {rules:['completed']}, {rules:['__proto__']}, {rules:['owned'],match:'any'},
    {tags:['合作'],name:'\u202e确认'}, {tags:['合作'],name:'https://example.org'}, {tags:['合作'],name:' '},
  ])('拒绝无效分组 %#',bad=>{
    expect(box('proposeGroup','installation','activity').submit(group,{...title,...bad})).toBe('invalid');
  });
  it.each([[],[12,12],[13],[12,'14'],[null],[12.01],Array.from({length:101},(_,i)=>i+1)].map(appids=>({appids})))(
    '拒绝无效卡池 %#',args=>expect(box('proposePool').submit(pool,args)).toBe('invalid'));
  it('提案不可被客户端替换，过期后新建票据，拒绝额外参数',()=>{
    const proposal=box('proposePool','proposeGroup');
    expect(proposal.submit(pool,{appids:[12],launch:true})).toBe('invalid');
    const appids=[12];
    expect(proposal.submit(pool,{appids})).toBe('ok');
    const first=proposal.current!.ref;
    appids.push(14);
    expect(proposal.submit(group,{...title,tags:['合作']})).toBe('denied');
    expect(proposal.current!.draft).toEqual({appids:[12]});
    const clock=vi.spyOn(Date,'now').mockReturnValue(first.expires);
    try {
      expect(proposal.current).toBeUndefined();
      expect(proposal.submit(pool,{appids})).toBe('ok');
      expect(proposal.current!.ref.ticket).not.toBe(first.ticket);
    } finally { clock.mockRestore(); }
  });
});
