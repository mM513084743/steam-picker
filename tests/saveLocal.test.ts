import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AppDatabase } from '../src/main/db';
import { SaveController, type SaveHost } from '../src/main/saves/controller';
import { GuardedDirectory } from '../src/main/saves/directory';
import { parseRunning } from '../src/main/saves/running';
import type { SaveCommand } from '../src/shared/saves';
import { makeApp, makeSnapshot, OTHER } from './helpers';

const ME = String(76561197960265728n + 13579n);
let root: string, app: AppDatabase, profile: number, game: string, selected: string, host: SaveHost;
let controller: SaveController;
function folder(name: string) {
  const dest = path.join(root, name);
  fs.mkdirSync(dest,{recursive:true});
  return dest;
}
const act = (command: SaveCommand) => controller.run(profile,command);
const choose = (dir = game, appid = 10) => {
  selected = dir;
  return act({op:'pick',appid});
};
const scan = () => act({op:'scan',scope:'all'});
const backup = async () => act({op:'backup',ticket:(await scan()).ticket!});
const list = async () => (await act({op:'versions',appid:10})).versions!.items;
const inspect = async (version: string) => act({op:'preview',appid:10,version});
const restore = async (version: string) => act({op:'restore',ticket:(await inspect(version)).ticket!});
function write(name: string, contents: string) {
  fs.writeFileSync(path.join(game,name),contents);
}
const read = (name: string) => fs.readFileSync(path.join(game,name),'utf8');

beforeEach(() => {
  // Windows TEMP can be an 8.3 alias. Only resolve the test host, never a player's selection.
  root = fs.mkdtempSync(path.join(fs.realpathSync.native(os.tmpdir()),'sp-save-host-'));
  app = new AppDatabase(':memory:');
  profile = app.importSnapshot(makeSnapshot(ME,[10,20,30].map(appid => makeApp({appid}))),{source:'test'}).profileId;
  game = folder('游戏甲');
  host = {
    db:app,userData:folder('app'),deviceId:'unit-a',protected:[],broad:[root],
    steamRoot:() => null,choose:async () => selected,confirm:async () => true,
    reveal:vi.fn(),state:() => 'stopped',
  };
  controller = new SaveController(host);
});
afterEach(() => {
  vi.restoreAllMocks();
  app.close();
  fs.rmSync(root,{recursive:true,force:true});
});

