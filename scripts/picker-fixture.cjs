// Loaded only by the disposable Electron package in the critical desktop suite.
// Do not ship test-only delays, commands or error flags in the application.
const { ipcMain } = require('electron');
if (!process.env.STEAM_PICKER_USER_DATA || process.env.STEAM_PICKER_TEST_ART !== '1') {
  throw Error('The command fixture requires an isolated synthetic profile');
}

const fixture = globalThis.pickerFixture = { writes: [] };
const register = ipcMain.handle.bind(ipcMain);
const pending = new Set(['picker:command', 'picker:activity-report', 'picker:almanac']);
ipcMain.handle = (channel, handler) => {
  if (!pending.delete(channel)) return register(channel, handler);
  if (!pending.size) ipcMain.handle = register;
  if (channel !== 'picker:command') {
    return register(channel, (...args) => {
      if (fixture.rejectNext === channel) {
        fixture.rejectNext = null;
        throw Error('模拟读取失败');
      }
      return handler(...args);
    });
  }
  return register(channel, async (event, id, command) => {
    const op = command?.op;
    if (['batch', 'prefs', 'choose', 'locks', 'launch'].includes(op)) fixture.writes.push(op);
    if (fixture.hold === op) {
      fixture.hold = null;
      await new Promise((resolve, reject) => {
        const timer = setTimeout(() => reject(Error('Timed out waiting for test release')), 15000);
        fixture.release = () => { clearTimeout(timer); fixture.release = null; resolve(); };
      });
    }
    if (fixture.rejectNext && op === fixture.rejectNext) {
      fixture.rejectNext = null;
      const label = { choose:'确认', prefs:'恢复', locks:'锁卡', batch:'抽卡', personal:'状态', launch:'启动记录' }[op];
      throw Error('模拟' + label + '写入失败');
    }
    return handler(event, id, command);
  });
};
require('../dist/main/main.js');
