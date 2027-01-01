import { afterEach, describe, expect, it, vi } from 'vitest';
import { createShelfFrameQueue } from '../src/renderer/shelf/frameQueue';
import { createShelfPresentation, waitForShelfFrame } from '../src/renderer/shelf/waitForShelfFrame';
import { emptyGroup } from '../src/core/groups';
import { songCardRect } from '../vendor/rhine/viewport-layout';
import { shelfGroups, validSelection, moveFocus, moveInPlaylist, sameShelf, shelfTheme } from '../src/renderer/shelf/bridge';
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
  it('组内只在可见结果中循环，空结果和横向按键不越界',()=>{
    const visible = [{appid:12},{appid:72},{appid:99}];
    expect(moveInPlaylist(visible,12,'ArrowUp')).toBe(99);
    expect(moveInPlaylist(visible,12,'ArrowDown')).toBe(72);
    expect(moveInPlaylist(visible,99,'ArrowDown')).toBe(12);
    expect(moveInPlaylist(visible,72,'End')).toBe(99);
    expect(moveInPlaylist(visible,72,'Home')).toBe(12);
    expect(moveInPlaylist(visible,36,'ArrowDown')).toBe(12);
    expect(moveInPlaylist(visible,12,'ArrowRight')).toBeUndefined();
    expect(moveInPlaylist([],12,'ArrowUp')).toBeUndefined();
    expect(moveInPlaylist([visible[1]],72,'ArrowDown')).toBe(72);
  });
  it('评分变化不会重置镜头，分组、顺序或显示字段变化会刷新',()=>{
    const again = structuredClone(groups);
    expect(sameShelf(groups,again)).toBe(true);
    const projected = (positive:number) => shelfGroups([{...emptyGroup(),id:1}],
      new Map([[1,new Set([12])]]),[{...games[0],metadata:{positive}}]);
    expect(sameShelf(projected(60),projected(65))).toBe(true);
    expect(sameShelf(groups,again.slice(1))).toBe(false);
    expect(sameShelf(groups,[...again].reverse())).toBe(false);
    again[0].games.reverse();
    expect(sameShelf(groups,again)).toBe(false);
    again[0].games.reverse();
    again[0].games[0].title = '新别名';
    expect(sameShelf(groups,again)).toBe(false);
    again[0].games.pop();
    expect(sameShelf(groups,again)).toBe(false);
  });
  it('歌单相机在窄窗、竖屏和超宽屏都给右侧名单留出空间',()=>{
    for (const [width,height] of [[960,680],[1140,720],[1120,1220],[1920,1080],[2600,900]]) {
      const rect = songCardRect(width,height,10,4.45,3.35);
      expect(rect.x + rect.width / 2).toBeLessThan(width * 0.44);
      expect(rect.x - rect.width / 2).toBeGreaterThan(0);
      expect(rect.width / rect.height).toBeCloseTo(4.45 / 3.35);
    }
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
    expect(records[35].positionInGroup).toBe(36);
    expect(records[1600].positionInGroup).toBe(1);
    for (const i of [0,35,1599,1600]) expect(fileAtSlot(fileLocation(i).slot)).toBe(i);
    setGroups([groups[1]]);
    expect(records.map(r=>r.album.appid)).toEqual([36]);
    expect(columnFiles(1)).toEqual([]);
  });
});

