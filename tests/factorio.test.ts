import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {afterEach,beforeEach,expect,it,vi} from 'vitest';
import {ModWorkspace} from '../src/main/assistant/factorio';

let root:string,mods:string,config:string,file:string;
const settings='\ufeff[other]\r\n; note\r\nautosave-interval = 5\r\nautosave-slots=3\r\nprivate=private fixture\r\n';
beforeEach(()=>{
  // Resolve Windows TEMP aliases and casing before simulating a folder selection.
  root=fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(),'pickdeck-mod-')));
  mods=path.join(root,'mods');
  file=path.join(mods,'pickdeck-helper_1.0.0','data.lua');
  config=path.join(root,'config','config.ini');
  fs.mkdirSync(mods);
  fs.mkdirSync(path.dirname(config));
  fs.writeFileSync(config,settings);
});
afterEach(()=>{vi.restoreAllMocks();fs.rmSync(root,{recursive:true,force:true});});
const live=()=>true;
function approve(w:ModWorkspace,t=w.pending!.ticket) {w.commit(t,w.preview(t));}

it('只读活动设置，保留注释和其他字段，跨会话还原',()=>{
  const w=new ModWorkspace('ini',config);
  expect(w.settings().settings).toEqual({'autosave-interval':5,'autosave-slots':3});
  expect(JSON.stringify(w.settings())).not.toMatch(/private|pickdeck-mod-/);
  expect(w.propose({'autosave-slots':6})).toBe('ok');
  expect(fs.readFileSync(config,'utf8')).toBe(settings);
  expect(w.install({'autosave-slots':8},live)).toBe('denied');
  approve(w);
  expect(fs.readFileSync(config,'utf8')).toBe(settings.replace('slots=3','slots=6'));
  expect(fs.readFileSync(path.join(path.dirname(config),'.pickdeck-ini-undo.json'),'utf8')).not.toContain('private');
  approve(new ModWorkspace('ini',config),'restore');
  expect(fs.readFileSync(config,'utf8')).toBe(settings);
});
it('不自动编辑 INI，不覆盖漂移、重复项或未知文件',()=>{
  expect(()=>new ModWorkspace('ini',config,live)).toThrow();
  const w=new ModWorkspace('ini',config);
  w.propose({'autosave-slots':7});
  const ticket=w.pending!.ticket;
  const preview=w.preview(ticket);
  fs.appendFileSync(config,'autosave-slots=8\n');
  expect(()=>w.commit(ticket,preview)).toThrow();
  expect(()=>new ModWorkspace('ini',config)).toThrow();
  expect(()=>new ModWorkspace('mod',root)).toThrow();
  fs.mkdirSync(path.dirname(file));
  fs.writeFileSync(file,'local foreign=true');
  expect(()=>new ModWorkspace('mod',mods)).toThrow();
  expect(fs.readFileSync(file,'utf8')).toBe('local foreign=true');
});
it('普通提案默认不写，过期不可接受',()=>{
  const w=new ModWorkspace('mod',mods);
  expect(w.install({extraSlots:5},live)).toBe('denied');
  expect(w.propose({speedPercent:140})).toBe('ok');
  const t=w.pending!;
  expect(w.propose({extraSlots:4})).toBe('denied');
  vi.spyOn(Date,'now').mockReturnValue(t.expires);
  expect(()=>approve(w,t.ticket)).toThrow();
  expect(fs.readdirSync(mods)).toEqual([]);
});
it('自动安装仅新增和更新，保留参数历史，本机可还原',()=>{
  const w=new ModWorkspace('mod',mods,live);
  expect(w.list().map(t=>t.name)).toEqual(['get_mod_settings','install_single_player_mod']);
  expect(w.install({speedPercent:150,extraSlots:20},live)).toBe('ok');
  const code=fs.readFileSync(file,'utf8');
  expect(code).toContain('running_speed * 150 / 100');
  expect(code).toContain('inventory_size + 20');
  expect(JSON.parse(fs.readFileSync(path.join(path.dirname(file),'info.json'),'utf8')).factorio_version).toBe('2.0');
  expect(w.install({extraSlots:25},live)).toBe('ok');
  expect(w.install({extraSlots:25,delete:true},live)).toBe('invalid');
  expect(fs.readFileSync(file,'utf8')).toContain('inventory_size + 25');
  const history=path.join(mods,'.pickdeck-mod-history');
  expect(fs.readdirSync(history)).toHaveLength(2);
  approve(new ModWorkspace('mod',mods),'restore');
  expect(fs.readFileSync(file,'utf8')).toBe(code);
  expect(fs.readdirSync(history)).toHaveLength(2);
});
it('首次创建可在本机移出，保留原文件',()=>{
  const w=new ModWorkspace('mod',mods,live);
  w.install({extraSlots:12},live);
  approve(w,'restore');
  expect(fs.existsSync(file)).toBe(false);
  const retired=fs.readdirSync(mods).find(f=>f.startsWith('.pickdeck-disabled-'))!;
  expect(fs.existsSync(path.join(mods,retired,path.relative(mods,file)))).toBe(true);
});
it('运行中、状态未知或断开时拒绝，内置限频',()=>{
  const w=new ModWorkspace('mod',mods,live);
  expect(w.install({extraSlots:3},()=>false)).toBe('denied');
  expect(new ModWorkspace('mod',mods,()=>false).install({extraSlots:3},live)).toBe('denied');
  expect(fs.readdirSync(mods)).toEqual([]);
  for (const extraSlots of [1,2,3]) expect(w.install({extraSlots},live)).toBe('ok');
  expect(w.install({extraSlots:4},live)).toBe('denied');
});
it('外部改动后拒绝更新或还原',()=>{
  const w=new ModWorkspace('mod',mods,live);
  w.install({extraSlots:10},live);
  fs.appendFileSync(file,'-- user changes');
  expect(w.install({extraSlots:11},live)).toBe('failed');
  expect(()=>approve(w,'restore')).toThrow();
  expect(fs.readFileSync(file,'utf8')).toContain('user changes');
});
it('拒绝硬链接与符号链接',()=>{
  const original=path.join(root,'original.ini');
  fs.linkSync(config,original);
  expect(()=>new ModWorkspace('ini',config)).toThrow();
  if (process.platform!=='win32') {
    fs.unlinkSync(config);
    fs.symlinkSync(original,config);
    expect(()=>new ModWorkspace('ini',config)).toThrow();
  }
});
it.each([{}, {speedPercent:0},{extraSlots:-1},{extraSlots:101},{speedPercent:301},{extraSlots:1.2},
  {speedPercent:'150'},{speedPercent:110,code:'x'},{path:'file'},{op:'restore'},{delete:true},{remove:'data.lua'},
  {uninstall:true},{'autosave-slots':5}])('拒绝额外字段、脚本和非法参数 %#',args=>{
  expect(new ModWorkspace('mod',mods,live).install(args,live)).toBe('invalid');
  expect(fs.readdirSync(mods)).toEqual([]);
});

