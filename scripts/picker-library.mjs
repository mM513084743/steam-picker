/** Optional, offline full-library benchmark. Build first. No timings are pass/fail thresholds. */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
import { _electron } from 'playwright-core';
import { checkGraphics, graphicsArgs } from './picker-graphics.mjs';
import { desktopTarget, verifyDesktopTarget } from './picker-target.mjs';

const root = path.resolve(fileURLToPath(new URL('../', import.meta.url)));
const target = desktopTarget(...process.argv.slice(2));
const count = Number(process.env.PICKER_LIBRARY_SIZE ?? 10000);
const cycles = Number(process.env.PICKER_LIBRARY_CYCLES ?? 5);
assert.ok([10000, 20000].includes(count));
assert.ok(Number.isInteger(cycles) && cycles >= 1 && cycles <= 30);
const first = 7000000;
const last = first + count - 1;
const low = process.env.PICKER_LOW_MEMORY === '1';
const samples = {};
function record(key, start) {
  (samples[key] ??= []).push(Math.round((performance.now() - start) * 10) / 10);
}

// Use the actual importer and store sync, with fixed tag membership and non-alphabetical names.
async function prepare(profile, work) {
  const outfile = path.join(work, 'fixture.cjs');
  await build({
    stdin: { resolveDir: root, contents: [
      'export { AppDatabase } from "./src/main/db"',
      'export { pickerCommand } from "./src/main/pickerStore"',
      'export { defaults, rankPool, sample } from "./src/core/batch"',
      'export { validateAndNormalizeSnapshot } from "./src/core/snapshot"',
      'export { ME, makeApp, makeSnapshot } from "./tests/helpers"',
    ].join('\n') },
    bundle: true, outfile, platform: 'node', format: 'cjs', packages: 'external',
  });
  const api = createRequire(import.meta.url)(outfile);
  const db = new api.AppDatabase(path.join(profile, 'data', 'steam-picker.db'));
  try {
    const now = Math.floor(Date.now() / 1000);
    const apps = Array.from({ length: count }, (_, i) => api.makeApp({
      appid: first + i, name: '独立游戏 ' + (i * 7919 % count), rt_playtime_raw: i % 3 ? i % 600 : 0,
    }));
    const data = api.validateAndNormalizeSnapshot(api.makeSnapshot(api.ME, apps));
    assert.ok(data.ok, data.errors?.[0]);
    const { profileId: id } = db.importSnapshot(data.snapshot, { source: 'import', playtimeTrusted: true });
    db.setActiveProfile(id);
    db.upsertTagDictionary(Array.from({ length: 240 }, (_, i) => ({ tagid: i + 1, name: '测试标签' + (i + 1) })), []);
    const synced = db.applyStoreItems(id, apps.map(({ appid, name }, i) => ({
      appid, name, type: 'game', visible: 1,
      tagids: Array.from({ length: 12 }, (_, j) => 1 + (i % 20) * 12 + j),
    })), now);
    assert.equal(synced.updated, count);
    const prefs = { ...api.defaults(), lowPerf: low, sound: false };
    api.pickerCommand(db, id, { op: 'prefs', value: prefs });
    for (let i = 0; i < cycles; i++) {
      const start = performance.now();
      const { games } = db.getLibrary(id);
      record('read', start);
      assert.equal(games.length, count);
      assert.ok(games.every(g => g.tags.length === 12));
      const rank = performance.now();
      const { items } = api.rankPool(games, prefs, {}, {}, now);
      record('rank', rank);
      assert.equal(items.length, count);
      const draw = performance.now();
      const { shown } = api.sample(items, 10, [], new Set(), () => 0.5);
      record('sample10', draw);
      assert.equal(new Set(shown).size, 10);
    }
  } finally { db.close(); }
}

