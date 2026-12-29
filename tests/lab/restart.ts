import assert from 'node:assert/strict';
import path from 'node:path';
import fs from 'node:fs';
import { spawnSync } from 'node:child_process';
import { build } from 'esbuild';
import { SaveSandbox } from '../../src/lab/saves/sandbox';
import { SaveWorkflow } from '../../src/lab/saves/workflow';
import { resolveKey } from '../../src/lab/saves/paths';
import { fixtures } from './saveFixtures';

async function run() {
  const { outputFiles } = await build({
    entryPoints: ['tests/lab/stopDuringRestore.ts'],
    platform: 'node',
    packages: 'external',
    format: 'cjs',
    bundle: true,
    write: false,
  });
  for (const [mode, stopAfter] of [
    ['0', 0],
    ['1', 1],
    ['2', 2],
    ['journal-link', 0],
    ['target-staged', 1],
    ['target-link', 2],
  ] as const) {
    const host = new SaveSandbox();
    const { lab, dest, game, proton, slot } = fixtures();
    try {
      const child = spawnSync(process.execPath, ['--input-type=commonjs', '-', mode], {
        input: outputFiles[0].contents,
        timeout: 30000,
        env: { ...process.env, TMP: host.root, TEMP: host.root, TMPDIR: host.root },
      });
      if (child.error) throw child.error;
      assert.equal(child.status, 73, child.stderr.toString());
      // Transfer only children of this private test fixture, keeping inode and link counts.
      // A restart must not depend on any object retained by the writer.
      const roots = fs
        .readdirSync(host.root, { withFileTypes: true })
        .filter((f) => f.isDirectory() && /^picker-saves-[a-zA-Z0-9_-]{6}$/.test(f.name));
      assert.equal(roots.length, 1);
      const childRoot = path.join(host.root, roots[0].name);
      assert.deepEqual(fs.readdirSync(lab.root), []);
      for (const name of fs.readdirSync(childRoot)) {
        const from = path.resolve(childRoot, name),
          to = path.resolve(lab.root, name);
        assert.equal(path.dirname(from), childRoot);
        assert.equal(path.dirname(to), lab.root);
        assert(!fs.existsSync(to));
        assert(fs.lstatSync(from).isDirectory());
        fs.renameSync(from, to);
      }
      const pendingLinks = () => fs.readdirSync(path.join(lab.root, '.picker-publish'));
      assert.equal(pendingLinks().length, mode.includes('-') ? 1 : 0);
      const flow = new SaveWorkflow(lab, () => 'stopped');
      const ref = flow.pendingRecovery(dest);
      assert(ref?.kind === 'rollback');
      const target = resolveKey(dest, slot),
        extra = resolveKey(dest, 'winDocuments/Garden/slot2.sav');
      assert.equal(
        Number(lab.read(target)?.toString() === 'new slot') + Number(!!lab.read(extra)),
        stopAfter,
      );
      const preview = flow.previewBatch([{ game, device: proton }], 'all');
      assert.equal(preview.ready, 0);
      assert.match(preview.rows[0].reason!, /未完成/);
      const rollback = await flow.preview(dest, ref);
      await assert.rejects(flow.restore(dest, ref, { confirmed: false, token: rollback.token }), /手动确认/);
      await flow.restore(dest, ref, { confirmed: true, token: rollback.token });
      assert.equal(flow.pendingRecovery(dest), null);
      // A private pre-link orphan is not a new save and must never be scanned.
      assert.equal(pendingLinks().length, mode === 'target-staged' ? 1 : 0);
      assert.equal(lab.collect(dest).files.length, 1);
      assert.equal(lab.read(target)?.toString(), 'original');
      assert.equal(lab.read(extra), null);
      console.log(
        JSON.stringify({
          mode,
          exitAfterWrites: stopAfter,
          blockedNewBackup: true,
          manualRollback: true,
          restored: true,
        }),
      );
    } finally {
      lab.dispose();
      host.dispose();
    }
  }
}
run().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
