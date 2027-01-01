// Upgrade and fault tests only in a fresh Windows Sandbox. No development
// dependencies or account data. See docs/RELEASE.md before running.
import assert from 'node:assert/strict';
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { once } from 'node:events';
import fs from 'node:fs';
import os from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { setTimeout as wait } from 'node:timers/promises';

const dlls = ['d3dcompiler_47.dll', 'vulkan-1.dll'];
const metadata = join('resources', 'app-update.yml');
const build = join('resources', 'app.asar.unpacked', 'node_modules', 'better-sqlite3', 'build');
// Exact public v0.6.0 bytes. Even this file is foreign to a v0.6.1 installation.
export const metadata060 = 'owner: mM513084743\nrepo: steam-picker\nprovider: github\nupdaterCacheDirName: steam-picker-updater\n';

// The key identifies a published Setup. Inventory hashes come from the files
// extracted from that Setup; the NSIS uninstaller is checked separately.
const baselines = new Map([
  ['cc82d1b45f43c22158786fdf398ec868ab5c0d5a946b5811840a8202d76fcb85', { version:'0.5.9', files:140 }],
  ['db8a620508299feb17f5aed416ca7551eabf14b44dc0a4e8a4e14965e135014b', {
    version:'0.6.0', files:149, inventory:'add2fc11727d23777d5572f55596df8e77b0e983ffe87db9e35df68954cfceeb',
  }],
  ['70f278ccbfb98e2c789e3ff8aff889c072950f70bfcf8ae26f85d54510c82ae5', {
    version:'0.6.1', files:138, inventory:'6cc0eefa6b650c572c055138c7618831363d09ad25ef27390f180e654ced71fa',
  }],
]);

export function recoveryPlan(official, upgrade) {
  const prior = baselines.get(official);
  assert.ok(prior, 'Expected official v0.5.9, v0.6.0 or v0.6.1 Windows x64 Setup');
  if (upgrade !== undefined) {
    assert.ok(['same', 'move', 'repair'].includes(upgrade), 'Unknown upgrade mode');
    assert.ok(['0.6.0', '0.6.1'].includes(prior.version), 'v0.5.9 supports recovery only');
  }
  const legacy = prior.version === '0.6.0';
  return { ...prior, legacy, extraDir:legacy ? build : 'resources',
    repair:legacy ? [metadata, ...dlls] : [...dlls] };
}

export function inventoryDigest(files, uninstall) {
  const names = Object.keys(files).filter(file => file !== uninstall);
  const entries = names.map(file => [file.replaceAll('\\', '/'), files[file]]);
  entries.sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0);
  return createHash('sha256').update(JSON.stringify(entries)).digest('hex');
}

function absent(file) {
  assert.equal(fs.lstatSync(file, { throwIfNoEntry:false }), undefined, 'Unexpected remnant: ' + file);
}

function noLegacyMetadata(dir) {
  absent(join(dir, metadata));
  absent(join(dir, build));
}

// Keep this script standalone when copied to the sandbox. Importing the
// plan for tests must never launch an installer or query a user's registry.
if (import.meta.main) await runSandbox();

