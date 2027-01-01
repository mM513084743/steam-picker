// Upgrade and fault tests only in a fresh Windows Sandbox. No development
// dependencies or account data. See docs/RELEASE.md before running.
import assert from 'node:assert/strict';
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { once } from 'node:events';
import fs from 'node:fs';
import os from 'node:os';
import { basename, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { setTimeout as wait } from 'node:timers/promises';

assert.ok(process.platform === 'win32' && process.arch === 'x64' &&
  os.userInfo().username === 'WDAGUtilityAccount', 'Run only in a new x64 Windows Sandbox');

const { positionals:[previous, candidate, expected, ...extra], values:{ upgrade, reference } } = parseArgs({
  allowPositionals:true, options:{ upgrade:{ type:'string' }, reference:{ type:'string' } },
});
assert.ok(!extra.length && (upgrade === undefined ? reference === undefined :
  ['same', 'move', 'repair'].includes(upgrade) && reference), 'Use --upgrade same|move|repair with --reference win-unpacked');
assert.match(expected ?? '', /^[a-f0-9]{64}$/i, 'Supply old Setup, new Setup and verified new SHA-256');
const old = resolve(previous), next = resolve(candidate);
const sha = file => {
  assert.ok(fs.lstatSync(file).isFile(), 'Expected regular file');
  return createHash('sha256').update(fs.readFileSync(file)).digest('hex');
};
// Pin the published binaries, not an arbitrary build with the same version.
const baselines = new Map([
  ['cc82d1b45f43c22158786fdf398ec868ab5c0d5a946b5811840a8202d76fcb85', { version:'0.5.9', files:140 }],
  ['db8a620508299feb17f5aed416ca7551eabf14b44dc0a4e8a4e14965e135014b', { version:'0.6.0', files:149 }],
]);
const official = sha(old), prior = baselines.get(official);
assert.ok(prior, 'Expected official v0.5.9 or v0.6.0 Windows x64 Setup');
assert.equal(sha(next), expected.toLowerCase(), 'Unexpected candidate');
assert.notEqual(expected.toLowerCase(), official);
const compare = fileURLToPath(new URL('./check-windows-payload.mjs', import.meta.url));
const current = upgrade && JSON.parse(fs.readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
if (upgrade) {
  assert.equal(prior.version, '0.6.0', 'Upgrade checks require the official v0.6.0 Setup');
  const info = file => fs.lstatSync(file, { throwIfNoEntry:false });
  assert.ok(info(compare)?.isFile(), 'Include scripts/check-windows-payload.mjs');
  const required = [current.productName + '.exe', 'd3dcompiler_47.dll', 'vulkan-1.dll', join('resources', 'app.asar')];
  assert.ok(info(reference)?.isDirectory() && required.every(file => info(join(reference, file))?.isFile()),
    'Supply the matching Windows payload');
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
const dlls = ['d3dcompiler_47.dll', 'vulkan-1.dll'];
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
  assert.ok(!fs.existsSync(work), 'Leftover upgrade workspace');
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
      // Both pinned versions use the same DLLs. Never move incomplete bytes.
      if (!fs.existsSync(file) || sha(file) !== before.files[dll]) continue;
      const held = join(lab, phase + '-' + writes[i] + '-' + dll);
      assert.ok(!fs.existsSync(held));
      fs.renameSync(file, held);
      writes[i]++;
      assert.equal(sha(held), before.files[dll]);
    }
  });
  assert.deepEqual(writes, [limit, limit], 'Fault injection did not run at the expected point');
  assert.equal(code, 2, 'Expected a failed upgrade with successful recovery');
  assert.deepEqual(snapshot(), before, 'Old installation, registry or shortcuts changed');
  console.log('PASS', phase, 'exit', code, 'writes', writes, 'old files, uninstaller, registry, links and cache');
}

// These checks use the actual v0.6.0 release, not a locally rebuilt lookalike.
const metadata = join('resources', 'app-update.yml');
const build = join('resources', 'app.asar.unpacked', 'node_modules', 'better-sqlite3', 'build');
async function checkRefusals() {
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

  const foreign = join(target, build, 'extra.txt');
  fs.writeFileSync(foreign, 'keep me', { flag:'wx' });
  assert.equal(await run(next), 2);
  local(join(target, build));
  assert.equal(fs.readFileSync(foreign, 'utf8'), 'keep me');
  fs.renameSync(foreign, join(lab, 'retained.txt'));
  assert.deepEqual(snapshot(), before);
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
  assert.ok(before.files[metadata]);
  assert.equal(Object.keys(before.files).filter(file => file.startsWith(build + '\\')).length, 10);
  if (upgrade === 'same') await checkRefusals();
  if (upgrade === 'repair') {
    for (const file of [metadata, ...dlls]) {
      const held = join(lab, 'old-' + basename(file));
      fs.renameSync(join(target, file), held);
      assert.equal(sha(held), before.files[file]);
    }
  }
  assert.equal(await run(next, undefined, dir), 0, 'Expected a successful upgrade');
  local(dir);
  if (dir !== target) assert.ok(!fs.existsSync(target), 'Old directory still present after relocation');
  for (const path of [work, dir + '.sp-txn', join(dir, metadata), join(dir, build)]) {
    assert.ok(!fs.existsSync(path), 'Unexpected remnant: ' + path);
  }
  execFileSync(process.execPath, [compare, '--installed', resolve(reference), dir], { stdio:'inherit', windowsHide:true });
  checkRegistration(dir, current.version);
  assert.equal(sha(cache), expected.toLowerCase(), 'Installer cache was not updated');
  console.log('PASS', upgrade, 'v' + current.version, 'old files removed, registration, shortcuts and cache');
}

assert.equal(await run(old), 0);
const before = snapshot();
assert.ok(before.files[name + '.exe'] && before.files[uninstall]);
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
assert.ok(!fs.existsSync(installed));
await wait(1200);
clean();
console.log('PASS v' + (upgrade ? current : prior).version + ' uninstall');
