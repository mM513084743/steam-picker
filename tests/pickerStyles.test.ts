import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { THEME_BUNDLES } from '../src/renderer/fx/themeBundles';

const css = ['pages/picker.css', 'styles.css', 'fx/themes.css']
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

  it.each(THEME_BUNDLES)('$key 数量选择与普通、锁定、选中提示达到 4.5∶1', ({ key, isLight }) => {
    const theme = `body[data-theme='${key}']`;
    const tokens = { ...rule(':root'), ...rule(theme) };
    const text = rgb(tokens['--text']);
    const bg = rgb(tokens['--bg']);
    const input = rule(theme + ' .pk-compact-size')['--t-input'] ?? tokens['--t-input'] ?? tokens['--bg-2'];
    expect(contrast(text, rgb(input))).toBeGreaterThanOrEqual(4.5);
    const scheme = isLight ? "body:is([data-theme='endfield'], [data-theme='rhine'])" : '.pk-controls';
    for (const suffix of [' .pk-compact-size', ' .pk-compact-size option']) {
      expect(rule(scheme + suffix)['color-scheme']).toBe(isLight ? 'light' : 'dark');
    }
    const lock = rule(theme + ' .pk-decision')['--lock-note'] ?? tokens['--v56-border-locked'];
    expect(contrast(rgb(tokens['--text-2']), bg)).toBeGreaterThanOrEqual(4.5);
    expect(contrast(rgb(lock), bg)).toBeGreaterThanOrEqual(4.5);
    expect(contrast(text, bg)).toBeGreaterThanOrEqual(4.5);
    expect(Number(rule('.pk-decision > p').opacity ?? 1)).toBe(1);
  });

  it('721px 按钮组的小丑牌选中项与短屏切换不会退回低对比底色', () => {
    const theme = "body[data-theme='balatro']";
    const tokens = { ...rule(theme), ...rule(theme + ' .pk-modes') };
    expect(contrast(rgb(tokens['--t-accent-ink']), rgb(tokens['--t-btn-primary']))).toBeGreaterThanOrEqual(4.5);
    const compact = rule('.pk-controls .pk-compact-size');
    expect(compact.background).toContain('--t-input');
    expect(compact.color).toBe('var(--text)');
    expect(rule('.pk-controls .pk-compact-size option').background).toBe(compact.background);
    expect(rule('.pk-controls .pk-compact-size:is(:focus-visible, :open)').outline).toContain('solid');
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
