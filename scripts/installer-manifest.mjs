// Run by makensis on the build machine. Nothing in the installed directory is
// ever used to decide what a new package should contain or may remove.
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { createReadStream, lstatSync, mkdtempDisposableSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import assert from 'node:assert/strict';

const exe = 'Steam 游戏抽选器.exe';
const uninstall = 'Uninstall ' + exe;
const sqlite = 'resources\\app.asar.unpacked\\node_modules\\better-sqlite3\\prebuilds\\';
// v0.5.9 shipped these extra prebuilds. Never use a wildcard to remove them.
const previousOnly = ['darwin-arm64','darwin-x64','linux-arm64','linux-x64',
  'linuxmusl-arm64','linuxmusl-x64','win32-arm64'].map(arch => sqlite + arch + '.node');

// The published v0.6.0 Windows build also shipped CI metadata. Only the
// exact released bytes are disposable. A local build may not contain them.
const released060 = JSON.parse(readFileSync(new URL('../build/nsis/legacy-0.6.0.json', import.meta.url), 'utf8'));

function previousLayout(seen) {
  const files = [], dirs = new Set();
  for (const [relative, digest] of Object.entries(released060)) {
    const parts = relative.split('/');
    assert.ok(parts[0] === 'resources' && parts.every(part => /^[a-zA-Z0-9_][a-zA-Z0-9_.-]*$/.test(part))
      && /^[a-f0-9]{64}$/.test(digest), 'Invalid v0.6.0 installation entry');
    const name = parts.join('\\');
    if (seen.has(name.toLowerCase())) continue;
    files.push([name, digest]);
    for (let n = 1; n < parts.length; n++) {
      const dir = parts.slice(0, n).join('\\');
      if (!seen.has(dir.toLowerCase())) dirs.add(dir);
    }
  }
  return { files, dirs:[...dirs] };
}

async function hash(file) {
  assert.ok(lstatSync(file).isFile(), 'Expected a regular file: ' + file);
  const result = createHash('sha256');
  for await (const chunk of createReadStream(file)) result.update(chunk);
  return result.digest('hex');
}

export async function installerManifest(root, uninstaller) {
  const files = new Map(), dirs = [], seen = new Set([uninstall.toLowerCase()]);
  async function visit(folder, prefix) {
    assert.ok(lstatSync(folder).isDirectory(), 'Expected a directory: ' + folder);
    for (const name of readdirSync(folder).sort()) {
      // File names are emitted as literal NSIS arguments and cleanup paths.
      assert.ok(/^[\p{L}\p{N}_. -]+$/u.test(name) && !/[. ]$/.test(name),
        'Unsafe installer filename: ' + name);
      const relative = prefix + name;
      const key = relative.toLowerCase();
      assert.ok(!seen.has(key), 'Duplicate Windows path: ' + relative);
      seen.add(key);
      const path = join(folder, name);
      if (lstatSync(path).isDirectory()) {
        dirs.push(relative);
        await visit(path, relative + '\\');
      } else {
        files.set(relative, await hash(path));
      }
    }
  }
  await visit(root, '');
  for (const required of [exe, 'd3dcompiler_47.dll', 'vulkan-1.dll', 'resources\\app.asar', sqlite + 'win32-x64.node']) {
    assert.ok(files.has(required), 'Incomplete Windows build: ' + required);
  }
  files.set(uninstall, await hash(uninstaller));
  const legacy = previousOnly.filter(name => !files.has(name));
  const old = previousLayout(seen);
  const max = Math.max(...[...files.keys(), ...legacy].map(name => name.length));
  const oldMax = Math.max(max, ...old.files.map(([name]) => name.length));
  // Include the backslash, the temporary sibling suffix and the terminating NUL.
  assert.ok(oldMax < 200, 'Installer payload path too long');
  const lines = ['!define SP_MAX_TARGET ' + (260 - max - 22),
    '!define SP_MAX_PREVIOUS_060 ' + (260 - oldMax - 22)];
  function each(name, entries) {
    lines.push('!macro ' + name + ' Action');
    for (const entry of entries) lines.push('  !insertmacro ${Action} "' + entry.join('" "') + '"');
    lines.push('!macroend');
  }
  each('spDirectories', dirs.map(dir => [dir]));
  each('spPayload', files);
  each('spLegacy', legacy.map(file => [file, '']));
  each('spOld060Directories', old.dirs.map(dir => [dir]));
  each('spOld060Files', old.files);
  each('spOld060Reverse', old.dirs.reverse().map(dir => [dir]));
  each('spReverseDirectories', dirs.reverse().map(dir => [dir]));
  return lines.join('\n') + '\n';
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const [, , archive, uninstaller, output] = process.argv;
  assert.ok(output && archive.endsWith('.7z') && basename(uninstaller).endsWith('__uninstaller.exe'));
  // electron-builder adds resources/elevate.exe to the archive before it
  // finalizes win-unpacked. Use exactly the bytes NSIS is about to embed.
  const zip = resolve(import.meta.dirname, '../node_modules/electron-winstaller/vendor/7z-x64.exe');
  using scratch = mkdtempDisposableSync(join(dirname(uninstaller), 'installer-manifest-'));
  execFileSync(zip, ['x', archive, '-o' + scratch.path, '-y'], { stdio:'pipe', windowsHide:true });
  writeFileSync(output, '\uFEFF' + await installerManifest(scratch.path, uninstaller), 'utf8');
}
