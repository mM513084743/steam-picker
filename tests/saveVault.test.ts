import fs from 'node:fs';
import path from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { fixtures } from './lab/saveFixtures';
import { planLocations, resolveKey } from '../src/lab/saves/paths';
import { SaveSandbox } from '../src/lab/saves/sandbox';
import { SaveWorkflow, RecoveryRequired, type State } from '../src/lab/saves/workflow';
import { SaveVault, ExitGate } from '../src/lab/saves/vault';

let f: ReturnType<typeof fixtures>, space: SaveSandbox;
let flow: SaveWorkflow, vault: SaveVault, state: State;
const request = () => ({ game: f.game, device: f.win });
const put = (n: number) => f.lab.write(resolveKey(f.source, f.slot), Buffer.from('slot ' + n), true);
const exportOne = async (n: number) => {
  put(n);
  const row = (await flow.exportBatch([request()], 'all'))[0];
  expect(row.status, row.reason).toBe('saved');
  return row.archive!;
};

beforeEach(() => {
  f = fixtures();
  space = new SaveSandbox();
  state = 'stopped';
  flow = new SaveWorkflow(f.lab, () => state);
  vault = new SaveVault(f.lab, () => state);
});
afterEach(() => {
  vi.restoreAllMocks();
  space.dispose();
  f.lab.dispose();
});

it('previews files, isolates changed games and permits a selected retry', async () => {
  put(1);
  const other = { game: f.games.get(904)!, device: f.linux };
  f.lab.write(
    resolveKey(planLocations(other.game, other.device), 'home/.local/share/third/progress.save'),
    Buffer.from('other'),
  );
  const requests = [request(), other];
  const scanned = flow.previewBatch(requests, 'all');
  expect(scanned).toMatchObject({ ready: 2, bytes: 11, unknownCloud: 1 });
  expect(JSON.stringify(scanned)).not.toContain('Documents');
  const noCloud = flow.previewBatch(requests, 'no-cloud');
  expect(noCloud).toMatchObject({ ready: 1, bytes: 5 });
  expect(noCloud.rows[0].reason).toMatch(/未知/);
  put(2);
  const rows = await flow.exportBatch(
    requests,
    'all',
    scanned.rows.map((r) => r.token),
  );
  expect(rows[0]).toMatchObject({ status: 'failed', reason: expect.stringContaining('重新扫描') });
  expect(rows[1].status).toBe('saved');
  const fresh = flow.previewBatch([request()], 'all');
  expect((await flow.exportBatch([request()], 'all', [fresh.rows[0].token]))[0].status).toBe('saved');
  await expect(flow.exportBatch(requests, 'all', [])).rejects.toThrow('范围');
});

it('keeps a pinned ZIP in addition to the most recent versions and never prunes another device', async () => {
  const first = await exportOne(1);
  const preview = await flow.preview(f.dest, first);
  const restored = await flow.restore(f.dest, first, { confirmed: true, token: preview.token });
  const fromDeck = (await flow.exportBatch([{ game: f.game, device: f.proton }], 'all'))[0].archive!;
  for (let i = 2; i <= 6; i++) await exportOne(i);
  const old = await vault.retention(f.source, 3);
  expect(old.expired.length).toBe(3);
  vault.setPinned(f.source, first, true);
  await expect(vault.prune(f.source, 3, { confirmed: true, token: old.token })).rejects.toThrow('过期');
  const { token, bytes } = await vault.retention(f.source, 3);
  expect(bytes).toBeGreaterThan(0);
  await expect(vault.prune(f.source, 3, { confirmed: false, token })).rejects.toThrow('确认');
  expect(await vault.prune(f.source, 3, { confirmed: true, token })).toBe(2);
  expect((await vault.retention(f.source, 3)).versions).toHaveLength(4);
  for (const r of [first, fromDeck, restored.rollback]) expect(f.lab.read(r.relative)).toBeTruthy();
  expect(() => vault.setPinned(f.source, fromDeck, true)).toThrow('设备');
  expect(() => vault.setPinned(f.source, restored.rollback, true)).toThrow('普通存档');
  vault.setPinned(f.source, first, false);
  expect((await vault.retention(f.source, 3)).expired).toHaveLength(1);
  await expect(vault.retention(f.source, 2)).rejects.toThrow('3 至 5');
});

