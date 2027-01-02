import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {afterEach,beforeEach,expect,it,vi} from 'vitest';
import {FactorioWorkspace} from '../src/main/assistant/factorio';

let root:string,mods:string,config:string,file:string;
const settings='\ufeff[other]\r\n; note\r\nautosave-interval = 5\r\nautosave-slots=3\r\nprivate=private fixture\r\n';
beforeEach(()=>{
  root=fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(),'pickdeck-mod-')));
  mods=path.join(root,'mods');
  file=path.join(mods,'pickdeck-helper_1.0.0','data.lua');
  config=path.join(root,'config','config.ini');
  fs.mkdirSync(mods);
  fs.mkdirSync(path.dirname(config));
  fs.writeFileSync(config,settings);
});
afterEach(()=>{vi.restoreAllMocks();fs.rmSync(root,{recursive:true,force:true});});
const live=()=>true;
function approve(w:FactorioWorkspace,t=w.pending!.ticket) {w.commit(t,w.preview(t));}

it('只读活动设置，保留注释和其他字段，跨会话还原',()=>{
  const w=new FactorioWorkspace('ini',config);
  expect(w.settings().settings).toEqual({'autosave-interval':5,'autosave-slots':3});
  expect(JSON.stringify(w.settings())).not.toMatch(/private|pickdeck-mod-/);
  expect(w.propose({'autosave-slots':6})).toBe('ok');
  expect(fs.readFileSync(config,'utf8')).toBe(settings);
  expect(w.install({'autosave-slots':8},live)).toBe('denied');
  approve(w);
  expect(fs.readFileSync(config,'utf8')).toBe(settings.replace('slots=3','slots=6'));
  expect(fs.readFileSync(path.join(path.dirname(config),'.pickdeck-ini-undo.json'),'utf8')).not.toContain('private');
  approve(new FactorioWorkspace('ini',config),'restore');
  expect(fs.readFileSync(config,'utf8')).toBe(settings);
});
it('不自动编辑 INI，不覆盖漂移、重复项或未知文件',()=>{
  expect(()=>new FactorioWorkspace('ini',config,live)).toThrow();
  const w=new FactorioWorkspace('ini',config);
  w.propose({'autosave-slots':7});
  const ticket=w.pending!.ticket;
  const preview=w.preview(ticket);
  fs.appendFileSync(config,'autosave-slots=8\n');
  expect(()=>w.commit(ticket,preview)).toThrow();
  expect(()=>new FactorioWorkspace('ini',config)).toThrow();
  expect(()=>new FactorioWorkspace('mod',root)).toThrow();
  fs.mkdirSync(path.dirname(file));
  fs.writeFileSync(file,'local foreign=true');
  expect(()=>new FactorioWorkspace('mod',mods)).toThrow();
  expect(fs.readFileSync(file,'utf8')).toBe('local foreign=true');
});
it('普通提案默认不写，过期不可接受',()=>{
  const w=new FactorioWorkspace('mod',mods);
  expect(w.install({extraSlots:5},live)).toBe('denied');
  expect(w.propose({speedPercent:140})).toBe('ok');
  const t=w.pending!;
  expect(w.propose({extraSlots:4})).toBe('denied');
  vi.spyOn(Date,'now').mockReturnValue(t.expires);
  expect(()=>approve(w,t.ticket)).toThrow();
  expect(fs.readdirSync(mods)).toEqual([]);
});
it('自动安装仅新增和更新，保留参数历史，本机可还原',()=>{
  const w=new FactorioWorkspace('mod',mods,live);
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
  approve(new FactorioWorkspace('mod',mods),'restore');
  expect(fs.readFileSync(file,'utf8')).toBe(code);
  expect(fs.readdirSync(history)).toHaveLength(2);
});
it('首次创建可在本机移出，保留原文件',()=>{
  const w=new FactorioWorkspace('mod',mods,live);
  w.install({extraSlots:12},live);
  approve(w,'restore');
  expect(fs.existsSync(file)).toBe(false);
  const retired=fs.readdirSync(mods).find(f=>f.startsWith('.pickdeck-disabled-'))!;
  expect(fs.existsSync(path.join(mods,retired,path.relative(mods,file)))).toBe(true);
});
it('运行中、状态未知或断开时拒绝，内置限频',()=>{
  const w=new FactorioWorkspace('mod',mods,live);
  expect(w.install({extraSlots:3},()=>false)).toBe('denied');
  expect(new FactorioWorkspace('mod',mods,()=>false).install({extraSlots:3},live)).toBe('denied');
  expect(fs.readdirSync(mods)).toEqual([]);
  for (const extraSlots of [1,2,3]) expect(w.install({extraSlots},live)).toBe('ok');
  expect(w.install({extraSlots:4},live)).toBe('denied');
});
it('外部改动后拒绝更新或还原',()=>{
  const w=new FactorioWorkspace('mod',mods,live);
  w.install({extraSlots:10},live);
  fs.appendFileSync(file,'-- user changes');
  expect(w.install({extraSlots:11},live)).toBe('failed');
  expect(()=>approve(w,'restore')).toThrow();
  expect(fs.readFileSync(file,'utf8')).toContain('user changes');
});
it('拒绝硬链接与符号链接',()=>{
  const original=path.join(root,'original.ini');
  fs.linkSync(config,original);
  expect(()=>new FactorioWorkspace('ini',config)).toThrow();
  if (process.platform!=='win32') {
    fs.unlinkSync(config);
    fs.symlinkSync(original,config);
    expect(()=>new FactorioWorkspace('ini',config)).toThrow();
  }
});
it.each([{}, {speedPercent:0},{extraSlots:-1},{extraSlots:101},{speedPercent:301},{extraSlots:1.2},
  {speedPercent:'150'},{speedPercent:110,code:'x'},{path:'file'},{op:'restore'},{delete:true},{remove:'data.lua'},
  {uninstall:true},{'autosave-slots':5}])('拒绝额外字段、脚本和非法参数 %#',args=>{
  expect(new FactorioWorkspace('mod',mods,live).install(args,live)).toBe('invalid');
  expect(fs.readdirSync(mods)).toEqual([]);
});
