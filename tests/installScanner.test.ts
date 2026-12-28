import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { expect, it } from 'vitest';
import { findSteamClient, linuxSteamRoots, resolveLibraryFolders } from '../src/main/installScanner';

it('includes native and Flatpak Steam locations', () => {
  expect(linuxSteamRoots('home')).toEqual(['.steam/steam', '.local/share/Steam',
    '.var/app/com.valvesoftware.Steam/.local/share/Steam'].map(p => path.join('home', p)));
});

it('keeps Windows client detection separate from Linux launchers', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'picker-client-'));
  try {
    const exe = path.join(root, 'steam.exe');
    fs.writeFileSync(exe, '');
    expect(findSteamClient(root, 'win32')).toBe(exe);
    expect(findSteamClient(root, 'linux')).toBeNull();
    if (process.platform !== 'linux') return;
    const launcher = path.join(root, 'steam.sh');
    fs.writeFileSync(launcher, '', { mode: 0o600 });
    expect(findSteamClient(root)).toBeNull();
    fs.chmodSync(launcher, 0o700);
    expect(findSteamClient(root)).toBe(launcher);
    fs.mkdirSync(path.join(root, 'steamapps'));
    fs.writeFileSync(path.join(root, 'steamapps/libraryfolders.vdf'),
      '"libraryfolders" { "1" "/games" "2" "/Games" "3" "/games" }');
    expect(resolveLibraryFolders(root)).toEqual([root, '/games', '/Games']);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});
