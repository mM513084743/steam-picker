import { checkStardew, cropDefaults, cropPack, cropSpecs, cropValues, stackSetting, stardewId, stardewPack } from './stardew';
import fs from 'node:fs';
import path from 'node:path';
import { createHash, randomUUID } from 'node:crypto';

export const factorioId = 427520;
const folder = 'pickdeck-helper_1.0.0';
const info = JSON.stringify({name:'pickdeck-helper',version:'1.0.0',title:'PickDeck Helper',
  author:'PickDeck',factorio_version:'2.0',dependencies:['base >= 2.0.0']},null,2)+'\n';
const factorioPack={folder,info,manifest:'info.json',file:'data.lua'};
const specs = {
  ...cropSpecs,
  maxStackSize:['单组物品上限',999,9999],
  speedPercent:['跑速（原速百分比）',100,300],
  extraSlots:['增加背包格数',0,100],
  'autosave-interval':['自动保存间隔（分钟）',1,60],
  'autosave-slots':['自动保存槽数',1,30],
} as const;
type Key = keyof typeof specs;
type Settings = Partial<Record<Key,number>>;
type Mode = 'mod'|'ini'|'stack';
const iniKeys:Key[] = ['autosave-interval','autosave-slots'];
const fail = ():never=>{throw Error('不支持此配置或文件已变化，请检查所选位置并重新授权。');};
const hash = (data:string)=>createHash('sha256').update(data).digest('hex');
const numberOk = (k:Key,n:unknown):n is number=>typeof n==='number' && Number.isInteger(n) &&
  n>=specs[k][1] && n<=specs[k][2];