it('refuses to rotate corrupt or externally modified backups', async () => {
  const ref = await exportOne(1);
  for (let n = 2; n < 5; n++) await exportOne(n);
  const { token } = await vault.retention(f.source, 3);
  f.lab.write(ref.relative, Buffer.from('damaged'), true);
  await expect(vault.prune(f.source, 3, { confirmed: true, token })).rejects.toThrow();
  expect(f.lab.read(ref.relative)?.toString()).toBe('damaged');
});

it('copies an independent snapshot, deduplicates a retry, and retains both sides of a filename collision', async () => {
  const ref = await exportOne(1);
  const transfer = () => vault.copyTo(space, f.source, ref);
  expect((await transfer()).status).toBe('local-copy');
  expect((await transfer()).status).toBe('identical');
  const other = await exportOne(2);
  space.write(ref.relative, f.lab.read(other.relative)!, true);
  const kept = await transfer();
  expect(kept.status).toBe('conflict-kept-both');
  expect(kept.ref.relative).not.toBe(ref.relative);
  expect(await transfer()).toEqual({ status: 'identical', ref: kept.ref });
  expect(space.read(ref.relative)).toEqual(f.lab.read(other.relative));
  expect(space.read(kept.ref.relative)).toEqual(f.lab.read(ref.relative));
  const deck = new SaveWorkflow(space, () => state);
  const { token } = await deck.preview(f.dest, kept.ref);
  await deck.restore(f.dest, kept.ref, { token, confirmed: true });
  expect(space.read(resolveKey(f.dest, f.slot))?.toString()).toBe('slot 1');
  await expect(vault.copyTo(space, f.dest, ref)).rejects.toThrow('设备');
  const during = transfer();
  state = 'unknown';
  await expect(during).rejects.toThrow('状态未知');
  await expect(vault.retention(f.source, 3)).rejects.toThrow('状态未知');
});

it('finds a rollback after re-opening the workflow, blocks other writes, and requires a new confirmation', async () => {
  const otherKey = 'winDocuments/Garden/slot2.sav';
  f.lab.write(resolveKey(f.source, otherKey), Buffer.from('b'));
  const target = resolveKey(f.dest, f.slot);
  f.lab.write(target, Buffer.from('before'));
  const incoming = await exportOne(4);
  const { token } = await flow.preview(f.dest, incoming);
  const write = f.lab.write.bind(f.lab);
  const spy = vi.spyOn(f.lab, 'write').mockImplementation((file, bytes, replace) => {
    write(file, bytes, replace);
    if (file === target) state = 'running';
  });
  await expect(flow.restore(f.dest, incoming, { token, confirmed: true })).rejects.toBeInstanceOf(
    RecoveryRequired,
  );
  spy.mockRestore();
  const reopened = new SaveWorkflow(f.lab, () => state);
  state = 'stopped';
  const ref = reopened.pendingRecovery(f.dest)!;
  expect(ref.kind).toBe('rollback');
  expect(reopened.pendingRecovery(f.source)).toBeNull();
  const [row] = await reopened.exportBatch([{ game: f.game, device: f.proton }], 'all');
  expect(row.reason).toMatch(/未完成/);
  const stale = await reopened.preview(f.dest, incoming);
  await expect(reopened.restore(f.dest, incoming, { token: stale.token, confirmed: true })).rejects.toThrow(
    '上次',
  );
  const back = await reopened.preview(f.dest, ref);
  await expect(reopened.restore(f.dest, ref, { token: back.token, confirmed: false })).rejects.toThrow(
    '确认',
  );
  await reopened.restore(f.dest, ref, { token: back.token, confirmed: true });
  expect(f.lab.read(target)?.toString()).toBe('before');
  expect(reopened.pendingRecovery(f.dest)).toBeNull();
});

it('waits for a confirmed run, exit and a stable fingerprint and only signals once', () => {
  const gate = new ExitGate();
  const observe = (s: State, ms: number, digest = 'a') => gate.observe(s, ms, digest);
  expect(observe('stopped', 0)).toBe(false);
  expect(observe('running', 1)).toBe(false);
  expect(observe('unknown', 2)).toBe(false);
  expect(observe('stopped', 5000)).toBe(false);
  expect(observe('running', 5001)).toBe(false);
  expect(observe('stopped', 5002)).toBe(false);
  expect(observe('stopped', 8100, 'b')).toBe(false);
  expect(observe('stopped', 11099, 'b')).toBe(false);
  expect(observe('stopped', 11100, 'b')).toBe(true);
  expect(observe('stopped', 16000, 'b')).toBe(false);
  expect(() => observe('stopped', 1)).toThrow('时间');
});

