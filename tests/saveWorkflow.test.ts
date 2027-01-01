import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { fixtures } from './lab/saveFixtures';
import { SaveWorkflow, RecoveryRequired, type State } from '../src/lab/saves/workflow';
import { planLocations, resolveKey } from '../src/lab/saves/paths';
import { encodeArchive, sha } from '../src/lab/saves/archive';

let f: ReturnType<typeof fixtures>, service: SaveWorkflow, state: State, space: number;
const contents = Buffer.from('存档 A');
const prior = Buffer.from('原来的本机存档');
const slot2 = 'winDocuments/Garden/slot2.sav';
const backup = async () => {
  const [row] = await service.exportBatch([{ game: f.game, device: f.win }], 'all');
  expect(row.status, row.reason).toBe('saved');
  return row.archive!;
};

beforeEach(() => {
  f = fixtures();
  state = 'stopped';
  space = 128 * 1024 * 1024;
  service = new SaveWorkflow(
    f.lab,
    () => state,
    () => space,
  );
  f.lab.write(resolveKey(f.source, f.slot), contents);
});
afterEach(() => {
  vi.restoreAllMocks();
  f.lab.dispose();
});

it('separates unknown, unsupported and supported cloud states and continues after one game fails', async () => {
  const { games, game, win, linux, lab } = f;
  const second = games.get(903)!,
    third = games.get(904)!;
  lab.write(resolveKey(planLocations(second, win), 'base/Save/data'), contents);
  lab.write(resolveKey(planLocations(third, linux), 'home/.local/share/third/file.save'), contents);
  const requests = [
    { game, device: win },
    { game: second, device: win },
    { game: third, device: linux },
  ];
  const filtered = await service.exportBatch(requests, 'no-cloud');
  expect(filtered.map((x) => x.status)).toEqual(['skipped', 'skipped', 'saved']);
  expect(filtered.map((x) => x.cloud)).toEqual(['unknown', 'yes', 'no']);
  expect(
    (await service.exportBatch([{ game, device: win, confirmedCloud: 'no' }], 'no-cloud'))[0].status,
  ).toBe('saved');
  const all = await service.exportBatch(requests, 'all');
  expect(all.every((x) => x.archive)).toBe(true);
  const retry = await service.exportBatch(
    [{ game, device: { ...win, installDir: '..' } }, ...requests],
    'all',
  );
  expect(retry.map((x) => x.status)).toEqual(['failed', 'saved', 'saved', 'saved']);
  expect(all[0].archive?.relative).not.toBe(retry[1].archive?.relative);
});

it('makes a verified pre-restore ZIP and can undo overwrites and creations without touching unrelated files', async () => {
  const { lab, source, dest, slot } = f;
  lab.write(resolveKey(source, slot2), Buffer.from('second'));
  const a = resolveKey(dest, slot),
    b = resolveKey(dest, slot2),
    other = resolveKey(dest, 'winDocuments/Garden/other.sav');
  lab.write(a, prior);
  lab.write(other, prior);
  const ref = await backup();
  const before = await service.preview(dest, ref);
  expect(before).toMatchObject({ overwrite: [slot], create: [slot2], remove: [] });
  await expect(service.restore(dest, ref, { confirmed: false, token: before.token })).rejects.toThrow('确认');
  expect(lab.read(a)).toEqual(prior);
  const result = await service.restore(dest, ref, { confirmed: true, token: before.token });
  expect(result.changed).toBe(2);
  expect(lab.read(a)).toEqual(contents);
  expect(lab.read(b)).toEqual(Buffer.from('second'));
  const undo = await service.preview(dest, result.rollback);
  expect(undo.remove).toEqual([slot2]);
  await service.restore(dest, result.rollback, { confirmed: true, token: undo.token });
  expect(lab.read(a)).toEqual(prior);
  expect(lab.read(b)).toBeNull();
  expect(lab.read(other)).toEqual(prior);
});

