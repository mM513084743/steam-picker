import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { expect, it } from 'vitest';

const require = createRequire(import.meta.url);
const { desktopTarget, verifyDesktopTarget } = require('../scripts/picker-target.mjs');
const version: string = require('../package.json').version;
const profile = 'temporary-profile';

function instance(changes = {}) {
  const identity = { exe: process.execPath, userData: profile, version, isPackaged: true, ...changes };
  const app = {
    getPath: (key: 'exe' | 'userData') => identity[key],
    getVersion: () => identity.version,
    isPackaged: identity.isPackaged,
  };
  return { evaluate: (fn: (ctx: { app: typeof app }) => unknown) => fn({ app }) };
}

it('仅省略路径时使用开发环境，错误参数不能改测其他程序', () => {
  expect(desktopTarget().packaged).toBe(false);
  expect(desktopTarget(process.execPath)).toEqual({ packaged: true, executablePath: process.execPath });
  expect(() => desktopTarget('')).toThrow();
  expect(() => desktopTarget('--other')).toThrow();
  expect(() => desktopTarget(process.execPath, 'extra')).toThrow();
  expect(() => desktopTarget(process.cwd())).toThrow();
});

it('启动和重启分别核对运行文件、打包状态、版本和隔离档案', async () => {
  const target = desktopTarget(process.execPath);
  await verifyDesktopTarget(instance(), target, profile);
  await expect(verifyDesktopTarget(instance({ exe: resolve('package.json') }), target, profile))
    .rejects.toThrow(/desktop executable/);
  await expect(verifyDesktopTarget(instance({ isPackaged: false }), target, profile))
    .rejects.toThrow(/packaging mode/);
  await expect(verifyDesktopTarget(instance({ version: '0.0.0' }), target, profile))
    .rejects.toThrow(/desktop version/);
  await expect(verifyDesktopTarget(instance({ userData: 'other' }), target, profile))
    .rejects.toThrow(/disposable test profile/);
});

it.each([
  { PICKER_AUDIT: 'pool,wall' },
  { PICKER_AUDIT: 'pool', PICKER_WALL_LAPS: '2' },
])('未单独指定海报墙时拒绝混合或漏测 $PICKER_AUDIT', options => {
  const result = spawnSync(process.execPath, [resolve('scripts/picker-smoke.mjs')], {
    env: { ...process.env, ...options, PICKER_HEADLESS: '1' },
    encoding: 'utf8', windowsHide: true, timeout: 10000,
  });
  expect(result.status).toBe(1);
  expect(result.stderr).toContain('单独运行 PICKER_AUDIT=wall');
}, 15000);

it.each(['minimal-smoke', 'picker-smoke'])('%s 在创建档案前拒绝不存在的应用路径', name => {
  const dir = mkdtempSync(join(tmpdir(), 'picker-target-'));
  try {
    const output = join(dir, 'shots');
    const missing = join(dir, '空 目录', 'missing-app.exe');
    const result = spawnSync(process.execPath, [resolve('scripts', name + '.mjs'), missing], {
      env: {
        ...process.env, TMPDIR: dir, TEMP: dir, TMP: dir, SMOKE_KEEP: '1',
        PICKER_OUTPUT: output, PICKER_HEADLESS: '1', PICKER_AUDIT: '', PICKER_WALL_LAPS: undefined,
      },
      encoding: 'utf8', windowsHide: true, timeout: 10000,
    });
    expect(result.error).toBeUndefined();
    expect(result.status).toBe(1);
    expect(result.stderr).toMatch(/ENOENT.*missing-app\.exe/);
    expect(existsSync(output)).toBe(false);
    expect(readdirSync(dir).filter(name => /^(?:steam-picker-|picker-minimal-)/.test(name))).toEqual([]);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}, 15000);
