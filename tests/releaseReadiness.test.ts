import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const check = resolve('scripts/check-project.mjs');

function preflight(candidate: boolean, download: string, tag = '') {
  const dir = mkdtempSync(join(tmpdir(), 'picker-release-'));
  try {
    const write = (name: string, text: string) => writeFileSync(join(dir, name), text);
    const pkg = { version: '1.1.0', dependencies: {}, devDependencies: {} };
    mkdirSync(join(dir, 'docs'));
    write('package.json', JSON.stringify(pkg));
    write('package-lock.json', JSON.stringify({ version: pkg.version, packages: { '': pkg } }));
    write('CHANGELOG.md', [
      '## v1.1.0 · 新版本' + (candidate ? '（开发中，RC1）' : ''),
      '## v1.0.1 · 未发布功能（开发中）',
      '## v1.0.0 · 上一正式版',
    ].join('\n'));
    const prefix = '/releases/download/v' + download + '/';
    write('README.md', [
      prefix + 'Steam-Picker-' + download + '-win-x64-Setup.exe',
      prefix + 'Steam-Picker-' + download + '-win-x64-Portable.exe',
      prefix + 'SHA256SUMS.txt',
    ].join('\n'));
    const result = spawnSync(process.execPath, [check], {
      cwd: dir, env: { ...process.env, PICKER_RELEASE_TAG: tag }, encoding: 'utf8', windowsHide: true,
    });
    if (result.error) throw result.error;
    return { status: result.status, errors: result.stderr };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

describe('候选版与正式版打包检查', () => {
  it('本地候选版保留最近正式版的下载地址，跳过未发布的开发版本', () => {
    expect(preflight(true, '1.0.0').status).toBe(0);
    expect(preflight(true, '1.1.0').errors).toContain('README download mismatch');
  });

  it('即使版本、链接和标签都已切换，也不能用开发中的说明执行正式工作流', () => {
    const result = preflight(true, '1.1.0', 'v1.1.0');
    expect(result.status).not.toBe(0);
    expect(result.errors).toContain('Release notes still marked as development');
  });

  it('正式版接受匹配的标签和下载地址，拒绝旧链接与错误标签', () => {
    expect(preflight(false, '1.1.0', 'v1.1.0').status).toBe(0);
    expect(preflight(false, '1.0.0', 'v1.1.0').errors).toContain('README download mismatch');
    expect(preflight(false, '1.1.0', 'v1.0.0').errors).toContain('Tag mismatch');
  });
});
