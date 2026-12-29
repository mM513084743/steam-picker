import { createHash } from 'node:crypto';
import { buffer } from 'node:stream/consumers';
import { crc32 } from 'node:zlib';
import { fromBufferPromise } from 'yauzl';
import { ZipFile } from 'yazl';
import { validId } from './manifest';
import { segments } from './paths';

export const maxFiles = 256,
  maxBytes = 32 * 1024 * 1024,
  maxZip = maxBytes + 2 * 1024 * 1024;
const maxIndex = 512 * 1024;
export type Identity = { appid: number; account: number };
export type SaveFile = { key: string; bytes: Buffer };
export type Snapshot = Identity & {
  kind: 'save' | 'rollback';
  target?: string;
  files: SaveFile[];
  absent: string[];
};

export function sha(bytes: Buffer) {
  return createHash('sha256').update(bytes).digest('hex');
}
export function canonical(key: string) {
  return key.normalize('NFC').toLowerCase();
}
function validateKeys(keys: string[]) {
  if (!keys.length || keys.length > maxFiles) throw Error('文件数量无效');
  const paths = new Set<string>();
  for (const key of keys) {
    if (typeof key !== 'string' || segments(key).length < 2 || paths.has(canonical(key)))
      throw Error('路径重复或无效');
    paths.add(canonical(key));
  }
  for (const key of paths) {
    const parts = key.split('/');
    for (let i = 1; i < parts.length; i++)
      if (paths.has(parts.slice(0, i).join('/'))) throw Error('文件与目录冲突');
  }
}

// Only numeric payload names go in the ZIP. Keys in the index are untrusted
// portable identifiers, resolved by the destination plan after verification.
export async function encodeArchive(data: Snapshot) {
  validateKeys([...data.files.map((f) => f.key), ...data.absent]);
  if (data.kind === 'save' && data.absent.length) throw Error('普通备份不允许删除文件');
  if (data.files.reduce((n, f) => n + f.bytes.length, 0) > maxBytes) throw Error('单款存档超过上限');
  if (data.kind === 'rollback' && !/^[a-f0-9]{64}$/.test(data.target ?? '')) throw Error('缺少原始回滚位置');
  const index = Buffer.from(
    JSON.stringify({
      version: 1,
      kind: data.kind,
      target: data.kind === 'rollback' ? data.target : undefined,
      appid: data.appid,
      account: data.account,
      absent: data.absent,
      files: data.files.map(({ key, bytes }) => ({ key, size: bytes.length, sha256: sha(bytes) })),
    }),
  );
  if (index.length > maxIndex) throw Error('索引过大');
  const zip = new ZipFile();
  zip.on('error', (e) => zip.outputStream.emit('error', e));
  const output = buffer(zip.outputStream);
  zip.addBuffer(index, 'index.json');
  data.files.forEach((file, i) => zip.addBuffer(file.bytes, 'data/' + i));
  zip.end();
  return output;
}

export async function decodeArchive(
  bytes: Buffer,
  expected: Identity,
  kind: Snapshot['kind'] = 'save',
): Promise<Snapshot> {
  if (!bytes.length || bytes.length > maxZip) throw Error('压缩包大小无效');
  const zip = await fromBufferPromise(bytes, { strictFileNames: true, validateEntrySizes: true });
  const payload = new Map<string, Buffer>();
  try {
    if (zip.entryCount < 1 || zip.entryCount > maxFiles + 1) throw Error('压缩包条目过多');
    let total = 0;
    for await (const entry of zip.eachEntry()) {
      const name = entry.fileName;
      const type = (entry.externalFileAttributes >>> 16) & 0xf000;
      if (
        !/^(index\.json|data\/(0|[1-9]\d{0,2}))$/.test(name) ||
        !entry.fileNameRaw.equals(Buffer.from(name)) ||
        payload.has(name) ||
        entry.isEncrypted() ||
        (type !== 0 && type !== 0x8000) ||
        ![0, 8].includes(entry.compressionMethod)
      )
        throw Error('压缩包条目不安全');
      const size = entry.uncompressedSize;
      if (
        !Number.isSafeInteger(size) ||
        size < 0 ||
        (name === 'index.json' ? size > maxIndex : (total += size) > maxBytes)
      )
        throw Error('解压体积超限');
      const chunks: Buffer[] = [];
      let written = 0;
      const stream = await zip.openReadStreamPromise(entry);
      for await (const chunk of stream) {
        written += chunk.length;
        if (written > size) throw Error('实际解压体积超限');
        chunks.push(chunk);
      }
      const data = Buffer.concat(chunks);
      if (written !== size || crc32(data) !== entry.crc32) throw Error('压缩包内容已损坏');
      payload.set(name, data);
    }
  } finally {
    zip.close();
  }
  const index = payload.get('index.json');
  if (!index) throw Error('缺少存档索引');
  const meta = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(index));
  if (
    meta?.version !== 1 ||
    meta.kind !== kind ||
    !validId(meta.account) ||
    !validId(meta.appid) ||
    meta.appid !== expected.appid ||
    meta.account !== expected.account
  )
    throw Error('备份类型、游戏或档案不匹配');
  if (
    !Array.isArray(meta.files) ||
    !Array.isArray(meta.absent) ||
    meta.files.length + 1 !== payload.size ||
    (kind === 'save' && meta.absent.length)
  )
    throw Error('存档索引无效');
  const files = meta.files.map((item: { key: string; size: number; sha256: string }, i: number) => {
    const data = payload.get('data/' + i);
    if (!data || item?.size !== data.length || item.sha256 !== sha(data))
      throw Error('存档 SHA-256 校验失败');
    return { key: item.key, bytes: data };
  }) as SaveFile[];
  validateKeys([...files.map((file) => file.key), ...meta.absent]);
  if (kind === 'rollback' && (typeof meta.target !== 'string' || !/^[a-f0-9]{64}$/.test(meta.target)))
    throw Error('回滚备份缺少原始位置');
  return {
    appid: expected.appid,
    account: expected.account,
    kind,
    files,
    absent: meta.absent,
    ...(kind === 'rollback' ? { target: meta.target as string } : {}),
  };
}
