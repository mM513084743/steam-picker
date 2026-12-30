import { it, expect } from 'vitest';
import { buffer } from 'node:stream/consumers';
import { ZipFile } from 'yazl';
import {
  decodeArchive,
  encodeArchive,
  maxBytes,
  maxFiles,
  sha,
  type Snapshot,
} from '../src/lab/saves/archive';

const id = { appid: 901, account: 123 };
const save: Snapshot = {
  ...id,
  kind: 'save',
  absent: [],
  files: [{ key: 'base/saves/存档.sav', bytes: Buffer.from([1, 0, 255, 42]) }],
};
const rawZip = async (entries: [string, Buffer, number?][]) => {
  const zip = new ZipFile();
  const result = buffer(zip.outputStream);
  for (const [name, bytes, mode] of entries) zip.addBuffer(bytes, name, { mode, compress: false });
  zip.end();
  return result;
};

it('requires an intact independent ZIP and checks each payload against its index', async () => {
  const bytes = await encodeArchive(save);
  expect(await decodeArchive(bytes, id)).toEqual(save);
  await expect(decodeArchive(bytes.subarray(0, bytes.length - 20), id)).rejects.toThrow();
  await expect(decodeArchive(bytes, { ...id, appid: 902 })).rejects.toThrow('不匹配');
  await expect(decodeArchive(bytes, { ...id, account: 2 })).rejects.toThrow('不匹配');
  await expect(decodeArchive(bytes, id, 'rollback')).rejects.toThrow('不匹配');
  const index = Buffer.from(
    JSON.stringify({
      ...save,
      version: 1,
      files: [{ key: 'base/slot', size: 3, sha256: sha(Buffer.from('abc')) }],
    }),
  );
  const fake = await rawZip([
    ['index.json', index],
    ['data/0', Buffer.from('bad')],
  ]);
  await expect(decodeArchive(fake, id)).rejects.toThrow('SHA-256');
});

it('rejects duplicate entries, ZIP links, unknown payload names and oversized file lists', async () => {
  const empty = Buffer.alloc(0);
  for (const entries of [
    [
      ['index.json', empty],
      ['index.json', empty],
    ],
    [['index.json', empty, 0o120777]],
    [['extra.txt', empty]],
  ] as [string, Buffer, number?][][]) {
    const bytes = await rawZip(entries);
    await expect(decodeArchive(bytes, id)).rejects.toThrow('不安全');
  }
  const many = Array.from({ length: maxFiles + 2 }, (_, i): [string, Buffer] => ['data/' + i, empty]);
  await expect(decodeArchive(await rawZip(many), id)).rejects.toThrow('过多');
  await expect(
    encodeArchive({ ...save, files: [{ key: 'base/file', bytes: Buffer.alloc(maxBytes + 1) }] }),
  ).rejects.toThrow('上限');
});

it('limits declared output before inflation and checks CRC even for a valid directory', async () => {
  const zip = await rawZip([['index.json', Buffer.from('metadata')]]);
  const central = zip.indexOf(Buffer.from([0x50, 0x4b, 0x01, 0x02]));
  expect(central).toBeGreaterThan(0);
  const huge = Buffer.from(zip);
  huge.writeUInt16LE(8, central + 10);
  huge.writeUInt32LE(maxBytes + 1, central + 24);
  await expect(decodeArchive(huge, id)).rejects.toThrow('超限');
  const damaged = Buffer.from(zip);
  damaged[damaged.indexOf('metadata')] ^= 1;
  await expect(decodeArchive(damaged, id)).rejects.toThrow('损坏');
});

it('rejects duplicate portable names, directory conflicts, traversal and restore deletions in ordinary ZIPs', async () => {
  const payload = Buffer.from('x');
  for (const keys of [
    ['base/../a'],
    ['base/C:/user'],
    ['base/A', 'base/a'],
    ['base/a', 'base/a/child'],
    ['base/é', 'base/e\u0301'],
    ['/absolute'],
  ]) {
    const files = keys.map((key) => ({ key, size: 1, sha256: sha(payload) }));
    const index = Buffer.from(JSON.stringify({ ...save, version: 1, files }));
    const bytes = await rawZip([
      ['index.json', index],
      ...files.map((_, i): [string, Buffer] => ['data/' + i, payload]),
    ]);
    await expect(decodeArchive(bytes, id)).rejects.toThrow();
  }
  await expect(encodeArchive({ ...save, absent: ['base/delete'] })).rejects.toThrow('删除');
});
