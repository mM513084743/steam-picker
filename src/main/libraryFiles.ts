import fs from 'node:fs';
import path from 'node:path';
import { dialog, type BrowserWindow } from 'electron';

// Apply the same path policy to native open and save dialogs. In particular,
// accept neither network paths nor a Windows alternate data stream.
export function localJsonFile(file: string) {
  return path.isAbsolute(file) && !/^[/\\]{2}/.test(file) && !/\.asar[/\\]/i.test(file) &&
    /\.json$/i.test(file) && !path.basename(file).includes(':') &&
    (process.platform !== 'win32' || /^[a-z]:[/\\][^:]+$/i.test(file));
}

// A native file selection, a single bounded regular file, and JSON only.
// Never use a renderer-provided path or include a native error in the reply.
export async function chooseJson(win: BrowserWindow, title: string, limit: number, check: () => void) {
  const result = await dialog.showOpenDialog(win, {
    title, properties:['openFile','dontAddToRecent'],filters:[{name:'JSON',extensions:['json']}],
  }).catch(() => { throw Error('无法打开文件选择窗口'); });
  check();
  if (result.canceled || !result.filePaths.length) return;
  const file = result.filePaths[0];
  if (result.filePaths.length !== 1 || !localJsonFile(file)) throw Error('请选择本机 JSON 文件');
  let handle;
  try {
    const stat = await fs.promises.lstat(file);
    check();
    if (!stat.isFile() || stat.size > limit || stat.nlink !== 1) throw Error();
    handle = await fs.promises.open(file, fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW ?? 0));
    check();
    const before = await handle.stat();
    if (!before.isFile() || before.nlink !== 1 || before.size !== stat.size || before.dev !== stat.dev ||
        before.ino !== stat.ino || before.ctimeMs !== stat.ctimeMs) throw Error();
    const bytes = Buffer.alloc(stat.size);
    let offset = 0;
    while (offset < bytes.length) {
      check();
      const {bytesRead} = await handle.read(bytes,offset,bytes.length - offset,offset);
      if (!bytesRead) throw Error();
      offset += bytesRead;
    }
    check();
    const after = await handle.stat();
    check();
    if (after.nlink !== 1 || after.size !== before.size || after.mtimeMs !== before.mtimeMs ||
        after.ctimeMs !== before.ctimeMs) throw Error();
    return JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(bytes)) as unknown;
  } catch {
    check();
    throw Error('无法读取文件，请确认是大小不超过 ' + limit / 1048576 + ' MB 的本地 UTF-8 JSON 文件');
  } finally {
    try { await handle?.close(); } catch { throw Error('无法关闭文件，请稍后重试'); }
  }
}
