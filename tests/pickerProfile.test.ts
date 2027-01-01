import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { expect, it } from 'vitest';

it('桌面检查即使启动失败也只清自己的合成档案，截图和指定保留的现场独立', () => {
  const temp = mkdtempSync(join(tmpdir(), 'picker-cleanup-'));
  const output = join(temp, 'screenshots');
  const previous = join(temp, 'steam-picker-040-old123');
  try {
    for (const folder of [output, previous]) {
      mkdirSync(folder);
      writeFileSync(join(folder, 'marker'), 'keep');
    }
    // Use a nonexistent executable in an isolated temp directory. Nothing is
    // launched, and the same finally path runs as on a failed desktop check.
    const run = (keep: boolean, dest: string) => {
      const result = spawnSync(process.execPath, [
        resolve('scripts/picker-smoke.mjs'), join(temp, 'missing-app.exe'),
      ], {
        env: {
          ...process.env, TMPDIR:temp, TEMP:temp, TMP:temp, PICKER_OUTPUT:dest,
          SMOKE_KEEP: keep ? '1' : '0', PICKER_HEADLESS:'1', PICKER_AUDIT:'',
        },
        encoding:'utf8', windowsHide:true, timeout:10000,
      });
      if (result.error) throw result.error;
      expect(result.status).not.toBe(0);
      expect(result.stderr).toContain('missing-app.exe');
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
    rmSync(temp, { recursive:true, force:true, maxRetries:3 });
  }
}, 35000);
