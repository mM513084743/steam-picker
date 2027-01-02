/** Offline Electron checks. No real profiles, Steam launches or external HTTP. */
import { _electron } from 'playwright-core';
import { desktopTarget, verifyDesktopTarget } from './picker-target.mjs';
import { graphicsArgs, checkGraphics } from './picker-graphics.mjs';
import { fileURLToPath } from 'node:url';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const root = path.resolve(fileURLToPath(new URL('../', import.meta.url)));
const target = desktopTarget(...process.argv.slice(2));
const dir = mkdtempSync(path.join(os.tmpdir(), 'picker-minimal-'));
const env = { ...process.env, STEAM_PICKER_USER_DATA: dir, STEAM_PICKER_TEST_ART: '1', PICKER_HEADLESS: '1' };
delete env.ELECTRON_RUN_AS_NODE;
const library = path.join(dir, 'test-steam', 'steamapps');
mkdirSync(library, { recursive: true });
for (const id of [10, 13]) writeFileSync(path.join(library, 'appmanifest_' + id + '.acf'),
  '"AppState" { "appid" "' + id + '" "StateFlags" "4" "installdir" "Game' + id + '" }');
const output = process.env.PICKER_OUTPUT;
if (output) mkdirSync(output, { recursive: true });

const me = '76561197960265729', other = '76561197960265730';
const names = ['黑暗之魂 III', '黑暗之魂 重制版', '星露谷物语', '看火人', '暂不共享', '共享游戏', '已通关', '暂停推荐', '永久排除',
  '短途远行', '空洞骑士', '极乐迪斯科', '潜水员戴夫', '小丑牌', '传送门 2', '杀戮尖塔'];
const snapshot = (steamid, count) => JSON.stringify({
  steamid, export_kind: 'steam-picker-family-v1', generated_at: new Date().toISOString(),
  family_groupid: '900001', members: [{ steamid, role: 1 }],
  apps: Array.from({ length: count }, (_, i) => ({
    appid: i < names.length ? i + 10 : i + 900000,
    name: i < names.length ? names[i] : '独立游戏 ' + (i + 1),
    owner_steamids: [steamid === me && (i === 4 || i === 5) ? other : steamid],
    owned_by_me: steamid !== me || (i !== 4 && i !== 5), app_type: 0, exclude_reason: i === 4 ? 3 : 0,
    rt_playtime_raw: i === 3 ? 240 : 0, rt_time_acquired: 0, rt_last_played: 0,
  })),
});

let app, page;
const errors = [];
const test = id => page.getByTestId(id);
const rows = () => test('minimal-row');
const picked = () => page.locator('[data-testid="minimal-row"][data-picked="true"]');
const opened = () => app.evaluate(() => globalThis.opened);
const status = () => page.evaluate(async () => {
  const api = window.steamPicker;
  return api.batchCommand((await api.getBootstrap()).activeProfile.id, { op: 'load' });
});
const shoot = async name => {
  if (!output) return;
  await page.evaluate(() => document.fonts.ready);
  await page.waitForTimeout(220);
  const data = await app.evaluate(async ({ BrowserWindow }) =>
    (await BrowserWindow.getAllWindows()[0].webContents.capturePage(undefined, { stayHidden: true })).toPNG().toString('base64'));
  writeFileSync(path.join(output, name + '.png'), Buffer.from(data, 'base64'));
};
async function start() {
  app = await _electron.launch({
    executablePath: target.executablePath, cwd: root, env,
    ...(target.packaged && process.platform === 'linux' ? {chromiumSandbox:true} : {}),
    args: ['--disable-backgrounding-occluded-windows', '--disable-renderer-backgrounding',
      ...graphicsArgs(env), ...(target.packaged ? [] : [root])],
  });
  page = await app.firstWindow();
  page.setDefaultTimeout(15000);
  page.on('pageerror', err => errors.push(err.message));
  await verifyDesktopTarget(app, target, dir);
  await checkGraphics(env, app, page);
  await app.evaluate(({ shell, BrowserWindow }) => {
    BrowserWindow.getAllWindows()[0].webContents.setBackgroundThrottling(false);
    globalThis.opened = [];
    globalThis.requests = [];
    shell.openExternal = async url => {
      if (globalThis.failOpen) throw Error('模拟启动失败');
      globalThis.opened.push(url);
    };
    globalThis.fetch = async url => {
      globalThis.requests.push(String(url));
      return new Response(null, { status: 404 });
    };
  });
}
async function importFile(steamid, count) {
  await test('minimal-snapshot').click();
  await test('snapshot-file-input').setInputFiles({
    name: 'test.json', mimeType: 'application/json', buffer: Buffer.from(snapshot(steamid, count)),
  });
  await test('snapshot-confirm-import').waitFor();
  await checkDialogContrast();
  if (steamid === me) await shoot('03-snapshot-preview');
  await test('snapshot-confirm-import').click();
  await test('snapshot-confirm-import').waitFor({ state: 'detached' });
  await test('minimal-search').waitFor();
  await rows().first().waitFor();
}
const focus = async id => page.waitForFunction(value => document.activeElement?.dataset.testid === value, id);
const count = async n => page.waitForFunction(expected =>
  document.querySelectorAll('[data-testid="minimal-row"]').length === expected, n);