it('rechecks pins and contents immediately before each version is pruned', async () => {
  for (let i = 0; i < 5; i++) await exportOne(i);
  const { expired, token } = await vault.retention(f.source, 3);
  const remove = f.lab.remove.bind(f.lab);
  const later = expired[1].ref;
  vi.spyOn(f.lab, 'remove').mockImplementation((path) => {
    remove(path);
    if (path === expired[0].ref.relative) vault.setPinned(f.source, later, true);
  });
  await expect(vault.prune(f.source, 3, { token, confirmed: true })).rejects.toThrow('固定状态');
  expect(f.lab.read(later.relative)).not.toBeNull();
  expect((await vault.retention(f.source, 3)).expired).toHaveLength(0);
});

it('binds interrupted and completed undo to the original device, user and directory mapping', async () => {
  const incoming = await exportOne(5);
  const device = { ...f.win, name: 'Receiver' };
  const plan = planLocations(f.game, device);
  const original = resolveKey(plan, f.slot);
  f.lab.write(original, Buffer.from('before'));
  const { token } = await flow.preview(plan, incoming);
  const write = f.lab.write.bind(f.lab);
  const spy = vi.spyOn(f.lab, 'write').mockImplementation((k, b, r) => {
    write(k, b, r);
    if (k === original) state = 'running';
  });
  await expect(flow.restore(plan, incoming, { token, confirmed: true })).rejects.toBeInstanceOf(
    RecoveryRequired,
  );
  spy.mockRestore();
  state = 'stopped';
  const flow2 = new SaveWorkflow(f.lab, () => state);
  const rollback = flow2.pendingRecovery(plan)!;
  const other = planLocations(f.game, { ...device, osUser: 'Player2' });
  const unrelated = resolveKey(other, f.slot);
  write(unrelated, Buffer.from('unrelated'));
  const changed = [
    other,
    planLocations(f.game, { ...device, installDir: 'Elsewhere' }),
    planLocations(f.game, { ...device, name: 'receiver' }),
    { ...plan, locations: plan.locations.map((l) => ({ ...l, folder: l.folder + '/new' })) },
  ];
  for (const x of changed) {
    expect(() => flow2.pendingRecovery(x)).toThrow('回滚位置');
    await expect(flow2.preview(x, rollback)).rejects.toThrow('回滚位置');
    await expect(flow2.restore(x, rollback, { confirmed: true, token })).rejects.toThrow('回滚位置');
    expect(flow2.pendingRecovery(plan)).toEqual(rollback);
  }
  const alias = f.games.get(902)!;
  const equivalent = planLocations(alias, device);
  expect(resolveKey(equivalent, f.slot)).toBe(original);
  expect(() => flow2.pendingRecovery(equivalent)).toThrow('恢复未完成');
  expect((await flow2.exportBatch([{ game: alias, device }], 'all'))[0].archive).toBeUndefined();
  expect(flow2.pendingRecovery(f.dest)).toBeNull();
  const switched = planLocations(f.game, { ...device, account: 1001 });
  expect(resolveKey(switched, f.slot)).toBe(original);
  expect(() => flow2.pendingRecovery(switched)).toThrow('原档案');
  await expect(flow2.preview(switched, rollback)).rejects.toThrow('原档案');
  const next = await flow2.exportBatch([{ game: f.game, device: switched.device }], 'all');
  expect(next[0].archive).toBeUndefined();
  expect(next[0].reason).toMatch(/恢复未完成/);
  expect(next[0].reason).not.toContain(rollback.relative);
  expect(f.lab.read(unrelated)?.toString()).toBe('unrelated');
  expect(f.lab.read(original)?.toString()).toBe('slot 5');
  await flow2.restore(plan, rollback, {
    confirmed: true,
    token: (await flow2.preview(plan, rollback)).token,
  });
  expect(flow2.pendingRecovery(plan)).toBeNull();
  expect(f.lab.read(original)?.toString()).toBe('before');
  await expect(flow2.preview(other, rollback)).rejects.toThrow('回滚位置');
});

