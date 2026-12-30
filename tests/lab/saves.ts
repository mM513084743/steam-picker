import assert from 'node:assert/strict';
import { fixtures } from './saveFixtures';
import { SaveWorkflow } from '../../src/lab/saves/workflow';
import { planLocations, resolveKey } from '../../src/lab/saves/paths';

async function run() {
  const { lab, games, game, win, linux, source, dest, slot } = fixtures();
  try {
    const archive = new SaveWorkflow(lab, () => 'stopped');
    const sourceData = Buffer.from('进度 42'.repeat(2000));
    const before = Buffer.from('进度 3');
    const target = resolveKey(dest, slot);
    lab.write(resolveKey(source, slot), sourceData);
    lab.write(target, before);
    const other = games.get(904)!;
    lab.write(
      resolveKey(planLocations(other, linux), 'home/.local/share/third/saves/1.save'),
      Buffer.from('slot'),
    );
    const requests = [
      { game, device: win },
      { game: other, device: linux },
    ];
    const all = await archive.exportBatch(requests, 'all');
    const none = await archive.exportBatch(requests, 'no-cloud');
    assert.deepEqual(
      all.map((row) => row.status),
      ['saved', 'saved'],
    );
    assert.deepEqual(
      none.map((row) => row.status),
      ['skipped', 'saved'],
    );
    const ref = all[0].archive!;
    const preview = await archive.preview(dest, ref);
    const restored = await archive.restore(dest, ref, { confirmed: true, token: preview.token });
    assert(lab.read(target)?.equals(sourceData));
    const rollback = await archive.preview(dest, restored.rollback);
    await archive.restore(dest, restored.rollback, { confirmed: true, token: rollback.token });
    assert(lab.read(target)?.equals(before));
    console.log({
      all: all.length,
      confirmedNoCloud: none.filter((x) => x.archive).length,
      uncompressed: all[0].bytes,
      compressed: lab.read(ref.relative)!.length,
      crossDeviceRestore: 'ok',
      rollback: 'ok',
    });
  } finally {
    lab.dispose();
  }
}
run().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
