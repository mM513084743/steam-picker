import { THEME_BUNDLES, type ThemeBundle } from '../renderer/fx/themeBundles';
import type { Rarity } from '../core/cardRarity';

export type Skin = ThemeBundle;
export type Ink = {
  bg: string;
  rail: string;
  panel: string;
  inset: string;
  text: string;
  secondary: string;
  muted: string;
  accent: string;
  onAccent: string;
  link: string;
  success: string;
  radius: number;
};
export type Pack = {
  version: 1;
  skin: Skin;
  frame: Skin;
  backs: 'compass' | 'builtin';
  rare: 'emperor' | 'builtin';
  sound: Skin;
  opening: Skin;
  tokens: Ink;
};
export const themes = THEME_BUNDLES.map((t) => ({ key: t.key, name: t.label, light: t.isLight }));
const compass = (skin: Skin) => skin === 'forest' || skin === 'prism';
const colors = [
  'bg',
  'rail',
  'panel',
  'inset',
  'text',
  'secondary',
  'muted',
  'accent',
  'onAccent',
  'link',
  'success',
] as const;
const hex = /^#[\da-f]{6}$/i;
function lum(color: string) {
  if (typeof color !== 'string' || !hex.test(color)) throw Error('仅接受六位十六进制颜色');
  return [1, 3, 5].reduce((n, start, i) => {
    const s = Number.parseInt(color.slice(start, start + 2), 16) / 255;
    return n + [0.2126, 0.7152, 0.0722][i] * (s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4);
  }, 0);
}
export function ratio(a: string, b: string) {
  const l = lum(a),
    r = lum(b);
  return (Math.max(l, r) + 0.05) / (Math.min(l, r) + 0.05);
}
export function preset(skin: Skin, tokens: Ink): Pack {
  const shared = compass(skin);
  return {
    version: 1,
    skin,
    frame: skin,
    backs: shared ? 'compass' : 'builtin',
    rare: shared ? 'emperor' : 'builtin',
    sound: skin,
    opening: skin,
    tokens,
  };
}
export function back(pack: Pack, tier: Rarity) {
  return compass(pack.skin) ? (tier === 'UR' ? pack.rare : pack.backs) : 'builtin';
}
function exact(value: unknown, keys: string[]) {
  if (
    !value ||
    typeof value !== 'object' ||
    Array.isArray(value) ||
    Object.keys(value).length !== keys.length ||
    !keys.every((k) => Object.hasOwn(value, k))
  )
    throw Error('主题字段不完整或包含不允许的扩展');
}
// These are references to fixed resources, not CSS, scripts, paths, shader
// source or media files supplied by a theme. Falling back is the caller's job.
export function readPack(input: string): Pack {
  if (input.length > 4096 || new TextEncoder().encode(input).length > 4096) throw Error('主题描述超过 4 KB');
  const pack: Pack = JSON.parse(input);
  exact(pack, ['version', 'skin', 'frame', 'backs', 'rare', 'sound', 'opening', 'tokens']);
  if (pack.version !== 1 || !themes.some((t) => t.key === pack.skin)) throw Error('不支持的主题版本或名称');
  const expected = preset(pack.skin, pack.tokens);
  for (const k of ['frame', 'backs', 'rare', 'sound', 'opening'] as const)
    if (pack[k] !== expected[k]) throw Error('卡框、卡背、开包与音效必须使用同一套资源');
  const t = pack.tokens;
  exact(t, [...colors, 'radius']);
  if (!Number.isInteger(t.radius) || t.radius < 0 || t.radius > 24)
    throw Error('圆角应为 0 到 24 像素的整数');
  for (const k of colors) lum(t[k]);
  for (const surface of [t.bg, t.rail, t.panel, t.inset]) {
    for (const color of [t.text, t.secondary, t.muted, t.link, t.success])
      if (ratio(color, surface) < 4.5) throw Error('文字与背景的对比度低于 4.5');
  }
  const tint =
    '#' +
    [1, 3, 5]
      .map((i) => {
        const component = (hex: string) => parseInt(hex.slice(i, i + 2), 16);
        return Math.round(component(t.link) * 0.1 + component(t.panel) * 0.9)
          .toString(16)
          .padStart(2, '0');
      })
      .join('');
  if (ratio(t.link, tint) < 4.5) throw Error('选中状态与背景的对比度低于 4.5');
  if (ratio(t.accent, t.onAccent) < 4.5) throw Error('主按钮文字不够清晰');
  return pack;
}
