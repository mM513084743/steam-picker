import assert from 'node:assert/strict';
import { buffer } from 'node:stream/consumers';
import { ZipFile } from 'yazl';
import { decodeArchive, sha } from '../../src/lab/saves/archive';
import { vaultDemo, type SampleZip } from './vaultDemo';

// Prebuild the 15 possible non-empty combinations of the four tiny synthetic
// archive fixtures. The static file needs no zip engine, disk access or service.
export async function downloads() {
  let samples: SampleZip[] = [];
  const vault = await vaultDemo((archives) => {
    samples = archives;
  });
  assert.equal(samples.length, 4);
  assert.equal(new Set(samples.map((s) => s.appid)).size, 4);
  for (const sample of samples) {
    assert.equal(sample.sha256, sha(sample.bytes));
    await decodeArchive(sample.bytes, { appid: sample.appid, account: 1000 });
    assert(sample.bytes.length < 8192);
  }
  const bundles: Record<string, string> = {};
  for (let subset = 1; subset < 1 << samples.length; subset++) {
    const files = samples.filter((_, i) => subset & (1 << i));
    const zip = new ZipFile();
    const output = buffer(zip.outputStream);
    zip.on('error', (err) => zip.outputStream.emit('error', err));
    const index = files.map((file) => {
      const path = file.appid + '_demo.zip';
      zip.addBuffer(file.bytes, path, { compress: false });
      return { appid: file.appid, file: path, sha256: file.sha256, bytes: file.bytes.length };
    });
    zip.addBuffer(
      Buffer.from(JSON.stringify({ demo: true, version: 1, archives: index }, null, 2)),
      'manifest.json',
    );
    zip.end();
    const key = files.map((s) => s.appid).join('-');
    bundles[key] = 'data:application/zip;base64,' + (await output).toString('base64');
  }
  return { vault, bundles };
}
