import { EventEmitter } from 'node:events';
import { createRequire } from 'node:module';
import { expect, it, vi } from 'vitest';

const { captureHiddenWindow } = createRequire(import.meta.url)('../scripts/picker-graphics.mjs');

function fixture() {
  const image = {
    isEmpty: () => false,
    getSize: () => ({ width: 1280, height: 720 }),
    toPNG: () => Buffer.from('bitmap'),
  };
  const page = Object.assign(new EventEmitter(), {
    capturePage: vi.fn(async () => image),
    isOffscreen: (): boolean => true,
    invalidate: vi.fn(),
  });
  const win = { webContents: page, getContentSize: () => [1280, 720] };
  const electron = { BrowserWindow: { getAllWindows: () => [win] } };
  return { image, page, electron };
}

it('正常截图直接使用捕获结果', async () => {
  const { image, page, electron } = fixture();
  expect(await captureHiddenWindow(electron)).toEqual({ png: image.toPNG().toString('base64'), repainted: false });
  expect(page.invalidate).not.toHaveBeenCalled();
});

it('离屏窗口复制画面失败时读取重绘的完整帧', async () => {
  const { image, page, electron } = fixture();
  page.capturePage.mockRejectedValueOnce(Error('UnknownVizError'));
  page.invalidate.mockImplementation(() => {
    page.emit('paint', {}, {}, { ...image, getSize: () => ({ width: 1280, height: 800 }), toPNG: () => Buffer.from('old') });
    page.emit('paint', {}, {}, image);
  });
  expect(await captureHiddenWindow(electron)).toEqual({ png: image.toPNG().toString('base64'), repainted: true });
  expect(page.listenerCount('paint')).toBe(0);
});

it('保留其他错误与非离屏错误，不使用空白或旧尺寸的画面', async () => {
  const { image, page, electron } = fixture();
  page.capturePage.mockRejectedValueOnce(Error('closed'));
  await expect(captureHiddenWindow(electron)).rejects.toThrow('closed');
  page.isOffscreen = () => false;
  page.capturePage.mockRejectedValue(Error('UnknownVizError'));
  await expect(captureHiddenWindow(electron)).rejects.toThrow('UnknownVizError');
  expect(page.invalidate).not.toHaveBeenCalled();
  page.isOffscreen = () => true;
  page.invalidate.mockImplementation(() => page.emit('paint', {}, {}, image));
  image.isEmpty = () => true;
  await expect(captureHiddenWindow(electron)).rejects.toThrow('Empty hidden window');
  image.isEmpty = () => false;
  image.getSize = () => ({ width: 1280, height: 800 });
  await expect(captureHiddenWindow(electron, 5)).rejects.toThrow('last frame 1280x800');
  expect(page.listenerCount('paint')).toBe(0);
});

it('离屏重绘超时或请求失败时移除监听并让检查失败', async () => {
  const { page, electron } = fixture();
  page.capturePage.mockRejectedValue(Error('UnknownVizError'));
  await expect(captureHiddenWindow(electron, 5)).rejects.toThrow('timed out');
  expect(page.listenerCount('paint')).toBe(0);
  page.invalidate.mockImplementationOnce(() => { throw Error('destroyed'); });
  await expect(captureHiddenWindow(electron)).rejects.toThrow('destroyed');
  expect(page.listenerCount('paint')).toBe(0);
});
