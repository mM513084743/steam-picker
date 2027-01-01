import { afterEach, describe, expect, it, vi } from 'vitest';
import { createStagePainter } from '../src/renderer/fx/stageBackdrop';

const themes = ['dark', 'light'];
const root = 'file:///test/fx-assets/prism-holo-pack/';

function sourceImages(decode = () => Promise.resolve()) {
  const images: ImageStub[] = [];
  class ImageStub {
    complete = false;
    naturalWidth = 1920;
    naturalHeight = 1080;
    src = '';
    decode = decode;
    constructor() { images.push(this); }
  }
  vi.stubGlobal('Image', ImageStub);
  return images;
}

function frame(context = true) {
  const view = new EventTarget();
  const slots = themes.map(theme => ({
    src: '', isConnected: true, className: 'stage-backdrop-img stage-backdrop-' + theme,
    dataset: { src: 'assets/brand/stage-optical-' + theme + '.webp' },
    replaceWith: vi.fn(),
  }));
  function canvas() {
    return Object.assign(new EventTarget(), {
      className: '', width: 0, height: 0, isConnected: true,
      getContext: () => context ? { drawImage } : null, replaceWith: vi.fn(),
    });
  }
  const drawImage = vi.fn();
  const surfaces: ReturnType<typeof canvas>[] = [];
  const doc = {
    baseURI: root + 'index.html?embed=1', defaultView: view,
    querySelectorAll: () => slots.filter(img => img.dataset.src),
    createElement: () => {
      const surface = canvas();
      surfaces.push(surface);
      return surface;
    },
  } as unknown as Document;
  return { doc, slots, surfaces, drawImage, hide: () => view.dispatchEvent(new Event('pagehide')) };
}

afterEach(() => vi.unstubAllGlobals());

describe('沉浸舞台的明暗背景', () => {
  it('同一选卡页只加载两份原图，每次退出释放本次画布', async () => {
    const images = sourceImages();
    const paint = createStagePainter();
    for (let i = 0; i < 20; i++) {
      const f = frame();
      paint(f.doc);
      paint(f.doc);
      await Promise.resolve();
      expect(images).toHaveLength(2);
      expect(f.surfaces).toHaveLength(2);
      for (const [j, theme] of themes.entries()) {
        expect(images[j].src).toBe(root + 'assets/brand/stage-optical-' + theme + '.webp');
        expect(f.surfaces[j]).toMatchObject({ width:1920, height:1080, className:f.slots[j].className });
        expect(f.slots[j].replaceWith).toHaveBeenCalledWith(f.surfaces[j]);
        expect(f.drawImage.mock.calls[j][0]).toBe(images[j]);
        images[j].complete = true;
      }
      f.hide();
      expect(f.surfaces.map(s => s.width)).toEqual([0, 0]);
    }
    createStagePainter()(frame().doc);
    await Promise.resolve();
    expect(images).toHaveLength(4);
  });

  it('很快退出后，迟到的解码只绘制在仍打开的舞台', async () => {
    let finish!: () => void;
    const decoding = new Promise<void>(resolve => { finish = resolve; });
    const images = sourceImages(() => decoding);
    const paint = createStagePainter();
    const first = frame();
    const second = frame();
    paint(first.doc);
    first.hide();
    paint(second.doc);
    finish();
    await decoding;
    expect(first.surfaces).toEqual([]);
    expect(first.slots.every(slot => !slot.src)).toBe(true);
    expect(second.drawImage).toHaveBeenCalledTimes(2);
    expect(images).toHaveLength(2);
  });

  it('解码失败回到普通图片，下一次打开会重试', async () => {
    const images = sourceImages(vi.fn().mockRejectedValueOnce(Error('decode')).mockResolvedValue(undefined));
    const paint = createStagePainter();
    const f = frame();
    paint(f.doc);
    await Promise.resolve();
    expect(f.slots[0].src).toBe(images[0].src);
    expect(f.drawImage).toHaveBeenCalledTimes(1);
    const next = frame();
    paint(next.doc);
    await Promise.resolve();
    expect(images).toHaveLength(3);
    expect(next.drawImage).toHaveBeenCalledTimes(2);
  });

  it('画布不可用或丢失时保留原图，已关闭的舞台不会重新加载', async () => {
    const images = sourceImages();
    const paint = createStagePainter();
    const fallback = frame(false);
    paint(fallback.doc);
    await Promise.resolve();
    expect(fallback.slots.map(s => s.src)).toEqual(images.map(s => s.src));
    const f = frame();
    paint(f.doc);
    await Promise.resolve();
    f.surfaces[0].dispatchEvent(new Event('contextlost'));
    expect(f.surfaces[0].replaceWith).toHaveBeenCalledWith(f.slots[0]);
    expect(f.slots[0].src).toBe(images[0].src);
    expect(f.surfaces[0].width).toBe(0);
    f.hide();
    f.surfaces[1].dispatchEvent(new Event('contextlost'));
    expect(f.slots[1].src).toBe('');
    expect(f.surfaces[1].replaceWith).not.toHaveBeenCalled();
  });
});
