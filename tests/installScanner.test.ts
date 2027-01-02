import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { expect, it, vi } from 'vitest';
import {
  findSteamRoot,
  scanInstalledGames,
  steamClientAvailable,
  findSteamClient,
  linuxSteamRoots,
  resolveLibraryFolders,
} from '../src/main/installScanner';

it('includes native and Flatpak Steam locations', () => {
  const expected = [
    '.steam/steam',
    '.local/share/Steam',
    '.steam/root',
    '.steam/debian-installation',
    '.var/app/com.valvesoftware.Steam/.local/share/Steam',
    '.var/app/com.valvesoftware.Steam/data/Steam',
    '.var/app/com.valvesoftware.Steam/.steam/steam',
    'snap/steam/common/.local/share/Steam',
  ].map((p) => path.join('home', p));
  expect(linuxSteamRoots('home')).toEqual(expected);
  expect(linuxSteamRoots('home', 'relative')).toEqual(expected);
});

it('ignores relative libraries, non-files and manifests whose file name and app id disagree', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'picker-scan-'));
  try {
    const folder = path.join(root, 'steamapps');
    fs.mkdirSync(path.join(folder, 'appmanifest_3.acf'), { recursive: true });
    fs.writeFileSync(
      path.join(folder, 'libraryfolders.vdf'),
      '"libraryfolders" { "1" { "path" "relative" } }',
    );
    for (const id of [1, 2])
      fs.writeFileSync(
        path.join(folder, 'appmanifest_' + id + '.acf'),
        '"AppState" { "appid" "' + (id === 1 ? 1 : 200) + '" "StateFlags" "4" "installdir" "DEMO" }',
      );
    const { entries, summary } = scanInstalledGames({ steamRootOverride: root });
    expect(summary.libraries).toEqual([{ path: root, exists: true, manifestCount: 2 }]);
    expect(entries.map((e) => e.appid)).toEqual([1]);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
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
    fs.writeFileSync(
      path.join(root, 'steamapps/libraryfolders.vdf'),
      '"libraryfolders" { "1" "/games" "2" "/Games" "3" "/games" }',
    );
    expect(resolveLibraryFolders(root)).toEqual([root, '/games', '/Games']);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

it.skipIf(process.platform !== 'linux')(
  'prefers override then native roots and propagates Flatpak launcher availability',
  () => {
    const home = fs.mkdtempSync(path.join(os.tmpdir(), 'picker-flatpak-'));
    const old = process.env.HOME,
      oldData = process.env.XDG_DATA_HOME;
    try {
      process.env.HOME = home;
      delete process.env.XDG_DATA_HOME;
      const roots = linuxSteamRoots(home);
      const root = path.join(home, '.var/app/com.valvesoftware.Steam/data/Steam');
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
      for (const dir of roots.slice(0, roots.indexOf(root)).reverse()) {
        fs.mkdirSync(path.join(dir, 'steamapps'), { recursive: true });
        expect(findSteamRoot().root).toBe(dir);
        expect(findSteamRoot(root).root).toBe(root);
      }
    } finally {
      if (oldData === undefined) delete process.env.XDG_DATA_HOME;
      else process.env.XDG_DATA_HOME = oldData;
      if (old === undefined) delete process.env.HOME;
      else process.env.HOME = old;
      fs.rmSync(home, { recursive: true, force: true });
    }
  },
);

it.skipIf(process.platform !== 'linux')(
  'finds the XDG installation behind a stale default and respects an explicit override',
  () => {
    const home = fs.mkdtempSync(path.join(os.tmpdir(), 'picker-xdg-'));
    const { HOME, XDG_DATA_HOME } = process.env;
    try {
      process.env.HOME = home;
      process.env.XDG_DATA_HOME = path.join(home, 'game data');
      const old = path.join(home, '.steam/steam'),
        current = path.join(process.env.XDG_DATA_HOME, 'Steam');
      fs.mkdirSync(old, { recursive: true });
      fs.mkdirSync(path.join(current, 'userdata'), { recursive: true });
      expect(findSteamRoot().root).toBe(current);
      expect(findSteamRoot(old)).toMatchObject({ root: old, source: 'override' });
      expect(findSteamRoot(path.join(home, 'absent')).root).toBeNull();
    } finally {
      if (HOME === undefined) delete process.env.HOME;
      else process.env.HOME = HOME;
      if (XDG_DATA_HOME === undefined) delete process.env.XDG_DATA_HOME;
      else process.env.XDG_DATA_HOME = XDG_DATA_HOME;
      fs.rmSync(home, { recursive: true, force: true });
    }
  },
);

it.skipIf(process.platform !== 'linux')(
  'deduplicates native links, keeps distinct SD libraries and copes with a disconnected card',
  () => {
    const home = fs.mkdtempSync(path.join(os.tmpdir(), 'picker-deck-'));
    const steam = path.join(home, '.local/share/Steam'),
      link = path.join(home, 'Steam');
    const sd = path.join(home, 'run/media/deck/My SD/SteamLibrary');
    const other = path.join(home, 'run/media/deck/My SD/steamlibrary');
    const missing = path.join(home, 'run/media/deck/disconnected');
    try {
      for (const dir of [steam, sd, other]) fs.mkdirSync(path.join(dir, 'steamapps'), { recursive: true });
      fs.symlinkSync(steam, link, 'dir');
      fs.writeFileSync(
        path.join(steam, 'steamapps/libraryfolders.vdf'),
        '"libraryfolders" { ' +
          [steam, sd, other, missing, 'relative', 'D:/Steam']
            .map((p, i) => '"' + i + '" { "path" "' + p + '" }')
            .join(' ') +
          ' }',
      );
      const manifest = (root: string, id: number, flags: number, appid = id) => {
        fs.writeFileSync(
          path.join(root, 'steamapps', 'appmanifest_' + id + '.acf'),
          '"AppState" { "appid" "' +
            appid +
            '" "StateFlags" "' +
            flags +
            '" "installdir" "DEMO" "SizeOnDisk" "2048" }',
        );
      };
      manifest(steam, 10, 2);
      manifest(sd, 10, 4);
      manifest(other, 20, 4);
      manifest(other, 21, 4, 22);
      const scan = scanInstalledGames({ steamRootOverride: link, profileAppids: new Set([10]) });
      expect(scan.summary.libraries.map((l) => l.path)).toEqual([link, sd, other, missing]);
      expect(scan.summary.libraries.at(-1)).toMatchObject({ exists: false, manifestCount: 0 });
      expect(scan.summary).toMatchObject({
        fullyInstalledCount: 2,
        matchedProfileGames: 1,
        manifestOnlyCount: 1,
      });
      expect(scan.entries.find((e) => e.appid === 10)).toMatchObject({
        libraryPath: sd,
        fullyInstalled: true,
        sizeOnDisk: 2048,
      });
      fs.renameSync(sd, sd + '-removed');
      expect(
        scanInstalledGames({ steamRootOverride: link }).entries.find((e) => e.appid === 10)?.fullyInstalled,
      ).toBe(false);
    } finally {
      fs.rmSync(home, { recursive: true, force: true });
    }
  },
);

it.skipIf(process.platform !== 'linux')(
  'prefers a usable Flatpak library over stale native folders and respects explicit overrides and ties',
  () => {
    const home = fs.mkdtempSync(path.join(os.tmpdir(), 'picker-stale-'));
    const { HOME, XDG_DATA_HOME } = process.env;
    const native = path.join(home, '.steam/steam');
    const legacy = path.join(native, 'steamapps');
    const flat = path.join(home, '.var/app/com.valvesoftware.Steam/.local/share/Steam');
    const manifest = '"AppState" { "appid" "70" "StateFlags" "4" "installdir" "OnlyExample" }';
    try {
      process.env.HOME = home;
      delete process.env.XDG_DATA_HOME;
      fs.mkdirSync(legacy, { recursive: true });
      fs.mkdirSync(path.join(native, 'userdata'));
      fs.symlinkSync(native, path.join(home, '.steam/root'), 'dir');
      // The common symlink layout is still one installation. Looking up its
      // artwork or account root must not scan the game library.
      const list = vi.spyOn(fs, 'readdirSync');
      const open = vi.spyOn(fs, 'opendirSync');
      try {
        expect(findSteamRoot().root).toBe(native);
        expect(list).not.toHaveBeenCalled();
        expect(open).not.toHaveBeenCalled();
      } finally {
        open.mockRestore();
        list.mockRestore();
      }
      fs.mkdirSync(path.join(flat, 'steamapps'), { recursive: true });
      fs.writeFileSync(path.join(flat, 'steamapps/appmanifest_70.acf'), manifest);
      expect(scanInstalledGames().summary).toMatchObject({ steamRoot: flat, fullyInstalledCount: 1 });
      expect(scanInstalledGames({ steamRootOverride: native }).summary).toMatchObject({
        steamRoot: native,
        fullyInstalledCount: 0,
      });
      fs.mkdirSync(path.join(legacy, 'appmanifest_4.acf'));
      fs.writeFileSync(path.join(legacy, 'appmanifest_5.acf'), manifest);
      fs.writeFileSync(path.join(legacy, 'appmanifest_6.acf'), 'broken');
      fs.writeFileSync(path.join(native, 'steam.sh'), '', { mode: 0o700 });
      expect(findSteamRoot().root).toBe(flat);
      fs.writeFileSync(path.join(legacy, 'appmanifest_70.acf'), manifest);
      expect(findSteamRoot().root).toBe(native);
    } finally {
      if (HOME === undefined) delete process.env.HOME;
      else process.env.HOME = HOME;
      if (XDG_DATA_HOME === undefined) delete process.env.XDG_DATA_HOME;
      else process.env.XDG_DATA_HOME = XDG_DATA_HOME;
      fs.rmSync(home, { recursive: true, force: true });
    }
  },
);

it.skipIf(process.platform !== 'linux')(
  'checks secondary libraries before choosing a root with only an incomplete install',
  () => {
    const home = fs.mkdtempSync(path.join(os.tmpdir(), 'picker-sd-root-'));
    const { HOME, XDG_DATA_HOME } = process.env;
    const old = path.join(home, '.steam/steam');
    const current = path.join(home, 'game data/Steam');
    const sd = path.join(home, 'media/Steam Library');
    try {
      process.env.HOME = home;
      process.env.XDG_DATA_HOME = path.join(home, 'game data');
      fs.mkdirSync(path.join(old, 'steamapps'), { recursive: true });
      fs.mkdirSync(path.join(current, 'config'), { recursive: true });
      fs.mkdirSync(path.join(sd, 'steamapps'), { recursive: true });
      fs.writeFileSync(
        path.join(old, 'steamapps/appmanifest_10.acf'),
        '"AppState" { "appid" "10" "StateFlags" "2" }',
      );
      fs.writeFileSync(
        path.join(current, 'config/libraryfolders.vdf'),
        '"libraryfolders" { "1" { "path" "' + sd + '" } }',
      );
      fs.writeFileSync(
        path.join(sd, 'steamapps/appmanifest_20.acf'),
        '"AppState" { "appid" "20" "StateFlags" "4" }',
      );
      const scan = scanInstalledGames();
      expect(scan.summary).toMatchObject({ steamRoot: current, fullyInstalledCount: 1 });
      expect(scan.entries.map((game) => game.appid)).toEqual([20]);
      fs.renameSync(sd, sd + '-unmounted');
      expect(scanInstalledGames().summary).toMatchObject({ steamRoot: old, incompleteCount: 1 });
    } finally {
      if (HOME === undefined) delete process.env.HOME;
      else process.env.HOME = HOME;
      if (XDG_DATA_HOME === undefined) delete process.env.XDG_DATA_HOME;
      else process.env.XDG_DATA_HOME = XDG_DATA_HOME;
      fs.rmSync(home, { recursive: true, force: true });
    }
  },
);

it.skipIf(process.platform !== 'linux')(
  'avoids rereading unchanged partial installs and immediately rechecks changed or removed manifests',
  () => {
    const home = fs.mkdtempSync(path.join(os.tmpdir(), 'picker-reprobe-'));
    const native = path.join(home, '.steam/steam');
    const flat = path.join(home, '.var/app/com.valvesoftware.Steam/data/Steam');
    const manifest = (id: number, state: number) =>
      '"AppState" { "appid" "' + id + '" "StateFlags" "' + state + '" }';
    vi.stubEnv('HOME', home);
    vi.stubEnv('XDG_DATA_HOME', undefined);
    try {
      for (const dir of [native, flat]) fs.mkdirSync(path.join(dir, 'steamapps'), { recursive: true });
      const file = path.join(native, 'steamapps/appmanifest_10.acf');
      fs.writeFileSync(file, manifest(10, 2));
      for (let id = 20; id < 30; id++)
        fs.writeFileSync(path.join(flat, 'steamapps/appmanifest_' + id + '.acf'), manifest(id, 4));
      const read = vi.spyOn(fs, 'readFileSync');
      const reads = () => read.mock.calls.filter(([arg]) => arg === file).length;
      expect(findSteamRoot().root).toBe(flat);
      expect(reads()).toBe(1);
      expect(findSteamRoot().root).toBe(flat);
      expect(reads()).toBe(1);
      expect(
        read.mock.calls.filter(([arg]) => String(arg).startsWith(flat) && String(arg).endsWith('.acf')),
      ).toHaveLength(2);
      // The actual inventory scan still parses its own up-to-date copy.
      expect(scanInstalledGames({ steamRootOverride: native }).summary.incompleteCount).toBe(1);
      expect(reads()).toBe(2);
      const before = fs.statSync(file);
      const replace = path.join(native, 'new.acf');
      fs.writeFileSync(replace, manifest(10, 4));
      fs.utimesSync(replace, before.atime, before.mtime);
      fs.renameSync(replace, file);
      expect(findSteamRoot().root).toBe(native);
      expect(reads()).toBe(3);
      fs.writeFileSync(file, manifest(10, 2));
      expect(findSteamRoot().root).toBe(flat);
      fs.writeFileSync(file, manifest(10, 4) + ' ');
      expect(findSteamRoot().root).toBe(native);
      fs.unlinkSync(file);
      expect(findSteamRoot().root).toBe(flat);
    } finally {
      vi.restoreAllMocks();
      vi.unstubAllEnvs();
      fs.rmSync(home, { recursive: true, force: true });
    }
  },
);

it.skipIf(process.platform!=='linux')('accepts a home-relative Steam folder and scans an isolated Snap data root',()=>{
  const home = fs.mkdtempSync(path.join(os.tmpdir(),'sp-linux-home-'));
  try {
    vi.stubEnv('HOME',home);
    vi.stubEnv('XDG_DATA_HOME',path.join(home,'xdg'));
    const relative = 'snap/steam/common/.local/share/Steam';
    const root = path.join(home,relative);
    fs.mkdirSync(path.join(root,'steamapps'),{recursive:true});
    expect(findSteamRoot().root).toBe(root);
    expect(findSteamRoot('~/'+relative).root).toBe(root);
    expect(findSteamRoot(relative).root).toBeNull();
    expect(findSteamRoot('~someone/'+relative).root).toBeNull();
    expect(findSteamRoot('$HOME/'+relative).root).toBeNull();
  } finally {
    vi.unstubAllEnvs();
    fs.rmSync(home,{recursive:true,force:true});
  }
});
