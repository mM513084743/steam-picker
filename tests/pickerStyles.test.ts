import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { poolArt } from '../src/renderer/lib/poolBanner';
import { THEME_BUNDLES } from '../src/renderer/fx/themeBundles';

const css = ['pages/picker.css', 'styles.css', 'fx/themes.css', 'components/poolBanner.css']
  .map((file) => readFileSync(new URL('../src/renderer/' + file, import.meta.url), 'utf8'))
  .join('\n').replace(/\/\*[\s\S]*?\*\//g, '');

// Extract declarations from the named rules, keeping later token overrides.
function rule(selector: string): Record<string, string> {
  return Object.fromEntries([...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)]
    .filter(([, list]) => list.trim().split(/,\s*\n\s*/).includes(selector))
    .flatMap(([, , body]) => [...body.matchAll(/([\w-]+):\s*([^;]+)/g)]
      .map(([, name, value]) => [name, value.trim()])));
}

function rgb(hex: string) {
  expect(hex).toMatch(/^#[0-9a-f]{6}$/i);
  return [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
}
function luminance(color: number[]) {
  return color.reduce((sum, channel, i) => {
    const c = channel / 255;
    return sum + [0.2126, 0.7152, 0.0722][i] * (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
  }, 0);
}
function contrast(fg: number[], bg: number[]) {
  const [a, b] = [luminance(fg), luminance(bg)];
  return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
}

describe('抽卡样式与普通文字对比度', () => {
  it('终末地窄卡的两枚操作按钮错开评分行，入场位移也不侵入角标', () => {
    const theme = "body[data-theme='endfield']";
    const pass = theme + " .pk-cards article[data-pass='1']";
    const badge = rule('.pk-num');
    const lock = rule(pass + ' .pk-lock');
    const confirm = rule(pass + ' .pk-confirm-card');
    const offset = Number(rule('.pk-cards article .pk-confirm-card').transform.match(/translateY\((-?\d+)px\)/)![1]);
    const bottom = parseFloat(badge.top) + parseFloat(badge['font-size']) * Number(rule('.pk-page')['line-height'])
      + 2 * (parseFloat(badge.padding) + parseFloat(badge.border));
    expect(parseFloat(lock.top)).toBeGreaterThan(bottom);
    expect(parseFloat(confirm.top) + Math.min(0, offset)).toBeGreaterThan(bottom);
    expect(parseFloat(confirm.right)).toBeGreaterThan(parseFloat(lock.right) + parseFloat(lock.width));
    expect(parseFloat(rule(theme + ' .pk-cards.two-rows')['--pass-confirm-top'])).toBeGreaterThan(bottom);
  });

  it('通行证仅在当前画布已完成时取代封面与标题', () => {
    const theme = "body[data-theme='endfield'] ";
    const ready = ".pk-endfield-pass[data-rendered='true']";
    expect(rule(theme + '.pk-endfield-pass').display).toBe('none');
    expect(rule(theme + ready).display).toBe('block');
    expect(rule(theme + `.pk-pick:has(> ${ready}) > :is(.pk-art, .pk-info)`).display).toBe('none');
    expect(rule(theme + '.pk-info').display).not.toBe('none');
  });

  it.each(THEME_BUNDLES)('$key 直抽四档全渐变、模式与普通、锁定、选中提示达到 4.5∶1', ({ key, isLight }) => {
    const theme = `body[data-theme='${key}']`;
    const tokens = { ...rule(':root'), ...rule(theme) };
    const text = rgb(tokens['--text']);
    const bg = rgb(tokens['--bg']);
    const paper = { ...rule('.pk-page'), ...rule(theme + ' .pk-page'),
      ...(isLight && rule("body:is([data-theme='endfield'], [data-theme='rhine']) .pk-page")) };
    const mode = rule(".pool-mode button[aria-pressed='true']");
    expect(mode.background).toBe('var(--text)');
    expect(mode.color).toBe('var(--bg)');
    const glass = rgb(paper['--pool-glass'].slice(0, 7));
    expect(contrast(rgb(tokens['--text-2']), glass)).toBeGreaterThanOrEqual(4.5);
    for (const [size, name] of [[1, 'one'], [3, 'three'], [5, 'five'], [10, 'ten']] as const) {
      const button = { ...rule('.pool-tiers button'), ...rule(`.pool-tiers button[data-count='${size}']`) };
      const gradient = size === 1 ? button.background : paper['--pool-' + name];
      if (size !== 1) expect(button.background).toBe('var(--pool-' + name + ')');
      const fg = rgb(size === 5 ? paper['--pool-five-ink'] : button.color);
      const [from, to] = gradient.match(/#[\da-f]{6}/gi)!.map(rgb);
      const ratios = Array.from({ length: 101 }, (_, i) =>
        contrast(fg, from.map((channel, j) => channel + (to[j] - channel) * i / 100)));
      expect(Math.min(...ratios), key + ' ×' + size).toBeGreaterThanOrEqual(size === 5 ? 6.8 : 6.5);
      // The upper edge of the relief touches the letters. Coverage varies by font.
      // Check both ends of the gradient at full coverage, rounding toward the ink.
      const relief = button['--relief-hi'].match(/[\d.]+/g)!.map(Number);
      expect(relief).toHaveLength(4);
      const round = size === 1 || size === 5 ? Math.floor : Math.ceil;
      for (const stop of [from, to]) {
        const edge = stop.map((c, i) => round(c + (relief[i] - c) * relief[3]));
        expect(contrast(fg, edge), key + ' ×' + size + ' relief').toBeGreaterThanOrEqual(size === 5 ? 6.8 : 4.5);
      }
      if (size === 5) {
        expect(gradient).toBe('linear-gradient(135deg, #dfc790 0%, #c3a163 100%)');
        expect(paper['--pool-five-ink']).toBe('#231705');
        expect(button['box-shadow']).toContain('0 3px 0 var(--key-edge)');
      }
    }
    const lock = rule(theme + ' .pk-decision')['--lock-note'] ?? tokens['--v56-border-locked'];
    expect(contrast(rgb(tokens['--text-2']), bg)).toBeGreaterThanOrEqual(4.5);
    expect(contrast(rgb(lock), bg)).toBeGreaterThanOrEqual(4.5);
    expect(contrast(text, bg)).toBeGreaterThanOrEqual(4.5);
    expect(Number(rule('.pk-decision > p').opacity ?? 1)).toBe(1);
  });

  it('像素皮肤卡池全面使用像素字体', () => {
    const balatro = rule("body[data-theme='balatro'] .pk-page");
    expect(balatro['--pool-song']).toContain('BalatroPixel');
    expect(balatro['--pool-kai']).toContain('BalatroPixel');
    expect(balatro['--pool-sans']).toContain('BalatroPixel');
    expect(rule("body[data-theme='balatro'] .pool-banner")['font-family']).toContain('BalatroPixel');
  });

  it('低性能移除海报阴影、页码过渡与缺海报时的模糊图，苹果公示使用实底', () => {
    const low = "html[data-perf='low'] ";
    expect(rule(low + '.pk-page .pool-banner')['box-shadow']).toBe('none');
    expect(rule(low + '.pool-print')['box-shadow']).toBe('none');
    expect(rule(low + '.pool-markers button::before').transition).toBe('none');
    expect(rule(low + '.pk-art .pk-blur').display).toMatch(/^none/);
    expect(rule(low + "body[data-theme='apple'] .modal-panel:has(.pool-dialog)").background).toBe('#171f33');
    expect(rule('.modal-panel:has(.pool-dialog)').overflow).toBe('clip');
  });

  it.each(THEME_BUNDLES)('$key 设置和确认页的禁用主操作保留实底和虚线，悬停不高亮', ({ isLight }) => {
    const selector = ' .pk-page :is(.pk-panel, .pk-final) button.pk-primary:disabled';
    const disabled = { ...rule('body[data-theme]' + selector),
      ...(isLight ? rule("body:is([data-theme='endfield'], [data-theme='rhine'])" + selector) : {}) };
    expect(disabled).toMatchObject({
      opacity: '1', outline: '1px dashed currentColor', 'box-shadow': 'none', cursor: 'not-allowed',
      background: 'var(--disabled-fill) !important', color: 'var(--disabled-ink) !important',
    });
    expect(contrast(rgb(disabled['--disabled-ink']), rgb(disabled['--disabled-fill']))).toBeGreaterThanOrEqual(4.5);
    expect(rule('.pk-page .pk-primary:hover')).toEqual({});
    expect(rule('.pk-page .pk-primary:hover:enabled').background).toBeDefined();
  });

  it('浅色导航等待时保持全不透明，页码短线在纸面上达到 9∶1', () => {
    const light = "body:is([data-theme='endfield'], [data-theme='rhine']) ";
    const busy = rule(light + ":is(.pk-back-pool, .pool-prev, .pool-next):is(:disabled, [aria-disabled='true'])");
    expect(busy).toMatchObject({ opacity: '1', color: 'var(--text-2)', 'border-style': 'dashed' });
    expect(rule(light + '.pool-markers button:not([aria-current]):not(:hover)::before').background).toBe('var(--text-2)');
    for (const theme of ["body[data-theme='endfield']", "body[data-theme='rhine']"]) {
      expect(contrast(rgb(rule(theme)['--text-2']), rgb(rule(theme + ' .pk-page')['--pool-paper']))).toBeGreaterThanOrEqual(9);
    }
  });

  it('寄语直接换句，行首装饰留在文字左边', () => {
    expect(css).not.toMatch(/\.pool-quote[^{}]*\{[^}]*animation:/);
    expect(rule('.pool-copy .quote-box').display).toBe('flex');
    expect(rule('.quote-prefix').flex).toBe('none');
    expect(rule('.quote-text')['line-height']).toBe('1.52');
    for (const material of ['literary', 'kinetic', 'tactical', 'airy', 'stamp']) {
      expect(css).toContain(`.quote-box[data-qstyle='${material}']`);
    }
  });

  it('胶囊文字、光刃两侧色散与纯色就绪标记保持可读', () => {
    const white = rgb('#ffffff');
    for (const art of Object.values(poolArt)) {
      expect(contrast(white, rgb(art.tag)), art.label).toBeGreaterThanOrEqual(4.5);
    }
    for (const light of [false, true]) {
      const prefix = light ? "body:is([data-theme='endfield'], [data-theme='rhine']) " : '';
      const ink = rgb(rule(prefix + '.pool-banner')['--sk-text']);
      const shadows = rule(prefix + '.lockup-fast .art-title')['text-shadow'].match(/#[a-f0-9]{6}/gi)!;
      expect(shadows).toHaveLength(2);
      for (const shadow of shadows) expect(contrast(ink, rgb(shadow))).toBeGreaterThanOrEqual(4.5);
      const led = rule(prefix + '.lockup-ready .ready-led');
      expect(contrast(rgb(led.color), rgb(led.background))).toBeGreaterThanOrEqual(4.5);
    }
  });

  it.each(THEME_BUNDLES)('$key 沉浸开包整段底色与扫光经过时文字达到 5∶1', ({ key }) => {
    const ink = { ...rule('.pk-top .pk-immersive-draw'), ...rule(`body[data-theme='${key}'] .pk-immersive-draw`) };
    const color = rgb(ink['--pack-ink']);
    const [a,b] = ['--pack-start','--pack-end'].map(k => rgb(ink[k]));
    for (let i = 0; i <= 100; i++) {
      const base = a.map((c, j) => c + (b[j] - c) * i / 100);
      for (const alpha of [0, 0x24 / 255]) {
        expect(contrast(color, base.map(c => c + (255 - c) * alpha))).toBeGreaterThanOrEqual(5);
      }
    }
    expect(rule('.pk-top .pk-immersive-draw:disabled').opacity).toBe('1');
  });

  it('海报固定竖幅且四档按键可压下，静默模式保留内阴影', () => {
    expect(rule('.wall-card')['aspect-ratio']).toBe('2 / 3');
    expect(rule('.poster-wall').transform).toContain('rotate(17deg)');
    expect(rule('.wall-card .pk-art img')['object-fit']).toBe('cover');
    const press = '.pool-tiers button:active:enabled';
    expect(rule(press)['box-shadow']).toContain('inset 0 2px 5px');
    expect(rule("html:not([data-perf='low']) " + press).transform).toBe('translateY(2.5px) scale(.985)');
  });

  it('短屏保持独立直抽按钮，移除旧数量栏且保留选择分组的键盘焦点', () => {
    expect(css).not.toMatch(/\.pk-(compact-size|modes)\b/);
    expect(rule('.pool-tiers').display).toBe('grid');
    expect(rule('.pool-tiers button small').color).toBe('inherit');
    expect(rule('.pool-banner :focus-visible').outline).toContain('solid');
    expect(rule('.pool-summary select').color).toBe('var(--text)');
    expect(rule('.pool-summary select').background).toBe('var(--pool-paper)');
  });

  it('苹果流体白字在整段蓝色渐变及悬停提亮后均达到 4.5∶1', () => {
    const tokens = rule("body[data-theme='apple']");
    const fg = rgb(tokens['--v56-accent-ink']);
    const [from, to] = tokens['--v56-accent-bg'].match(/#[\da-f]{6}/gi)!.map(rgb);
    const filter = rule('.pk-decision .pk-primary:hover:not(:disabled)').filter;
    const hover = Number(filter.match(/brightness\(([\d.]+)\)/)![1]);
    for (const brightness of [1, hover]) {
      for (let percent = 0; percent <= 100; percent++) {
        const bg = from.map((c, i) => Math.min(255, (c + (to[i] - c) * percent / 100) * brightness));
        expect(contrast(fg, bg)).toBeGreaterThanOrEqual(4.5);
      }
    }
  });

  it('分类按钮以字重和指示条同时标识 aria-pressed 与 marked', () => {
    const button = '.pk-panel .pk-tags button';
    const on = button + ":is(.marked, [aria-pressed='true'])";
    expect(Number(rule(on)['font-weight'])).toBeGreaterThanOrEqual(600);
    expect(parseInt(rule(on + '::after').height)).toBeGreaterThanOrEqual(2);
    expect(rule(button + ':focus-visible').outline).toContain('solid');
    expect(rule(button + ':disabled')['border-style']).toBe('dashed');
  });
});