it('keeps the rollback if removing our private publication link fails after a new file is written', async () => {
  const archive = await exportOne(1);
  const target = resolveKey(f.dest, f.slot);
  const absolute = path.join(f.lab.root, target);
  const { token } = await flow.preview(f.dest, archive);
  const remove = fs.rmSync;
  let failed = false;
  const spy = vi.spyOn(fs, 'rmSync').mockImplementation((file, options) => {
    if (!failed && String(file).includes('.picker-publish') && fs.existsSync(absolute)) {
      failed = true;
      throw Object.assign(Error('模拟文件忙'), { code: 'EBUSY' });
    }
    remove(file, options);
  });
  await expect(flow.restore(f.dest, archive, { token, confirmed: true })).rejects.toBeInstanceOf(
    RecoveryRequired,
  );
  spy.mockRestore();
  expect(failed).toBe(true);
  expect(fs.lstatSync(absolute).nlink).toBe(2);
  const reopened = new SaveWorkflow(f.lab, () => state);
  const ref = reopened.pendingRecovery(f.dest)!;
  expect(ref.kind).toBe('rollback');
  const check = await reopened.preview(f.dest, ref);
  expect(check.remove).toEqual([f.slot]);
  expect(fs.lstatSync(absolute).nlink).toBe(1);
  await reopened.restore(f.dest, ref, { confirmed: true, token: check.token });
  expect(f.lab.read(target)).toBeNull();
  expect(reopened.pendingRecovery(f.dest)).toBeNull();
});
it('refuses to remove unrecognized hardlinks even with a plausible staging location', () => {
  put(2);
  const file = resolveKey(f.source, f.slot);
  const fake = path.join(
    f.lab.root,
    '.picker-publish',
    'a'.repeat(64) + '-00000000-0000-0000-0000-000000000000',
  );
  fs.linkSync(path.join(f.lab.root, file), fake);
  expect(() => f.lab.read(file)).toThrow('链接');
  expect(fs.lstatSync(fake).nlink).toBe(2);
});

it('stops rotating if a retained copy disappears between removals', async () => {
  for (let i = 0; i < 6; i++) await exportOne(i);
  const { token, versions, expired } = await vault.retention(f.source, 3);
  const remove = f.lab.remove.bind(f.lab);
  const spy = vi.spyOn(f.lab, 'remove').mockImplementation((key) => {
    remove(key);
    if (key === expired[0].ref.relative) remove(versions[0].ref.relative);
  });
  await expect(vault.prune(f.source, 3, { token, confirmed: true })).rejects.toThrow('缺失或已变化');
  expect(spy).toHaveBeenCalledTimes(1);
  expect((await vault.retention(f.source, 3)).versions).toHaveLength(4);
});

it('captures the destination, request list and reference before any asynchronous work', async () => {
  put(1);
  const device = { ...f.win, manual: ['saves'] };
  const original = planLocations(f.game, device);
  const requests = [
    { game: f.game, device },
    { game: f.game, device },
  ];
  const tokens = flow.previewBatch(requests, 'all').rows.map((r) => r.token!);
  const pending = flow.exportBatch(requests, 'all', tokens);
  device.account = 1001;
  device.name = 'Other';
  device.manual[0] = 'changed';
  requests.splice(1);
  tokens[1] = 'later';
  const rows = await pending;
  expect(original.device).toMatchObject({ account: 1000, name: 'Desktop', manual: ['saves'] });
  expect(rows).toHaveLength(2);
  for (const row of rows) expect(row.archive?.relative).toMatch(/^archives\/1000\/901\/save\/901_Desktop_/);
  const ref = { ...rows[0].archive! };
  const copy = vault.copyTo(space, original, ref);
  ref.relative = rows[1].archive!.relative;
  original.device.account = 1004;
  const copied = await copy;
  expect(copied.ref.relative).toBe(rows[0].archive!.relative);
  const dest = structuredClone(f.dest);
  const token = (await flow.preview(dest, copied.ref)).token;
  const confirm = { confirmed: true, token };
  const apply = flow.restore(dest, copied.ref, confirm);
  dest.device.account = 1111;
  dest.locations.splice(0);
  confirm.token = 'changed';
  copied.ref.relative = 'not-a-file';
  await apply;
  expect(f.lab.read(resolveKey(f.dest, f.slot))?.toString()).toBe('slot 1');
});
