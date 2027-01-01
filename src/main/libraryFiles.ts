import fs from 'node:fs';
import path from 'node:path';
import { dialog, type BrowserWindow } from 'electron';

// A native file selection, a single bounded regular file, and JSON only.
// Never use a renderer-provided path or include a native error in the reply.
export async function chooseJson(win: BrowserWindow, title: string, limit: number) {
  const result = await dialog.showOpenDialog(win, {
    title, properties:['openFile','dontAddToRecent'],filters:[{name:'JSON',extensions:['json']}],
  });
  if (result.canceled || !result.filePaths.length) return;
  const file = result.filePaths[0];
  if (!path.isAbsolute(file) || !/\.json$/i.test(file) || file.startsWith('\\\\') ||
      /\.asar[/\\]/i.test(file)) throw Error('请选择本机 JSON 文件');
  let handle;
  try {
    const stat = await fs.promises.lstat(file);
    if (!stat.isFile() || stat.size > limit || stat.nlink !== 1) throw Error();
    handle = await fs.promises.open(file, fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW ?? 0));
    const before = await handle.stat();
    if (!before.isFile() || before.size !== stat.size || before.dev !== stat.dev || before.ino !== stat.ino) throw Error();
    const bytes = Buffer.alloc(stat.size);
    let offset = 0;
    while (offset < bytes.length) {
      const {bytesRead} = await handle.read(bytes,offset,bytes.length - offset,offset);
      if (!bytesRead) throw Error();
      offset += bytesRead;
    }
    const after = await handle.stat();
    if (after.size !== before.size || after.mtimeMs !== before.mtimeMs || after.ctimeMs !== before.ctimeMs) throw Error();
    return JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(bytes)) as unknown;
  } catch {
    throw Error('无法读取文件，请确认是大小不超过 ' + limit / 1048576 + ' MB 的本地 UTF-8 JSON 文件');
  } finally { await handle?.close(); }
}
