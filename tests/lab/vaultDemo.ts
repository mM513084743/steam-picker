import assert from 'node:assert/strict';
import { AppDatabase } from '../../src/main/db';
import { SaveWorkflow, type Request } from '../../src/lab/saves/workflow';
import { planLocations, resolveKey } from '../../src/lab/saves/paths';
import { SaveSandbox } from '../../src/lab/saves/sandbox';
import { ExitGate, SaveVault } from '../../src/lab/saves/vault';
import { rehearseTransfer } from '../../src/lab/saves/portable';
import { ME, makeApp, makeSnapshot } from '../helpers';
import { fixtures } from './saveFixtures';

export type SampleZip = { appid: number; bytes: Buffer; sha256: string };
export async function vaultDemo(collect?: (archives: SampleZip[]) => void) {
  const { lab, games, game, win, linux, source, dest, slot } = fixtures();
  const disk = new SaveSandbox();
  const db = new AppDatabase(':memory:');
  try {
    const sample = (id: number, title: string) => ({ ...game, appid: id, title });
    const requests: Request[] = [
      { game: { ...game, title: '纸上花园' }, device: win },
      { game: { ...games.get(903)!, title: '远行笔记' }, device: { ...win, installDir: 'Travel' } },
      { game: { ...games.get(904)!, title: '余烬档案' }, device: linux },
      { game: sample(905, '月光邮局'), device: { ...win, name: 'Spare' }, confirmedCloud: 'no' },
      { game: sample(906, '夜班电台'), device: win },
      { game: sample(907, '城堡迷雾'), device: win },
      {
        game: { ...sample(908, '边界以南'), cloud: 'yes' },
        device: { ...win, name: 'Studio' },
        confirmedCloud: 'no',
      },
    ];
    const state = (id: number) => (id === 906 ? 'running' : id === 907 ? 'unknown' : 'stopped');
    const flow = new SaveWorkflow(lab, state);
    const vault = new SaveVault(lab, state);
    const local = resolveKey(source, slot);
    lab.write(local, Buffer.alloc(126 * 1024, 42));
    lab.write(
      resolveKey(planLocations(requests[1].game, requests[1].device), 'base/Save/file'),
      Buffer.alloc(480 * 1024, 2),
    );
    lab.write(
      resolveKey(planLocations(requests[2].game, linux), 'home/.local/share/third/saves/1.save'),
      Buffer.alloc(64 * 1024, 3),
    );
    lab.write(
      resolveKey(planLocations(requests[6].game, requests[6].device), slot),
      Buffer.alloc(12 * 1024, 4),
    );
    const all = flow.previewBatch(requests, 'all');
    const none = flow.previewBatch(requests, 'no-cloud');
    const rows = await flow.exportBatch(
      requests,
      'all',
      all.rows.map((r) => r.token),
    );
    const filtered = await flow.exportBatch(
      requests,
      'no-cloud',
      none.rows.map((r) => r.token),
    );
    assert.deepEqual(
      filtered.filter((v) => v.archive).map((v) => v.appid),
      [904],
    );
    if (collect)
      collect(
        rows.flatMap((row) =>
          row.archive
            ? [
                {
                  appid: row.appid,
                  bytes: lab.read(row.archive.relative)!,
                  sha256: row.archive.sha256,
                },
              ]
            : [],
        ),
      );
    const gate = new ExitGate();
    const ready =
      gate.observe('running', 0) ||
      gate.observe('stopped', 500, all.rows[0].token!) ||
      gate.observe('stopped', 3500, all.rows[0].token!);
    assert(ready);
    const first = rows[0].archive!;
    vault.setPinned(source, first, true);
    const sent = await vault.copyTo(disk, source, first);
    const deck = new SaveWorkflow(disk, state);
    const target = resolveKey(dest, slot);
    const original = Buffer.from('old');
    disk.write(target, original);
    const before = await deck.preview(dest, sent.ref);
    const restored = await deck.restore(dest, sent.ref, { confirmed: true, token: before.token });
    assert(disk.read(target)?.equals(lab.read(local)!));
    const rollback = await deck.preview(dest, restored.rollback);
    await deck.restore(dest, restored.rollback, { confirmed: true, token: rollback.token });
    assert(disk.read(target)?.equals(original));
    for (let i = 1; i <= 5; i++) {
      lab.write(local, Buffer.from('progress ' + i), true);
      assert((await flow.exportBatch([requests[0]], 'all'))[0].archive);
    }
    const shelf = await vault.retention(source, 3);
    const removed = await vault.prune(source, 3, { token: shelf.token, confirmed: true });
    assert.equal(removed, 2);
    const profile = db.importSnapshot(
      makeSnapshot(
        ME,
        requests.map((r) => makeApp({ appid: r.game.appid })),
      ),
      { source: 'lab' },
    ).profileId;
    db.setUserState(profile, 901, { completed: true, note: 'private fixture' });
    const portable = rehearseTransfer(db, profile, disk);
    return {
      rows: rows.map((r, i) => ({
        appid: r.appid,
        name: requests[i].game.title,
        cloud: r.cloud,
        reason: r.reason,
        status: r.status,
        bytes: r.bytes ?? 0,
        files: r.count ?? 0,
        noCloud: !!filtered[i].archive,
      })),
      all: all.ready,
      confirmedNoCloud: none.ready,
      unknown: all.unknownCloud,
      versions: shelf.versions.length,
      removed,
      pinned: shelf.versions.filter((v) => v.pinned).length,
      transfer: sent.status,
      restored: restored.changed,
      rolledBack: true,
      portable,
    };
  } finally {
    db.close();
    disk.dispose();
    lab.dispose();
  }
}