function farmFixture() {
  const folder=path.join(mods,'ContentPatcher');
  fs.mkdirSync(folder);
  fs.writeFileSync(path.join(root,'Stardew Valley.deps.json'),JSON.stringify({libraries:{'Stardew Valley/1.6.15.1':{}}}));
  fs.writeFileSync(path.join(root,'StardewModdingAPI.exe'),'fixture');
  fs.writeFileSync(path.join(folder,'ContentPatcher.dll'),'fixture');
  const manifest=path.join(folder,'manifest.json');
  fs.writeFileSync(manifest,JSON.stringify({UniqueID:'Pathoschild.ContentPatcher',Version:'2.9.1',
    MinimumGameVersion:'1.6.4',EntryDll:'ContentPatcher.dll'}));
  return manifest;
}

it('星露谷只允许指定作物整数价格，更新和离线还原都保留范围',()=>{
  farmFixture();
  const w=new ModWorkspace('mod',mods,live,413150);
  expect(w.settings().appid).toBe(413150);
  for(const args of [{parsnipPrice:0},{parsnipPrice:501},{parsnipPrice:1.1},{delete:true},{speedPercent:130}])
    expect(w.install(args,live)).toBe('invalid');
  expect(w.install({parsnipPrice:50},live)).toBe('ok');
  const content=path.join(mods,'PickDeck.Parsnip','content.json');
  expect(JSON.parse(fs.readFileSync(content,'utf8')).Changes).toEqual([
    {Action:'EditData',Target:'Data/Objects',Fields:{'24':{Price:50}}}]);
  expect(w.install({parsnipPrice:80},live)).toBe('ok');
  const next=new ModWorkspace('mod',mods,undefined,413150);
  approve(next,'restore');
  expect(next.settings().settings).toMatchObject({parsnipPrice:50});
  fs.appendFileSync(content,' ');
  expect(w.install({parsnipPrice:70},live)).toBe('failed');
});

it('缺少依赖、游戏选错、版本冲突或授权后依赖变化均拒写',()=>{
  const open=()=>new ModWorkspace('mod',mods,live,413150);
  expect(open).toThrow();
  const manifest=farmFixture();
  expect(()=>new ModWorkspace('mod',mods,live)).toThrow();
  const w=open();
  const meta=JSON.parse(fs.readFileSync(manifest,'utf8'));
  for(const change of [{Version:'1.9.0'},{MinimumGameVersion:'1.6.16'},{UniqueID:'other'}]) {
    fs.writeFileSync(manifest,JSON.stringify({...meta,...change}));
    expect(open).toThrow();
    expect(w.install({parsnipPrice:50},live)).toBe('failed');
  }
  expect(fs.readdirSync(mods)).toEqual(['ContentPatcher']);
});

