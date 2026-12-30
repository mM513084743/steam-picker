// Loaded only by the disposable Electron package in the critical desktop suite.
// Do not ship test-only delays, commands or error flags in the application.
const { ipcMain } = require('electron');
if (!process.env.STEAM_PICKER_USER_DATA || process.env.STEAM_PICKER_TEST_ART !== '1') {
  throw Error('The command fixture requires an isolated synthetic profile');
}

const fixture = globalThis.pickerFixture = { writes: [] };
const register = ipcMain.handle.bind(ipcMain);
ipcMain.handle = (channel, handler) => {
  if (channel !== 'picker:command') return register(channel, handler);
  ipcMain.handle = register;
  return register(channel, async (event, id, command) => {
    const op = command?.op;
    if (['batch', 'prefs', 'choose', 'locks'].includes(op)) fixture.writes.push(op);
    if (fixture.hold === op) {
      fixture.hold = null;
      await new Promise((resolve, reject) => {
        const timer = setTimeout(() => reject(Error('Timed out waiting for test release')), 15000);
        fixture.release = () => { clearTimeout(timer); fixture.release = null; resolve(); };
      });
    }
    if (fixture.rejectNext && op === fixture.rejectNext) {
      fixture.rejectNext = null;
      throw Error(op === 'choose' ? '模拟确认写入失败' : op === 'prefs' ? '模拟恢复写入失败' : '模拟抽卡写入失败');
    }
    return handler(event, id, command);
  });
};
require('../dist/main/main.js');
