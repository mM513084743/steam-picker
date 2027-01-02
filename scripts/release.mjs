// Run via npm run release:prepare. No network publication or tagging here.
import './check-project.mjs';
import fs from 'node:fs';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {execFileSync} from 'node:child_process';
import {createRequire} from 'node:module';
import assert from 'node:assert/strict';

const require = createRequire(import.meta.url);
const {version, productName, build} = require('../package.json');
assert.equal(process.platform + '-' + process.arch, 'win32-x64');
const digest = f => createHash('sha256').update(fs.readFileSync(f)).digest('hex');
const run = (exe, args, stdio = 'inherit') => execFileSync(exe, args, {stdio, windowsHide:true});
const out = fs.mkdtempSync('release-auto-' + version + '-');
const source = 'STDUTILS-1.14-SOURCE.tar.bz2';
const local = path.join('release', source);
const archive = path.join(out, source);
const url = 'https://github.com/lordmulder/stdutils/releases/download/1.14/StdUtils.2018-10-27.sources.tbz2';
if (fs.existsSync(local)) fs.copyFileSync(local, archive);
else run('curl.exe', ['--fail','--location','--retry','3','--proto','=https','--output',archive,url]);
assert.equal(digest(archive), 'c5e3b1a66219bc9564c2ccc1702691327eecf044ad33404ac268d725d22dca49');
const notices = 'THIRD-PARTY-NOTICES.txt';
const noticeText = fs.readFileSync(notices,'utf8').replaceAll('\r\n','\n');
assert.ok(noticeText.includes(url));
// Vite bundles two independent Three.js releases, including an alias for the shelf.
for (const name of ['three', 'three-shelf']) {
  const dir = path.join('node_modules', name);
  const version = JSON.parse(fs.readFileSync(path.join(dir, 'package.json'), 'utf8')).version;
  const license = fs.readFileSync(path.join(dir, 'LICENSE'), 'utf8').replaceAll('\r\n','\n').trim();
  assert.ok(noticeText.includes('Three.js ' + version) && license && noticeText.includes(license),
    'Missing Three.js ' + version + ' notice in ' + notices);
}
assert.ok(fs.readFileSync('LICENSE','utf8').includes('PolyForm Noncommercial'));
const names = ['Setup', 'Portable'].map(kind => 'Steam-Picker-' + version + '-win-x64-' + kind + '.exe');
const config = path.join(out,'builder.json');
fs.writeFileSync(config, JSON.stringify({
  // Updates use our own release check. Do not infer an app-update.yml from the CI remote.
  ...build, publish:null, directories:{...build.directories, output:out},
  // Only this Windows x64 target can omit the other native prebuilds.
  files:[...build.files, '!node_modules/better-sqlite3/build/**/*',
    '!node_modules/better-sqlite3/prebuilds/{darwin-*,linux-*,linuxmusl-*,win32-arm64}.node'],
  electronDist:path.dirname(require('electron')),
  nsis:{...build.nsis, artifactName:names[0]}, portable:{artifactName:names[1]},
  extraFiles:[notices, 'LICENSE', {from:archive,to:source}],
}));
const builder = path.resolve('node_modules/electron-builder/cli.js');
run(process.execPath, [builder,'--win','nsis','portable','--x64','--config',config,'--publish','never']);
const app = path.join(out,'win-unpacked');
for (const [from, to] of [[archive,source],[notices,notices],['LICENSE','LICENSE']]) {
  assert.equal(digest(path.join(app,to)), digest(from), to);
}
const zip = path.resolve('node_modules/electron-winstaller/vendor/7z-x64.exe');
const sqlite = 'resources/app.asar.unpacked/node_modules/better-sqlite3/prebuilds';
for (const file of ['resources/app-update.yml', path.join(sqlite, '..', 'build')]) {
  assert.ok(!fs.existsSync(path.join(app, file)), 'Unexpected build metadata: ' + file);
}
assert.deepEqual(fs.readdirSync(path.join(app,sqlite)).filter(file => file.endsWith('.node')), ['win32-x64.node']);
const binding = sqlite + '/win32-x64.node';
assert.equal(digest(path.join(app,binding)), digest('node_modules/better-sqlite3/prebuilds/win32-x64.node'));
const bridge = 'resources/mcp-stdio.cjs';
assert.equal(digest(path.join(app,bridge)),digest('scripts/mcp-stdio.cjs'),bridge);
const checks = [productName + '.exe', 'resources/app.asar', bridge, binding, source, notices, 'LICENSE',
  'LICENSE.electron.txt', 'LICENSES.chromium.html'];
for (const file of checks) assert.ok(fs.statSync(path.join(app,file)).size > 0, file);
const sums = [];
for (const name of names) {
  const exe = path.join(out,name);
  // A complete check unpacks over 500 MB per package, even on a failed comparison.
  using scratch = fs.mkdtempDisposableSync(path.join(fs.realpathSync(out), 'payload-check-'));
  const dir = scratch.path;
  run(zip, ['e',exe,'-o'+dir,'-r','app-64.7z','-y'], 'pipe');
  const unpacked = path.join(dir, 'payload');
  run(zip, ['x',path.join(dir,'app-64.7z'),'-o'+unpacked,'-y'], 'pipe');
  run(process.execPath, ['scripts/check-windows-payload.mjs', app, unpacked]);
  sums.push(digest(exe)+'  '+name);
}
for (const smoke of ['picker-smoke.mjs', 'minimal-smoke.mjs', 'check-diagnostics.mjs']) {
  run(process.execPath, [path.join('scripts', smoke), path.join(app, productName + '.exe')]);
}
const deliver = path.join(out,'deliver');
fs.mkdirSync(deliver);
for (const name of names) fs.copyFileSync(path.join(out,name),path.join(deliver,name));
fs.writeFileSync(path.join(deliver,'SHA256SUMS.txt'),sums.join('\n')+'\n');
const notes = fs.readFileSync('CHANGELOG.md','utf8').split(/^## /m)[1];
fs.writeFileSync(path.join(out,'notes.md'),'## '+notes.trimEnd()+'\n\nWindows x64 · 未签名。下载后请核对 SHA256SUMS.txt。\n');
console.log('Verified local files:', deliver);
if (process.env.GITHUB_OUTPUT) {
  fs.appendFileSync(process.env.GITHUB_OUTPUT,'out='+out+'\n');
}
