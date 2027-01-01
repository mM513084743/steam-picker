// Read-only comparison against a trusted win-unpacked directory. No user profile is needed.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { createReadStream, lstatSync, readdirSync, realpathSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { createRequire } from 'node:module';

const { productName } = createRequire(import.meta.url)('../package.json');
const { values, positionals } = parseArgs({
  options: { installed: { type: 'boolean' } }, allowPositionals: true,
});
assert.equal(positionals.length, 2, 'Usage: check-windows-payload.mjs [--installed] win-unpacked target');
const [reference, target] = positionals.map(dir => {
  assert.ok(lstatSync(dir).isDirectory(), 'Expected a directory, not a link');
  return realpathSync(dir);
});
assert.notEqual(reference, target, 'Choose a separate package or installation');

function inventory(root, folder = '') {
  const files = [];
  for (const item of readdirSync(join(root, folder), { withFileTypes: true })) {
    const name = join(folder, item.name);
    if (item.isDirectory()) files.push(...inventory(root, name));
    else {
      assert.ok(item.isFile(), 'Unexpected link or special file: ' + name);
      files.push(name);
    }
  }
  return files;
}

async function digest(file) {
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(file)) hash.update(chunk);
  return hash.digest('hex');
}

const files = inventory(reference);
for (const required of [productName + '.exe', 'd3dcompiler_47.dll', 'vulkan-1.dll', join('resources', 'app.asar')]) {
  assert.ok(files.includes(required), 'Incomplete reference: ' + required);
}
const expected = new Set(files);
if (values.installed) expected.add('Uninstall ' + productName + '.exe');
const actual = new Set(inventory(target));
const missing = [...expected].filter(name => !actual.has(name));
const extra = [...actual].filter(name => !expected.has(name));
assert.ok(!missing.length && !extra.length,
  'Missing: ' + missing.join(', ') + ' | Unexpected: ' + extra.join(', '));
for (const name of files) {
  const source = join(reference, name);
  const copy = join(target, name);
  assert.equal(statSync(copy).size, statSync(source).size, 'Size mismatch: ' + name);
  assert.equal(await digest(copy), await digest(source), 'SHA-256 mismatch: ' + name);
}
console.log('Verified', files.length, 'Windows payload files (paths, sizes and SHA-256)');
