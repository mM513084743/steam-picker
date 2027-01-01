/** Shared by the full, minimal and upgrade checks. A supplied path must never fall back to development. */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';

const require = createRequire(import.meta.url);

export function desktopTarget(exe, ...extra) {
  assert.equal(extra.length, 0, 'Expected at most one desktop executable');
  const packaged = exe !== undefined;
  if (packaged) assert.ok(exe.trim() && !exe.startsWith('--'), 'Expected an application executable path');
  // Resolve Electron lazily. An offline package check only needs Playwright.
  const executablePath = packaged ? path.resolve(exe) : require('electron');
  fs.accessSync(executablePath, fs.constants.X_OK);
  assert.ok(fs.statSync(executablePath).isFile(), 'Expected an application executable file');
  return { packaged, executablePath };
}

export async function verifyDesktopTarget(instance, target, profile) {
  const actual = await instance.evaluate(({ app }) => ({
    executable: app.getPath('exe'), packaged: app.isPackaged,
    version: app.getVersion(), profile: app.getPath('userData'),
    noSandbox: app.commandLine.hasSwitch('no-sandbox'),
  }));
  assert.equal(actual.profile, profile, 'Expected the disposable test profile');
  assert.equal(actual.packaged, target.packaged, 'Unexpected desktop packaging mode');
  assert.equal(actual.version, require('../package.json').version, 'Unexpected desktop version');
  if (target.packaged && process.platform === 'linux')
    assert.equal(actual.noSandbox, false, 'Linux package verification requires the Chromium sandbox');
  // Windows can report the same executable with different casing or a resolved junction.
  const real = fs.realpathSync.native;
  assert.equal(path.relative(real(target.executablePath), real(actual.executable)), '', 'Unexpected desktop executable');
  console.log('PASS desktop target', actual.packaged ? 'packaged' : 'development', actual.version);
}
