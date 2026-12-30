import { afterEach, beforeEach, expect, it } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { indexManifest } from '../src/lab/saves/manifest';
import { planLocations, resolveKey } from '../src/lab/saves/paths';
import { cloudStatus } from '../src/lab/saves/workflow';
import { fixtures, yaml } from './lab/saveFixtures';

let f: ReturnType<typeof fixtures>;
beforeEach(() => {
  f = fixtures();
});
afterEach(() => f.lab.dispose());

it('honours Steam IDs, aliases, save tags, OS/store alternatives and ambiguous IDs', () => {
  expect([...f.games.keys()]).toEqual([901, 902, 903, 904]);
  expect(f.games.get(902)?.rules).toEqual(f.game.rules);
  expect(f.source.locations.map((l) => l.anchor)).toEqual(['winDocuments', 'userdata']);
  expect(planLocations(f.game, f.linux).locations.map((l) => l.anchor)).toEqual(['xdgData', 'userdata']);
  const duplicate = indexManifest(
    yaml + '\nAlias: {alias: Second,steam: {id: 908}}\nConflict: {steam: {id: 901}}',
  );
  expect(duplicate.has(908)).toBe(false);
  expect(duplicate.get(901)).toMatchObject({ ambiguous: true, rules: [], cloud: 'unknown' });
  expect(() => indexManifest('[]')).toThrow();
  expect(() => indexManifest('X: !invalid value')).toThrow();
  expect(() => indexManifest('X: ' + '['.repeat(105) + '0' + ']'.repeat(105))).toThrow();
});

it('never infers a negative from missing or contradictory cloud data', () => {
  expect(cloudStatus(f.game)).toBe('unknown');
  expect(cloudStatus(f.game, 'no')).toBe('no');
  expect(cloudStatus(f.games.get(903)!, 'no')).toBe('unknown');
  expect(cloudStatus(f.games.get(904)!)).toBe('no');
});

it('uses a Steam account-specific location and remaps Windows Documents to the Proton prefix', () => {
  expect(resolveKey(f.source, f.slot)).toBe(
    'devices/Desktop/drive_c/users/Player/Documents/Garden/slot1.sav',
  );
  expect(resolveKey(f.dest, f.slot)).toBe(
    'devices/Deck/SteamLibrary/steamapps/compatdata/901/pfx/drive_c/users/steamuser/Documents/Garden/slot1.sav',
  );
  expect(resolveKey(f.source, 'userdata/remote/a.dat')).toBe(
    'devices/Desktop/Steam/userdata/1000/901/remote/a.dat',
  );
  expect(() => resolveKey(f.source, 'winDocuments/Other/slot1.sav')).toThrow();
  expect(() => resolveKey(f.source, 'winDocuments/Garden/config.txt')).toThrow();
});

it('supports native Linux, folder recursion, wildcards, and explicit sandbox-only manual locations', () => {
  const { lab, game, linux, games } = f;
  const plan = planLocations(game, { ...linux, manual: ['custom'] });
  for (const key of ['xdgData/garden/slots/a/b.dat', 'manual/custom/存档.bin', 'userdata/remote/a.sav']) {
    lab.write(resolveKey(plan, key), Buffer.from('x'));
  }
  // Keep case variants on separate virtual devices so NTFS cannot merge them.
  const caseProbe = planLocations(game, { ...linux, name: 'LinuxCase' });
  lab.write('devices/LinuxCase/home/lin/.local/share/Garden/slots/other.sav', Buffer.from('ignored'));
  expect(lab.collect(caseProbe).files).toEqual([]);
  expect(() => resolveKey(caseProbe, 'xdgData/Garden/slots/other.sav')).toThrow();
  const winKey = 'winDocuments/gArDeN/SLOT.SAV';
  lab.write(resolveKey(f.source, winKey), Buffer.from('Windows'));
  expect(lab.collect(f.source).files.map((x) => x.key)).toEqual([winKey]);
  expect(
    lab
      .collect(plan)
      .files.map((x) => x.key)
      .sort(),
  ).toEqual(['manual/custom/存档.bin', 'userdata/remote/a.sav', 'xdgData/garden/slots/a/b.dat']);
  const other = planLocations(games.get(904)!, linux);
  lab.write(resolveKey(other, 'home/.local/share/third/slot.save'), Buffer.from('slot'));
  lab.write(resolveKey(other, 'home/.local/share/third/a/b/x.save'), Buffer.from('more'));
  expect(lab.collect(other).files).toHaveLength(2);
  expect(() => planLocations(game, { ...linux, manual: ['..'] })).toThrow();
});