describe('local save grants and archive lifecycle', () => {
  it('loads only the selected games and current grants, including on an empty toolbox visit', async () => {
    const full = vi.spyOn(app, 'getLibrary');
    const selectedGames = vi.spyOn(app, 'getGamesById');
    expect(await act({op:'list'})).toEqual({rows:[]});
    expect(selectedGames).toHaveBeenLastCalledWith(profile, []);
    await choose();
    expect(selectedGames).toHaveBeenLastCalledWith(profile, [10]);
    await choose(folder('second'), 30);
    expect(selectedGames).toHaveBeenLastCalledWith(profile, [10, 30]);
    app.setCloudCheck(profile, 10, 'yes');
    expect((await act({op:'list'})).rows.map(r => r.cloud)).toEqual(['yes', 'unknown']);
    await act({op:'forget', appid:10});
    expect((await act({op:'list'})).rows.map(r => r.appid)).toEqual([30]);
    expect(selectedGames).toHaveBeenLastCalledWith(profile, [30]);
    await expect(act({op:'versions',appid:999})).rejects.toThrow('当前档案');
    expect(full).not.toHaveBeenCalled();
  });

  it('requires a fresh preview for each write, validates multi-folder restore, and rolls back even new files', async () => {
    write('old.sav','original');
    write('one.dat','A');
    const other = folder('资料乙');
    fs.writeFileSync(path.join(other,'b.save'),'B');
    await choose();
    await choose(other);
    const before = await scan();
    expect(before.rows[0]).toMatchObject({status:'ready',count:3,bytes:10});
    expect(JSON.stringify(before)).not.toContain(root);
    expect(JSON.stringify(before)).not.toContain(ME);
    expect((await act({op:'backup',ticket:before.ticket!})).rows[0].status).toBe('saved');
    await expect(act({op:'backup',ticket:before.ticket!})).rejects.toThrow('失效');
    const [save] = await list();
    expect(save.kind).toBe('save');
    await act({op:'reveal',appid:10,version:save.id});
    const zip = vi.mocked(host.reveal).mock.calls[0][0];
    expect(zip).toMatch(/\.zip$/);
    expect(zip).not.toContain(ME);
    expect(fs.readFileSync(zip + '.json','utf8')).not.toContain(root);
    write('old.sav','B1');
    fs.unlinkSync(path.join(game,'one.dat'));
    fs.writeFileSync(path.join(other,'b.save'),'B2');
    const first = await inspect(save.id);
    expect(first.preview).toMatchObject({bytes:10,rollbackBytes:4});
    expect(first.preview!.create).toHaveLength(1);
    expect(first.preview!.overwrite).toHaveLength(2);
    write('old.sav','changed');
    await expect(act({op:'restore',ticket:first.ticket!})).rejects.toThrow('预览');
    expect(read('old.sav')).toBe('changed');
    await restore(save.id);
    expect(read('old.sav')).toBe('original');
    expect(read('one.dat')).toBe('A');
    expect(fs.readFileSync(path.join(other,'b.save'),'utf8')).toBe('B');
    const undo = (await list()).find(item => item.kind === 'rollback')!;
    expect((await inspect(undo.id)).preview!.remove).toHaveLength(1);
    await restore(undo.id);
    expect(read('old.sav')).toBe('changed');
    expect(fs.existsSync(path.join(game,'one.dat'))).toBe(false);
    expect(fs.readFileSync(path.join(other,'b.save'),'utf8')).toBe('B2');
    expect((await scan()).rows[0].status).toBe('ready');
    fs.appendFileSync(zip,'tampered');
    await expect(inspect(save.id)).rejects.toThrow('变化');
  });

  it('persists archives across restart but requires re-authorizing the same target', async () => {
    await choose(); write('progress.sav','first');
    expect((await backup()).rows[0].status).toBe('saved');
    const [save] = await list();
    controller = new SaveController(host);
    expect(await list()).toEqual([save]);
    await expect(inspect(save.id)).rejects.toThrow('存档文件夹');
    await choose(folder('wrong'));
    await expect(inspect(save.id)).rejects.toThrow('目标');
    await act({op:'forget',appid:10});
    await choose();
    write('progress.sav','second');
    host.confirm = async () => false;
    await restore(save.id);
    expect(read('progress.sav')).toBe('second');
    host.confirm = async () => true;
    await restore(save.id);
    expect(read('progress.sav')).toBe('first');
  });

  it('fails closed on unknown state, running, or changes after preview, and isolates failures in a batch', async () => {
    await choose(); write('one.sav','A');
    await choose(folder('second'),20); fs.writeFileSync(path.join(selected,'two.bin'),'B');
    await choose(folder('third'),30); fs.writeFileSync(path.join(selected,'three.save'),'C');
    host.state = id => id === 10 ? 'unknown' : id === 20 ? 'running' : 'stopped';
    const limited = await scan();
    expect(limited.rows.map(x=>x.status)).toEqual(['skipped','skipped','ready']);
    host.state = () => 'running';
    expect((await act({op:'backup',ticket:limited.ticket!})).rows[2].status).toBe('skipped');
    host.state = () => 'stopped';
    const preview = await scan();
    write('one.sav','D');
    const done = await act({op:'backup',ticket:preview.ticket!});
    expect(done.rows.map(x=>x.status)).toEqual(['failed','saved','saved']);
    expect(await list()).toEqual([]);
    expect((await act({op:'scan',scope:'selected',selected:[20]})).rows.map(x=>x.status))
      .toEqual(['idle','ready','idle']);
    expect((await act({op:'scan',scope:'no-cloud'})).ticket).toBeUndefined();
    app.setCloudCheck(profile,10,'no');
    const checked = await act({op:'scan',scope:'no-cloud'});
    expect(checked.rows.map(x=>x.status)).toEqual(['ready','skipped','skipped']);
    app.setCloudCheck(profile,10,'unknown');
    expect((await act({op:'backup',ticket:checked.ticket!})).rows[0].status).toBe('failed');
  });

  it('rejects broad, replaced, duplicate, linked, executable and wrong-profile folders', async () => {
    await expect(choose(root)).rejects.toThrow('专用');
    await expect(choose(host.userData)).rejects.toThrow('专用');
    await expect(choose(game,999)).rejects.toThrow('游戏');
    await choose();
    await expect(choose(folder('游戏甲/inside'),20)).rejects.toThrow('重复');
    write('progress.sav','good');
    write('start.exe','bad');
    expect((await scan()).rows[0].status).toBe('failed');
    fs.unlinkSync(path.join(game,'start.exe'));
    fs.linkSync(path.join(game,'progress.sav'),path.join(game,'link.dat'));
    expect((await scan()).rows[0].status).toBe('failed');
    fs.unlinkSync(path.join(game,'link.dat'));
    const preview = await scan();
    fs.renameSync(game,game+'-previous');
    fs.mkdirSync(game);
    write('progress.sav','good');
    const result = await act({op:'backup',ticket:preview.ticket!});
    expect(result.rows[0].status).toBe('failed');
    expect(JSON.stringify(result)).not.toContain(root);
    host.choose = async () => {
      app.importSnapshot(makeSnapshot(OTHER,[makeApp({appid:10})]),{source:'test'});
      app.setActiveProfile(profile);
      return selected;
    };
    await expect(choose(game,20)).rejects.toThrow('切换');
    expect((await act({op:'list'})).rows).toHaveLength(0);
  });

  it('denies a selection whose physical path differs even without a visible link', async () => {
    vi.spyOn(fs.realpathSync, 'native').mockReturnValueOnce(folder('other-location'));
    await expect(choose()).rejects.toThrow('无法确认存档文件夹的实际位置');
    expect((await act({op:'list'})).rows).toEqual([]);
  });

  it('rejects junctions or symbolic links as the selected folder and after selection', async () => {
    const outside = folder('outside');
    fs.writeFileSync(path.join(outside,'secret.sav'),'unrelated');
    const link = path.join(game,'mapped');
    fs.symlinkSync(outside,link,process.platform === 'win32' ? 'junction' : 'dir');
    await expect(choose(link)).rejects.toThrow();
    await choose();
    const result = await scan();
    expect(result.rows[0].status).toBe('failed');
    expect(result.ticket).toBeUndefined();
    expect(fs.readFileSync(path.join(outside,'secret.sav'),'utf8')).toBe('unrelated');
  });

  it('detects a single Steam remote folder and never grants a sibling app or account', async () => {
    const steam = folder('Program Files (x86)/Steam');
    host.steamRoot = () => steam;
    const relative = 'Program Files (x86)/Steam/userdata/' + (BigInt(ME) - 76561197960265728n) + '/';
    const remote = folder(relative+'10/remote');
    fs.writeFileSync(path.join(remote,'test.sav'),'ok');
    await expect(choose(remote,20)).rejects.toThrow('当前账号');
    await expect(choose(folder('Steam/userdata/1/10/remote'))).rejects.toThrow('当前账号');
    await act({op:'locate',appid:10});
    expect((await scan()).rows[0].bytes).toBe(2);
  });

  it('restores the original data on a mid-write failure and verifies the journal is retired', async () => {
    write('1.sav','original-1'); write('2.sav','original-2');
    await choose();
    await backup();
    const [save] = await list();
    write('1.sav','now-1'); write('2.sav','now-2');
    const real = GuardedDirectory.prototype.write;
    vi.spyOn(GuardedDirectory.prototype,'write').mockImplementation(function(this:GuardedDirectory, file,data,replace) {
      if (file === '2.sav') throw Error('模拟第二个文件写入失败');
      real.call(this,file,data,replace);
    });
    await expect(restore(save.id)).rejects.toThrow('第二个');
    expect(read('1.sav')).toBe('now-1');
    expect(read('2.sav')).toBe('now-2');
    expect((await list()).some(x=>x.pending)).toBe(false);
  });

  it('preserves a pending rollback across a restart and only removes it after recovery', async () => {
    write('a.sav','v1');write('b.sav','v1');
    await choose();await backup();
    const [original] = await list();
    write('a.sav','v2');write('b.sav','v2');
    const writeFile = GuardedDirectory.prototype.write;
    let fault = false;
    const spy = vi.spyOn(GuardedDirectory.prototype,'write').mockImplementation(function(this:GuardedDirectory, file,data,replace) {
      if (file === 'b.sav') fault = true;
      if (fault) throw Error('模拟磁盘不可用');
      writeFile.call(this,file,data,replace);
    });
    await expect(restore(original.id)).rejects.toThrow('恢复中断');
    spy.mockRestore();
    controller = new SaveController(host); await choose();
    const pending = (await list()).find(v => v.pending)!;
    await expect(inspect(original.id)).rejects.toThrow('中断');
    expect((await scan()).ticket).toBeUndefined();
    await restore(pending.id);
    expect(read('a.sav')).toBe('v2');
    expect(read('b.sav')).toBe('v2');
    expect((await list()).some(v => v.pending)).toBe(false);
  });

  it('recovers the staged-but-not-linked window after renaming the host, leaving foreign files untouched', async()=>{
    write('kept.sav','kept'); write('new.sav','old');
    await choose(); await backup();
    const [version] = await list();
    fs.unlinkSync(path.join(game,'new.sav'));
    const stage = path.join(game,'.picker-publish');
    const link = fs.linkSync, rm = fs.rmSync;
    const linking = vi.spyOn(fs,'linkSync').mockImplementation((source,dest)=>{
      if (String(dest) === path.join(game,'new.sav')) throw Error('模拟中断');
      link(source,dest);
    });
    const cleanup = vi.spyOn(fs,'rmSync').mockImplementation((file,options)=>{
      if (path.dirname(String(file)) === stage) throw Error('模拟文件占用');
      rm(file,options);
    });
    await expect(restore(version.id)).rejects.toThrow('恢复中断');
    linking.mockRestore();cleanup.mockRestore();
    expect(fs.readdirSync(stage)).toHaveLength(1);
    expect(fs.existsSync(path.join(game,'new.sav'))).toBe(false);
    const foreign = 'f'.repeat(64)+'-00000000-0000-4000-8000-000000000000';
    fs.writeFileSync(path.join(stage,foreign),'unclaimed');
    const moved = path.join(root,'app-new');
    fs.renameSync(host.userData,moved);
    host.deviceId = 'renamed';
    host.userData = moved;
    controller = new SaveController(host);
    await choose();
    const undo = (await list()).find(x=>x.pending)!;
    expect(undo).toBeDefined();
    await restore(undo.id);
    expect(fs.readdirSync(stage)).toEqual([foreign]);
    expect(fs.readFileSync(path.join(stage,foreign),'utf8')).toBe('unclaimed');
    expect((await scan()).rows[0]).toMatchObject({status:'ready',count:1});
    fs.writeFileSync(path.join(stage,'unrelated.txt'),'user');
    expect((await scan()).rows[0].status).toBe('failed');
    expect(fs.readFileSync(path.join(stage,'unrelated.txt'),'utf8')).toBe('user');
  });

  it('falls back on a volume without hard links, cleans its stage and never overwrites a new competing file',async()=>{
    write('a.sav','a');write('b.sav','b');
    await choose();await backup();
    const [version] = await list();
    const link = fs.linkSync;
    let race = false;
    vi.spyOn(fs,'linkSync').mockImplementation((src,dest)=>{
      if (String(dest) === path.join(game,'a.sav')) {
        if (race) write('a.sav','concurrent');
        throw Object.assign(Error('unsupported'),{code:'ENOTSUP'});
      }
      link(src,dest);
    });
    fs.unlinkSync(path.join(game,'a.sav'));
    await restore(version.id);
    expect(read('a.sav')).toBe('a');
    expect(fs.existsSync(path.join(game,'.picker-publish'))).toBe(false);
    const undo = (await list()).find(x=>x.kind === 'rollback')!;
    await restore(undo.id);
    expect(fs.existsSync(path.join(game,'a.sav'))).toBe(false);
    race = true;
    await expect(restore(version.id)).rejects.toThrow();
    expect(read('a.sav')).toBe('concurrent');
    expect(read('b.sav')).toBe('b');
    expect(fs.existsSync(path.join(game,'.picker-publish'))).toBe(false);
  });

  it('retains the recovery journal on a partial exclusive write',async()=>{
    write('a.sav','original');
    await choose();await backup();
    const [version] = await list();
    fs.unlinkSync(path.join(game,'a.sav'));
    const link = fs.linkSync, flush = fs.fsyncSync;
    let fail = false;
    const unavailable = vi.spyOn(fs,'linkSync').mockImplementation((src,dest)=>{
      if (String(dest) === path.join(game,'a.sav')) {
        fail = true;
        throw Object.assign(Error('unsupported'),{code:'EPERM'});
      }
      link(src,dest);
    });
    const failure = vi.spyOn(fs,'fsyncSync').mockImplementation(fd=>{
      if (fail) throw Error('模拟磁盘写入中断');
      return flush(fd);
    });
    await expect(restore(version.id)).rejects.toThrow('恢复中断');
    unavailable.mockRestore();failure.mockRestore();
    const pending = (await list()).find(item=>item.pending)!;
    expect(pending).toBeDefined();
    expect((await inspect(pending.id)).preview!.remove).toHaveLength(1);
    await restore(pending.id);
    expect(fs.existsSync(path.join(game,'a.sav'))).toBe(false);
  });

  it('checks free space on the actual destination and bounds state probes in multi-file restores',async()=>{
    for(let n=0;n<48;n++) write(n+'.sav','original');
    await choose();
    const statfs = fs.statfsSync;
    const space = vi.spyOn(fs,'statfsSync').mockImplementation(((file:string)=>{
      const result = statfs(file);
      return file === game ? {...result,bavail:0} : result;
    }) as typeof fs.statfsSync);
    expect((await backup()).rows[0].status).toBe('saved');
    expect(space.mock.calls.every(([file])=>file !== game)).toBe(true);
    const [version] = await list();
    write('0.sav','new');
    await expect(restore(version.id)).rejects.toThrow('目标盘剩余空间不足');
    expect(read('0.sav')).toBe('new');
    space.mockRestore();
    const stats = vi.spyOn(fs,'statfsSync');
    const state = vi.spyOn(host,'state');
    // Test a fast series of writes deterministically. Time spent syncing the
    // real files to a slow volume must not count as extra probes here.
    const clock = vi.spyOn(performance,'now').mockReturnValue(0);
    try { await restore(version.id); }
    finally { clock.mockRestore(); }
    expect(read('0.sav')).toBe('original');
    expect(state.mock.calls.length).toBeLessThan(16);
    expect(stats.mock.calls.filter(([file])=>file === game)).toHaveLength(1);
    expect(fs.readdirSync(game)).toHaveLength(48);
  },30_000);

  it('stops a slow restore if Steam reports the game running between two writes',async()=>{
    write('a.sav','old-a'); write('b.sav','old-b');
    await choose(); await backup();
    const [version] = await list();
    write('a.sav','new-a'); write('b.sav','new-b');
    const clock = vi.spyOn(performance,'now').mockReturnValue(0);
    const put = GuardedDirectory.prototype.write;
    const writes = vi.spyOn(GuardedDirectory.prototype,'write').mockImplementation(function(this:GuardedDirectory,...args) {
      put.call(this,...args);
      if (args[0] === 'a.sav') {
        clock.mockReturnValue(351);
        host.state = () => 'running';
      }
    });
    try {
      await expect(restore(version.id)).rejects.toThrow('恢复中断');
      expect(read('a.sav')).toBe('old-a');
      expect(read('b.sav')).toBe('new-b');
    } finally {
      clock.mockRestore();
      writes.mockRestore();
      host.state = () => 'stopped';
    }
    const pending = (await list()).find(v=>v.pending)!;
    expect(pending.kind).toBe('rollback');
    await restore(pending.id);
    expect(read('a.sav')).toBe('new-a');
    expect(read('b.sav')).toBe('new-b');
    expect((await list()).some(v=>v.pending)).toBe(false);
  });

  it('allows a restore when an unrelated, previously empty grant is offline',async()=>{
    await choose();write('1.sav','original');
    const unused = folder('unused');
    await choose(unused);
    await backup();
    const [version] = await list();
    fs.rmdirSync(unused);
    write('1.sav','now');
    await restore(version.id);
    expect(read('1.sav')).toBe('original');
    expect(fs.existsSync(unused)).toBe(false);
  });

  it('expires and cancels single-use tickets and checks the current cloud state without reloading a library per game',async()=>{
    await choose();write('1.sav','one');
    await choose(folder('two'),20); fs.writeFileSync(path.join(selected,'2.sav'),'two');
    await choose(folder('three'),30); fs.writeFileSync(path.join(selected,'3.sav'),'three');
    const cancelled = await scan();
    await act({op:'cancel',ticket:cancelled.ticket!});
    await expect(act({op:'backup',ticket:cancelled.ticket!})).rejects.toThrow('失效');
    const old = await scan();
    const clock = vi.spyOn(Date,'now').mockReturnValue(Date.now()+301000);
    await expect(act({op:'backup',ticket:old.ticket!})).rejects.toThrow('失效');
    clock.mockRestore();
    const review = await scan();
    await act({op:'cancel',ticket:old.ticket!});
    const library = vi.spyOn(app,'getLibrary');
    const result = await act({op:'backup',ticket:review.ticket!});
    expect(result.rows.map(r=>r.status)).toEqual(['saved','saved','saved']);
    expect(library).not.toHaveBeenCalled();
    const pending = await inspect((await list())[0].id);
    host.confirm = async()=>{app.setCloudCheck(profile,10,'yes');return true;};
    await expect(act({op:'restore',ticket:pending.ticket!})).rejects.toThrow('失效');
    expect(read('1.sav')).toBe('one');
  });

  it.each(['restore','rollback'])('rejects a same-profile rebuild during the final %s confirmation without writing',async kind=>{
    write('1.sav','original');
    await choose();
    await backup();
    write('1.sav','edited');
    const [first] = await list();
    if (kind === 'rollback') await restore(first.id);
    const before = await list();
    const ref = before.find(v => v.kind === (kind === 'restore' ? 'save' : 'rollback'))!;
    const {ticket} = await inspect(ref.id);
    const value = read('1.sav');
    host.confirm = async () => {
      app.importSnapshot(makeSnapshot(ME,[makeApp({appid:10})]),{source:'test'});
      return true;
    };
    await expect(act({op:'restore',ticket:ticket!})).rejects.toThrow('切换');
    expect(read('1.sav')).toBe(value);
    expect(await act({op:'list'})).toEqual({rows:[]});
    await expect(act({op:'restore',ticket:ticket!})).rejects.toThrow('失效');
    await choose();
    expect(await list()).toEqual(before);
  });

  it('does not accept renderer paths or arbitrary archive names and never grants a stale dialog', async () => {
    await expect(controller.run(profile,{op:'preview',appid:10,version:'../../backup.zip'})).rejects.toThrow();
    await expect(controller.run(profile,{op:'delete'})).rejects.toThrow();
    await expect(controller.run(profile+1,{op:'pick',appid:10})).rejects.toThrow();
    await choose();
    write('1.sav','x');
    host.confirm = async () => { host.current = () => false; return true; };
    await expect(backup()).rejects.toThrow('切换');
    host.current = () => true;
    expect(await list()).toEqual([]);
  });

  it('parses only an explicit, unambiguous Steam Running DWORD', () => {
    expect(parseRunning('key\r\n    Running    REG_DWORD    0x0\r\n')).toBe('stopped');
    expect(parseRunning('    Running    REG_DWORD    0x1')).toBe('running');
    for (const input of ['','0','Running REG_SZ 0x0','NotRunning REG_DWORD 0x0','Running REG_DWORD 0x2',
      'Running REG_DWORD 0x0\nRunning REG_DWORD 0x1']) expect(parseRunning(input)).toBe('unknown');
  });
});
