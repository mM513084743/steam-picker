import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const check = resolve('scripts/check-project.mjs');

function preflight(candidate: boolean, download: string, tag = '', intro = '') {
  const dir = mkdtempSync(join(tmpdir(), 'picker-release-'));
  try {
    const write = (name: string, text: string) => writeFileSync(join(dir, name), text);
    const pkg = { version: '1.1.0', dependencies: {}, devDependencies: {} };
    mkdirSync(join(dir, 'docs'));
    write('package.json', JSON.stringify(pkg));
    write('package-lock.json', JSON.stringify({ version: pkg.version, packages: { '': pkg } }));
    write('CHANGELOG.md', [
      '## v1.1.0 · 新版本' + (candidate ? '（开发中，RC1）' : ''),
      '', intro, '',
      '## v1.0.1 · 未发布功能（开发中）',
      '本地候选版，尚未发布。公开下载仍为 v1.0.0。',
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

  it('只去掉标题里的开发标记时，正式工作流仍会拦住候选版首段', () => {
    const intro = '本地候选版，尚未发布。公开下载仍为 v1.0.0。';
    expect(preflight(true, '1.0.0', '', intro).status).toBe(0);
    const result = preflight(false, '1.1.0', 'v1.1.0', intro);
    expect(result.status).not.toBe(0);
    expect(result.errors).toContain('Release notes still marked as development');
    expect(preflight(false, '1.1.0', 'v1.1.0', '试用过候选版的玩家请手动换包。').status).toBe(0);
  });

  it('正式版接受匹配的标签和下载地址，拒绝旧链接与错误标签', () => {
    expect(preflight(false, '1.1.0', 'v1.1.0').status).toBe(0);
    expect(preflight(false, '1.0.0', 'v1.1.0').errors).toContain('README download mismatch');
    expect(preflight(false, '1.1.0', 'v1.0.0').errors).toContain('Tag mismatch');
  });
});

describe('Windows 安装文件核对', () => {
  function compare(change: (target: string) => void, installed = false) {
    const dir = mkdtempSync(join(tmpdir(), 'picker-payload-'));
    try {
      const source = join(dir, 'win-unpacked');
      const target = join(dir, '升级 路径');
      for (const root of [source, target]) {
        mkdirSync(join(root, 'resources'), { recursive: true });
        for (const name of ['Steam 游戏抽选器.exe', 'd3dcompiler_47.dll', 'vulkan-1.dll', 'resources/app.asar']) {
          writeFileSync(join(root, name), 'data');
        }
      }
      change(target);
      const args = [resolve('scripts/check-windows-payload.mjs'), source, target];
      if (installed) args.push('--installed');
      const result = spawnSync(process.execPath, args, { encoding: 'utf8', windowsHide: true });
      if (result.error) throw result.error;
      return result;
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }

  it('压缩包与目录版相同，安装目录只额外允许并要求卸载器', () => {
    const addUninstaller = (root: string) => writeFileSync(join(root, 'Uninstall Steam 游戏抽选器.exe'), 'uninstall');
    expect(compare(() => {}).status).toBe(0);
    expect(compare(addUninstaller, true).status).toBe(0);
    expect(compare(() => {}, true).stderr).toContain('Missing: Uninstall');
    expect(compare(addUninstaller).stderr).toContain('Unexpected: Uninstall');
  });

  it('报告缺失的图形运行库、遗留文件和长度相同但内容不同的资源', () => {
    const lost = compare(root => {
      rmSync(join(root, 'd3dcompiler_47.dll'));
      rmSync(join(root, 'vulkan-1.dll'));
      writeFileSync(join(root, 'old.dll'), 'stale');
    });
    expect(lost.status).not.toBe(0);
    expect(lost.stderr).toContain('d3dcompiler_47.dll');
    expect(lost.stderr).toContain('vulkan-1.dll');
    expect(lost.stderr).toContain('old.dll');
    const changed = compare(root => writeFileSync(join(root, 'resources/app.asar'), 'edit'));
    expect(changed.stderr).toContain('SHA-256 mismatch');
  });
});