it('ignores unsupported roots, cross-account paths, traversal and overbroad globs', () => {
  const patterns = [
    '/etc/passwd',
    '<home>/../x',
    '<winDocuments>/**',
    '<home>/secrets',
    '<home>/.ssh/id_abc',
    '<home>/.local/share/**',
    '<home>/*/saves',
    '<base>/C:/users',
    '<root>/userdata/999/901/remote',
    '<base>/a/CON',
    '<home>/<unknown>/x',
  ];
  const plan = planLocations(
    { ...f.game, rules: patterns.map((pattern) => ({ pattern, windows: true, linux: true })) },
    f.win,
  );
  expect(plan.locations).toEqual([]);
  expect(plan.skipped).toEqual(patterns);
  for (const name of ['../a', 'Z:/a', 'x\\y', 'NUL', 'a.', 'a:b']) {
    expect(() => f.lab.read(name)).toThrow();
  }
});

it('detects hard links and refuses the whole affected game', () => {
  const { lab, source, slot } = f;
  lab.write(resolveKey(source, slot), Buffer.from('x'));
  fs.linkSync(path.join(lab.root, resolveKey(source, slot)), path.join(lab.root, 'other'));
  expect(() => lab.collect(source)).toThrow('链接');
});

it.skipIf(process.platform === 'win32')(
  'never follows symlinks in a save path or a destination parent',
  () => {
    const { lab, source, slot } = f;
    const root = path.dirname(path.join(lab.root, resolveKey(source, slot)));
    fs.mkdirSync(path.dirname(root), { recursive: true });
    fs.symlinkSync(lab.root, root, 'dir');
    expect(() => lab.collect(source)).toThrow('链接');
    expect(() => lab.write(resolveKey(source, slot), Buffer.from('a'))).toThrow('链接');
  },
);

it('treats Windows names case-insensitively and rejects collisions on a case-sensitive disk', () => {
  const { lab, source, slot } = f;
  lab.write(resolveKey(source, slot.toUpperCase().replace('WINDOCUMENTS', 'winDocuments')), Buffer.from('a'));
  expect(lab.collect(source).files).toHaveLength(1);
  if (process.platform === 'linux') {
    lab.write(resolveKey(source, slot), Buffer.from('b'));
    expect(() => lab.collect(source)).toThrow('冲突');
  }
});

it('conditionally refreshes a validated index and keeps the last known good instance on failure', async () => {
  const { refreshManifest } = await import('../src/lab/saves/manifestCache');
  const first = await refreshManifest(async () => new Response(yaml, { headers: { etag: '"sample"' } }));
  expect(first.status).toBe('updated');
  const cached = await refreshManifest(async (url, opts) => {
    expect(new URL(url).hostname).toBe('raw.githubusercontent.com');
    expect(opts.headers).toEqual({ 'If-None-Match': '"sample"' });
    return new Response(null, { status: 304 });
  }, first.cache);
  expect(cached.status).toBe('unchanged');
  expect(cached.cache).toBe(first.cache);
  for (const attempt of [
    async () => new Response('bad: ['),
    async () => new Response('{}'),
    async () => new Response(null, { status: 503 }),
    async () => {
      throw Error('offline');
    },
  ]) {
    const result = await refreshManifest(attempt, first.cache);
    expect(result.status).toBe('stale');
    expect(result.cache).toBe(first.cache);
  }
  await expect(refreshManifest(async () => new Response(null, { status: 503 }))).rejects.toThrow('503');
});

