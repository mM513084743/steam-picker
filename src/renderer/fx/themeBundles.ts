export type ThemeBundle = 'forest' | 'prism' | 'balatro' | 'endfield' | 'rhine' | 'apple';
export type PackSetting = 'off' | ThemeBundle;
export type FoilMode = 'vivid' | 'soft';

export interface BundleMeta {
  key: ThemeBundle;
  label: string;
  shortLabel: string;
  hint: string;
  shakeOnOpen: boolean;
  isLight: boolean;
}

export const THEME_BUNDLES: readonly BundleMeta[] = [
  {
    key: 'forest',
    label: '暮色森林',
    shortLabel: '暮色森林',
    hint: '向右滑动沿封口预撕 · 暮色森林箔包',
    shakeOnOpen: true,
    isLight: false,
  },
  {
    key: 'prism',
    label: '棱镜极光',
    shortLabel: '棱镜极光',
    hint: '向右滑动沿封口预撕 · 棱镜极光箔包',
    shakeOnOpen: true,
    isLight: false,
  },
  {
    key: 'balatro',
    label: '小丑牌',
    shortLabel: '小丑牌',
    hint: 'BALATRO PIXEL · 像素牌盒解封中',
    shakeOnOpen: true,
    isLight: false,
  },
  {
    key: 'endfield',
    label: '终末地',
    shortLabel: '终末地',
    hint: '// 大门已密封 · 点击或上下/左右拖动开启',
    shakeOnOpen: false,
    isLight: true,
  },
  {
    key: 'rhine',
    label: '莱茵生命',
    shortLabel: '莱茵生命',
    hint: 'RHINE LAB · 光学档案阵列升起中',
    shakeOnOpen: false,
    isLight: true,
  },
  {
    key: 'apple',
    label: '苹果流体',
    shortLabel: '苹果流体',
    hint: '向右轻推滑开空间玻璃封套 · 苹果流体',
    shakeOnOpen: false,
    isLight: false,
  },
] as const;

export const BUNDLE_MAP: Record<ThemeBundle, BundleMeta> = Object.fromEntries(
  THEME_BUNDLES.map((b) => [b.key, b]),
) as Record<ThemeBundle, BundleMeta>;

export function resolveActiveTheme(pack?: PackSetting | null): ThemeBundle {
  if (pack && pack !== 'off' && pack in BUNDLE_MAP) return pack;
  return 'forest';
}
