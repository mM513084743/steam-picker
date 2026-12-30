// Launched only by the "restart" lab. Exit in the middle of a controlled
// restore, without running catch/finally. No user-provided filesystem paths.
import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import { fixtures } from './saveFixtures';
import { SaveWorkflow } from '../../src/lab/saves/workflow';
import { resolveKey } from '../../src/lab/saves/paths';

async function stop() {
  const mode = process.argv[2];
  const stopAfter = Number(mode);
  assert([0, 1, 2].includes(stopAfter) || ['journal-link', 'target-link', 'target-staged'].includes(mode));
  const { lab, game, source, dest, slot, win } = fixtures();
  const flow = new SaveWorkflow(lab, () => 'stopped');
  const second = 'winDocuments/Garden/slot2.sav';
  lab.write(resolveKey(source, slot), Buffer.from('new slot'));
  lab.write(resolveKey(source, second), Buffer.from('added slot'));
  lab.write(resolveKey(dest, slot), Buffer.from('original'));
  const saved = (await flow.exportBatch([{ game, device: win }], 'all'))[0].archive!;
  const preview = await flow.preview(dest, saved);
  assert.equal(preview.create.length, 1);
  assert.equal(preview.overwrite.length, 1);
  const link = fs.linkSync;
  fs.linkSync = (sourcePath, targetPath) => {
    const key = path.relative(lab.root, String(targetPath)).split(path.sep).join('/');
    if (mode === 'target-staged' && key.startsWith('devices/')) process.exit(73);
    link(sourcePath, targetPath);
    if (
      (mode === 'journal-link' && key.startsWith('recovery/')) ||
      (mode === 'target-link' && key.startsWith('devices/'))
    ) {
      assert.equal(fs.lstatSync(targetPath).nlink, 2);
      process.exit(73);
    }
  };
  const write = lab.write.bind(lab);
  let count = 0;
  lab.write = (file, bytes, replace) => {
    write(file, bytes, replace);
    if (file.startsWith('recovery/') && stopAfter === 0) process.exit(73);
    if (file.startsWith('devices/') && ++count === stopAfter) process.exit(73);
  };
  await flow.restore(dest, saved, { token: preview.token, confirmed: true });
  throw Error('恢复期间未触发预期中断');
}
stop().catch((e) => {
  console.error(e.message);
  process.exitCode = 1;
});
