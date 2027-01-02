// Offline Electron privacy checks, using disposable data and intercepted OS dialogs.
import { _electron } from 'playwright-core';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { captureHiddenWindow, graphicsArgs } from './picker-graphics.mjs';
import { desktopTarget, verifyDesktopTarget } from './picker-target.mjs';

const root = path.resolve(import.meta.dirname, '..');
const target = desktopTarget(...process.argv.slice(2));
const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'sp-report-'));
const env = { ...process.env, STEAM_PICKER_TEST_ART:'1', STEAM_PICKER_USER_DATA:profile, PICKER_HEADLESS:'1' };
delete env.ELECTRON_RUN_AS_NODE;
const canary = 'fixture-never-export';
const account = '76561197960265729';
const key = '0123456789abcdef'.repeat(2);
const dest = path.join(profile, '测试报告.txt');
let app, page;
const errors = [];
const test = id => page.getByTestId(id);
const button = name => page.getByRole('button', { name, exact:true });
const modal = () => test('diagnostics');
const original = () => test('diagnostic-preview').textContent();
const preview = () => test('diagnostic-preview').waitFor();
const checkPrivate = text => {
  for (const value of [canary, key, account, profile, 'C:\\Users\\', 'https://', 'Cookie=', 'Authorization:']) {
    assert.ok(!text.includes(value), 'Sensitive field present in diagnostics');
  }
};
async function shot(name) {
  if (!env.PICKER_OUTPUT) return;
  const file = path.resolve(env.PICKER_OUTPUT, name + '.png');
  fs.mkdirSync(path.dirname(file), { recursive:true });
  await page.evaluate(async () => {
    await document.fonts.ready;
    await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
  });
  const { png } = await app.evaluate(captureHiddenWindow);
  fs.writeFileSync(file, Buffer.from(png, 'base64'));
}
async function help(name, patterns, capture, keyboard = false) {
  const control = button(name);
  const tip = page.locator('.ht-popover:popover-open');
  await control.evaluate(el => el.scrollIntoView({ block:'nearest', behavior:'instant' }));
  assert.equal(await tip.count(), 0);
  if (keyboard) await control.press('Enter');
  else await control.click();
  await tip.waitFor();
  const content = await tip.innerText();
  for (const pattern of patterns) assert.match(content, pattern);
  assert.ok(await tip.evaluate(el => {
    const r = el.getBoundingClientRect();
    return r.left >= -1 && r.top >= -1 && r.right <= innerWidth + 1 && r.bottom <= innerHeight + 1 &&
      el.scrollWidth <= el.clientWidth + 1;
  }), name + ' should fit inside the viewport');
  if (name === '诊断报告隐私说明') {
    assert.ok(await tip.evaluate(el => {
      const box = el.getBoundingClientRect();
      const actions = document.querySelectorAll('.diagnostics button:not(.ht-btn)');
      return [...actions].every(item => {
        const r = item.getBoundingClientRect();
        return box.left >= r.right || box.right <= r.left || box.top >= r.bottom || box.bottom <= r.top;
      });
    }), 'Report help should not cover the file actions');
  }
  if (capture) await shot(capture);
  await page.keyboard.press('Escape');
  await tip.waitFor({ state:'hidden' });
  assert.equal(await control.evaluate(el => el === document.activeElement), true, name + ' lost focus');
}
async function start() {
  app = await _electron.launch({
    executablePath:target.executablePath, cwd:root, env, timeout:30000,
    ...(target.packaged && process.platform === 'linux' ? {chromiumSandbox:true} : {}),
    args:[...graphicsArgs(env), '--force-device-scale-factor=1', '--disable-backgrounding-occluded-windows',
      '--disable-renderer-backgrounding', ...(target.packaged ? [] : [root])],
  });
  page = await app.firstWindow();
  await verifyDesktopTarget(app, target, profile);
  page.setDefaultTimeout(12000);
  page.on('pageerror', error => errors.push(error.name));
  await app.evaluate(({ BrowserWindow, dialog, shell }, file) => {
    const win = BrowserWindow.getAllWindows()[0];
    win.setFocusable(false);
    win.setSize(1080, 680);
    win.webContents.setBackgroundThrottling(false);
    globalThis.reportRequests = 0;
    globalThis.reportSaves = 0;
    globalThis.keyRequests = 0;
    globalThis.fetch = async (url,init) => {
      if (url.startsWith('https://api.steampowered.com/IPlayerService/GetOwnedGames/')) {
        if (init.redirect !== 'error' || init.credentials !== 'omit' || init.cache !== 'no-store' ||
            init.referrerPolicy !== 'no-referrer') throw Error('Unsafe request options');
        globalThis.keyRequests++;
        return new Response(null,{status:403});
      }
      globalThis.reportRequests++;
      return new Response(null, { status:503 });
    };
    shell.openExternal = async () => { throw Error('No external links in this test'); };
    dialog.showSaveDialog = async () => {
      globalThis.reportSaves++;
      return globalThis.reportSaves === 1 ? { canceled:true } : { canceled:false, filePath:file };
    };
  }, dest);
}
async function settings() {
  await test('nav-sync').click();
  await test('sync-tab-advanced').click();
  await test('diagnostic-settings').waitFor();
}
async function open() {
  await test('diagnostic-settings').getByTestId('open-diagnostics').click();
  await preview();
}
async function close() {
  await page.keyboard.press('Escape');
  await modal().waitFor({ state:'detached' });
}
async function save(status) {
  await button('另存为文本……').click();
  await modal().getByRole('status').filter({ hasText:status }).waitFor();
}
async function stop() {
  const running = app;
  app = null;
  if (running) await running.close();
}

