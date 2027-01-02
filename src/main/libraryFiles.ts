import fs from 'node:fs';
import path from 'node:path';
import { dialog, type BrowserWindow } from 'electron';

// Apply the same path policy to native open and save dialogs. In particular,
// accept neither network paths nor a Windows alternate data stream.
function localJsonFile(file: string) {
  return path.isAbsolute(file) && !/^[/\\]{2}/.test(file) && !/\.asar[/\\]/i.test(file) &&
    /\.json$/i.test(file) && !path.basename(file).includes(':') &&
    (process.platform !== 'win32' || /^[a-z]:[/\\][^:]+$/i.test(file));
}

// Only truncate our exclusively created handle on failure. Never look up
// the name again for cleanup: a different file might now occupy that path.
export function writeNewJson(file: string, body: string) {
  if (!localJsonFile(file)) throw Error('请使用本机的 JSON 文件名');
  let fd: number;
  try { fd = fs.openSync(file,'wx',0o600); }
  catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'EEXIST') throw Error('文件已存在，请换一个新文件名');
    throw Error('写入失败，请检查目标位置和剩余空间');
  }
  const uncertain = '写入失败，新文件可能留有清单内容。请勿分享，确认文件名后删除这个新文件再导出。';
  try {
    fs.writeFileSync(fd,body,'utf8');
    fs.fsyncSync(fd);
  } catch {
    try {
      fs.ftruncateSync(fd,0);
      fs.fsyncSync(fd);
    } catch { throw Error(uncertain); }
    throw Error('写入失败，只留下一个空的新文件，原有文件未改动。请检查剩余空间，换个文件名重试。');
  } finally {
    try { fs.closeSync(fd); } catch { throw Error(uncertain); }
  }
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
