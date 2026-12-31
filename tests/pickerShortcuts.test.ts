import { describe, expect, it, vi } from 'vitest';
import { handlePickerKey } from '../src/renderer/pages/pickerShortcuts';

const event = (key: string) => ({
  key, code: key === ' ' ? 'Space' : '', preventDefault: vi.fn(),
  ctrlKey:false, repeat:false, altKey:false, metaKey:false,
});
const handlers = () => ({
  blocked:false, poster:false, revealing:false, final:false,
  openHelp:vi.fn(), skip:vi.fn(), cancel:vi.fn(), undo:vi.fn(), draw:vi.fn(),
  move:vi.fn(), decide:vi.fn(), choose:vi.fn(),
});

describe('完整模式的按键分派', () => {
  it('按钮保留原生空格，忙态、重复按键和修饰键不会抽卡或消费按键', () => {
    const actions = handlers();
    const space = event(' ');
    handlePickerKey(space, actions, true);
    handlePickerKey(space, { ...actions, blocked:true });
    handlePickerKey(space, { ...actions, final:true });
    for (const field of ['repeat', 'ctrlKey', 'altKey', 'metaKey']) {
      handlePickerKey({ ...space, [field]:true }, actions);
    }
    expect(space.preventDefault).not.toHaveBeenCalled();
    expect(actions.draw).not.toHaveBeenCalled();
    handlePickerKey(space, actions);
    expect(actions.draw).toHaveBeenCalledOnce();
    expect(space.preventDefault).toHaveBeenCalledOnce();
  });

  it('从海报和结果的沉浸按钮按空格仅触发原生点击，弹窗期间不再抽卡', () => {
    for (const poster of [true, false]) {
      const actions = { ...handlers(), poster };
      const space = event(' ');
      handlePickerKey(space, actions, true);
      handlePickerKey(space, { ...actions, revealing: true }, true);
      handlePickerKey(space, { ...actions, blocked: true });
      expect(actions.skip).not.toHaveBeenCalled();
      expect(space.preventDefault).not.toHaveBeenCalled();
      expect(actions.draw).not.toHaveBeenCalled();
    }
  });

  it('演出中的空格和 Escape 只结束演出，确认页保留返回、帮助和撤销', () => {
    const actions = handlers();
    for (const key of [' ', 'Escape']) handlePickerKey(event(key), { ...actions, revealing:true });
    expect(actions.skip).toHaveBeenCalledTimes(2);
    expect(actions.cancel).not.toHaveBeenCalled();
    const final = { ...actions, final:true };
    for (const key of ['Escape', '?', 'r', '0', 'ArrowLeft', ' ']) handlePickerKey(event(key), final);
    handlePickerKey({ ...event('Z'), ctrlKey:true }, final);
    expect(actions.undo).toHaveBeenCalledOnce();
    expect(actions.cancel).toHaveBeenCalledOnce();
    expect(actions.openHelp).toHaveBeenCalledOnce();
    for (const fn of [actions.choose, actions.move, actions.decide, actions.draw]) expect(fn).not.toHaveBeenCalled();
  });

  it('海报只切池，出卡后左右回看、R 帮选、0 对应第十款', () => {
    const actions = handlers();
    for (const key of ['ArrowLeft', 'ArrowRight', 'R', '1', '0']) handlePickerKey(event(key), { ...actions, poster:true });
    expect(actions.move.mock.calls).toEqual([[-1], [1]]);
    expect(actions.decide).not.toHaveBeenCalled();
    expect(actions.choose).not.toHaveBeenCalled();
    for (const key of ['ArrowRight', 'r', '1', '9', '0']) handlePickerKey(event(key), actions);
    expect(actions.move.mock.calls).toEqual([[-1], [1], [1]]);
    expect(actions.decide).toHaveBeenCalledOnce();
    expect(actions.choose.mock.calls).toEqual([[0], [8], [9]]);
  });
});