// No user-provided script, path, comment or string enters generated Lua.
function lua(v:Settings) {
  if (!numberOk('speedPercent',v.speedPercent) || !numberOk('extraSlots',v.extraSlots)) return fail();
  return '-- PickDeck Helper 1.0.0\nlocal player = data.raw["character"]["character"]\n'+
    'player.running_speed = player.running_speed * '+v.speedPercent+' / 100\n'+
    'player.inventory_size = player.inventory_size + '+v.extraSlots+'\n';
}
function modValues(text:string):Settings {
  const v = {speedPercent:Number(text.match(/\* (\d+) \//)?.[1]),extraSlots:Number(text.match(/\+ (\d+)\n$/)?.[1])};
  if (lua(v)!==text) return fail();
  return v;
}

// Retain original encoding, comments, line endings and every unrelated byte.
// Only active, unambiguous decimal settings in [other] are eligible.
function ini(text:string,change:Settings={}) {
  const values:Settings = {};
  let other=false,seen=false;
  const output = text.split('\n').map(line=>{
    const clean=line.trim();
    if (clean.startsWith('[')) {
      other=clean==='[other]';
      if (other && seen) return fail();
      if (other) seen=true;
    }
    if (!other || !clean || /^[;#]/.test(clean)) return line;
    const key = iniKeys.find(k=>clean.split('=')[0].trim()===k);
    if (!key) return line;
    const match = line.match(/^([ \t]*[\w-]+[ \t]*=[ \t]*)(0|[1-9]\d*)([ \t]*\r?)$/);
    if (!match || Object.hasOwn(values,key) || !numberOk(key,Number(match[2]))) return fail();
    values[key]=Number(match[2]);
    return match[1]+(change[key] ?? match[2])+match[3];
  }).join('\n');
  if (!Object.keys(values).length) throw Error('未找到可调整的自动保存设置。请先在游戏内设置并保存，再重新选择 config.ini。');
  return {values,output};
}

function entry(file:string) {
  const stat=fs.lstatSync(file,{throwIfNoEntry:false});
  if (stat?.isSymbolicLink()) return fail();
  return stat;
}
function read(file:string) {
  const stat=entry(file);
  if (!stat?.isFile() || stat.nlink!==1 || stat.size>512*1024) return fail();
  const bytes=fs.readFileSync(file);
  const text=bytes.toString('utf8');
  if (!Buffer.from(text).equals(bytes) || text.includes('\0')) return fail();
  return text;
}
function write(file:string,text:string) {
  fs.writeFileSync(file,text,{flag:'wx',mode:0o600,flush:true});
}
function replace(file:string,expected:string,text:string) {
  const tmp=path.join(path.dirname(file),'.pickdeck-'+randomUUID()+'.tmp');
  write(tmp,text);
  try {
    if (read(file)!==expected) fail();
    fs.renameSync(tmp,file);
  } finally { if (fs.existsSync(tmp)) fs.unlinkSync(tmp); }
}

type Snapshot = {text:string;values:Settings;fresh:boolean};
type Plan = {before:Snapshot;after:Snapshot;ticket:string;expires:number};
export class ModWorkspace {
  private get farm() {return this.appid===stardewId;}
  private get pack() {return this.farm?stardewPack:factorioPack;}
  private defaults():Settings {return this.farm?{...cropDefaults}:{speedPercent:100,extraSlots:0};}
  private compatible() {
    if (this.mode!=='mod') return;
    if (fs.realpathSync.native(this.root)!==this.root) fail();
    if (this.farm) {
      if (!entry(path.join(this.root,'ContentPatcher'))?.isDirectory()) fail();
      checkStardew(this.root,read,p=>!!entry(p)?.isFile());
    } else if (entry(path.join(path.dirname(this.root),'Stardew Valley.deps.json')) ||
        fs.readdirSync(this.root).some(n=>/^pickdeck-helper(?:_|\.|$)/i.test(n) && n!==folder)) fail();
  }
  private root:string;
  private dir:string;
  private target:string;
  private backup:string;
  private initial:Snapshot;
  private plan?:Plan;
  private writes:number[]=[];
  constructor(readonly mode:Mode,selection:string,private automatic?:()=>boolean,
    readonly appid:number=factorioId,restoreOnly=false) {
    if (appid===factorioId ? mode==='stack' : appid!==stardewId || mode==='ini') fail();
    if (automatic && mode!=='mod') fail();
    if (!path.isAbsolute(selection) || /^[/\\]{2}/.test(selection)) fail();
    if (mode==='ini' && path.basename(selection)!=='config.ini') fail();
    this.root=mode==='mod'?selection:path.dirname(selection);
    if (mode==='stack') {
      if (path.basename(selection)!=='config.json' || path.basename(path.dirname(this.root)).toLowerCase()!=='mods') fail();
    } else if (path.basename(this.root).toLowerCase()!==(mode==='mod'?'mods':'config')) fail();
    this.dir=path.join(this.root,this.pack.folder);
    this.target=mode==='mod'?path.join(this.dir,this.pack.file):selection;
    this.backup=path.join(this.root,'.pickdeck-'+mode+'-undo.json');
    this.initial=this.snapshot();
    if (!restoreOnly) this.compatible();
  }
  private snapshot():Snapshot {
    if (!entry(this.root)?.isDirectory() || fs.realpathSync.native(this.root)!==path.resolve(this.root)) return fail();
    if (this.mode==='stack') {
      const meta=JSON.parse(read(path.join(this.root,'manifest.json')).replace(/^\uFEFF/,''));
      if (meta?.Name!=='Stack More Things' || !/^1\.\d+\.\d+$/.test(meta.Version) ||
          !Array.isArray(meta.UpdateKeys) || !meta.UpdateKeys.some((v:unknown)=>typeof v==='string' && /^Nexus:\s*32562$/i.test(v))) return fail();
      const text=read(this.target);
      return {text,values:stackSetting(text).values,fresh:false};
    }
    if (this.mode==='ini') {
      const text=read(this.target);
      return {text,values:ini(text).values,fresh:false};
    }
    const stat=entry(this.dir);
    if (!stat) return {text:'',values:this.defaults(),fresh:true};
    if (!stat.isDirectory() || fs.readdirSync(this.dir).sort().join('|')!==[this.pack.file,this.pack.manifest].sort().join('|') ||
        read(path.join(this.dir,this.pack.manifest))!==this.pack.info) return fail();
    const text=read(this.target);
    if (this.farm) return {text,values:cropValues(text),fresh:false};
    return {text,values:modValues(text),fresh:false};
  }
  private build(base:Snapshot,values:Settings):Snapshot {
    const text=this.mode==='stack'?stackSetting(base.text,values.maxStackSize).output:
      this.farm?cropPack(values):this.mode==='mod'?lua(values):ini(base.text,values).output;
    return {text,values,fresh:false};
  }
  private get keys() { return Object.keys(this.initial.values) as Key[]; }
  get pending() {
    if (this.plan && Date.now()>=this.plan.expires) this.clear();
    return this.plan;
  }
  clear() {this.plan=undefined;}
  get auto() {return !!this.automatic;}
  // Validation, lock check and replacement are synchronous on the main thread.
  // Never commit an old pending proposal or accept caller-supplied code.
  install(args:Record<string,unknown>,live:()=>boolean) {
    if (!this.automatic || !live()) return 'denied';
    const result=this.propose(args);
    if (result!=='ok') return result;
    try {
      const now=performance.now();
      this.writes=this.writes.filter(t=>now-t<60_000);
      if (this.writes.length>=3 || !this.automatic() || !live()) return 'denied';
      const ticket=this.pending!.ticket;
      this.writes.push(now);
      this.commit(ticket,this.preview(ticket));
      return 'ok';
    } catch {return 'failed';}
    finally {this.clear();}
  }
  list() {
    const title=this.farm?'星露谷物语 1.6':'异星工厂 2.0';
    const properties=Object.fromEntries(this.keys.map(k=>[k,{type:'integer',description:specs[k][0],
      minimum:specs[k][1],maximum:specs[k][2]}]));
    return [
      {name:'get_mod_settings',description:title+' 单机助手，读取获准的设置快照及数值范围。',
        inputSchema:{type:'object',properties:{},additionalProperties:false},annotations:{readOnlyHint:true,openWorldHint:false}},
      {name:this.auto?'install_single_player_mod':'propose_mod_settings',
        description:this.auto?'直接制作并安装或更新'+title+' 的 PickDeck Helper。仅用于单机。按用户要求提交数值，写入无需再确认，不自动重试。':
          '仅提议修改'+title+' 单机设置。用户在抽选器确认才写入，禁止自动重试。',
        inputSchema:{type:'object',properties,minProperties:1,additionalProperties:false},
        annotations:{readOnlyHint:false,destructiveHint:this.auto,openWorldHint:false}},
    ];
  }
  settings() {
    return {appid:this.appid,mode:this.mode,version:this.farm?'1.6':'2.0',settings:{...this.initial.values},
      ranges:this.list()[1].inputSchema.properties};
  }
  propose(args:Record<string,unknown>) {
    if (this.pending) return 'denied';
    const values={...this.initial.values};
    for (const [key,n] of Object.entries(args)) {
      const k=key as Key;
      if (!this.keys.includes(k) || !numberOk(k,n)) return 'invalid';
      values[k]=n;
    }
    if (!this.keys.some(k=>values[k]!==this.initial.values[k])) return 'invalid';
    this.plan={before:this.initial,after:this.build(this.initial,values),ticket:randomUUID(),expires:Date.now()+600_000};
    return 'ok';
  }
  get canRestore() {try {return !!entry(this.backup);} catch {return false;}}
  private undo():Plan {
    const before=this.snapshot();
    const raw=JSON.parse(read(this.backup));
    if (this.farm && this.mode==='mod' && raw?.values && Object.keys(raw.values).length===1 &&
        Object.hasOwn(raw.values,'parsnipPrice')) raw.values={...cropDefaults,...raw.values};
    if (raw?.format!=='pickdeck-v1' || raw.current!==hash(before.text) || before.fresh ||
        !raw.values || Object.keys(raw.values).length!==this.keys.length ||
        !this.keys.every(k=>numberOk(k,raw.values[k]))) return fail();
    const after=raw.fresh===true && this.mode==='mod' ? {text:'',values:this.defaults(),fresh:true} :
      this.build(before,raw.values);
    if (hash(after.text)!==raw.previous) return fail();
    return {before,after,ticket:'restore',expires:Infinity};
  }
  private resolve(ticket:string) {
    if (ticket!=='restore') this.compatible();
    const plan=ticket==='restore'?this.undo():this.pending;
    if (!plan || ticket!==plan.ticket || this.snapshot().text!==plan.before.text) return fail();
    return plan;
  }
  preview(ticket:string) {
    const {before,after}=this.resolve(ticket);
    const lines=this.keys.filter(k=>before.values[k]!==after.values[k])
      .map(k=>specs[k][0]+'：'+before.values[k]+' → '+after.values[k]);
    return [after.fresh?'停用并移出本次新建的模组':before.fresh?'创建 PickDeck Helper 模组':'更新设置',
      ...lines,'位置：'+this.target].join('\n');
  }
  // Immutable numeric revision files are separate from the local undo pointer.
  // No MCP method accepts a revision, filename, removal or recovery command.
  private preserve(text:string) {
    const history=path.join(this.root,'.pickdeck-mod-history');
    if (!entry(history)) fs.mkdirSync(history,{mode:0o700});
    if (!entry(history)?.isDirectory() || fs.realpathSync.native(history)!==history) fail();
    write(path.join(history,Date.now()+'-'+randomUUID()+'.json'),text);
  }
  commit(ticket:string,preview:string) {
    if (this.preview(ticket)!==preview) fail();
    const {before,after}=this.resolve(ticket);
    const restoring=ticket==='restore';
    let previousBackup:string|undefined;
    let saved:string|undefined;
    if (!restoring) {
      // Only the old numeric settings and content fingerprints are persisted.
      const data=JSON.stringify({format:'pickdeck-v1',values:before.values,fresh:before.fresh,
        previous:hash(before.text),current:hash(after.text)});
      if (this.mode==='mod') this.preserve(data);
      if (entry(this.backup)) {
        const old=read(this.backup);
        if (JSON.parse(old)?.format!=='pickdeck-v1') fail();
        previousBackup=old;
        replace(this.backup,old,data);
      } else write(this.backup,data);
      saved=data;
    }
    try {
      this.publish(before,after);
    } catch (error) {
      // Keep the prior recovery point if publishing the new file failed.
      if (saved && read(this.backup)===saved && this.snapshot().text===before.text) {
        if (previousBackup) replace(this.backup,saved,previousBackup);
        else fs.unlinkSync(this.backup);
      }
      throw error;
    }
    this.initial=after;
    this.clear();
    if (restoring) fs.unlinkSync(this.backup);
  }
  private publish(before:Snapshot,after:Snapshot) {
    if (this.snapshot().text!==before.text) fail();
    if (after.fresh) {
      const retired=fs.mkdtempSync(path.join(this.root,'.pickdeck-disabled-'));
      fs.renameSync(this.dir,path.join(retired,this.pack.folder));
    } else if (before.fresh) {
      const temp=fs.mkdtempSync(path.join(this.root,'.pickdeck-new-'));
      try {
        write(path.join(temp,this.pack.manifest),this.pack.info);
        write(path.join(temp,this.pack.file),after.text);
        if (entry(this.dir)) fail();
        fs.renameSync(temp,this.dir);
      } finally {
        if (fs.existsSync(temp)) {
          for (const name of [this.pack.manifest,this.pack.file]) fs.rmSync(path.join(temp,name),{force:true});
          fs.rmdirSync(temp);
        }
      }
    } else replace(this.target,before.text,after.text);
  }
}