it('refuses stale previews, damaged archives and mismatched destinations', async () => {
  const { lab, dest, slot, proton, game } = f;
  const ref = await backup(),
    target = resolveKey(dest, slot);
  const { token } = await service.preview(dest, ref);
  lab.write(target, prior);
  await expect(service.restore(dest, ref, { confirmed: true, token })).rejects.toThrow('过期');
  expect(lab.read(target)).toEqual(prior);
  await expect(service.preview(planLocations(game, { ...proton, account: 333 }), ref)).rejects.toThrow(
    '不匹配',
  );
  const wrongTarget = await encodeArchive({
    kind: 'save',
    account: proton.account,
    appid: game.appid,
    absent: [],
    files: [{ key: 'winDocuments/unrelated/file.sav', bytes: contents }],
  });
  lab.write(ref.relative, wrongTarget, true);
  await expect(service.preview(dest, ref)).rejects.toThrow('变化');
  await expect(service.preview(dest, { ...ref, sha256: sha(wrongTarget) })).rejects.toThrow('规则');
  expect(lab.read(target)).toEqual(prior);
});

it('refuses uncertain process status, including a start during compression, and simulates low disk space', async () => {
  const { lab, dest, slot, game, win } = f;
  const ref = await backup();
  const target = resolveKey(dest, slot);
  const { token } = await service.preview(dest, ref);
  const run = () => service.exportBatch([{ game, device: win }], 'all');
  for (const mode of ['unknown', 'running'] as const) {
    state = mode;
    expect((await run())[0].status).toBe('skipped');
    await expect(service.restore(dest, ref, { confirmed: true, token })).rejects.toThrow('运行');
  }
  state = 'stopped';
  const inflight = run();
  state = 'running';
  expect((await inflight)[0].status).toBe('failed');
  state = 'stopped';
  space = 0;
  expect((await run())[0]).toMatchObject({ status: 'failed', reason: '剩余空间不足' });
  await expect(service.restore(dest, ref, { confirmed: true, token })).rejects.toThrow('空间');
  expect(lab.read(target)).toBeNull();
});

it('does not publish a mixed snapshot if a source changes during compression', async () => {
  const result = service.exportBatch([{ game: f.game, device: f.win }], 'all');
  f.lab.write(resolveKey(f.source, f.slot), prior, true);
  expect((await result)[0]).toMatchObject({ status: 'failed', reason: '备份期间存档已变化' });
});

it('automatically rolls back the first write if the second write fails', async () => {
  const { lab, source, dest, slot } = f;
  lab.write(resolveKey(source, slot2), contents);
  const a = resolveKey(dest, slot),
    b = resolveKey(dest, slot2);
  lab.write(a, prior);
  const ref = await backup(),
    { token } = await service.preview(dest, ref);
  const write = lab.write.bind(lab);
  const spy = vi.spyOn(lab, 'write').mockImplementation((file, bytes, replace) => {
    if (file === b) throw Error('模拟写入中断');
    write(file, bytes, replace);
  });
  await expect(service.restore(dest, ref, { confirmed: true, token })).rejects.toThrow('写入中断');
  expect(spy.mock.calls[0][0]).toContain('/rollback/');
  expect(lab.read(a)).toEqual(prior);
  expect(lab.read(b)).toBeNull();
});

it('does not create a parallel Windows save tree when target path casing differs', async () => {
  const ref = await backup();
  const target = resolveKey(f.dest, 'winDocuments/GARDEN/slot1.sav');
  f.lab.write(target, prior);
  await expect(service.preview(f.dest, ref)).rejects.toThrow('冲突');
  expect(f.lab.read(target)).toEqual(prior);
});

it('stops mid-restore if the game starts, then allows an explicit recovery when stopped', async () => {
  const { lab, source, dest, slot } = f;
  const a = resolveKey(dest, slot),
    b = resolveKey(dest, slot2);
  lab.write(resolveKey(source, slot2), contents);
  lab.write(a, prior);
  const ref = await backup(),
    { token } = await service.preview(dest, ref);
  const write = lab.write.bind(lab);
  const spy = vi.spyOn(lab, 'write').mockImplementation((file, bytes, replace) => {
    write(file, bytes, replace);
    if (file === a) state = 'running';
  });
  const failure = await service.restore(dest, ref, { confirmed: true, token }).catch((error) => error);
  spy.mockRestore();
  expect(failure).toBeInstanceOf(RecoveryRequired);
  expect(lab.read(a)).toEqual(contents);
  expect(lab.read(b)).toBeNull();
  await expect(service.preview(dest, failure.rollback)).rejects.toThrow('运行');
  state = 'stopped';
  const undo = await service.preview(dest, failure.rollback);
  await service.restore(dest, failure.rollback, { confirmed: true, token: undo.token });
  expect(lab.read(a)).toEqual(prior);
  expect(lab.read(b)).toBeNull();
});

