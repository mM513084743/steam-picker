import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

const script = '../scripts/installer-manifest.mjs';
const { installerManifest } = await import(script) as {
  installerManifest(root: string, uninstaller: string): Promise<string>;
};
const sqlite = 'resources/app.asar.unpacked/node_modules/better-sqlite3/prebuilds/win32-x64.node';
const required = ['Steam 游戏抽选器.exe', 'd3dcompiler_47.dll', 'vulkan-1.dll', 'resources/app.asar', sqlite];
const sha = (value: string) => createHash('sha256').update(value).digest('hex');

describe('Windows 安装与恢复清单', () => {
  let lab: string, root: string, uninstaller: string;
  function add(name: string, contents = name) {
    const file = join(root, name);
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, contents);
  }
  beforeEach(() => {
    lab = mkdtempSync(join(tmpdir(), 'sp-manifest-'));
    root = join(lab, '包 内容');
    uninstaller = join(lab, 'original-uninstaller');
    writeFileSync(uninstaller, 'uninstall');
    for (const name of required) add(name);
  });
  afterEach(() => rmSync(lab, { recursive: true, force: true }));

  it('固定每个文件与卸载器的摘要，覆盖目录版稍后才会收到的提权助手', async () => {
    add('resources/elevate.exe');
    add('locales/zh-CN.pak', 'aaa');
    const initial = await installerManifest(root, uninstaller);
    expect(await installerManifest(root, uninstaller)).toBe(initial);
    for (const file of [...required, 'resources/elevate.exe']) {
      expect(initial).toContain('"' + file.replaceAll('/', '\\') + '" "' + sha(file) + '"');
    }
    expect(initial).toContain('"Uninstall Steam 游戏抽选器.exe" "' + sha('uninstall') + '"');
    expect(initial).toContain(sha('aaa'));
    add('locales/zh-CN.pak', 'bbb');
    expect(await installerManifest(root, uninstaller)).toBe(initial.replace(sha('aaa'), sha('bbb')));
  });

  it('旧版多余的原生模块仅允许具体文件名，清理子目录时从最深一层开始', async () => {
    const manifest = await installerManifest(root, uninstaller);
    const legacy = manifest.split('!macro spLegacy Action')[1].split('!macroend')[0];
    expect(legacy).toContain('win32-arm64.node');
    expect(legacy).not.toContain('win32-x64.node');
    expect(legacy).not.toMatch(/[?*]/);
    const dirs = (macro: string) => manifest.split('!macro ' + macro + ' Action\n')[1].split('!macroend')[0].trimEnd().split('\n');
    expect(dirs('spReverseDirectories')).toEqual(dirs('spDirectories').reverse());
  });

  it('v0.6.0 正式版独有的 11 份文件逐项固定摘要，旧目录不计入新载荷', async () => {
    const manifest = await installerManifest(root, uninstaller);
    const entries = (macro: string) => manifest.split('!macro ' + macro + ' Action\n')[1]
      .split('!macroend')[0].trimEnd().split('\n').map(line => line.split('"')[1]);
    const published: Record<string, string> = JSON.parse(readFileSync('build/nsis/legacy-0.6.0.json', 'utf8'));
    // Independent of the manifest generator. Extract the published v0.6.0 Setup and
    // hash the sorted [path, digest] pairs for the 11 CI-only files (C046).
    const released = Object.keys(published).sort().map(file => [file, published[file]]);
    expect(sha(JSON.stringify(released))).toBe('f6d7290c3b172473c219b88f97c5c750e06a5f55bc568cf4aad876326374651c');
    const files = entries('spOld060Files'), dirs = entries('spOld060Directories');
    expect(files).toHaveLength(11);
    expect(files.map(file => file.replaceAll('\\', '/')).sort()).toEqual(Object.keys(published).sort());
    expect(dirs).toHaveLength(7);
    expect(entries('spOld060Reverse')).toEqual([...dirs].reverse());
    expect(manifest).toContain('!define SP_MAX_PREVIOUS_060 100\n');
    expect(Number(manifest.match(/SP_MAX_TARGET (\d+)/)?.[1])).toBeGreaterThan(100);
    for (const file of files) {
      const hash = published[file.replaceAll('\\', '/')];
      expect(hash).toMatch(/^[a-f0-9]{64}$/);
      expect(manifest).toContain('"' + file + '" "' + hash + '"');
      expect(file).not.toMatch(/[?*$]|\.\./);
      expect(entries('spPayload')).not.toContain(file);
      const parts = file.split('\\');
      while (parts.pop() && parts.length) {
        expect([...entries('spDirectories'), ...dirs]).toContain(parts.join('\\'));
      }
    }
    for (const dir of dirs) {
      expect(entries('spDirectories')).not.toContain(dir);
      expect(files.some(file => file.startsWith(dir + '\\'))).toBe(true);
      const parent = dir.slice(0, dir.lastIndexOf('\\'));
      expect(dirs.indexOf(parent)).toBeLessThan(dirs.indexOf(dir));
    }
  });

  it('已进入新包的路径只按新包校验，不重复计算或清理', async () => {
    const prior = 'resources/app-update.yml';
    add(prior, 'current metadata');
    const manifest = await installerManifest(root, uninstaller);
    expect(manifest.split('resources\\app-update.yml')).toHaveLength(2);
    expect(manifest).toContain('"resources\\app-update.yml" "' + sha('current metadata') + '"');
    expect(manifest).not.toContain('ab4f78fccda748dbf120ef0ddfec82637569a8fe6759415980a38fe42a1597f8');
  });

  it.each(required)('拒绝缺少 %s 的载荷', async name => {
    rmSync(join(root, name));
    await expect(installerManifest(root, uninstaller)).rejects.toThrow('Incomplete Windows build');
  });

  it('拒绝可展开为 NSIS 变量的名称和伪装成程序文件的符号链接', async () => {
    add('resources/$INSTDIR.txt');
    await expect(installerManifest(root, uninstaller)).rejects.toThrow('Unsafe installer filename');
    rmSync(join(root, 'resources/$INSTDIR.txt'));
    const other = join(lab, 'elsewhere');
    mkdirSync(other);
    symlinkSync(other, join(root, 'outside'), 'junction');
    await expect(installerManifest(root, uninstaller)).rejects.toThrow('regular file');
  });
});