async function runSandbox() {
  assert.ok(process.platform === 'win32' && process.arch === 'x64' &&
    os.userInfo().username === 'WDAGUtilityAccount', 'Run only in a new x64 Windows Sandbox');

  const { positionals:[previous, candidate, expected, ...extra], values:{ upgrade, reference } } = parseArgs({
    allowPositionals:true, options:{ upgrade:{ type:'string' }, reference:{ type:'string' } },
  });
  assert.ok(!extra.length && (upgrade === undefined ? reference === undefined : reference),
    'Use --upgrade same|move|repair with --reference win-unpacked');
  assert.match(expected ?? '', /^[a-f0-9]{64}$/i, 'Supply old Setup, new Setup and verified new SHA-256');
  const old = resolve(previous), next = resolve(candidate);
  const sha = file => {
    assert.ok(fs.lstatSync(file).isFile(), 'Expected regular file');
    return createHash('sha256').update(fs.readFileSync(file)).digest('hex');
  };
  const official = sha(old), prior = recoveryPlan(official, upgrade);
  assert.equal(sha(next), expected.toLowerCase(), 'Unexpected candidate');
  assert.notEqual(expected.toLowerCase(), official);
  const compare = fileURLToPath(new URL('./check-windows-payload.mjs', import.meta.url));
  const current = upgrade && JSON.parse(fs.readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
  if (upgrade) {
    const info = file => fs.lstatSync(file, { throwIfNoEntry:false });
    assert.ok(info(compare)?.isFile(), 'Include scripts/check-windows-payload.mjs');
    const required = [current.productName + '.exe', 'd3dcompiler_47.dll', 'vulkan-1.dll', join('resources', 'app.asar')];
    assert.ok(info(reference)?.isDirectory() && required.every(file => info(join(reference, file))?.isFile()),
      'Supply the matching Windows payload');
    noLegacyMetadata(reference);
  }

  const guid = 'ff17b57e-e638-591a-a625-c5322331c386';
  const keys = ['Software\\' + guid, 'Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\' + guid];
  function registry(hive, key) {
    const result = spawnSync(join(process.env.SystemRoot, 'System32', 'reg.exe'),
      ['query', hive + '\\' + key], { windowsHide:true });
    assert.ok(!result.error && [0, 1].includes(result.status), 'Registry check failed');
    return result.status === 0 ? result.stdout.toString('latin1').trim().split(/\r?\n/).sort() : [];
  }
  const name = 'Steam 游戏抽选器';
  const links = [join(os.homedir(), 'Desktop'), join(process.env.APPDATA, 'Microsoft', 'Windows', 'Start Menu', 'Programs')]
    .map(dir => join(dir, name + '.lnk'));
  const cache = join(process.env.LOCALAPPDATA, 'steam-picker-updater', 'installer.exe');
  function clean() {
    for (const hive of ['HKCU', 'HKLM']) for (const key of keys) assert.deepEqual(registry(hive, key), []);
    for (const link of links) assert.ok(!fs.existsSync(link), 'Unexpected shortcut');
  }
  clean();
  assert.ok(!fs.existsSync(cache), 'Use a clean Sandbox for this test');
  const lab = fs.mkdtempSync(join(process.env.LOCALAPPDATA, 'sp-recovery-'));
  const target = join(lab, '升级 测试'), work = target + '.sp-txn', saved = join(work, 'old');
  const uninstall = 'Uninstall ' + name + '.exe';
  function local(dir) {
    assert.ok(dir.startsWith(lab) && fs.lstatSync(dir).isDirectory());
    assert.equal(fs.realpathSync.native(dir).toLowerCase(), dir.toLowerCase(), 'Redirected test path');
  }
  local(lab);

  function snapshot() {
    local(target);
    const names = fs.readdirSync(target, { recursive:true }).sort();
    const files = {};
    for (const relative of names) {
      const file = join(target, relative);
      const stat = fs.lstatSync(file);
      assert.ok(!stat.isSymbolicLink());
      if (stat.isDirectory()) local(file);
      else files[relative] = sha(file);
    }
    assert.equal(Object.keys(files).length, prior.files + 1, 'Expected the released files and uninstaller');
    const registration = keys.map(key => registry('HKCU', key));
    assert.ok(registration[0].length && registration[1].some(line => line.trim().split(/\s+/).join(' ') === 'DisplayVersion REG_SZ ' + prior.version));
    assert.equal(sha(cache), official);
    absent(work);
    return { files, registration, links:links.map(sha) };
  }

  async function run(exe, probe, destination = target) {
    // NSIS reads the unquoted remainder of the command line after /D=.
    const args = ['/S', '/currentuser'];
    if (exe === old || exe === next) args.push('/D=' + destination);
    const child = spawn(exe, args, { cwd:lab, windowsHide:true, windowsVerbatimArguments:true,
      argv0:'"' + exe + '"', stdio:'ignore', timeout:300_000 });
    let fault;
    const timer = probe && setInterval(() => {
      if (fault) return;
      try { probe(); } catch (err) {
        if (!['ENOENT', 'EBUSY', 'EACCES', 'EPERM'].includes(err.code)) fault = err;
      }
    }, 30);
    try {
      const [code, signal] = await once(child, 'exit');
      if (fault) throw fault;
      assert.equal(signal, null);
      return code;
    } finally { clearInterval(timer); }
  }

  async function checkRecovery(phase) {
    const limit = phase === 'staging' ? 2 : 1;
    const writes = [0, 0];
    const code = await run(next, () => {
      const switched = fs.existsSync(saved);
      if (phase === 'staging') {
        assert.ok(!switched && fs.existsSync(join(target, name + '.exe')), 'Original moved too early');
      } else if (!switched) return;
      const dir = switched ? target : join(work, 'new');
      if (!fs.existsSync(dir)) return;
      local(dir);
      for (const [i, dll] of dlls.entries()) {
        if (writes[i] >= limit) continue;
        const file = join(dir, dll);
        // The fault probe requires identical DLLs. Never move incomplete bytes.
        if (!fs.existsSync(file) || sha(file) !== before.files[dll]) continue;
        const held = join(lab, phase + '-' + writes[i] + '-' + dll);
        assert.ok(!fs.existsSync(held));
        fs.renameSync(file, held);
        writes[i]++;
        assert.equal(sha(held), before.files[dll]);
      }
    });
    assert.deepEqual(writes, [limit, limit], 'Fault injection missed a write; check timing and both DLL digests');
    assert.equal(code, 2, 'Expected a failed upgrade with successful recovery');
    assert.deepEqual(snapshot(), before, 'Old installation, registry or shortcuts changed');
    console.log('PASS', phase, 'exit', code, 'writes', writes, 'old files, uninstaller, registry, links and cache');
  }

  async function refuseExtra(relative, contents) {
    const file = join(target, relative);
    local(dirname(file));
    fs.writeFileSync(file, contents, { flag:'wx' });
    assert.equal(await run(next), 2);
    local(target);
    local(dirname(file));
    assert.ok(fs.lstatSync(file).isFile());
    assert.equal(fs.readFileSync(file, 'utf8'), contents);
    fs.unlinkSync(file);
    assert.deepEqual(snapshot(), before);
  }

  async function checkRefusals() {
    if (prior.legacy) {
      const file = join(target, metadata);
      const original = fs.readFileSync(file);
      fs.appendFileSync(file, '\n# modified in Sandbox\n');
      const changed = snapshot();
      assert.notEqual(changed.files[metadata], before.files[metadata]);
      assert.equal(await run(next), 2);
      assert.deepEqual(snapshot(), changed, 'Modified release file must be preserved');
      fs.writeFileSync(file, original);
      assert.deepEqual(snapshot(), before);
      console.log('PASS altered v0.6.0 metadata preserved');
    } else {
      await refuseExtra(metadata, metadata060);
      console.log('PASS v0.6.0 metadata rejected and preserved on v' + prior.version);
    }
    await refuseExtra(join(prior.extraDir, 'extra.txt'), 'keep me');
    console.log('PASS unexpected file preserved');

    const outside = join(lab, 'outside'), link = join(target, 'linked');
    fs.mkdirSync(outside);
    const marker = join(outside, 'marker');
    fs.writeFileSync(marker, 'untouched', { flag:'wx' });
    fs.symlinkSync(outside, link, 'junction');
    assert.equal(await run(next), 2);
    local(target);
    assert.ok(fs.lstatSync(link).isSymbolicLink());
    assert.equal(fs.realpathSync.native(link), fs.realpathSync.native(outside));
    assert.equal(fs.readFileSync(marker, 'utf8'), 'untouched');
    fs.unlinkSync(link);
    assert.deepEqual(snapshot(), before);
    console.log('PASS junction and target preserved');
  }

  function checkRegistration(dir, version) {
    // reg.exe output uses the local code page. Use UTF-8 for paths containing Chinese.
    for (const link of links) assert.ok(fs.lstatSync(link).isFile());
    const script = [
      "$ErrorActionPreference='Stop'",
      '[Console]::OutputEncoding=[Text.UTF8Encoding]::new($false)',
      "(Get-ItemProperty -LiteralPath 'HKCU:\\" + keys[0] + "').InstallLocation",
      "$info = Get-ItemProperty -LiteralPath 'HKCU:\\" + keys[1] + "'",
      '$info.DisplayVersion',
      '$info.UninstallString',
      '$shell = New-Object -ComObject WScript.Shell',
      '$shell.CreateShortcut($env:SP_DESKTOP).TargetPath',
      '$shell.CreateShortcut($env:SP_MENU).TargetPath',
    ].join('\n');
    const values = execFileSync(join(process.env.SystemRoot, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe'),
      ['-NoProfile', '-NonInteractive', '-Command', script],
      { encoding:'utf8', windowsHide:true, env:{ ...process.env, SP_DESKTOP:links[0], SP_MENU:links[1] } });
    const exe = join(dir, name + '.exe');
    assert.deepEqual(values.trimEnd().split(/\r?\n/), [dir, version, '"' + join(dir, uninstall) + '" /currentuser', exe, exe]);
  }

  async function checkUpgrade(dir) {
    checkRegistration(target, prior.version);
    if (upgrade === 'same') await checkRefusals();
    if (upgrade === 'repair') {
      for (const file of prior.repair) {
        const held = join(lab, 'old-' + basename(file));
        fs.renameSync(join(target, file), held);
        assert.equal(sha(held), before.files[file]);
      }
    }
    assert.equal(await run(next, undefined, dir), 0, 'Expected a successful upgrade');
    local(dir);
    if (dir !== target) absent(target);
    absent(work);
    absent(dir + '.sp-txn');
    noLegacyMetadata(dir);
    execFileSync(process.execPath, [compare, '--installed', resolve(reference), dir], { stdio:'inherit', windowsHide:true });
    checkRegistration(dir, current.version);
    assert.equal(sha(cache), expected.toLowerCase(), 'Installer cache was not updated');
    console.log('PASS', upgrade, 'v' + current.version, 'old files removed, registration, shortcuts and cache');
  }

  assert.equal(await run(old), 0);
  const before = snapshot();
  assert.ok(before.files[name + '.exe'] && before.files[uninstall]);
  if (prior.inventory) {
    assert.equal(inventoryDigest(before.files, uninstall), prior.inventory, 'Unexpected official installation');
    if (!prior.legacy) noLegacyMetadata(target);
  }
  console.log('PASS official v' + prior.version, prior.files, 'files plus uninstaller');
  const installed = upgrade === 'move' ? join(lab, '迁移 后') : target;
  const remove = join(installed, uninstall);
  if (upgrade) {
    await checkUpgrade(installed);
  } else {
    for (const phase of ['staging', 'activated']) await checkRecovery(phase);
    assert.equal(sha(remove), before.files[uninstall]);
  }
  assert.equal(await run(remove), 0);
  for (let i = 0; i < 120 && fs.existsSync(installed); i++) await wait(500);
  absent(installed);
  await wait(1200);
  clean();
  console.log('PASS v' + (upgrade ? current : prior).version + ' uninstall');
}
