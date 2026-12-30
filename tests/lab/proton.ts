// One pinned public schema check. Online only with --online. No Steam queries.
import { createGunzip } from 'node:zlib';
import { Readable } from 'node:stream';
import { StringDecoder } from 'node:string_decoder';
import { createReadStream, lstatSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { inspectReport } from '../../src/lab/proton';

const link =
  'https://raw.githubusercontent.com/bdefore/protondb-data/beb766004cd58e386e59e85e86f5212728f86a63/reports/reports_nov1_2026.tar.gz';
const digest = '1b32ce9a5a2a6568549109b11625fa27bab840060b1623a68c3ee6ab593f4101';
const expected = 72586929,
  bodySize = 536876505;

async function read() {
  const args = process.argv.slice(2);
  let chunks: AsyncIterable<Uint8Array>;
  if (args.length === 1 && args[0] === '--online') {
    const res = await fetch(link, {
      credentials: 'omit',
      redirect: 'error',
      signal: AbortSignal.timeout(150000),
    });
    if (res.status !== 200 || !res.body) throw Error('报告下载失败');
    chunks = res.body;
  } else if (args.length === 2 && args[0] === '--archive') {
    const info = lstatSync(args[1]);
    if (!info.isFile() || info.size !== expected) throw Error('请提供指定月份的原始报告');
    chunks = createReadStream(args[1]);
  } else throw Error('使用 --online 核对固定版本，或 --archive 指向已下载的同一压缩包');
  const bytes = Buffer.alloc(expected);
  let offset = 0;
  for await (const chunk of chunks) {
    if (offset + chunk.length > expected) throw Error('压缩包超出已知范围');
    bytes.set(chunk, offset);
    offset += chunk.length;
  }
  if (offset !== expected || createHash('sha256').update(bytes).digest('hex') !== digest)
    throw Error('月报与固定版本不符');
  return bytes;
}

// Fixed file layout only. Never extract any path to the filesystem.
async function* unzip(bytes: Buffer) {
  let offset = 0;
  const decoder = new StringDecoder('utf8');
  const header = Buffer.alloc(512);
  for await (const chunk of Readable.from([bytes]).pipe(createGunzip())) {
    if (offset < 512) {
      chunk.copy(header, offset, 0, Math.min(512 - offset, chunk.length));
      if (offset + chunk.length >= 512) {
        if (
          header.toString('ascii', 0, 100).split('\0')[0] !== 'reports_piiremoved.json' ||
          Number.parseInt(header.toString('ascii', 124, 136).trim(), 8) !== bodySize
        )
          throw Error('归档布局已变化');
      }
    }
    const start = Math.max(0, 512 - offset),
      end = Math.min(chunk.length, 512 + bodySize - offset);
    if (start < end) yield decoder.write(chunk.subarray(start, end));
    offset += chunk.length;
    if (offset > bodySize + 65536) throw Error('解压超出已知范围');
  }
  if (offset < bodySize + 512) throw Error('压缩包不完整');
  yield decoder.end();
}
async function run() {
  const bytes = await read();
  const at = performance.now();
  const stats = await inspectReport(unzip(bytes));
  console.log(
    JSON.stringify({
      export: '2026-11-01',
      sha256: digest,
      compressed: expected,
      bodySize,
      ...stats,
      parseMs: Math.round(performance.now() - at),
    }),
  );
}
run().catch((err) => {
  console.error(err.message);
  process.exitCode = 1;
});
