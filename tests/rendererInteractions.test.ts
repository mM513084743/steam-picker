import { useLayoutEffect, useRef } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Modal } from '../src/renderer/components/Modal';
import { EndfieldPassCanvas } from '../src/renderer/pages/EndfieldPassCanvas';
import { makeGame } from './helpers';

// Run the components' real handlers and layout cleanups without a display server.
vi.mock('react', async (original) => ({
  ...await original<typeof import('react')>(),
  useRef: vi.fn(),
  useLayoutEffect: vi.fn(),
}));

function mount<T>(node: unknown, render: () => T) {
  vi.mocked(useRef).mockReturnValueOnce({ current: node });
  const element = render();
  const cleanup = vi.mocked(useLayoutEffect).mock.lastCall![0]();
  return { element, unmount: () => cleanup?.() };
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

describe('通用弹窗', () => {
  class Control extends EventTarget {
    isConnected = true;
    tabIndex = 0;
    disabled = false;
    visible = true;
    constructor(readonly owner?: Dialog) { super(); }
    closest(selector: string) { return selector === '[inert]' ? null : this.owner; }
    matches(selector: string) { return selector === ':disabled' && this.disabled; }
    checkVisibility() { return this.visible; }
    focus() { dom.activeElement = this; }
  }

  const dom = { activeElement: new Control(), body: new Control() };
  class Dialog extends Control {
    open = false;
    controls = [new Control(this), new Control(this), new Control(this), new Control(this)];
    querySelectorAll() { return this.controls; }
    contains(el: Control) { return el.owner === this; }
    showModal() { this.open = true; this.controls[0].focus(); }
    close() { this.open = false; dom.body.focus(); }
  }

  function open(returnTo?: Control) {
    vi.stubGlobal('HTMLElement', Control);
    vi.stubGlobal('document', dom);
    const dialog = new Dialog();
    const onClose = vi.fn();
    const { element, unmount } = mount(dialog, () => Modal({
      title: '检查更新', children: null, onClose,
      returnFocusRef: returnTo ? { current: returnTo as unknown as HTMLElement } : undefined,
    }));
    const event = (target: Control = dialog) => ({
      currentTarget: dialog, target, stopPropagation: vi.fn(), preventDefault: vi.fn(),
    });
    expect(element.type).toBe('dialog');
    return { dialog, onClose, event, handlers: element.props, unmount };
  }

  it('打开聚焦，Tab 和 Shift+Tab 仅在首尾折返，略过隐藏和禁用控件', () => {
    const { dialog, event, handlers, unmount } = open();
    const [first, last, hidden, disabled] = dialog.controls;
    hidden.visible = false;
    disabled.disabled = true;
    expect(dialog.open).toBe(true);
    expect(dom.activeElement).toBe(first);
    const forward = { ...event(first), key: 'Tab', shiftKey: false };
    handlers.onKeyDown(forward);
    expect(forward.preventDefault).not.toHaveBeenCalled();
    handlers.onKeyDown({ ...event(first), key: 'Tab', shiftKey: true });
    expect(dom.activeElement).toBe(last);
    handlers.onKeyDown({ ...event(last), key: 'Tab', shiftKey: false });
    expect(dom.activeElement).toBe(first);
    unmount();
  });

  it('Esc 只请求顶层关闭，点击内容不关闭，点击遮罩关闭并按层返焦', async () => {
    const trigger = new Control();
    trigger.focus();
    const outer = open();
    const childTrigger = outer.dialog.controls[1];
    childTrigger.focus();
    const inner = open();
    const cancel = inner.event();
    inner.handlers.onCancel(cancel);
    expect(cancel.preventDefault).toHaveBeenCalledOnce();
    expect(cancel.stopPropagation).toHaveBeenCalledOnce();
    expect(inner.onClose).toHaveBeenCalledOnce();
    expect(inner.dialog.open).toBe(true);
    outer.handlers.onCancel(outer.event(inner.dialog));
    outer.handlers.onClick(outer.event(childTrigger));
    expect(outer.onClose).not.toHaveBeenCalled();
    inner.unmount();
    await Promise.resolve();
    expect(dom.activeElement).toBe(childTrigger);
    outer.handlers.onClick(outer.event());
    expect(outer.onClose).toHaveBeenCalledOnce();
    outer.unmount();
    await Promise.resolve();
    expect(outer.dialog.open).toBe(false);
    expect(dom.activeElement).toBe(trigger);
  });

  it('异步打开时优先返回指定按钮，触发元素移除时不强行聚焦', async () => {
    const version = new Control();
    dom.body.focus();
    open(version).unmount();
    await Promise.resolve();
    expect(dom.activeElement).toBe(version);
    const next = open();
    version.isConnected = false;
    next.unmount();
    await Promise.resolve();
    expect(dom.activeElement).toBe(dom.body);
  });

  it('原生子面板先卸载再 close 时给父层恢复焦点', async () => {
    const outer = open();
    const trigger = outer.dialog.controls[0];
    const panel = new Dialog();
    panel.showModal();
    outer.handlers.onBlur({ ...outer.event(trigger), relatedTarget: panel.controls[0] });
    panel.close();
    panel.dispatchEvent(new Event('beforetoggle'));
    await Promise.resolve();
    expect(dom.activeElement).toBe(trigger);
    outer.unmount();
  });
});

describe('终末地通行证', () => {
  function pass() {
    const context = { isContextLost: vi.fn(() => false), reset: vi.fn() };
    const canvas = Object.assign(new EventTarget(), {
      width: 590, height: 1180, dataset: {} as DOMStringMap,
      getContext: vi.fn<() => typeof context | null>(() => context),
    });
    const draw = vi.fn();
    const images: ImageStub[] = [];
    class ImageStub {
      complete = false;
      naturalWidth = 0;
      src = '';
      onload: (() => void) | null = null;
      onerror: (() => void) | null = null;
      constructor() { images.push(this); }
      load() { this.complete = true; this.naturalWidth = 590; this.onload?.(); }
    }
    vi.stubGlobal('Image', ImageStub);
    vi.stubGlobal('window', { HKR_RENDERER: { renderArknightsPass: draw } });
    function start(appid: number) {
      const task = mount(canvas, () => EndfieldPassCanvas({ game: makeGame({ appid }), index: 0 }));
      return { image: images.at(-1)!, ...task };
    }
    return { canvas, context, draw, start };
  }

  it('按布局尺寸和屏幕倍率绘制，操作栏只挪开底部印记，卸载后停止监听', () => {
    const { canvas, draw, start } = pass();
    const frame = { getBoundingClientRect: () => ({ width: 199.5, height: 399 }) };
    const card = Object.assign(new EventTarget(), {
      querySelector: () => ({ offsetHeight: 32 }), matches: vi.fn(() => false),
    });
    Object.assign(canvas, { parentElement: frame, closest: () => card });
    const media = new EventTarget();
    const matchMedia = vi.fn(() => media);
    Object.assign(window, { devicePixelRatio: 1, matchMedia });
    const disconnect = vi.fn();
    let resize: (entries: { contentRect: { width: number; height: number } }[]) => void;
    vi.stubGlobal('ResizeObserver', class {
      constructor(callback: typeof resize) { resize = callback; }
      observe(target: unknown) { expect(target).toBe(frame); }
      disconnect = disconnect;
    });

    const task = start(1);
    task.image.load();
    expect([canvas.width, canvas.height]).toEqual([399, 798]);
    expect(draw.mock.lastCall![3]).toMatchObject({ displayWidth: 200, serial: '001', actionInset: 0 });
    expect(draw.mock.lastCall![5]).toMatchObject({ screenMode: true, isPrint: false });
    Object.assign(window, { devicePixelRatio: 1.5 });
    media.dispatchEvent(new Event('change'));
    expect(matchMedia).toHaveBeenLastCalledWith('(resolution: 1.5dppx)');
    expect([canvas.width, canvas.height]).toEqual([299, 599]);
    card.matches.mockReturnValue(true);
    card.dispatchEvent(new Event('focusin'));
    expect(draw.mock.lastCall![3].actionInset).toBe(95);
    expect([canvas.width, canvas.height]).toEqual([299, 599]);
    card.matches.mockReturnValue(false);
    card.dispatchEvent(new Event('focusout'));
    expect(draw.mock.lastCall![3].actionInset).toBe(0);
    resize!([{ contentRect: { width: 900, height: 1800 } }]);
    expect([canvas.width, canvas.height]).toEqual([1180, 2360]);

    task.unmount();
    expect(disconnect).toHaveBeenCalledOnce();
    media.dispatchEvent(new Event('change'));
    expect(matchMedia).toHaveBeenCalledTimes(2);
    expect(canvas.dataset.rendered).toBeUndefined();
  });

  it('慢图保持普通卡面，海报失败后横图绘制成功才替换，切图和卸载清除标记', () => {
    const { canvas, draw, start } = pass();
    const first = start(1);
    expect(canvas.dataset.rendered).toBeUndefined();
    expect(first.image.src).toBe('steamcover://poster/1');
    first.image.onerror!();
    expect(first.image.src).toBe('steamcover://capsule/1');
    expect(draw).not.toHaveBeenCalled();
    first.image.load();
    expect(draw).toHaveBeenCalledOnce();
    expect(canvas.dataset.rendered).toBe('true');
    const late = first.image.onload!;
    first.unmount();
    expect(canvas.dataset.rendered).toBeUndefined();
    const second = start(2);
    late();
    expect(canvas.dataset.rendered).toBeUndefined();
    expect(draw).toHaveBeenCalledOnce();
    second.image.load();
    expect(canvas.dataset.rendered).toBe('true');
    second.unmount();
    expect(canvas.dataset.rendered).toBeUndefined();
  });

  it('两种图片都失败或渲染器缺失时不绘制空通行证', () => {
    const { canvas, draw, start } = pass();
    const first = start(1);
    first.image.onerror!();
    first.image.onerror!();
    canvas.dispatchEvent(new Event('contextrestored'));
    expect(draw).not.toHaveBeenCalled();
    expect(canvas.dataset.rendered).toBeUndefined();
    first.unmount();
    vi.stubGlobal('window', {});
    start(2).unmount();
    expect(canvas.dataset.rendered).toBeUndefined();
  });

  it('2D 上下文不可用、抛错或绘制不完整时保留普通卡面', () => {
    const { canvas, draw, start } = pass();
    canvas.getContext.mockReturnValueOnce(null).mockImplementationOnce(() => { throw Error('context'); });
    draw.mockImplementationOnce(() => { throw Error('draw'); });
    for (const id of [1, 2, 3]) {
      const task = start(id);
      task.image.load();
      expect(canvas.dataset.rendered).toBeUndefined();
      task.unmount();
    }
    expect(draw).toHaveBeenCalledOnce();
  });

  it('上下文丢失撤回标记，恢复后重绘，卸载后不能复活', () => {
    const { canvas, context, draw, start } = pass();
    const task = start(1);
    task.image.load();
    context.isContextLost.mockReturnValue(true);
    canvas.dispatchEvent(new Event('contextlost'));
    expect(canvas.dataset.rendered).toBeUndefined();
    context.isContextLost.mockReturnValue(false);
    canvas.dispatchEvent(new Event('contextrestored'));
    expect(canvas.dataset.rendered).toBe('true');
    task.unmount();
    canvas.dispatchEvent(new Event('contextrestored'));
    expect(draw).toHaveBeenCalledTimes(2);
    expect(canvas.dataset.rendered).toBeUndefined();
  });
});