const recoveryScript = '../scripts/check-installer-recovery.mjs';
const { recoveryPlan, inventoryDigest, metadata060 } = await import(recoveryScript) as {
  recoveryPlan(digest: string, upgrade?: string): {
    version: string; files: number; inventory?: string; legacy: boolean; extraDir: string; repair: string[];
  };
  inventoryDigest(files: Record<string, string>, uninstall: string): string;
  metadata060: string;
};

describe('C052 正式安装包与升级场景', () => {
  const v059 = 'cc82d1b45f43c22158786fdf398ec868ab5c0d5a946b5811840a8202d76fcb85';
  const v060 = 'db8a620508299feb17f5aed416ca7551eabf14b44dc0a4e8a4e14965e135014b';
  const v061 = '70f278ccbfb98e2c789e3ff8aff889c072950f70bfcf8ae26f85d54510c82ae5';
  const dlls = ['d3dcompiler_47.dll', 'vulkan-1.dll'];

  it('恢复测试固定三版正式附件，拒绝同版候选包和未知摘要', () => {
    expect(recoveryPlan(v059)).toMatchObject({ version:'0.5.9', files:140 });
    expect(recoveryPlan(v060)).toMatchObject({ version:'0.6.0', files:149 });
    expect(recoveryPlan(v061)).toMatchObject({ version:'0.6.1', files:138 });
    const local = '67b1d567b1ecd1ad6c36db6dbd498f49f2f33f63e7c05be75c9255bffb26d487';
    for (const hash of [local, '0'.repeat(64), '']) expect(() => recoveryPlan(hash)).toThrow('Expected official');
    expect(() => recoveryPlan(v061, 'unknown')).toThrow('Unknown upgrade mode');
  });

  it.each(['same', 'move', 'repair'])('%s 按前一版本区分合法旧文件和缺件', mode => {
    expect(() => recoveryPlan(v059, mode)).toThrow('recovery only');
    expect(recoveryPlan(v060, mode)).toMatchObject({
      legacy:true, extraDir:join('resources', 'app.asar.unpacked', 'node_modules', 'better-sqlite3', 'build'),
      repair:[join('resources', 'app-update.yml'), ...dlls],
      inventory:'add2fc11727d23777d5572f55596df8e77b0e983ffe87db9e35df68954cfceeb',
    });
    expect(recoveryPlan(v061, mode)).toMatchObject({
      legacy:false, extraDir:'resources', repair:dlls,
      inventory:'6cc0eefa6b650c572c055138c7618831363d09ad25ef27390f180e654ced71fa',
    });
  });

  it('放入 v0.6.1 的旧更新配置逐字节匹配 v0.6.0，能检出跨版放宽识别的问题', () => {
    const published = JSON.parse(readFileSync('build/nsis/legacy-0.6.0.json', 'utf8'));
    expect(sha(metadata060)).toBe(published['resources/app-update.yml']);
  });

  it('清单忽略顺序、路径分隔符和单独核对的卸载器，识别同数量的替换与改名', () => {
    const uninstall = 'Uninstall Steam 游戏抽选器.exe';
    const files = { '目录\\a':sha('a'), b:sha('b'), [uninstall]:sha('uninstall') };
    const digest = inventoryDigest(files, uninstall);
    expect(digest).toBe(sha(JSON.stringify([['b', sha('b')], ['目录/a', sha('a')]])));
    expect(inventoryDigest({ b:sha('b'), '目录/a':sha('a') }, uninstall)).toBe(digest);
    expect(inventoryDigest({ ...files, b:sha('changed') }, uninstall)).not.toBe(digest);
    expect(inventoryDigest({ '目录/a':sha('a'), B:sha('b') }, uninstall)).not.toBe(digest);
  });
});

