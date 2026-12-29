import { afterEach, expect, it, vi } from 'vitest';

// Exercise the actual routing, timers and voice cleanup without a sound device.
async function fixture(theme: string) {
  vi.useFakeTimers();
  vi.resetModules();
  const played: { name: string; rate: number; start: number; stop: ReturnType<typeof vi.fn> }[] = [];
  const param = () => ({
    value: 0, setValueAtTime() {}, setTargetAtTime() {}, cancelScheduledValues() {}, exponentialRampToValueAtTime() {},
  });
  const connect = (dest: unknown) => dest;
  class Context {
    get currentTime() { return Date.now() / 1000; }
    createGain() { return { gain: param(), connect }; }
    createBiquadFilter() { return { frequency: param(), Q: param(), gain: param(), connect }; }
    createBufferSource() {
      return {
        buffer: '', playbackRate: param(), connect, disconnect() {}, stop: vi.fn(),
        start() {
          played.push({ name: this.buffer, rate: this.playbackRate.value, start: Date.now(), stop: this.stop });
        },
      };
    }
    createOscillator() {
      return { ...this.createBufferSource(), frequency: param(), buffer: 'latch' };
    }
    async decodeAudioData(data: ArrayBuffer) { return new TextDecoder().decode(data); }
  }
  vi.stubGlobal('window', { AudioContext: Context, setTimeout, clearTimeout });
  vi.stubGlobal('fetch', async (url: string) => ({
    ok: true, arrayBuffer: async () => new TextEncoder().encode(url.replace('./fx-assets/', '')).buffer,
  }));
  const { soundEngine: engine } = await import('../src/renderer/fx/soundEngine.js');
  engine.setTheme(theme);
  engine.setEnabled(true);
  return { engine, played, names: () => played.map(v => v.name) };
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

it('像素的按键、翻牌、开包和揭晓使用原版四个录音与原速率', async () => {
  const { engine, names, played } = await fixture('balatro');
  engine.playUiClick('balatro');
  engine.playCardFlip('balatro');
  engine.playThemeStage('balatro', 'open');
  engine.playThemeStage('balatro', 'reveal');
  await vi.advanceTimersByTimeAsync(1);
  expect(names()).toEqual(['press', 'snap', 'start', 'level-up'].map(n => 'sfx-cc0/balatro/' + n + '.mp3'));
  expect(played.map(s => s.rate)).toEqual([1.06, 1.06, 1.06, 1.06]);
});

it.each([
  { theme: 'endfield', click: 'ef-click', flip: 'ef-flip', open: ['ef-lock', 'ef-metal'], reveal: ['ef-switch', 'ef-latch'], delays: [240, 140] },
  { theme: 'rhine', click: 'rl-click', flip: 'rl-flip', open: ['rl-gslide', 'rl-pslide'], reveal: ['rl-unlock', 'rl-gtouch'], delays: [220, 220] },
])('$theme 保留两层声效、机械锁扣与原触发时差', async ({ theme, click, flip, open, reveal, delays }) => {
  const { engine, played, names } = await fixture(theme);
  engine.playUiClick(theme);
  await vi.advanceTimersByTimeAsync(1);
  engine.playCardFlip(theme);
  engine.playThemeStage(theme, 'open');
  await vi.advanceTimersByTimeAsync(300);
  engine.playThemeStage(theme, 'reveal');
  await vi.advanceTimersByTimeAsync(300);
  expect(names().filter(n => n !== 'latch')).toEqual(
    [click, flip, ...open, ...reveal].map(n => 'sfx-cc0/wyzowl/' + n + '.wav'),
  );
  expect(names().includes('latch')).toBe(theme === 'endfield');
  const samples = played.filter(s => s.name !== 'latch');
  expect([samples[3].start - samples[2].start, samples[5].start - samples[4].start]).toEqual(delays);
  if (theme === 'endfield') {
    expect(samples[3].rate).toBeCloseTo(0.92 * 1.06);
    expect(samples[3].stop.mock.calls[0][0] - samples[3].start / 1000).toBeCloseTo(0.6);
  }
});

it.each(['forest', 'prism', 'apple'])('%s 普通模式保留新音色，沉浸换肤使用旧按键声', async theme => {
  const { engine, names, played } = await fixture(theme);
  engine.playUiClick(theme);
  engine.playCardFlip(theme);
  engine.playThemeStage(theme, 'open');
  engine.playThemeStage(theme, 'reveal');
  await vi.advanceTimersByTimeAsync(100);
  engine.playUiClick(theme, 'immersive');
  await vi.advanceTimersByTimeAsync(1);
  expect(names()).toEqual([
    ...['click', 'flip', 'open', 'reveal'].map(cue => 'theme-sfx/' + theme + '-' + cue + '.wav'),
    'sfx-cc0/' + theme + '/select.mp3',
  ]);
  expect(played[2].rate).toBe(theme === 'prism' ? 1.06 : 1);
});

it('静音后立即恢复，不重放静音前还在解码的开包声', async () => {
  const { engine, names } = await fixture('rhine');
  engine.playThemeStage('rhine', 'open');
  engine.setEnabled(false);
  engine.setEnabled(true);
  await vi.advanceTimersByTimeAsync(500);
  expect(names()).toEqual([]);
  engine.playUiClick('rhine');
  await vi.advanceTimersByTimeAsync(1);
  expect(names()).toEqual(['sfx-cc0/wyzowl/rl-click.wav']);
});

it.each(['mute', 'switch'])('%s 后停止前一层并取消还没响的第二层', async action => {
  const { engine, played, names } = await fixture('rhine');
  engine.playThemeStage('rhine', 'open');
  await vi.advanceTimersByTimeAsync(50);
  if (action === 'mute') engine.setEnabled(false);
  else engine.setTheme('forest');
  await vi.advanceTimersByTimeAsync(500);
  expect(names()).toEqual(['sfx-cc0/wyzowl/rl-gslide.wav']);
  expect(played[0].stop).toHaveBeenCalledWith(0);
});
