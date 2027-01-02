import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const read = (file: string) => readFileSync(file, 'utf8').replaceAll('\r\n', '\n').trim();
const lock = JSON.parse(read('package-lock.json')).packages;
const notices = read('THIRD-PARTY-NOTICES.txt');
// Delimit versions so a longer patch number cannot satisfy a stale credit.
const credits = ' ' + notices.replace(/[\s,]+/g, ' ') + ' ';
const archive = 'resources/save-archive-LICENSE.txt';

// Include bundled code from devDependencies and npm aliases. The two builds
// of Three.js and the archive helpers are distinct distribution inputs.
const packages: [string, string, string?][] = [
  ['electron', 'Electron'],
  ['three', 'Three.js'],
  ['three-shelf', 'Three.js'],
  ['react', 'React'],
  ['react-dom', 'React DOM'],
  ['scheduler', 'Scheduler'],
  ['@tanstack/react-virtual', 'TanStack React Virtual'],
  ['@tanstack/virtual-core', 'TanStack Virtual Core'],
  ['lucide-react', 'Lucide React'],
  ['opencc-js', 'OpenCC.js'],
  ['pinyin-pro', 'pinyin-pro', 'resources/pinyin-pro-LICENSE.txt'],
  ['lunar-typescript', 'lunar-typescript', 'resources/lunar-typescript-LICENSE.txt'],
  ['better-sqlite3', 'better-sqlite3'],
  ['node-addon-api', 'Node.js Addon API'],
  ['yauzl', 'yauzl', archive],
  ['yazl', 'yazl', archive],
  ['pend', 'pend', archive],
  ['buffer-crc32', 'buffer-crc32', archive],
  ['electron-builder', 'electron-builder'],
];

describe('发行包第三方声明', () => {
  it.each(packages)('%s 的版本、许可与锁文件一致', (name, label, extra) => {
    const dir = 'node_modules/' + name;
    const { version } = JSON.parse(read(join(dir, 'package.json')));
    expect(version).toBe(lock[dir].version);
    const credit = label + ' ' + version;
    expect(credits.includes(' ' + credit + ' '), '缺少版本声明 ' + credit).toBe(true);
    if (extra) expect(notices.includes(extra), '缺少许可路径 ' + extra).toBe(true);
    const license = read(join(dir, name === 'node-addon-api' ? 'LICENSE.md' : 'LICENSE'));
    expect(license.length).toBeGreaterThan(0);
    const dest = extra ? read(extra) : notices;
    expect(dest.includes(license), (extra ?? 'THIRD-PARTY-NOTICES.txt') + ' 缺少 ' + credit + ' 的原文').toBe(true);
  });

  it('保留 OpenCC 字典的上游声明', () => {
    const upstream = read('node_modules/opencc-js/THIRD_PARTY_LICENSES.md');
    expect(upstream).toContain('Apache');
    expect(notices.includes(upstream)).toBe(true);
  });
});
