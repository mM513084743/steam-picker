import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { expect, it } from 'vitest';

it('桌面检查即使启动失败也只清自己的合成档案，截图和指定保留的现场独立', () => {
  const root = mkdtempSync(join(tmpdir(), 'picker-cleanup-'));
  const temp = join(root, 'physical');
  const alias = join(root, 'temp-alias');
  const output = join(temp, 'screenshots');
  const previous = join(temp, 'steam-picker-040-old123');
  try {
    mkdirSync(temp);
    symlinkSync(temp, alias, process.platform === 'win32' ? 'junction' : 'dir');
    for (const folder of [output, previous]) {
      mkdirSync(folder);
      writeFileSync(join(folder, 'marker'), 'keep');
    }
    // Missing paths fail before a profile exists. Fail at Playwright's launch
    // boundary instead, after setup but without starting a real desktop app.
    const failure = join(temp, 'fail-launch.cjs');
    writeFileSync(failure, `
      const { _electron } = require('node:module').createRequire(process.argv[1])('playwright-core');
      _electron.launch = async ({env}) => {
        const profile = env.STEAM_PICKER_USER_DATA;
        const actual = require('node:fs').realpathSync.native(profile);
        if (require('node:path').relative(actual, profile)) throw Error('profile used a TEMP alias');
        throw Error('synthetic launch failure');
      };
    `);
    const run = (keep: boolean, dest: string) => {
      const result = spawnSync(process.execPath, [
        '--require', failure, resolve('scripts/picker-smoke.mjs'), process.execPath,
      ], {
        env: {
          ...process.env, TMPDIR:alias, TEMP:alias, TMP:alias, PICKER_OUTPUT:dest,
          SMOKE_KEEP: keep ? '1' : '0', PICKER_HEADLESS:'1', PICKER_AUDIT:'', PICKER_WALL_LAPS:undefined,
        },
        encoding:'utf8', windowsHide:true, timeout:10000,
      });
      if (result.error) throw result.error;
      expect(result.status).not.toBe(0);
      expect(result.stderr).toContain('synthetic launch failure');
      expect(result.stderr).toContain('Screenshots:');
      for (const folder of [output, previous]) expect(readFileSync(join(folder, 'marker'), 'utf8')).toBe('keep');
      return readdirSync(temp).filter(name => name.startsWith('steam-picker-040-') && join(temp, name) !== previous);
    };
    expect(run(false, output)).toHaveLength(0);
    expect(run(false, '')).toHaveLength(0);
    expect(readdirSync(temp).filter(name => name.startsWith('steam-picker-shots-'))).toHaveLength(1);
    const retained = run(true, output);
    expect(retained).toHaveLength(1);
    expect(existsSync(join(temp, retained[0], 'covers'))).toBe(true);
  } finally {
    rmSync(root, { recursive:true, force:true, maxRetries:3 });
  }
}, 35000);