const noFull = async () => {
  assert.equal(await test('picker-page').count(), 0);
  assert.deepEqual(await page.evaluate(() => performance.getEntriesByType('resource')
    .map(r => r.name).filter(name => /FullWorkspace|fx-assets|Showcase|immersive|shelf\.html/.test(name))), []);
  assert.equal(await page.evaluate(() => document.documentElement.dataset.theme), undefined);
  assert.equal(await page.locator('img[src^="steamcover:"]:not([src$="?local"])').count(), 0);
  assert.deepEqual(await app.evaluate(() => globalThis.requests), []);
};
const size = async (width, height) => {
  await app.evaluate(({ BrowserWindow }, wh) => BrowserWindow.getAllWindows()[0].setSize(...wh), [width, height]);
  await page.waitForTimeout(180);
};
// A visible heading can still be unreadable when a legacy dark surface leaks into light mode.
async function checkDialogContrast() {
  const weak = await page.locator('dialog[open] .modal-panel').last().evaluate(panel => {
    const channels = color => color.match(/[\d.]+/g).map(Number);
    const luminance = color => {
      const [r, g, b] = channels(color).slice(0, 3).map(n => {
        const x = n / 255;
        return x <= .04045 ? x / 12.92 : ((x + .055) / 1.055) ** 2.4;
      });
      return .2126 * r + .7152 * g + .0722 * b;
    };
    const issues = [];
    for (const el of panel.querySelectorAll('h3, h2, strong, p, .muted, .input, .stat-label, .drop-title, .btn-secondary, .lite-button')) {
      if (!el.checkVisibility()) continue;
      let surface = el;
      while (surface !== panel && getComputedStyle(surface).backgroundColor === 'rgba(0, 0, 0, 0)') surface = surface.parentElement;
      const bg = luminance(getComputedStyle(surface).backgroundColor);
      const fg = luminance(getComputedStyle(el).color);
      const ratio = (Math.max(bg, fg) + .05) / (Math.min(bg, fg) + .05);
      if (ratio < 4.5) issues.push(el.tagName + '.' + el.className + ' ' + ratio.toFixed(2));
    }
    return issues;
  });
  assert.deepEqual(weak, []);
}
async function checkLayout() {
  const problems = await page.evaluate(() => {
    const labels = [];
    for (const element of document.querySelectorAll('.minimal-view header, .minimal-toolbar, .minimal-meta, .minimal-row, .minimal-actions, .lite-welcome, .minimal-choice')) {
      const box = element.getBoundingClientRect();
      if (box.left < -1 || box.right > innerWidth + 1 || element.scrollWidth > element.clientWidth + 1)
        labels.push(element.className);
    }
    const viewport = document.querySelector('.minimal-viewport');
    if (viewport && viewport.clientHeight < 175) labels.push('short list');
    return labels;
  });
  assert.deepEqual(problems, []);
}
try {
  await start();
  await test('mode-minimal').waitFor();
  await noFull();
  await page.emulateMedia({ colorScheme: 'light' });
  await shoot('01-choose');
  await checkLayout();
  await page.reload();
  await test('mode-minimal').click();
  await test('minimal-empty').waitFor();
  await shoot('02-empty');
  await test('minimal-browser').click();
  await test('browser-library').getByText(/只在 Steam 官网登录.*请勿分享/).waitFor();
  await test('browser-library').getByRole('button', { name:'浏览器导入隐私说明' }).click();
  const privacyNote = test('browser-library').locator('.ht-popover:popover-open');
  await privacyNote.getByText(/不上传原文件，也不读取浏览器 Cookie/).waitFor();
  await checkDialogContrast();
  await page.keyboard.press('Escape');
  await privacyNote.waitFor({ state:'hidden' });
  await checkDialogContrast();
  await shoot('03-browser');
  const target = test('browser-library').getByLabel('导入目标 SteamID64');
  await target.fill('76561190000000001');
  await test('browser-library-file').setInputFiles({
    name: 'steam.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify({ rgOwnedApps: [10, 11] })),
  });
  await page.getByText(/已读取 2 款/).waitFor();
  assert.equal(await page.getByRole('button', { name: '预览个人游戏库' }).isDisabled(), true);
  await target.fill(me);
  await page.getByRole('button', { name: '预览个人游戏库' }).click();
  await page.getByRole('button', { name: '确认合并游戏库' }).waitFor();
  assert.equal(await page.getByRole('button', { name: '确认合并游戏库' }).isDisabled(), true);
  await checkDialogContrast();
  await page.keyboard.press('Escape');
  await test('browser-library').waitFor({ state: 'detached' });
  await test('minimal-snapshot').click();
  await checkDialogContrast();
  await test('snapshot-file-input').setInputFiles({ name: 'bad.json', mimeType: 'application/json', buffer: Buffer.from('{') });
  await page.keyboard.press('Escape');
  await test('snapshot-file-input').waitFor({ state: 'detached' });
  await page.reload();
  await test('minimal-empty').waitFor();
  assert.equal(await app.evaluate(() => globalThis.opened.length), 0);
  // Two local-only sources, one missing cover. Use a generated test pattern, never a user's Steam cache.
  const jpeg = await page.evaluate(() => {
    const c = document.createElement('canvas');
    c.width = 460;
    c.height = 215;
    const ctx = c.getContext('2d');
    const gradient = ctx.createLinearGradient(0, 0, 460, 215);
    gradient.addColorStop(0, '#162536');
    gradient.addColorStop(1, '#c18d54');
    ctx.fillStyle = gradient;
    ctx.fillRect(0, 0, c.width, c.height);
    return c.toDataURL('image/jpeg').split(',')[1];
  });
  const headerDir = path.join(dir, 'test-steam', 'appcache', 'librarycache', '10');
  mkdirSync(headerDir, { recursive: true });
  writeFileSync(path.join(headerDir, 'header.jpg'), Buffer.from(jpeg, 'base64'));
  writeFileSync(path.join(dir, 'covers', '11.jpg'), Buffer.from(jpeg, 'base64'));
  await importFile(me, names.length);
  await focus('minimal-search');
  await noFull();
  const profile = await page.evaluate(async () => (await window.steamPicker.getBootstrap()).activeProfile.id);
  await page.evaluate(async id => {
    for (const [appid, patch, until] of [[16, { completed: true }], [17, null, 2140000000], [18, { blacklisted: true }]]) {
      await window.steamPicker.batchCommand(id, { op: 'personal', ids: [appid], value: { until: until ?? 0 }, patch });
    }
  }, profile);
  await app.close();
  await start();
  await test('minimal-search').waitFor();
  await focus('minimal-search');
  await rows().first().waitFor();
  await noFull();
  await page.emulateMedia({ colorScheme: 'light' });
  for (const id of [10, 11]) {
    const image = page.locator(`[data-testid="minimal-row"][data-appid="${id}"] img`);
    await image.evaluate(el => el.decode());
    assert.deepEqual(await image.evaluate(el => [el.naturalWidth, el.naturalHeight]), [460, 215]);
  }
  await page.locator('[data-testid="minimal-row"][data-appid="12"] .cover-fallback-letter').waitFor();
  await noFull();
  console.log('PASS offline Steam header, application cache and missing artwork');
  await shoot('04-library');
  await checkLayout();
  const search = test('minimal-search'), pick = test('minimal-pick');
  await search.fill('黑魂');
  await count(2);
  await test('minimal-installed').check();
  await test('minimal-unplayed').check();
  await count(1);
  await pick.click();
  await picked().waitFor();
  assert.equal(await picked().getAttribute('data-appid'), '10');
  assert.equal(await pick.isDisabled(), true);
  assert.deepEqual(await opened(), []);
  await shoot('05-picked');
  await search.focus();
  await search.evaluate(el => el.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, isComposing: true })));
  await focus('minimal-search');
  await search.press('Enter');
  await focus('minimal-open');
  assert.deepEqual(await opened(), []);
  await page.keyboard.press('Enter');
  await page.getByText('已请求 Steam 启动游戏').waitFor();
  assert.deepEqual(await opened(), ['steam://rungameid/10']);
  await search.press('Escape');
  assert.equal(await search.inputValue(), '');
  assert.equal(await test('minimal-installed').isChecked(), true);
  await count(1);
  await search.fill('这个游戏不存在');
  await count(0);
  assert.equal(await pick.isDisabled(), true);
  await test('minimal-reset').click();
  assert.equal(await test('minimal-installed').isChecked(), false);
  assert.equal(await test('minimal-unplayed').isChecked(), false);
  await search.fill('共享游戏');
  await count(1);
  await test('minimal-unplayed').check();
  await count(0);
  await test('minimal-reset').click();
  for (const term of ['已通关', '永久排除', '暂停推荐', '暂不共享']) {
    await search.fill(term);
    await count(1);
    assert.equal(await pick.isEnabled(), false);
    assert.equal(await test('minimal-open').isDisabled(), term === '暂不共享');
  }
  await search.fill('xing lu gu');
  await count(1);
  await test('minimal-details').click();
  await test('minimal-summary').waitFor();
  await checkDialogContrast();
  await shoot('06-details');
  await page.keyboard.press('Escape');
  await test('minimal-summary').waitFor({ state: 'detached' });
  await test('minimal-open').click();
  await page.getByText('已请求 Steam 安装游戏').waitFor();
  assert.equal((await opened()).at(-1), 'steam://install/12');
  await search.fill('hazh');
  await count(2);
  await pick.click();
  const first = await picked().getAttribute('data-appid');
  await pick.click();
  const second = await picked().getAttribute('data-appid');
  assert.notEqual(first, second);
  await pick.click();
  assert.equal(await picked().getAttribute('data-appid'), first);
  await app.evaluate(() => { globalThis.failOpen = true; });
  await picked().getByTestId('minimal-open').click();
  await page.getByText(/模拟启动失败/).waitFor();
  assert.equal(await picked().getAttribute('data-appid'), first);
  await app.evaluate(() => { globalThis.failOpen = false; });
  await noFull();
  assert.deepEqual((await status()).history, []);
  console.log('PASS entry, import, restart, local-only search, filters, pick, focus, explicit launch and failure');
  await test('enter-full').click();
  await test('picker-page').waitFor();
  await test('images-later').click();
  await test('draw-btn').click();
  await page.locator('.pk-cards:not(.revealing) .pk-pick').first().waitFor();
  await page.locator('.pk-pick').first().click();
  await page.locator('.pk-pick[aria-pressed="true"]').waitFor();
  const cards = () => page.locator('.pk-cards .pk-info strong').allTextContents();
  const before = await cards();
  const saved = await status();
  assert.equal(before.length, 3);
  assert.equal(saved.history.length, 1);
  assert.equal(saved.history[0].locks.length, 1);
  const originalTheme = await page.locator('html').getAttribute('data-theme');
  await test('enter-minimal').click();
  await search.waitFor();
  assert.equal(await search.inputValue(), 'hazh');
  assert.equal(await picked().getAttribute('data-appid'), first);
  assert.equal(await test('picker-page').isVisible(), false);
  assert.equal(await page.locator('html').getAttribute('data-theme'), null);
  await page.emulateMedia({ colorScheme: 'dark' });
  await size(1080, 680);
  await checkLayout();
  await shoot('07-dark');
  await page.emulateMedia({ forcedColors: 'active' });
  await checkLayout();
  assert.equal(await pick.evaluate(el => getComputedStyle(el).forcedColorAdjust), 'none');
  await shoot('08-contrast');
  await page.emulateMedia({ forcedColors: 'none' });
  await pick.click();
  await page.evaluate(() => document.activeElement.blur());
  await page.keyboard.press('Space');
  await page.keyboard.press('?');
  assert.equal(await page.locator('dialog[open]').count(), 0);
  await test('enter-full').click();
  await test('picker-page').waitFor();
  await page.locator('.pk-pick[aria-pressed="true"]').waitFor();
  assert.deepEqual(await cards(), before);
  assert.deepEqual((await status()).history, saved.history);
  assert.equal(await page.locator('html').getAttribute('data-theme'), originalTheme);
  await shoot('09-full-lock');
  for (const theme of ['endfield', 'rhine', 'apple', 'prism', 'balatro', 'forest']) {
    await page.getByRole('button', { name: '外观', exact: true }).click();
    await page.locator('.pk-theme-bar button').nth(['forest','prism','balatro','endfield','rhine','apple'].indexOf(theme)).click();
    await page.locator('html[data-theme="' + theme + '"]').waitFor();
    await page.waitForTimeout(840);
    if (await page.locator('.pk-appearance:popover-open').count()) await page.keyboard.press('Escape');
    assert.equal(await test('enter-minimal').isVisible(), true);
    const bounds = await page.evaluate(() => {
      const rect = s => document.querySelector(s).getBoundingClientRect();
      const heading = rect('.pk-top .pk-immersive-draw'), button = rect('.mode-shortcut'), look = rect('.pk-appearance-trigger');
      return [button.left >= heading.right - 1, button.right <= look.left + 1, rect('.pk-actions').bottom <= innerHeight + 1];
    });
    assert.deepEqual(bounds, [true,true,true], theme);
    await shoot('full-' + theme);
    await test('enter-minimal').click();
    await search.waitFor();
    assert.equal(await search.inputValue(), 'hazh');
    assert.equal(await page.locator('html').getAttribute('data-theme'), null);
    await test('enter-full').click();
    await test('picker-page').waitFor();
    await page.locator('html[data-theme="' + theme + '"]').waitFor();
    await page.locator('.pk-pick[aria-pressed="true"]').waitFor();
    assert.deepEqual(await cards(), before);
  }
  assert.deepEqual((await status()).history, saved.history);
  console.log('PASS two-way switch, six themes, preserved cards and lock, no hidden keyboard shortcuts');
  await test('enter-minimal').click();
  await test('minimal-manage').click();
  await checkDialogContrast();
  await shoot('10-manage');
  await test('minimal-rescan').click();
  await test('minimal-rescan').waitFor({ state: 'detached' });
  assert.equal(await search.inputValue(), 'hazh');
  await test('minimal-manage').click();
  await test('minimal-import').click();
  await importFile(other, 10000);
  await page.waitForFunction(() => document.querySelector('[data-testid="minimal-row"]')?.getAttribute('aria-setsize') === '10000');
  assert.equal(await search.inputValue(), '');
  assert.equal(await picked().count(), 0);
  assert.equal(await test('picker-page').count(), 0);
  assert.ok(await rows().count() < 40);
  await page.emulateMedia({ colorScheme: 'light' });
  await checkLayout();
  await page.locator('.minimal-viewport').evaluate(el => { el.scrollTop = el.scrollHeight; });
  await page.locator('[aria-posinset="10000"]').waitFor();
  assert.ok(await rows().count() < 40);
  await shoot('11-last');
  await pick.click();
  await picked().waitFor();
  assert.equal(await picked().getAttribute('aria-posinset'), '1');
  await search.fill('独立游戏 10000');
  await count(1);
  assert.equal(await rows().first().getAttribute('data-appid'), '909999');
  const startSearch = await page.evaluate(() => performance.now());
  await search.fill('hazh');
  await count(2);
  const searchTime = (await page.evaluate(() => performance.now())) - startSearch;
  console.log('10k first pinyin query, ms incl. browser round trip:', Math.round(searchTime));
  await test('minimal-installed').check();
  await count(1);
  await test('minimal-manage').click();
  await test('minimal-profile').selectOption(String(profile));
  await test('minimal-profile').waitFor({ state: 'detached' });
  await rows().first().waitFor();
  assert.equal(await rows().first().getAttribute('aria-setsize'), String(names.length));
  assert.equal(await search.inputValue(), '');
  assert.equal(await test('minimal-installed').isChecked(), false);
  assert.equal(await picked().count(), 0);
  assert.deepEqual((await status()).history, saved.history);
  // Commit a real browser import over the snapshot. It should only add owned games.
  await test('minimal-manage').click();
  await test('minimal-import').click();
  await test('minimal-browser').click();
  const panel = test('browser-library');
  await panel.getByLabel('导入目标 SteamID64').fill(me);
  await test('browser-library-file').setInputFiles({
    name: 'userdata.json', mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify({ rgOwnedApps: [10, 991122, 480], rgWishlist: [999999] })),
  });
  await panel.getByRole('button', { name: '预览个人游戏库' }).click();
  const submit = panel.getByRole('button', { name: '确认合并游戏库' });
  await submit.waitFor();
  assert.equal(await submit.isDisabled(), true);
  assert.equal(await panel.getByRole('checkbox', { name: /联网补全/ }).isChecked(), false);
  await panel.getByRole('checkbox', { name: /已核对/ }).check();
  await submit.click();
  await panel.waitFor({ state: 'detached' });
  await page.waitForFunction(size => document.querySelector('[data-testid="minimal-row"]')?.getAttribute('aria-setsize') === size, String(names.length + 1));
  const after = await page.evaluate(async () => (await window.steamPicker.getLibrary()).games.map(g => g.appid));
  assert.deepEqual(after.sort((a, b) => a - b), [...names.map((_, i) => 10 + i), 991122]);
  assert.deepEqual((await status()).history, saved.history);
  console.log('PASS verified browser merge keeps existing games and skips wishlist and Spacewar');
  // Existing installations without a mode setting must bypass first-run choice.
  await page.evaluate(() => localStorage.removeItem('steam-picker.mode'));
  await page.reload();
  await test('picker-page').waitFor();
  assert.equal(await test('mode-minimal').count(), 0);
  assert.deepEqual(errors, []);
  console.log('PASS 10,000 games, virtual scroll, reset on profile switch, old installation startup');
} catch (error) {
  if (page && !page.isClosed()) {
    console.error('Screen:', (await page.locator('body').innerText().catch(() => '')).slice(-500), errors);
    await shoot('issue').catch(() => {});
  }
  throw error;
} finally {
  await app?.close();
  rmSync(dir, { recursive: true, force: true, maxRetries: 3 });
}