async function exercise(profile) {
  const env = { ...process.env, STEAM_PICKER_USER_DATA: profile, STEAM_PICKER_TEST_ART: '1', PICKER_HEADLESS: '1' };
  delete env.ELECTRON_RUN_AS_NODE;
  const boot = performance.now();
  const app = await _electron.launch({
    executablePath: target.executablePath, env, cwd: root,
    ...(target.packaged && process.platform === 'linux' ? { chromiumSandbox: true } : {}),
    args: ['--disable-backgrounding-occluded-windows', '--disable-renderer-backgrounding',
      ...graphicsArgs(env), ...(target.packaged ? [] : [root])],
  });
  try {
    const page = await app.firstWindow();
    page.setDefaultTimeout(30000);
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    await verifyDesktopTarget(app, target, profile);
    await app.evaluate(({ dialog, shell, BrowserWindow }) => {
      dialog.showMessageBox = async (_win,options) => ({
        response:options.title==='AI 助手 · 确认授权' && options.defaultId===0 ? 1 : 0,
      });
      shell.openExternal = async () => { throw Error('Unexpected external launch'); };
      globalThis.fetch = async () => new Response(null, { status: 404 });
      BrowserWindow.getAllWindows()[0].webContents.setBackgroundThrottling(false);
    });
    await checkGraphics(env, app, page);
    const test = id => page.getByTestId(id);
    await test('images-later').waitFor();
    record('boot', boot);
    await test('images-later').click();
    await page.waitForFunction(mode => document.documentElement.dataset.perf === mode, low ? 'low' : 'normal');

    const memory = () => app.evaluate(({ BrowserWindow, app }) => {
      const pid = BrowserWindow.getAllWindows()[0].webContents.getOSProcessId();
      const { workingSetSize } = app.getAppMetrics().find(m => m.pid === pid).memory;
      return { pid, rss: Math.round(workingSetSize / 1024) };
    });
    const start = await memory();
    const rendered = [];
    // Include the driver round trip, wait for the exact result, then allow the renderer two frames.
    async function measure(label, action) {
      const t = performance.now();
      await action();
      await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));
      record(label, t);
    }
    const results = n => page.waitForFunction(n =>
      document.querySelector('[data-testid="library-draw-bar"] strong')?.textContent === n.toLocaleString() &&
      document.querySelector('[data-testid="library-draw-normal"]:enabled') &&
      !!document.querySelector('[data-testid="library-results"] [data-appid]'), n);
    const grid = test('library-results').locator('button[data-testid^="game-card-"]');
    const gridIds = () => grid.evaluateAll(nodes => nodes.map(n => Number(n.dataset.appid)));
    const search = test('library-search');
    const sort = test('library-sort');
    const tag = page.getByLabel('按标签筛选', { exact: true });
    for (let i = 0; i < cycles; i++) {
      await measure('library', async () => {
        await test('nav-library').click();
        await results(count);
      });
      await measure('exact', async () => {
        await search.fill(String(last));
        await results(1);
        await test('game-card-' + last).waitFor();
      });
      const detail = performance.now();
      const game = await page.evaluate(appid => window.steamPicker.getGameDetail(appid), last);
      record('detailIpc', detail);
      assert.equal(game.game.appid, last);
      assert.deepEqual(game.game.tags.map(t => t.rank), Array.from({ length: 12 }, (_, i) => i + 1));
      await measure('broad', async () => { await search.fill('独立游戏'); await results(count); });
      const names = await grid.evaluateAll(nodes => nodes.map(n => n.title));
      assert.ok(names.length > 1);
      assert.deepEqual(names, [...names].sort((a,b) => a.localeCompare(b, 'zh-Hans-CN')));
      await measure('clear', async () => { await search.fill(''); await results(count); });
      await measure('tag', async () => { await tag.selectOption('1'); await results(count / 20); });
      assert.ok((await gridIds()).every(id => (id - first) % 20 === 0));
      await tag.selectOption('0');
      await results(count);
      await measure('sort', async () => {
        await sort.selectOption('appid');
        await test('game-card-' + first).waitFor();
      });
      const top = await gridIds();
      assert.ok(top.length > 1 && top.every((id, index) => id === first + index));
      await measure('end', async () => {
        await test('library-results').evaluate(el => { el.scrollTop = el.scrollHeight; });
        await test('game-card-' + last).waitFor();
      });
      const cards = await grid.count();
      assert.ok(cards > 0 && cards < 200, 'Expected a virtualized grid');
      rendered.push(cards);
      await measure('overview', async () => {
        await test('library-tab-overview').click();
        await test('library-overview').waitFor();
      });
      await measure('explore', async () => {
        await test('library-tab-explore').click();
        await test('explore-total').waitFor();
      });
      assert.ok((await test('explore-total').innerText()).endsWith(' / ' + count));
      await measure('tools', async () => {
        await test('nav-tools').click();
        await test('save-selection').locator('input:enabled').waitFor();
      });
      await measure('saveSearch', async () => {
        await page.getByLabel('搜索存档游戏', { exact: true }).fill(String(last));
        await test('save-selection').locator('option[value="' + last + '"]').waitFor({ state: 'attached' });
      });
      await measure('value', async () => {
        await test('tools-value').click();
        await test('price-tool').locator('select:enabled').first().waitFor();
      });
      await measure('party', async () => {
        await test('tools-party').click();
        await test('party-tool').getByRole('button', { name: '制作我的清单', disabled: false }).waitFor();
      });
      // Tool navigation is retained across visits, so reset it explicitly.
      await measure('backToSaves', async () => {
        await test('tools-saves').click();
        await test('save-selection').locator('input:enabled').waitFor();
      });
      await measure('assistant',async()=>{
        await test('nav-assistant').click();
        await test('assistant-panel').locator('input[aria-label="客户端称呼"]:enabled').waitFor();
      });
      const choose = page.getByLabel('选择要授权的游戏');
      assert.ok(await choose.locator('option').count()<=51,'Bounded picker choices');
      await measure('assistantSearch',async()=>{
        await page.getByLabel('搜索要授权的游戏').fill(String(last));
        await choose.selectOption(String(last));
      });
      await page.getByLabel('客户端称呼').fill('本机性能验证');
      await measure('assistantSingle',async()=>{
        await test('assistant-grant').click();
        await page.locator('.assistant-client').filter({hasText:'AppID '+last}).waitFor();
      });
      await test('assistant-panel').getByRole('button',{name:'撤销授权'}).click();
      await test('assistant-count').filter({hasText:'已关闭'}).waitFor();
      await test('nav-library').click();
      assert.equal(await test('library-tab-explore').getAttribute('aria-pressed'),'true');
      await test('library-tab-list').click();
      await results(count);
      await measure('picker', async () => {
        await test('nav-picker').click();
        await test('picker-page').waitFor();
      });
      const current = await memory();
      assert.equal(current.pid, start.pid, 'Renderer restarted');
      (samples.rendererMiB ??= [start.rss]).push(current.rss);
      console.log('cycle', i + 1, current.rss, 'MiB');
    }
    const history = await page.evaluate(async () => {
      const api = window.steamPicker;
      const { activeProfileId } = await api.getBootstrap();
      return (await api.batchCommand(activeProfileId, { op: 'load' })).history.length;
    });
    assert.equal(history, 0, 'Browsing must not draw a batch');
    assert.deepEqual(errors, []);
    samples.rendered = rendered;
  } finally { await app.close(); }
}

const profile = fs.mkdtempSync(path.join(fs.realpathSync.native(os.tmpdir()), 'picker-library-'));
try {
  fs.mkdirSync(path.join(profile, 'data'));
  fs.mkdirSync(path.join(profile, 'test-steam', 'steamapps'), { recursive: true });
  const work = fs.mkdtempSync(path.join(root, '.tmp-library-'));
  try { await prepare(profile, work); }
  finally { fs.rmSync(work, { recursive: true, force: true, maxRetries: 5 }); }
  await exercise(profile);
} finally { fs.rmSync(profile, { recursive: true, force: true, maxRetries: 5 }); }
console.log('PASS library', JSON.stringify({ count, cycles, low, noGpu: process.env.PICKER_NO_GPU === '1', samples }));
