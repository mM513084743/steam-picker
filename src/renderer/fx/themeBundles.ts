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
    label: '暮色',
    shortLabel: '暮色',
    hint: '向右滑动沿封口撕开 · 暮色箔包',
    shakeOnOpen: true,
    isLight: false,
  },
  {
    key: 'prism',
    label: '极光',
    shortLabel: '极光',
    hint: '向右滑动沿封口撕开 · 极光箔包',
    shakeOnOpen: true,
    isLight: false,
  },
  {
    key: 'balatro',
    label: '像素',
    shortLabel: '像素',
    hint: '像素牌盒开启中',
    shakeOnOpen: true,
    isLight: false,
  },
  {
    key: 'endfield',
    label: '终末',
    shortLabel: '终末',
    hint: '点击或拖动开启工业装甲门',
    shakeOnOpen: false,
    isLight: true,
  },
  {
    key: 'rhine',
    label: '莱茵',
    shortLabel: '莱茵',
    hint: '光学档案盒开启中',
    shakeOnOpen: false,
    isLight: true,
  },
  {
    key: 'apple',
    label: '流体',
    shortLabel: '流体',
    hint: '向右轻推滑开流体玻璃封套',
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
