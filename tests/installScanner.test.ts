import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { expect, it } from 'vitest';
import { findSteamRoot, scanInstalledGames, steamClientAvailable, findSteamClient, linuxSteamRoots, resolveLibraryFolders } from '../src/main/installScanner';

it('includes native and Flatpak Steam locations', () => {
  expect(linuxSteamRoots('home')).toEqual(['.steam/steam', '.local/share/Steam',
    '.var/app/com.valvesoftware.Steam/.local/share/Steam',
    '.var/app/com.valvesoftware.Steam/data/Steam'].map(p => path.join('home', p)));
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

it.skipIf(process.platform !== 'linux')('prefers override then native roots and propagates Flatpak launcher availability', () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'picker-flatpak-'));
  const old = process.env.HOME;
  try {
    process.env.HOME = home;
    const roots = linuxSteamRoots(home);
    const root = roots[3]!;
    const exe = path.join(root, 'ubuntu12_32/steam');
    fs.mkdirSync(path.dirname(exe), { recursive: true });
    fs.writeFileSync(exe, '', { mode: 0o700 });
    fs.writeFileSync(path.join(root, 'steam.sh'), '', { mode: 0o600 });
    const { summary } = scanInstalledGames();
    expect(summary.steamRoot).toBe(root);
    expect(summary.steamExe).toBe(exe);
    expect(steamClientAvailable(summary.steamExe)).toBe(true);
    fs.chmodSync(exe, 0o600);
    expect(steamClientAvailable(summary.steamExe)).toBe(false);
    for (const dir of roots.slice(0, 3).reverse()) {
      fs.mkdirSync(dir, { recursive: true });
      expect(findSteamRoot().root).toBe(dir);
      expect(findSteamRoot(root).root).toBe(root);
    }
  } finally {
    if (old === undefined) delete process.env.HOME;
    else process.env.HOME = old;
    fs.rmSync(home, { recursive: true, force: true });
  }
});
