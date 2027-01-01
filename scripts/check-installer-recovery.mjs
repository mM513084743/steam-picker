// Destructive fault injection only in a fresh Windows Sandbox. No development
// dependencies or account data. See docs/RELEASE.md before running.
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { once } from 'node:events';
import fs from 'node:fs';
import os from 'node:os';
import { join, resolve } from 'node:path';
import { setTimeout as wait } from 'node:timers/promises';

assert.ok(process.platform === 'win32' && process.arch === 'x64' &&
  os.userInfo().username === 'WDAGUtilityAccount', 'Run only in a new x64 Windows Sandbox');

const [previous, candidate, expected] = process.argv.slice(2);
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
const remove = join(target, 'Uninstall ' + name + '.exe');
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

async function run(exe, probe) {
  // NSIS reads the unquoted remainder of the command line after /D=.
  const args = ['/S', '/currentuser'];
  if (exe !== remove) args.push('/D=' + target);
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

assert.equal(await run(old), 0);
const before = snapshot();
assert.ok(before.files[name + '.exe'] && before.files['Uninstall ' + name + '.exe']);
for (const phase of ['staging', 'activated']) {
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
assert.equal(sha(remove), before.files['Uninstall ' + name + '.exe']);
assert.equal(await run(remove), 0);
for (let i = 0; i < 120 && fs.existsSync(target); i++) await wait(500);
assert.ok(!fs.existsSync(target));
await wait(1200);
clean();
console.log('PASS v' + prior.version + ' uninstall');
