import { app, dialog, ipcMain, type BrowserWindow, type IpcMainInvokeEvent, type SaveDialogOptions } from 'electron';
import { join } from 'node:path';
import { IPC } from '../shared/channels';
import { diagnosticPrivacy } from '../shared/diagnostics';
import { exceptionCode } from './diagnosticCodes';
import type { AppContext } from './context';
import type { DiagnosticJournal } from './diagnostics';

export function chooseReportFile(journal: DiagnosticJournal, token: unknown, owner?: BrowserWindow) {
  return journal.save(token, async () => {
    const stamp = new Date().toISOString().slice(0, 19).replace(/[-:T]/g, '');
    const options: SaveDialogOptions = {
      title:'另存诊断报告', buttonLabel:'保存报告',
      defaultPath:join(app.getPath('downloads'), 'steam-picker-diagnostics-' + stamp + '.txt'),
      properties:['dontAddToRecent'],
      filters:[{ name:'文本文件', extensions:['txt'] }],
    };
    const result = owner ? await dialog.showSaveDialog(owner, options) : await dialog.showSaveDialog(options);
    if (result.canceled || owner?.isDestroyed()) return null;
    return result.filePath || null;
  });
}

// The database or its folder may fail to open before any renderer can run.
// Preview just this startup failure, so the native dialog can show the whole export.
export async function offerStartupReport(journal: DiagnosticJournal, error: unknown,
  stage: 'START' | 'WINDOW' | 'RENDER' = 'START') {
  journal.record(stage, stage === 'RENDER' ? 'EXIT' : exceptionCode(error));
  const preview = journal.preview(true);
  const detail = [diagnosticPrivacy.title, diagnosticPrivacy.fields, diagnosticPrivacy.sharing, '', preview.text].join('\n');
  let message = stage === 'START' ? '启动失败。请检查磁盘空间和文件夹权限后重试。' :
    '主窗口未能启动。可保存这次错误，再重新打开抽选器。';
  for (;;) {
    const result = await dialog.showMessageBox({
      type:'error', title:'Steam 游戏抽选器', message, detail,
      buttons:['退出', '另存为文本……'], defaultId:0, cancelId:0, noLink:true,
    });
    if (result.response !== 1) return;
    const saved = await chooseReportFile(journal, preview.token);
    if (saved.status === 'saved' || saved.status === 'canceled') return;
    if (saved.status === 'expired') {
      dialog.showErrorBox('未保存诊断报告', '档案或预览已变化，请重新打开抽选器。');
      return;
    }
    message = '未保存诊断报告。请重试，选择可写的文件夹和未使用的 .txt 文件名。';
  }
}

// Electron can report one failed navigation through both the event and loadFile's promise.
export function watchWindowStartup(win: BrowserWindow, journal: DiagnosticJournal, quitting: () => boolean) {
  let ready = false, failed = false;
  function fail(stage: 'WINDOW' | 'RENDER', error?: unknown) {
    if (quitting() || win.isDestroyed() || failed) return;
    if (ready) {
      journal.record(stage, stage === 'RENDER' ? 'EXIT' : 'FAILED');
      return;
    }
    failed = true;
    void offerStartupReport(journal, error, stage).catch(() => {}).finally(() => app.quit());
  }
  win.webContents.once('did-finish-load', () => { ready = true; });
  win.webContents.on('did-fail-load', (_event, code, _description, _url, mainFrame) => {
    if (mainFrame && code !== -3) fail('WINDOW');
  });
  win.webContents.on('render-process-gone', () => fail('RENDER'));
  return (error: unknown) => {
    if ((error as { errno?: number } | null)?.errno !== -3) fail('WINDOW', error);
  };
}

export function registerDiagnosticIpc(ctx: AppContext) {
  function owner(event: IpcMainInvokeEvent) {
    const win = ctx.getMainWindow();
    if (!win || win.isDestroyed() || event.sender !== win.webContents ||
        !event.senderFrame || event.senderFrame !== win.webContents.mainFrame) {
      throw Error('只能从抽选器主窗口操作诊断报告。');
    }
    return win;
  }
  ipcMain.handle(IPC.previewDiagnostics, event => {
    owner(event);
    return ctx.diagnostics.preview();
  });
  ipcMain.handle(IPC.saveDiagnostics, (event, token: unknown) =>
    chooseReportFile(ctx.diagnostics, token, owner(event)));
  ipcMain.handle(IPC.clearDiagnostics, (event, token: unknown) => {
    owner(event);
    return ctx.diagnostics.clear(token);
  });
  ipcMain.handle(IPC.reportInterfaceError, (event, kind: unknown) => {
    owner(event);
    if (kind === 'exception') ctx.diagnostics.record('UI', 'EXCEPTION');
    if (kind === 'promise') ctx.diagnostics.record('UI', 'REJECTION');
    if (kind === 'notice') ctx.diagnostics.record('UI', 'NOTICE');
  });
}