it.each([
  ['winAppData', 'win'],
  ['winDocuments', 'win'],
  ['winLocalAppData', 'win'],
  ['winLocalAppDataLow', 'proton'],
  ['xdgData', 'linux'],
  ['xdgConfig', 'linux'],
] as const)('collects only the named game directory below <%s>', (anchor, device) => {
  const game = indexManifest(`SomeGame:
  steam: {id: 901}
  files:
    <${anchor}>/SomeGame: {tags: [save]}`).get(901)!;
  const plan = planLocations(game, f[device]);
  expect(plan.skipped).toEqual([]);
  expect(plan.locations).toHaveLength(1);
  const key = anchor + '/SomeGame/slots/one.save';
  f.lab.write(resolveKey(plan, key), Buffer.from('saved'));
  f.lab.write(plan.locations[0].folder + '/SomeGameExtra/slots/one.save', Buffer.from('unrelated'));
  expect(f.lab.collect(plan).files.map((entry) => entry.key)).toEqual([key]);
  expect(() => resolveKey(plan, anchor + '/SomeGameExtra/slots/one.save')).toThrow('规则');
});

it('keeps shared roots, home containers and first-level globs out of single-directory rules', () => {
  for (const device of [f.win, f.proton, f.linux]) {
    const patterns = [
      '<winAppData>',
      '<winLocalAppData>/*',
      '<winDocuments>/*.sav',
      '<winDocuments>/G?me',
      '<winDocuments>/My Games',
      '<winDocuments>/My Games/**',
      '<home>/Documents/My Games',
      '<home>/Documents',
      '<home>/AppData/Local',
      '<home>/AppData',
      '<home>/.config',
      '<home>/.local/share',
      '<xdgData>/Steam',
      '<xdgData>/**',
      '<xdgConfig>/app*',
      '<xdgConfig>/..',
      '<xdgData>/../outside',
      '<xdgData>/Steam/userdata',
      '<xdgData>/Steam/userdata/9999/901',
      '<xdgData>/Steam/userdata/<storeUserId>/9999/remote',
      '<xdgData>/Steam/userdata/<storeUserId>/*',
      '<xdgData>/Steam/steamapps/common/**',
      '<winLocalAppData>/Microsoft',
      '<winLocalAppData>/Steam/**',
    ];
    const rules = patterns.map((pattern) => ({ pattern, windows: true, linux: true }));
    expect(planLocations({ ...f.game, rules }, device)).toMatchObject({ locations: [], skipped: patterns });
  }
  const rules = ['<winDocuments>/My Games/Game', '<home>/Documents/My Games/Game/*.sav'].map((pattern) => ({
    pattern,
    windows: true,
    linux: false,
  }));
  expect(planLocations({ ...f.game, rules }, f.win).locations).toHaveLength(2);
  const scoped = [
    '<winLocalAppData>/Microsoft/Game/Saves',
    '<winLocalAppData>/Steam/Game',
    '<xdgData>/Steam/userdata/<storeUserId>/<storeGameId>/remote',
    '<home>/.local/share/Steam/steamapps/common/Game/Saves',
  ].map((pattern) => ({ pattern, windows: pattern.startsWith('<win'), linux: !pattern.startsWith('<win') }));
  const game = { ...f.game, rules: scoped };
  expect(planLocations(game, f.win).locations.map((loc) => loc.anchor)).toEqual([
    'winLocalAppData',
    'winLocalAppData',
  ]);
  expect(planLocations(game, f.linux).locations.map((loc) => loc.anchor)).toEqual(['xdgData', 'home']);
});
