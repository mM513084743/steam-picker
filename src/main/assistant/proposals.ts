import { randomUUID } from 'node:crypto';
import { emptyGroup, ruleNames, type Group, type LibraryRule } from '../../core/groups';
import { safeName, type LibraryData } from '../../core/readOnly';
import type { AssistantRight, ProposalRef } from '../../shared/assistant';

const actions = {propose_dynamic_group:'proposeGroup',propose_draw_pool:'proposePool'} as const;
export type ProposalTool = keyof typeof actions;
export type Draft = {group:Group; summary:string} | {appids:number[]};
const annotations = {readOnlyHint:false,destructiveHint:false,idempotentHint:false,openWorldHint:false};
const array = (items:object,maxItems:number)=>({type:'array',items,minItems:1,maxItems,uniqueItems:true});
const tags = array({type:'string',minLength:1,maxLength:48},8);
const unique = (v:unknown,max:number):v is unknown[] =>
  Array.isArray(v) && v.length>0 && v.length<=max && new Set(v).size===v.length;

// Isolated from the DB. A client can queue one immutable proposal, never
// read its preview, observe local exclusions, replace it or accept it.
export class ProposalBox {
  private readonly ids = new Set<number>();
  private readonly tags = new Map<string,number>();
  private readonly rules:LibraryRule[] = [];
  private pending?:{ref:ProposalRef;draft:Draft;reviewed?:string};
  constructor(data:LibraryData, private rights:readonly AssistantRight[]) {
    if (rights.includes('activity')) this.rules.push('owned','family','zero');
    if (rights.includes('installation') && data.scanned) this.rules.push('installed','uninstalled');
    for (const game of data.games) {
      this.ids.add(game.appid);
      if (!rights.includes('proposeGroup')) continue;
      for (const {name,tagid} of game.tags.slice(0,12)) {
        const key = safeName(name);
        if (key && !key.includes('…') && Number.isSafeInteger(tagid) && tagid>0)
          this.tags.set(key,this.tags.has(key) && this.tags.get(key)!==tagid ? 0 : tagid);
      }
    }
  }
  list() {
    const tools = [];
    if (this.rights.includes('proposeGroup')) tools.push({
      name:'propose_dynamic_group', annotations,
      description:'提议新建动态分组。使用查询返回的准确商店标签名，match 只作用于标签，rules 须全部满足。至少一个标签或条件。仅提交，等用户回抽选器确认。',
      inputSchema:{type:'object',additionalProperties:false,required:['name'],properties:{
        name:{type:'string',minLength:1,maxLength:48}, tags, match:{type:'string',enum:['all','any']},
        ...(this.rules.length ? {rules:array({type:'string',enum:this.rules},this.rules.length)} : {}),
      }},
    });
    if (this.rights.includes('proposePool')) tools.push({
      name:'propose_draw_pool', annotations,
      description:'提议一个临时卡池。只用已授权游戏的 AppID。由用户在抽选器查看排除项并决定是否抽卡，不要自动重试。',
      inputSchema:{type:'object',additionalProperties:false,required:['appids'],properties:{
        appids:array({type:'integer',minimum:1,maximum:0xffffffff},100),
      }},
    });
    return tools;
  }
  private parse(name:ProposalTool,raw:unknown):Draft|undefined {
    if (!raw || typeof raw!=='object' || Array.isArray(raw)) return;
    const obj = raw as Record<string,unknown>;
    if (name==='propose_draw_pool') {
      const ids = obj.appids;
      if (Object.keys(obj).length===1 && unique(ids,100) &&
          ids.every((id):id is number=>typeof id==='number' && this.ids.has(id))) return {appids:[...ids]};
      return;
    }
    if (Object.keys(obj).some(k=>!['name','tags','match','rules'].includes(k))) return;
    const {name:title,tags,match='all',rules} = obj;
    if (typeof title!=='string' || !title.trim() || title.length>48 || safeName(title)!==title ||
        /[…\ud800-\udfff]/u.test(title) || (match!=='all' && match!=='any') ||
        (!tags && !rules) || (!tags && obj.match!==undefined)) return;
    const group:Group = {...emptyGroup(),mode:'auto',name:title.trim(),match};
    const parts:string[] = [];
    if (tags!==undefined) {
      if (!unique(tags,8) || !tags.every((t):t is string=>typeof t==='string' && t.length<=48 && !!this.tags.get(t))) return;
      group.tags = tags.map(t=>this.tags.get(t)!);
      if (new Set(group.tags).size!==tags.length) return;
      parts.push((match==='all'?'全部标签':'任一标签')+'「'+tags.join('」「')+'」');
    }
    if (rules!==undefined) {
      if (!unique(rules,this.rules.length) || !rules.every((r):r is LibraryRule=>this.rules.some(k=>k===r)) ||
        (rules.includes('owned') && rules.includes('family')) ||
        (rules.includes('installed') && rules.includes('uninstalled'))) return;
      group.libraryRules = [...rules];
      parts.push(...rules.map(r=>ruleNames[r]));
    }
    return {group,summary:parts.join(' 且 ')};
  }
  get current() {
    if (this.pending && Date.now()>=this.pending.ref.expires) this.clear();
    return this.pending;
  }
  clear() { this.pending=undefined; }
  submit(name:ProposalTool,raw:unknown) {
    if (!this.rights.includes(actions[name]) || this.current) return 'denied';
    const draft = this.parse(name,raw);
    if (!draft) return 'invalid';
    this.pending = {draft,ref:{ticket:randomUUID(),kind:'group' in draft?'group':'pool',expires:Date.now()+600_000}};
    return 'ok';
  }
}