try {
  await start();
  await test('mode-full').click();
  assert.match(await page.locator('#steam-login-privacy').innerText(), /密码和验证码/);
  const methods = test('onboarding').locator('.onboarding-grid > section');
  assert.deepEqual(await methods.locator('.step-badge').allTextContents(), ['1', '2']);
  assert.deepEqual(await methods.getByRole('heading').allTextContents(), ['通过 Steam 登录同步', '导入游戏库文件']);
  const login = button('打开 Steam 登录窗口');
  assert.ok(await login.evaluate(el => el.classList.contains('btn-primary')));
  for (const action of [login, button('选择 JSON 文件')]) {
    assert.ok(await action.evaluate(el => {
      const r = el.getBoundingClientRect();
      return r.width > 0 && r.height > 0 && r.left >= 0 && r.top >= 0 && r.right <= innerWidth && r.bottom <= innerHeight;
    }), 'Both import actions should be visible without scrolling');
  }
  await methods.first().getByRole('button', { name:'退出并清除登录数据' }).press('Tab');
  assert.ok(await methods.last().getByRole('button', { name:'游戏库文件隐私说明' }).evaluate(el => el === document.activeElement));
  const {temporaryLogin:temporary,canRememberKey:canRemember} = await page.evaluate(async()=>{
    const {temporaryLogin,canRememberKey} = (await window.steamPicker.getBootstrap()).settings;
    return {temporaryLogin,canRememberKey};
  });
  const storage = temporary ? /登录 Cookie 只存在内存中，退出抽选器后不保留/ : /登录 Cookie 保存在这台电脑上/;
  await help('内嵌 Steam 登录说明', [/不会读取或保存/, storage, /退出并清除登录数据/,
    /Steam 未公开的网页接口/, /打开 Steam 商店/, /系统浏览器/], 'steam-login-help');
  await help('游戏库文件隐私说明', [/SteamID/, /steam_family_probe_report\.json/, /剪贴板/], 'file-help', true);
  await shot('steam-login-safety');

  // Drive the renderer without opening a real Steam session.
  const showSteamStatus = async (state, windowOpen = false) => {
    await app.evaluate(({ BrowserWindow }, status) => {
      BrowserWindow.getAllWindows()[0].webContents.send('event:steam-status', status);
    }, { state, windowOpen });
    await methods.locator(`[data-testid="steam-status"][data-state="${state}"]`).waitFor();
  };
  await showSteamStatus('window_open', true);
  assert.ok(await button('从已打开窗口同步').evaluate(el => !el.disabled && el.classList.contains('btn-primary')));
  await showSteamStatus('clear_failed');
  assert.ok(await button('重试清除登录数据').isEnabled());
  assert.ok(await login.isDisabled());
  await showSteamStatus('idle');
  assert.ok(await login.isEnabled());

  const alternatives = test('onboarding').locator('.welcome-alternatives details');
  assert.deepEqual(await alternatives.evaluateAll(items => items.map(item => item.open)), [false, false]);
  await alternatives.last().locator('summary').press('Enter');
  await help('导出脚本安全说明', [/请求续期/, /请勿作为故障日志分享/]);
  await button('在弹窗中打开').click();
  const scripts = page.getByRole('dialog', { name:'浏览器备用导出工具' });
  await scripts.waitFor();
  await page.keyboard.press('Escape');
  await scripts.waitFor({ state:'hidden' });
  assert.ok(await button('在弹窗中打开').evaluate(el => el === document.activeElement));
  await test('nav-sync').click();
  await test('source-method-api').click();
  assert.equal(await test('api-key-input').getAttribute('type'), 'password');
  assert.match(await page.locator('#api-key-privacy').innerText(), /切勿填密码或验证码/);
  assert.doesNotMatch(await test('sync-page').innerText(), /不会删除以前保存的 Key/);
  await help('Steam Web API 直连建库与精确时长说明', [/SteamID64/, /Steam 官方接口/]);
  const remember = page.getByRole('checkbox', {
    name:canRemember ? /记住 API Key/ : /系统安全存储不可用，API Key 仅本次使用/,
  });
  assert.equal(await remember.isEnabled(),canRemember);
  await help('API Key 保存与清除说明', [/清除所有 API Key/, /只在本次运行中使用/], 'api-storage-help', true);
  assert.equal(await remember.isChecked(), false);
  assert.doesNotMatch(await test('sync-page').innerText(), /本机仍保留/);
  await test('api-key-input').fill(key);
  await test('api-key-input').evaluate(el => el.scrollIntoView({ block:'center', behavior:'instant' }));
  await shot('api-safety');
  await test('source-method-snapshot').click();
  await help('游戏库文件隐私说明', [/SteamID/, /请勿粘贴密码/]);
  await button('或粘贴 JSON 内容').click();
  assert.match(await page.locator('.snapshot-importer').innerText(), /请勿粘贴密码/);
  await test('source-method-browser').click();
  assert.match(await test('browser-library').innerText(), /请勿分享/);
  await help('浏览器导入隐私说明', [/愿望单/, /不读取浏览器 Cookie/]);
  await help('图片下载隐私说明', [/图片服务器/, /游戏编号/]);
  await test('sync-tab-data').click();
  await help('别名导出隐私说明', [/私人备注/]);
  await settings();
  assert.match(await test('sync-page').innerText(), /备份含所有档案，请勿分享/);
  assert.equal(await page.locator('.db-path').isVisible(), false);
  await help('商店地区说明', [/内嵌登录/]);
  await help('数据库备份与位置说明', [/已保存的联机小队/, /加密保存的 API Key/, /诊断报告/, /用户名/]);
  await help('本机诊断记录说明', [/最近 30 条/, /清空/]);
  await help('国内网络与代理设置说明', [/账号或密码/]);
  await help('导出脚本安全说明', [/请求续期/, /请勿作为故障日志分享/]);
  await test('diagnostic-settings').evaluate(el => el.scrollIntoView({ block:'center', behavior:'instant' }));
  await shot('backup-safety');
  await open();
  assert.match(await original(), /暂无错误记录/);
  await shot('report-empty');
  await close();
  assert.equal(await page.evaluate(() => document.activeElement.dataset.testid), 'open-diagnostics');
  console.log('PASS pre-login privacy notices, no-profile report and focus return');

  await test('sync-tab-hub').click();
  await test('source-method-api').click();
  const input = test('api-key-input');
  await input.fill(key);
  await test('api-steamid-input').fill(account);
  assert.equal(await input.inputValue(),'');
  await input.fill(key);
  await test('sync-owned-button').click();
  await test('owned-sync-summary').filter({hasText:'401/403'}).waitFor();
  assert.equal(await input.inputValue(),'');
  assert.equal(await app.evaluate(()=>globalThis.keyRequests),1);
  checkPrivate(await test('owned-sync-summary').innerText());
  await settings();
  console.log('PASS Steam key cleared on target change and rejected sync, restricted request');
  const response = await page.evaluate(text => window.steamPicker.previewSnapshot(text), canary + ' ' + account + ' key=' + key);
  assert.equal(response.ok, false);
  checkPrivate(JSON.stringify(response));
  await test('test-network-button').click();
  await page.locator('.toast-error .toast-diagnostics').last().click();
  await preview();
  const text = await original();
  checkPrivate(text);
  assert.match(text, /SYNC\/FAILED/);
  assert.match(text, /IMPORT\/FAILED/);
  assert.match(text, /NETWORK\/FAILED/);
  assert.match(await modal().innerText(), /不会自动上传/);
  assert.doesNotMatch(await modal().innerText(), /网盘可能自动同步/);
  await help('诊断报告隐私说明', [/密码、验证码、Cookie、API Key/, /网盘可能自动同步/, /请勿附上登录截图/, /不会自动过期/], 'report-help', true);
  assert.equal(await original(), text);
  assert.doesNotMatch(text, /UI\/NOTICE/);
  assert.equal(await app.evaluate(() => globalThis.reportSaves), 0);
  await save('已取消');
  assert.equal(fs.existsSync(dest), false);
  await page.evaluate(() => window.steamPicker.reportInterfaceError('promise'));
  assert.equal(await original(), text);
  await save('已保存预览');
  assert.equal(fs.readFileSync(dest, 'utf8'), text);
  await button('刷新预览').click();
  await test('diagnostic-preview').filter({ hasText:'UI/REJECTION' }).waitFor();
  await save('同名文件已存在');
  assert.equal(fs.readFileSync(dest, 'utf8'), text);
  await close();
  assert.equal(await app.evaluate(() => globalThis.reportRequests), 2);
  checkPrivate(fs.readFileSync(path.join(profile, 'diagnostics-0.json'), 'utf8'));
  console.log('PASS actual failure → preview → canceled, frozen export, refresh and non-overwrite');
  await stop();

  await start();
  await settings();
  await open();
  assert.match(await original(), /NETWORK\/FAILED/);
  for (let i = 0; i < 36; i++) {
    await page.evaluate(k => window.steamPicker.reportInterfaceError(k), i % 2 ? 'promise' : 'exception');
  }
  await button('刷新预览').click();
  await modal().getByText(/最近 30 条/).waitFor();
  assert.equal((await original()).trim().split('\n').length, 33);
  const themes = ['forest', 'prism', 'balatro', 'endfield', 'rhine', 'apple'];
  for (const theme of themes) {
    const layout = await modal().evaluate(async (el, name) => {
      document.documentElement.dataset.theme = document.body.dataset.theme = name;
      await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
      await Promise.allSettled(el.getAnimations({ subtree:true })
        .filter(a => a instanceof CSSTransition).map(a => a.finished));
      const body = el.closest('.modal-body'), pre = el.querySelector('pre');
      return {
        fits:body.scrollHeight <= body.clientHeight + 1 && el.scrollWidth <= el.clientWidth + 1,
        scroll:pre.scrollHeight > pre.clientHeight, width:innerWidth, height:innerHeight,
        buttons:[...el.querySelectorAll('button')].every(btn => btn.getBoundingClientRect().bottom <= innerHeight),
      };
    }, theme);
    assert.ok(layout.fits && layout.scroll && layout.buttons, theme + ' ' + JSON.stringify(layout));
    await shot('report-' + theme);
    await help('诊断报告隐私说明', [/不覆盖已有文件/], 'help-' + theme);
    assert.equal(await modal().isVisible(), true);
  }
  await button('清空记录').click();
  await button('保留记录').click();
  assert.match(await modal().innerText(), /最近 30 条/);
  await button('清空记录').click();
  await button('确认清空').click();
  await modal().getByText(/暂无错误记录/).waitFor();
  assert.equal(fs.existsSync(path.join(profile, 'diagnostics-0.json')), false);
  assert.equal(fs.readFileSync(dest, 'utf8'), text);
  await close();
  console.log('PASS restart, all six themes at 1080×680, 30 entries, confirmation and clear');
  await test('nav-picker').click();
  await test('enter-minimal').click();
  await test('minimal-manage').click();
  const manage = page.getByRole('dialog', { name:'管理游戏库' });
  await manage.getByTestId('open-diagnostics').click();
  await preview();
  assert.match(await original(), /暂无错误记录/);
  await shot('minimal-report');
  await help('诊断报告隐私说明', [/密码、验证码、Cookie、API Key/], 'minimal-help', true);
  await close();
  assert.equal(await manage.getByTestId('open-diagnostics').evaluate(el => el === document.activeElement), true);
  assert.equal(await app.evaluate(() => globalThis.reportRequests), 0);
  assert.deepEqual(errors, []);
  console.log('PASS minimal management nested dialog, no uploads or uncaught page errors');
} catch (error) {
  if (page && app) await shot('failed-step').catch(() => {});
  throw error;
} finally {
  await stop();
  fs.rmSync(profile, { recursive:true, force:true, maxRetries:5, retryDelay:300 });
}