it('异星工厂另一个版本出现时停止写入',()=>{
  const w=new ModWorkspace('mod',mods,live);
  fs.writeFileSync(path.join(mods,'pickdeck-helper_2.0.0.zip'),'test');
  expect(w.install({extraSlots:3},live)).toBe('failed');
  expect(()=>new ModWorkspace('mod',mods)).toThrow();
});

it('拒绝实测不兼容的加载器，检查 SMAPI 最低版本且写入前重验',()=>{
  const manifest=farmFixture();
  const open=()=>new ModWorkspace('mod',mods,live,413150);
  const meta=JSON.parse(fs.readFileSync(manifest,'utf8'));
  fs.writeFileSync(manifest,JSON.stringify({...meta,Version:'2.3.0'}));
  expect(open).toThrow(/2\.3\.0/);
  fs.writeFileSync(manifest,JSON.stringify({...meta,MinimumApiVersion:'4.1.10'}));
  expect(open).toThrow(/无法核对/);
  const version=(v:string)=>fs.writeFileSync(path.join(root,'StardewModdingAPI.exe'),
    Buffer.from('FileVersion\0\0'+v+'.0\0','utf16le'));
  version('4.1.9');
  expect(open).toThrow(/4\.1\.10/);
  version('4.1.10');
  const w=open();
  version('4.0.8');
  expect(w.install({parsnipPrice:50},live)).toBe('failed');
  expect(fs.readdirSync(mods)).toEqual(['ContentPatcher']);
});

it('作物售价只覆盖指定物品，兼容旧版单项备份和后续更新',()=>{
  farmFixture();
  const open=()=>new ModWorkspace('mod',mods,live,413150);
  const w=open();
  expect(w.install({parsnipPrice:50},live)).toBe('ok');
  const file=path.join(mods,'PickDeck.Parsnip','content.json');
  const old=fs.readFileSync(file,'utf8');
  expect(w.install({parsnipPrice:60},live)).toBe('ok');
  const backup=path.join(mods,'.pickdeck-mod-undo.json');
  const raw=JSON.parse(fs.readFileSync(backup,'utf8'));
  raw.values={parsnipPrice:50};
  fs.writeFileSync(backup,JSON.stringify(raw));
  approve(open(),'restore');
  expect(fs.readFileSync(file,'utf8')).toBe(old);
  const next=open();
  expect(next.install({potatoPrice:100,pumpkinPrice:400},live)).toBe('ok');
  expect(JSON.parse(fs.readFileSync(file,'utf8')).Changes[0].Fields).toEqual({
    24:{Price:50},192:{Price:100},276:{Price:400}});
  expect(next.install({melonPrice:501},live)).toBe('invalid');
  expect(next.install({maxStackSize:1000},live)).toBe('invalid');
  approve(open(),'restore');
  expect(fs.readFileSync(file,'utf8')).toBe(old);
});

it('堆叠上限仅限指定模组的本机提案，保留原格式且不能静默写入',()=>{
  const dir=path.join(mods,'StackMoreThings');
  fs.mkdirSync(dir);
  const target=path.join(dir,'config.json');
  const manifest=path.join(dir,'manifest.json');
  const meta={Name:'Stack More Things',Version:'1.0.0',UpdateKeys:['Nexus:32562']};
  const original='\ufeff{\r\n  "MaxStackSize": 9999,\r\n  "Other": true\r\n}\r\n';
  const open=()=>new ModWorkspace('stack',target,undefined,413150);
  fs.writeFileSync(target,original);
  expect(open).toThrow();
  fs.writeFileSync(manifest,JSON.stringify(meta));
  expect(()=>new ModWorkspace('stack',target,live,413150)).toThrow();
  expect(()=>new ModWorkspace('stack',target)).toThrow();
  const w=open();
  expect(w.settings().settings).toEqual({maxStackSize:9999});
  expect(w.install({maxStackSize:1200},live)).toBe('denied');
  for(const args of [{maxStackSize:998},{maxStackSize:10000},{maxStackSize:1200.5},{potatoPrice:30}])
    expect(w.propose(args)).toBe('invalid');
  expect(w.propose({maxStackSize:1200})).toBe('ok');
  expect(fs.readFileSync(target,'utf8')).toBe(original);
  approve(w);
  expect(fs.readFileSync(target,'utf8')).toBe(original.replace('9999','1200'));
  approve(open(),'restore');
  expect(fs.readFileSync(target,'utf8')).toBe(original);
  const stale=open();
  stale.propose({maxStackSize:2000});
  fs.writeFileSync(target,original+' ');
  expect(()=>approve(stale)).toThrow();
  for(const text of ['{"MaxStackSize":999,"MaxStackSize":1000}','{"MaxStackSize":"999"}',
    '{"MaxStackSize":999,"Nested":{"MaxStackSize":1200}}']) {
    fs.writeFileSync(target,text);
    expect(open).toThrow();
  }
});