it('never overwrites a second target changed externally while writing the first', async () => {
  const { lab, source, dest, slot } = f;
  const a = resolveKey(dest, slot),
    b = resolveKey(dest, slot2);
  lab.write(resolveKey(source, slot2), contents);
  lab.write(a, prior);
  lab.write(b, prior);
  const ref = await backup(),
    { token } = await service.preview(dest, ref);
  const write = lab.write.bind(lab);
  const concurrent = Buffer.from('newer');
  vi.spyOn(lab, 'write').mockImplementation((file, bytes, replace) => {
    write(file, bytes, replace);
    if (file === a && bytes.equals(contents)) write(b, concurrent, true);
  });
  await expect(service.restore(dest, ref, { confirmed: true, token })).rejects.toThrow('目标已变化');
  expect(lab.read(a)).toEqual(prior);
  expect(lab.read(b)).toEqual(concurrent);
});

it('exports a single-folder rule and restores it to the equivalent Proton prefix only', async () => {
  const { lab, win, proton } = f;
  const game = { ...f.game, rules: [{ pattern: '<winAppData>/SomeGame', windows: true, linux: false }] };
  const dest = planLocations(game, proton);
  const key = 'winAppData/SomeGame/slots/one.sav';
  lab.write('devices/Desktop/drive_c/users/Player/AppData/Roaming/SomeGame/slots/one.sav', contents);
  const [result] = await service.exportBatch([{ game, device: win }], 'all');
  expect(result).toMatchObject({ status: 'saved', count: 1 });
  const preview = await service.preview(dest, result.archive!);
  expect(preview.create).toEqual([key]);
  const restored = await service.restore(dest, result.archive!, { confirmed: true, token: preview.token });
  expect(restored.changed).toBe(1);
  expect(lab.read(resolveKey(dest, key))).toEqual(contents);
  await expect(service.preview(f.dest, result.archive!)).rejects.toThrow('规则');
});

it.each([
  ['Slots', 'slots'],
  ['Café', 'Cafe\u0301'],
])('rejects conflicting parent folders %s and %s before creating any files', async (a, b) => {
  const data = await encodeArchive({
    account: 1000,
    appid: 901,
    kind: 'save',
    absent: [],
    files: [
      { key: 'userdata/remote/' + a + '/1.sav', bytes: contents },
      { key: 'userdata/remote/' + b + '/2.sav', bytes: prior },
    ],
  });
  const ref = { relative: 'archives/1000/901/save/parent.zip', sha256: sha(data), kind: 'save' as const };
  f.lab.write(ref.relative, data);
  await expect(service.preview(f.dest, ref)).rejects.toThrow('冲突');
  expect(f.lab.collect(f.dest).files).toHaveLength(0);
  expect(service.pendingRecovery(f.dest)).toBeNull();
});
it('detects a cross-anchor file used as the parent of another entry', async () => {
  const data = await encodeArchive({
    account: 1000,
    appid: 901,
    kind: 'save',
    absent: [],
    files: [
      { key: 'userdata/remote/slot', bytes: contents },
      { key: 'different/remote/slot/sub.sav', bytes: prior },
    ],
  });
  const ref = { relative: 'archives/1000/901/save/anchor.zip', sha256: sha(data), kind: 'save' as const };
  f.lab.write(ref.relative, data);
  const origin = f.dest.locations.find((l) => l.anchor === 'userdata')!;
  const plan = { ...f.dest, locations: [...f.dest.locations, { ...origin, anchor: 'different' }] };
  await expect(service.preview(plan, ref)).rejects.toThrow('冲突');
  expect(service.pendingRecovery(plan)).toBeNull();
});
