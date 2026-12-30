import fs from 'node:fs';
import { preset, readPack, themes, type Ink, type Skin } from '../../src/lab/skin';

// Standalone opaque swatches of the renderer's six palettes. Secondary text
// and semantic links are raised where necessary for light/inset surfaces.
const swatches: Record<Skin, Ink> = {
  forest: {
    bg: '#121316',
    rail: '#191a1e',
    panel: '#202125',
    inset: '#292a2f',
    text: '#f6f6f7',
    secondary: '#c7c8ce',
    muted: '#a3a4ad',
    accent: '#ffc767',
    onAccent: '#231a0d',
    link: '#ffc767',
    success: '#83d7ac',
    radius: 12,
  },
  prism: {
    bg: '#0b101c',
    rail: '#111829',
    panel: '#161f33',
    inset: '#1e2a45',
    text: '#eef6ff',
    secondary: '#c6d8f0',
    muted: '#9ab3d4',
    accent: '#67e8f9',
    onAccent: '#071420',
    link: '#67e8f9',
    success: '#83d7ac',
    radius: 12,
  },
  balatro: {
    bg: '#0f241c',
    rail: '#142e24',
    panel: '#1d272c',
    inset: '#27343b',
    text: '#fffaf0',
    secondary: '#e8e2d2',
    muted: '#b7c2bc',
    accent: '#ffd15c',
    onAccent: '#241f0f',
    link: '#ffd15c',
    success: '#83d7ac',
    radius: 6,
  },
  endfield: {
    bg: '#f5f2e6',
    rail: '#eae6d7',
    panel: '#fbfaf4',
    inset: '#efece0',
    text: '#161616',
    secondary: '#2d2e32',
    muted: '#54555b',
    accent: '#fffa00',
    onAccent: '#161616',
    link: '#161616',
    success: '#15653b',
    radius: 0,
  },
  rhine: {
    bg: '#f6f3ee',
    rail: '#ece8e1',
    panel: '#fffdfa',
    inset: '#f1ede6',
    text: '#1f1d1b',
    secondary: '#413d38',
    muted: '#625c56',
    accent: '#aa5010',
    onAccent: '#fffdfa',
    link: '#98420e',
    success: '#19603d',
    radius: 8,
  },
  apple: {
    bg: '#0d1220',
    rail: '#141b2e',
    panel: '#1a233a',
    inset: '#263252',
    text: '#f5f9ff',
    secondary: '#d2e0f5',
    muted: '#a5bbdc',
    accent: '#7dd3fc',
    onAccent: '#071624',
    link: '#7dd3fc',
    success: '#83d7ac',
    radius: 18,
  },
};
export function packs() {
  return themes.map((t) => readPack(JSON.stringify(preset(t.key, swatches[t.key]))));
}
export function artwork() {
  const read = (key: 'compass' | 'emperor') => {
    const bytes = fs.readFileSync('src/renderer/public/fx-assets/card-back-' + key + '.webp');
    if (
      bytes.length < 30 ||
      bytes.length > 524288 ||
      bytes.toString('ascii', 0, 4) !== 'RIFF' ||
      bytes.toString('ascii', 8, 16) !== 'WEBPVP8 ' ||
      bytes.readUInt16LE(26) !== 600 ||
      bytes.readUInt16LE(28) !== 900
    )
      throw Error('卡背格式或尺寸不符');
    return 'data:image/webp;base64,' + bytes.toString('base64');
  };
  const logo = fs.readFileSync('src/renderer/public/pickdeck.png');
  if (
    logo.length > 32768 ||
    logo.toString('ascii', 1, 4) !== 'PNG' ||
    logo.readUInt32BE(16) !== 256 ||
    logo.readUInt32BE(20) !== 256
  )
    throw Error('图标尺寸不符');
  return {
    logo: 'data:image/png;base64,' + logo.toString('base64'),
    compass: read('compass'),
    emperor: read('emperor'),
  };
}