describe('收藏架画面就绪期限', () => {
  afterEach(() => { vi.useRealTimers(); });

  it('首次加载与特写共用原有的 18 秒期限，完成或换选时取消旧计时', () => {
    vi.useFakeTimers();
    const page = Object.assign(new EventTarget(), { hidden:false });
    const fail = vi.fn();
    const cancel = waitForShelfFrame(fail, page);
    vi.advanceTimersByTime(17_000);
    cancel();
    waitForShelfFrame(fail, page);
    vi.advanceTimersByTime(17_999);
    expect(fail).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(fail).toHaveBeenCalledOnce();
    page.dispatchEvent(new Event('visibilitychange'));
    vi.advanceTimersByTime(30_000);
    expect(fail).toHaveBeenCalledOnce();
  });

  it('返回同一游戏后旧帧不能解除新等待，最新帧只完成一次', () => {
    vi.useFakeTimers();
    const page = Object.assign(new EventTarget(), { hidden:false });
    const fail = vi.fn(), waiting = vi.fn(), show = vi.fn();
    const view = createShelfPresentation(fail, waiting, page);
    view.start();
    const first = view.afterFrame(show)!;
    view.start();
    const second = view.afterFrame(show)!;
    view.start();
    const last = view.afterFrame(show)!;
    vi.advanceTimersByTime(999);
    expect(waiting).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    first();
    second();
    expect(view.pending).toBe(true);
    expect(show).not.toHaveBeenCalled();
    expect(waiting.mock.calls).toEqual([[true]]);
    last();
    last();
    vi.advanceTimersByTime(18_000);
    expect(show).toHaveBeenCalledOnce();
    expect(waiting.mock.calls).toEqual([[true], [false]]);
    expect(fail).not.toHaveBeenCalled();
    expect(view.pending).toBe(false);
  });

  it('隐藏时不提示，恢复后卡住才回退，超时或卸载后的帧不能恢复旧状态', () => {
    vi.useFakeTimers();
    const page = Object.assign(new EventTarget(), { hidden:true });
    const fail = vi.fn(), waiting = vi.fn(), show = vi.fn();
    const view = createShelfPresentation(fail, waiting, page);
    view.start();
    const stale = view.afterFrame(show)!;
    vi.advanceTimersByTime(60_000);
    expect(waiting).not.toHaveBeenCalled();
    page.hidden = false;
    page.dispatchEvent(new Event('visibilitychange'));
    vi.advanceTimersByTime(18_000);
    stale();
    view.start();
    const detached = view.afterFrame(show)!;
    view.cancel();
    detached();
    vi.advanceTimersByTime(30_000);
    expect(fail).toHaveBeenCalledOnce();
    expect(show).not.toHaveBeenCalled();
    expect(waiting.mock.calls).toEqual([[true], [false]]);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('窗口最小化不报错，回到前台重新等待，卸载后不再触发回退', () => {
    vi.useFakeTimers();
    const page = Object.assign(new EventTarget(), { hidden:false });
    const fail = vi.fn();
    const cancel = waitForShelfFrame(fail, page);
    vi.advanceTimersByTime(16_000);
    page.hidden = true;
    page.dispatchEvent(new Event('visibilitychange'));
    vi.advanceTimersByTime(300_000);
    page.hidden = false;
    page.dispatchEvent(new Event('visibilitychange'));
    vi.advanceTimersByTime(17_999);
    expect(fail).not.toHaveBeenCalled();
    cancel();
    page.dispatchEvent(new Event('visibilitychange'));
    vi.advanceTimersByTime(30_000);
    expect(fail).not.toHaveBeenCalled();
  });
});

describe('收藏架绘制队列', () => {
  function setup() {
    const gl = {
      SYNC_GPU_COMMANDS_COMPLETE: 0x9117 as const,
      TIMEOUT_EXPIRED: 0x911b as const,
      WAIT_FAILED: 0x911d as const,
      fenceSync: vi.fn((): WebGLSync | null => ({})),
      clientWaitSync: vi.fn((): number => 0x911a),
      deleteSync: vi.fn(),
    };
    const draw = vi.fn();
    return { gl, draw, ...createShelfFrameQueue(gl, draw) };
  }

  it('首帧卡住时不再排队或阻塞等待，恢复后只更新到当前时刻', () => {
    const { gl, draw, update, dispose } = setup();
    gl.clientWaitSync.mockReturnValue(gl.TIMEOUT_EXPIRED);
    expect(update(0)).toBe(true);
    const first = gl.fenceSync.mock.results[0].value;
    for (let ms = 16; ms < 18_000; ms += 16) expect(update(ms)).toBe(false);
    expect(gl.clientWaitSync).toHaveBeenLastCalledWith(first, 0, 0);
    expect(gl.fenceSync).toHaveBeenCalledWith(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
    expect(draw).toHaveBeenCalledOnce();
    gl.clientWaitSync.mockReturnValueOnce(0x911c);
    expect(update(18_000)).toBe(true);
    expect(draw.mock.calls).toEqual([[0], [18]]);
    expect(gl.deleteSync).toHaveBeenCalledWith(first);
    expect(update(18_016)).toBe(false);
    dispose();
    dispose();
    expect(gl.deleteSync).toHaveBeenCalledTimes(2);
  });

  it('正常绘制不漏帧，短暂繁忙最多排三帧，积压时收回到一帧', () => {
    const { gl, draw, update, dispose } = setup();
    for (let ms = 0; ms < 1920; ms += 16) expect(update(ms)).toBe(true);
    gl.clientWaitSync.mockReturnValue(gl.TIMEOUT_EXPIRED);
    expect(update(1920)).toBe(true);
    expect(update(1936)).toBe(true);
    expect(update(1952)).toBe(false);
    expect(draw).toHaveBeenCalledTimes(122);
    gl.clientWaitSync.mockReturnValueOnce(0x911c).mockReturnValueOnce(0x911c);
    expect(update(2036)).toBe(false);
    gl.clientWaitSync.mockReturnValue(0x911a);
    expect(update(2052)).toBe(true);
    dispose();
    expect(gl.deleteSync).toHaveBeenCalledTimes(123);
    expect(new Set(gl.deleteSync.mock.calls.map(([fence]) => fence)).size).toBe(123);
  });

  it('两帧之间长时间挂起，回来后不再向未完成的队列追加', () => {
    const { gl, draw, update, dispose } = setup();
    update(0);
    update(16);
    gl.clientWaitSync.mockReturnValue(gl.TIMEOUT_EXPIRED);
    expect(update(116)).toBe(false);
    expect(draw).toHaveBeenCalledTimes(2);
    dispose();
  });

  it('目标画面已提交但一直未完成时，仍按原定的 18 秒回退', () => {
    vi.useFakeTimers();
    try {
      const { gl, draw, update, dispose } = setup();
      const fail = vi.fn();
      const cancel = waitForShelfFrame(fail, Object.assign(new EventTarget(), { hidden:false }));
      draw.mockReturnValueOnce(cancel);
      gl.clientWaitSync.mockReturnValue(gl.TIMEOUT_EXPIRED);
      update(0);
      update(1000);
      vi.advanceTimersByTime(18_000);
      expect(fail).toHaveBeenCalledOnce();
      dispose();
    } finally {
      vi.useRealTimers();
    }
  });

  it('对应帧完成后才通知一次，随后排队的帧未完成就卸载时不通知', () => {
    const { gl, draw, update, dispose } = setup();
    const first = vi.fn(), second = vi.fn();
    draw.mockReturnValueOnce(first).mockReturnValueOnce(second);
    update(0);
    gl.clientWaitSync.mockReturnValueOnce(gl.TIMEOUT_EXPIRED);
    update(16);
    expect(first).not.toHaveBeenCalled();
    update(32);
    gl.clientWaitSync.mockReturnValue(gl.TIMEOUT_EXPIRED);
    update(48);
    update(64);
    dispose();
    expect(first).toHaveBeenCalledOnce();
    expect(second).not.toHaveBeenCalled();
  });

  it('图形上下文不再可用时交给现有回退流程，卸载不重复释放', () => {
    const { gl, draw, update, dispose } = setup();
    const complete = vi.fn();
    draw.mockReturnValueOnce(complete);
    update(0);
    gl.clientWaitSync.mockReturnValue(gl.WAIT_FAILED);
    expect(() => update(16)).toThrow(/frame check/);
    expect(complete).not.toHaveBeenCalled();
    dispose();
    expect(gl.deleteSync).toHaveBeenCalledOnce();
    const lost = setup();
    lost.gl.fenceSync.mockReturnValue(null);
    expect(() => lost.update(0)).toThrow(/fence/);
    lost.dispose();
    expect(lost.gl.deleteSync).not.toHaveBeenCalled();
  });
});
