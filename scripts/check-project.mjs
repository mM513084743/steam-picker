import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';

const read = file => fs.readFileSync(file, 'utf8');
const pkg = JSON.parse(read('package.json'));
const lock = JSON.parse(read('package-lock.json'));
const { version } = pkg;
const tag = 'v' + version;
assert.match(version, /^\d+\.\d+\.\d+$/);
for (const entry of [lock, lock.packages['']]) {
  assert.equal(entry.version, version, 'package-lock.json version mismatch');
}
for (const key of ['dependencies', 'devDependencies']) {
  assert.deepEqual(lock.packages[''][key], pkg[key], 'Run npm install --package-lock-only');
}
const notes = read('CHANGELOG.md').split(/^## /m)[1] ?? '';
const [heading, intro = ''] = notes.split(/\r?\n\s*/, 2);
const development = heading.includes('开发中');
assert.ok(heading.split(/\s/)[0] === tag, 'First changelog entry must match ' + tag);
if (process.env.PICKER_RELEASE_TAG) {
  assert.equal(process.env.PICKER_RELEASE_TAG, tag, 'Tag mismatch');
  // The first section is copied verbatim to the GitHub release notes.
  assert.ok(!development && !intro.includes('尚未发布'), 'Release notes still marked as development');
}
const guide = read('README.md');
// On a development branch keep the public download table pinned to the last published release.
const downloadVersion = !process.env.PICKER_RELEASE_TAG && development
  ? read('CHANGELOG.md').split(/^## v/m).slice(1).find(entry => !entry.split('\n')[0].includes('开发中'))?.split(/\s/)[0] : version;
assert.match(downloadVersion, /^\d+\.\d+\.\d+$/);
for (const name of ['Setup.exe', 'Portable.exe', 'SHA256SUMS.txt']) {
  const file = name.endsWith('.exe') ? 'Steam-Picker-' + downloadVersion + '-win-x64-' + name : name;
  assert.ok(guide.includes('/releases/download/v' + downloadVersion + '/' + file), 'README download mismatch: ' + file);
}
const docs = [
  ...fs.readdirSync('.').filter(f => f.endsWith('.md')),
  ...fs.readdirSync('docs', {recursive:true}).filter(f => f.endsWith('.md')).map(f => path.join('docs', f)),
];
let links = 0;
for (const file of docs) {
  const body = read(file);
  for (const [, raw] of body.matchAll(/\[[^\]\n]*\]\(([^)\n]+)\)/g)) {
    if (/^(https?:|mailto:|#)/i.test(raw)) continue;
    const target = path.resolve(path.dirname(file), decodeURIComponent(raw.split('#')[0]));
    assert.ok(!path.relative('.', target).startsWith('..') && fs.existsSync(target), file + ' -> ' + raw);
    links++;
  }
}
console.log(tag, docs.length, 'documents,', links, 'local links OK');