describe('Windows 安装器与 electron-builder 的约定', () => {
  const vendor = 'node_modules/app-builder-lib/templates/nsis/';
  it('模板仍在旧版卸载前设置快捷方式，登记后才调用最终校验', () => {
    const section = readFileSync(vendor + 'installSection.nsh', 'utf8');
    const order = ['setLinkVars', 'uninstallOldVersion SHELL_CONTEXT', 'installApplicationFiles',
      'registryAddInstallInfo', 'addStartMenuLink', 'addDesktopLink', 'customInstall', 'StartApp'];
    let position = -1;
    for (const step of order) {
      const next = section.indexOf('!insertmacro ' + step);
      expect(next, step).toBeGreaterThan(position);
      position = next;
    }
  });

  it('恢复清单覆盖模板写入的每个注册表值及其类型', () => {
    const template = readFileSync(vendor + 'include/installer.nsh', 'utf8')
      .split('!macro registryAddInstallInfo')[1].split('!macroend')[0];
    const hooks = readFileSync('build/nsis/registration.nsh', 'utf8')
      .split('!macro spRegistryFields Action')[1].split('!macroend')[0];
    const fields = (source: string, regex: RegExp) =>
      [...new Set([...source.matchAll(regex)].map(match => match.slice(1).join('/')))].sort();
    const writes = fields(template, /WriteReg(Str|DWORD) SHELL_CONTEXT "\$\{(\w+)\}" "?(\w+)/g);
    expect(writes.length).toBeGreaterThan(10);
    expect(fields(hooks, /!insertmacro \$\{Action\} (Str|DWORD) "\$\{(\w+)\}" (\w+)/g)).toEqual(writes);
  });

  it.each(['recovery', 'same', 'move', 'repair'])('仅允许新沙盒复测 %s，必须显式传入安装包和摘要', mode => {
    const args = mode === 'recovery' ? [] : ['--upgrade', mode, '--reference', 'win-unpacked'];
    const result = spawnSync(process.execPath, ['scripts/check-installer-recovery.mjs', ...args],
      { encoding:'utf8', windowsHide:true });
    expect(result.status).toBe(1);
    expect(result.stderr).toMatch(/Run only in a new x64 Windows Sandbox|Supply old Setup/);
  });
});
