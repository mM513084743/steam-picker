/** Offline functional checks for development or a packaged executable. */
import { _electron } from 'playwright-core';
import { accountFixture, checkAccounts, checkPickerAudit } from './picker-regressions.mjs';
import assert from 'node:assert/strict';
import path from 'node:path';
import fs from 'node:fs';
import os from 'node:os';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
const root = path.resolve(fileURLToPath(new URL('../', import.meta.url)));
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'steam-picker-040-'));
const covers = path.join(dir, 'covers');
fs.mkdirSync(covers);
const ids = [383870, 413150, 1868140];
const names = ['看火人', '星露谷物语', '潜水员戴夫'];
const critical = process.argv[2] === '--critical';
const packaged = critical ? undefined : process.argv[2];
if (critical) process.env.PICKER_AUDIT = 'pool,draft,history';
const entry = critical ? (await import('./picker-critical.mjs')).criticalEntry(root, dir) : root;
const env = { ...process.env, STEAM_PICKER_TEST_ART: '1', STEAM_PICKER_USER_DATA: dir };
delete env.ELECTRON_RUN_AS_NODE;
const executablePath = packaged
  ? path.resolve(packaged)
  : createRequire(import.meta.url)('electron');
const output = path.resolve(process.env.PICKER_OUTPUT || dir);
fs.mkdirSync(output, { recursive: true });
function snapshot(steamid) {
  return JSON.stringify({
    steamid,
    generated_at: new Date().toISOString(),
    export_kind: 'steam-picker-family-v1',
    family_groupid: '900001',
    members: [{ steamid, role: 1 }],
    apps: Array.from({ length: process.env.PICKER_FX_MEMORY ? 420 : process.env.PICKER_FX_STRESS ? 128 : process.env.PICKER_SHELF_ONLY ? 1200 : 18 }, (_, i) => ({
      appid: ids[i] || 2800000 + i,
      name: names[i] || '游戏 ' + (i + 1),
      owner_steamids: [steamid],
      owned_by_me: true,
      app_type: 0,
      exclude_reason: 0,
      rt_playtime_raw: 0,
    })),
  });
}
let app, w;
const errors = [];
const desktopTimeout = env.PICKER_HEADLESS === '1' || env.PICKER_SWIFTSHADER === '1' ? 15000 : 4000;
const btn = (name) => w.getByRole('button', { name, exact: true }).first();
const drawCards = async (count, mode = '快速') => {
  await btn(mode).click();
  await w.locator(`.pool-tiers button[data-count="${count}"]`).click();
};
async function shot(name) {
  const file = path.join(output, name + '.png');
  if (env.PICKER_HEADLESS !== '1' && env.PICKER_SWIFTSHADER !== '1')
    return w.screenshot({ scale: 'css', path: file });
  // DevTools can stall when a window is hidden or WebGL is software-rendered.
  await w.evaluate(async () => { await document.fonts.ready; });
  const png = await app.evaluate(async ({ BrowserWindow }) => {
    const win = BrowserWindow.getAllWindows()[0];
    const image = await win.webContents.capturePage(undefined, { stayHidden: true });
    if (image.isEmpty()) throw Error('Empty hidden window capture');
    return image.toPNG().toString('base64');
  });
  fs.writeFileSync(file, Buffer.from(png,'base64'));
}
const immersiveFrame = () => w.frameLocator('.pk-immersive-frame');
const immersiveExit = () => w.getByRole('button', { name: /退出沉浸/ });
async function openImmersiveCards(batch) {
  const frame = immersiveFrame();
  const pack = frame.locator(`#grabZone[aria-label^="卡包内有 ${batch.items.length} 款游戏"]`);
  await pack.waitFor({ state:'attached', timeout: 12000 });
  const embedded = w.frames().find(child => child.url().includes('/prism-holo-pack/index.html'));
  if (await frame.locator('html[data-vessel3d="1"]').count()) {
    await embedded.waitForFunction(() => window.__vessel3d?.isReady(), null, { timeout: 12000 });
    await frame.locator('#vesselCanvas').press('Enter');
  } else {
    // The moving pack accepts keyboard input once its entrance finishes.
    await w.waitForTimeout(1050);
    await pack.press('Enter');
  }
  await frame.locator('.card[data-card-id]').first().waitFor({ timeout: 12000 });
  const rendered = await frame.locator('.card[data-card-id]').evaluateAll(nodes =>
    nodes.map(node => Number(node.dataset.cardId.replace('steam-', ''))).reverse());
  assert.deepEqual(rendered, batch.items.map(item => item.id));
}
async function inspectCard(card) {
  // Common cards can reveal themselves. The in-frame clock accepts a second
  // click only after 240 ms of animation, capped at 50 ms per rendered frame.
  await card.evaluate(el => { if (!el.classList.contains('revealed')) el.click(); });
  await card.and(immersiveFrame().locator('.revealed.front-visible')).waitFor();
  await card.evaluate(() => new Promise(resolve => {
    let previous, elapsed = 0;
    const tick = now => {
      if (previous !== undefined) elapsed += Math.min(50, now - previous);
      previous = now;
      if (elapsed >= 260) resolve();
      else requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  }));
  await card.dispatchEvent('click');
}
const cards = () => w.locator('.pk-info strong').allTextContents();

// The previous batch can still match :not(.revealing) until the async draw resolves.
async function waitForBatch(count, previousSecond = null) {
  await w.waitForFunction(({ count, previousSecond }) => {
    const names = document.querySelectorAll('.pk-cards:not(.revealing) .pk-info strong');
    return names.length === count && (previousSecond === null || names[1].textContent !== previousSecond);
  }, { count, previousSecond }, { timeout: 15000 });
}
const load = () =>
  w.evaluate(async () => {
    const a = window.steamPicker;
    return a.batchCommand((await a.getBootstrap()).activeProfile.id, { op: 'load' });
  });
async function checkFallbackScripts() {
  const fallback = await w.evaluate(() => window.steamPicker.getFallbackScripts());
  assert.ok(fallback.bookmarklet.startsWith('javascript:'));
  assert.match(fallback.userscript, /^\/\/ ==UserScript==/);
  assert.match(fallback.consoleScript, /Steam 游戏抽选器/);
  if (!packaged) {
    const scripts = { bookmarklet:'family-bookmarklet.txt', userscript:'family-userscript.user.js', consoleScript:'family-console.js' };
    for (const [key, file] of Object.entries(scripts)) {
      const built = fs.readFileSync(path.join(root, 'dist', 'page', file), 'utf8').trim();
      assert.ok(built && fallback[key] === built, 'Desktop must load this build of ' + file);
    }
  }
}
async function boot() {
  app = await _electron.launch({
    executablePath,
    // Opt in only for offline fixtures on software-rendered Linux displays.
    args: packaged ? [] : [
      // With fractional Windows scaling the hidden frame can skip even heights (719 → 721).
      // Only pin the scale for offscreen suites that check exact CSS breakpoints.
      ...(process.platform === 'win32' && env.PICKER_HEADLESS === '1' &&
        (env.PICKER_DECK || env.PICKER_AUDIT?.split(',').some(key => key === '1' || key === 'visual'))
        ? ['--force-device-scale-factor=1'] : []),
      // Chromium chooses its shared-memory budget before the app's main JS runs.
      ...(env.PICKER_LOW_MEMORY === '1' ? ['--enable-low-end-device-mode'] : []),
      ...(env.PICKER_SWIFTSHADER === '1' ? ['--use-gl=angle', '--use-angle=swiftshader'] : []),
      ...(env.PICKER_HEADLESS === '1' ? ['--disable-backgrounding-occluded-windows', '--disable-renderer-backgrounding'] : []),
      entry,
    ],
    env,
    cwd: root,
    timeout: 25000,
  });
  w = await app.firstWindow();
  w.setDefaultTimeout(desktopTimeout);
  w.on('pageerror', (err) => errors.push(err.message));
  if (process.env.PICKER_FX_STRESS) w.on('console', msg => {
    if (/vessel3d|WebGLRenderer|3D 卡盒不可用/.test(msg.text())) console.warn(msg.text().slice(0,240));
  });
  assert.equal(await app.evaluate(({ app }) => app.getPath('userData')), dir);
  assert.equal(await app.evaluate(({ app }) => app.getVersion()), createRequire(import.meta.url)('../package.json').version);
  await app.evaluate(({ shell, BrowserWindow }) => {
    // Keep desktop clicks out of the synthetic profile during automated navigation.
    const win = BrowserWindow.getAllWindows()[0];
    win.setTitle('Steam Picker — 自动化测试');
    win.setFocusable(false);
    if (process.env.PICKER_HEADLESS === '1') win.webContents.setBackgroundThrottling(false);
    else if (process.env.PICKER_SWIFTSHADER !== '1') win.setPosition(-5000, 0);
    globalThis.testUrls = [];
    shell.openExternal = async (url) => {
      globalThis.testUrls.push(url);
    };
    globalThis.fetch = async (url) => {
      if(String(url).includes('GetItems')){
        const {ids}=JSON.parse(new URL(url).searchParams.get('input_json'));
        return Response.json({response:{store_items:ids.map(({appid})=>({appid,type:0,success:1,visible:true,reviews:{summary_filtered:{review_count:500,percent_positive:92,review_score_label:'特别好评'}},categories:{feature_categoryids:[22,23,30]}}))}});
      }
      return new Response(null,{status:404});
    };
  });
}
try {
  if (env.PICKER_AUDIT) accountFixture(dir);
  await boot();
  await w.getByTestId('mode-full').click({ timeout: 25000 });
  await checkFallbackScripts();
  await checkUpdates();
  if (env.PICKER_AUDIT) await checkAccounts(w);
  await w.getByText(/用自己的浏览器导入个人游戏库/).click();
  await w.getByTestId('browser-library').getByText(/安全说明/).waitFor();
  await shot('browser-onboarding');
  await w.getByText(/用自己的浏览器导入个人游戏库/).click();
  if (process.env.PICKER_IMAGES) {
    for (let i = 0; i < 3; i++)
      for (const kind of ['library_hero', 'capsule_616x353']) {
        fs.copyFileSync(
          path.resolve(process.env.PICKER_IMAGES, ids[i % 3] + '-' + kind + '.jpg'),
          path.join(covers, kind + '-' + (ids[i] || 2800000 + i) + '.jpg'),
        );
      }
  }
  if (process.env.PICKER_POSTERS) {
    for (const id of ids.slice(1)) fs.copyFileSync(
      path.join(process.env.PICKER_POSTERS,id+'.jpg'),path.join(covers,'library_600x900-'+id+'.jpg'));
  }
  if (env.PICKER_SHELF_ONLY && !env.PICKER_POSTERS) {
    // Distinct offline prints make stale artwork and stretching visible.
    const prints = await w.evaluate(names => names.map((name,i) => {
      const canvas = document.createElement('canvas');
      canvas.width = 600;
      canvas.height = 900;
      const ctx = canvas.getContext('2d');
      const gradient = ctx.createLinearGradient(0,0,0,900);
      gradient.addColorStop(0,['#ae4536','#195242','#194263'][i]);
      gradient.addColorStop(1,'#141c32');
      ctx.fillStyle = gradient;
      ctx.fillRect(0,0,600,900);
      ctx.fillStyle = '#fff5d9';
      ctx.textAlign = 'center';
      ctx.font = 'bold 66px sans-serif';
      ctx.fillText(name,300,180);
      ctx.font = 'bold 128px monospace';
      ctx.beginPath();
      ctx.arc(300,510,168,0,Math.PI*2);
      ctx.strokeStyle = ctx.fillStyle;
      ctx.lineWidth = 5;
      ctx.stroke();
      ctx.fillText('0'+(i+1),300,556);
      return canvas.toDataURL('image/jpeg').split(',')[1];
    }),names);
    ids.forEach((id,i) => fs.writeFileSync(path.join(covers,'library_600x900-'+id+'.jpg'),Buffer.from(prints[i],'base64')));
  }
  // Synthetic accounts, no access to a user's actual snapshots.
  await w.getByTestId('snapshot-file-input').setInputFiles({
    name: 'sample.json',
    mimeType: 'application/json',
    buffer: Buffer.from(snapshot('76561197960265729')),
  });
  await w.getByTestId('snapshot-confirm-import').click();
  await w.getByTestId('images-later').waitFor();
  await shot('image-welcome');
  await w.getByTestId('images-later').click();
  await w.getByTestId('picker-page').waitFor();
  const logoSize = await w.locator('.brand-logo img').evaluate(async image => {
    await image.decode();
    return [image.naturalWidth, image.naturalHeight, image.clientWidth, image.clientHeight];
  });
  assert.deepEqual(logoSize, [256, 256, 32, 32], 'PickDeck sidebar icon');
  await w.evaluate(() => {
    Math.random = () => 0;
  });
  if (env.PICKER_AUDIT) {
    await checkPickerAudit({ w, app, dir, critical, btn, cards, load, shot, snapshot, waitForBatch, openImmersiveCards, inspectCard, immersiveFrame });
    assert.deepEqual(errors, []);
  } else if (process.env.PICKER_FX_STRESS || process.env.PICKER_FX_MEMORY) {
    await stressImmersive();
    assert.deepEqual(errors, []);
  } else if (process.env.PICKER_FX_ONLY) {
    await checkImmersivePerformance();
    assert.deepEqual(errors, []);
  } else if (process.env.PICKER_SHELF_ONLY) {
    await checkShelf();
    assert.deepEqual(errors, []);
  } else if (process.env.PICKER_OVERVIEW_ONLY) {
    await checkOverview();
    assert.deepEqual(errors, []);
  } else {
  if (process.env.PICKER_PACK === 'prism') {
    await btn('抽卡偏好').click();
    await btn('高级设置').click();
    await w.locator('select:has(option[value="prism"])').selectOption('prism');
    await btn('保存设置').click();
    await w.locator('dialog').waitFor({ state: 'hidden' });
    assert.equal((await load()).prefs.pack, 'prism');
  }
  await shot('start');
  if (process.env.PICKER_PACK) {
    // A library draw still uses the ordinary animated pack.
    await w.getByTestId('nav-library').click();
    await w.getByTestId('library-draw-normal').click();
    await w.locator('.pk-pack[data-ready="true"]').waitFor();
    await shot(process.env.PICKER_PACK === 'prism' ? 'pack-prism' : 'pack');
    await w.keyboard.press('Space');
    await w.locator('.pk-pack').waitFor({state:'detached'});
  } else await drawCards(3);
  await waitForBatch(3);
  const initial = await cards();
  const grades = () => w.getByTestId('pick-card').evaluateAll(nodes => nodes.map(n => n.dataset.rarity));
  const firstGrades = await grades();
  assert.deepEqual(firstGrades, (await load()).history[0].items.map(i => i.rarity));
  const reportCheck = await w.evaluate(async () => {
    const api = window.steamPicker;
    const id = (await api.getBootstrap()).activeProfile.id;
    const at = (await api.batchCommand(id,{op:'load'})).history[0].at;
    const date = new Date(at * 1000);
    const day = [date.getFullYear(), date.getMonth()+1, date.getDate()].map(n => String(n).padStart(2,'0')).join('-');
    const report = await api.activityReport(id,day,'month');
    const almanac = await api.gameAlmanac('2026-12-22');
    return {
      newCards: report.totals.newCards,
      unknown: report.grades.unknown,
      sceneCards: report.scenes.reduce((sum, row) => sum + row.cards, 0),
      unattributed: report.unattributedSceneCards,
      baseline: report.observations.baseline,
      term: almanac.solarTerm,
    };
  });
  assert.deepEqual(reportCheck, {
    newCards: 3, unknown: 0, sceneCards: 3, unattributed: 0, baseline: 'missing', term: '冬至',
  });
  console.log('initial', initial, reportCheck);
  assert.equal(initial.length, 3);
  if (process.env.PICKER_IMAGES)
    await w.waitForFunction(() => document.querySelector('.pk-fade').style.opacity === '1');
  if (process.env.PICKER_IMAGES) {
    await w.waitForFunction(count => document.querySelectorAll('.pk-poster.ready').length === count &&
      [...document.querySelectorAll('.pk-art:not(:has(.pk-poster)) .pk-wide')].filter(i=>i.naturalWidth===616).length === 3-count,
      process.env.PICKER_POSTERS ? 2 : 0);
    await w.waitForTimeout(250);
    await w.locator('.toast').first().waitFor({ state: 'hidden', timeout: 9000 });
  } else {
    await w.waitForFunction(() => document.querySelectorAll('.pk-art>span').length === 3);
  }
  const verifySize = () => w.evaluate(()=>[...document.querySelectorAll('.pk-cards article')].every(c=>Math.abs(c.offsetWidth*1.5-c.offsetHeight)<2));
  assert.ok(await verifySize());
  await w.locator('.pk-num').filter({hasText:'好评 92%'}).first().waitFor();
  await shot('result');
  const beforeFilter = await cards();
  await w.locator('.pk-outline').filter({hasText:'筛选'}).click();
  await w.getByLabel('最低好评率').selectOption('90');
  await w.locator('.pk-apply small').filter({hasText:/符合 [1-9]/}).waitFor();
  await w.keyboard.press('Escape');
  assert.deepEqual(await cards(),beforeFilter);
  await app.evaluate(()=>{globalThis.fetch=async (url)=>{
    const u=new URL(url);
    if(u.pathname.includes('appdetails')){
      const id=Number(u.searchParams.get('appids'));
      return Response.json({[id]:{success:true,data:{steam_appid:id,metacritic:{score:81},short_description:'测试简介',supported_languages:'简体中文'}}});
    }
    if(u.pathname.startsWith('/app/'))return new Response('91% of the 523 user reviews in the last 30 days are positive');
    return new Response(null,{status:404});
  }});
  await btn('外观').click();
  const badge=w.getByLabel('卡牌角标');
  for(const [mode,expected] of [['index','01'],['mc','MC 81'],['recent','30 天 91%']]){
    await badge.selectOption(mode);
    await w.locator('.pk-num').filter({hasText:expected}).first().waitFor();
  }
  await badge.selectOption('hidden');
  await w.locator('.pk-num').first().waitFor({state:'detached'});
  assert.deepEqual(await cards(),initial);
  await badge.selectOption('mc');
  await w.locator('.pk-num').filter({hasText:'MC 81'}).first().waitFor();
  await w.keyboard.press('Escape');
  await btn('对比候选').click();
  await w.getByText('测试简介',{exact:true}).waitFor();
  assert.equal(await w.locator('.sc-compare button').count(),3);
  await w.waitForTimeout(450);
  await w.getByLabel('隐藏共同标签').check();
  await shot('compare');
  await btn('收起对比').click();
  await shot('detail');
  await w.keyboard.press('ArrowRight');
  await w.locator('.showcase h1').filter({hasText:initial[1]}).waitFor();
  await w.keyboard.press('Escape');
  await w.locator('.showcase').waitFor({state:'detached'});
  assert.deepEqual(await cards(),initial);
  await w.locator('.pk-pick').first().click({button:'right'});
  await btn('本轮跳过').waitFor();
  await w.keyboard.press('Escape');
  await w.locator('dialog').waitFor({state:'hidden'});
  assert.equal((await load()).prefs.badge,'mc');
  await btn('外观').click();
  await badge.selectOption('total');
  await w.keyboard.press('Escape');
  await w.locator('.pk-pick').first().click();
  await w.locator('.pk-pick[aria-pressed=true]').waitFor();
  assert.equal((await load()).history[0].locks.length, 1);
  assert.equal(await btn('上一批').isDisabled(), true);
  await drawCards(3);
  await waitForBatch(3, initial[1]);
  const changed = await cards();
  assert.equal((await grades())[0], firstGrades[0]);
  assert.equal(initial[0], changed[0]);
  assert.notEqual(initial[1], changed[1]);
  await w.keyboard.press('?');
  await w.getByText('键盘快捷键', {exact:true}).waitFor();
  await w.keyboard.press('Escape');
  await btn('抽卡历史').click();
  await btn('日历').click();
  await w.locator('.pk-rule').first().waitFor();
  await btn('上个月').click();
  await w.getByText('这段时间没有抽卡记录。').waitFor();
  await btn('下个月').click();
  await w.locator('.pk-rule').first().waitFor();
  await btn('最近记录').click();
  await btn('跳至本批').click();
  assert.deepEqual(await grades(),firstGrades);
  assert.deepEqual(await cards(), initial);
  assert.equal(await w.locator('.pk-pick').first().getAttribute('aria-pressed'), 'true');
  await btn('下一批').click();
  assert.equal(await btn('下一批').isDisabled(), true);
  await btn('上一批').click();
  assert.deepEqual(await cards(), initial);
  await btn('下一批').click();
  assert.deepEqual(await cards(), changed);
  await w.locator('.pk-cards article').nth(1).hover();
  await w.locator('.pk-foot button:first-child').nth(1).click();
  await waitForBatch(3, changed[1]);
  const single = await cards();
  assert.equal(single[2], changed[2]);
  assert.notEqual(single[1], changed[1]);
  await w.locator('.pk-cards article').nth(1).hover();
  await w.locator('.pk-foot button:last-child').nth(1).click();
  await w.getByText('7 天内不推荐', { exact: false }).first().click();
  await btn('撤销').click();
  await w.waitForFunction(
    (name) => document.querySelectorAll('.pk-info strong')[1]?.innerText === name,
    single[1],
  );
  await btn('帮我决定').click();
  await btn('就玩这款').click();
  await w.locator('.pk-final').waitFor();
  await shot('choice');
  await w.locator('.pk-final .pk-primary').click();
  assert.equal(await app.evaluate(() => globalThis.testUrls.length), 1);
  await btn('返回本批').click();
  await btn('取消选择').click();
  await btn('筛选').click();
  await shot('filter');
  await w.keyboard.press('Escape');
  const lockedBatch = (await load()).history[0];
  await drawCards(1);
  await w.getByText('当前已锁定 1 张，可先解锁或选更多张数').waitFor();
  assert.deepEqual((await load()).history[0], lockedBatch);
  await btn('全部解锁').click();
  await w.locator('.pk-pick[aria-pressed=true]').waitFor({state:'detached'});
  await drawCards(1);
  await w.locator('.pk-cards.one:not(.revealing)').waitFor();
  assert.ok(await verifySize());
  await shot('one');
  await w.locator('.pk-pick').first().focus();
  await w.keyboard.press('Space');
  await w.locator('.pk-pick[aria-pressed="true"]').waitFor();
  await w.keyboard.press('Enter');
  await w.locator('.pk-pick[aria-pressed="false"]').waitFor();
  await w.keyboard.press('Enter');
  await w.locator('.pk-pick[aria-pressed="true"]').waitFor();
  await w.keyboard.press('Enter');
  await w.locator('.pk-pick[aria-pressed="false"]').waitFor();
  assert.equal(await w.getByText('点击卡片锁定，换一批时保留').count(), 0);
  await w.locator('.pk-pick').first().hover();
  await w.locator('.pk-confirm-card').first().click();
  await w.locator('.pk-final').waitFor();
  await btn('返回本批').click();
  await btn('取消选择').click();
  await drawCards(5);
  await waitForBatch(5);
  assert.equal((await cards()).length, 5);
  await shot('five');
  await w.locator('.pk-pick').evaluateAll(nodes => {
    nodes[0].click();
    nodes[1].click();
  });
  await w.waitForFunction(() => document.querySelectorAll('.pk-pick[aria-pressed=true]').length === 2);
  assert.equal((await load()).history[0].locks.length, 2);
  await btn('全部解锁').click();
  // The two locked cards may still be visible while the IPC write completes.
  await w.waitForFunction(() => document.querySelectorAll('.pk-pick[aria-pressed=true]').length === 0);
  assert.equal((await load()).history[0].locks.length, 0);
  if (process.env.PICKER_LAYOUT || process.env.PICKER_DECK) {
    const original = await cards();
    const layout = async name => {
      await w.waitForTimeout(450);
      const metrics = await w.evaluate(() => {
        const rect = selector => document.querySelector(selector).getBoundingClientRect();
        const tiles = [...document.querySelectorAll('.pk-cards article')].map(el => el.getBoundingClientRect());
        const actions = rect('.pk-actions');
        return {
          size: [innerWidth, innerHeight],
          tile: [tiles[0].width, tiles[0].height],
          overlap: tiles.some((t,i) => t.bottom > actions.top + 1 || t.left < 0 || t.right > innerWidth ||
            tiles.slice(i+1).some(b => Math.min(t.right,b.right)-Math.max(t.left,b.left)>1 &&
            Math.min(t.bottom,b.bottom)-Math.max(t.top,b.top)>1)),
          overflow: document.querySelector('.pk-main').scrollHeight > document.querySelector('.pk-main').clientHeight + 1 ||
            document.body.scrollWidth > innerWidth || document.documentElement.scrollHeight > innerHeight ||
            rect('.pk-main footer').bottom > innerHeight + 1 || actions.bottom > innerHeight + 1,
        };
      });
      console.log(name, JSON.stringify(metrics));
      await shot(name);
      assert.ok(!metrics.overlap && !metrics.overflow, name);
    };
    const resize = (width,height) => app.evaluate(({BrowserWindow}, size) =>
      BrowserWindow.getAllWindows()[0].setSize(...size),[width,height]);
    await resize(1280,760);
    await w.mouse.move(5,5);
    await btn('外观').click();
    await shot('appearance');
    const perf = w.getByLabel('低性能模式');
    await perf.click();
    await w.locator('html[data-perf="low"]').waitFor();
    await w.keyboard.press('Escape');
    await layout('low');
    await btn('外观').click();
    await perf.click();
    await w.locator('html[data-perf="normal"]').waitFor();
    await w.keyboard.press('Escape');
    for(const theme of ['balatro','endfield','rhine','apple','prism','forest']){
      await btn('外观').click();
      await w.locator('.pk-theme-bar button').nth(['forest','prism','balatro','endfield','rhine','apple'].indexOf(theme)).click();
      await w.locator('html[data-theme="'+theme+'"]').waitFor();
      await w.waitForTimeout(950);
      if(await w.locator('.pk-appearance:popover-open').count()) await w.keyboard.press('Escape');
      await layout('theme-'+theme);
      if (process.env.PICKER_DECK) {
        // Measure actual content pixels, independent of title bar and window frame.
        for (const height of [800, 720]) {
          const contentSize = (width, height) => app.evaluate(({ BrowserWindow }, size) =>
            BrowserWindow.getAllWindows()[0].setContentSize(...size), [width, height]);
          await contentSize(1280, height);
          // Windows offscreen windows can round the native frame by one DIP.
          // Correct the request, never the dimensions checked by the test.
          await w.waitForFunction(h => Math.abs(innerWidth - 1280) <= 1 && Math.abs(innerHeight - h) <= 1, height);
          const [dx,dy] = await w.evaluate(h => [1280 - innerWidth, h - innerHeight], height);
          if (dx || dy) await contentSize(1280 + dx, height + dy);
          await w.waitForFunction(h => innerWidth === 1280 && innerHeight === h, height);
          await layout('deck-' + theme + '-' + height);
          assert.deepEqual(await cards(), original);
        }
        await resize(1280,760);
      }
      if (theme === 'endfield') {
        assert.equal(await w.locator('.pk-num').first().isVisible(), true);
        const ink = await w.locator('.pool-tiers button[data-count="10"]').evaluate(el=>getComputedStyle(el).color);
        assert.equal(ink,'rgb(26, 19, 6)');
      }
      assert.deepEqual(await cards(),original);
    }
    await w.locator('.pk-pick').first().click();
    await w.locator('.pk-pick[aria-pressed=true]').waitFor();
    const beforeImmersive = (await load()).history[0];
    await drawCards(5, '沉浸');
    await w.locator('.pk-immersive-overlay').waitFor();
    const firstPack = (await load()).history[0];
    assert.notEqual(firstPack.key, beforeImmersive.key);
    assert.equal(firstPack.items[0].id, beforeImmersive.items[0].id);
    assert.ok(firstPack.items.slice(1).every(item => !beforeImmersive.items.some(old => old.id === item.id)));
    await openImmersiveCards(firstPack);
    const stage = immersiveFrame();
    const currentCard = stage.locator(`[data-card-id="steam-${firstPack.items[0].id}"]`);
    await stage.locator('#againBtn').waitFor({ timeout:12000 });
    await inspectCard(currentCard);
    const actions = w.getByRole('region', { name: '当前检视游戏操作' });
    await actions.waitFor();
    assert.ok((await actions.innerText()).includes(firstPack.items[0].name));
    await shot('immersive-batch');
    const requests = await app.evaluate(() => globalThis.testUrls.length);
    await actions.getByRole('button', { name: '安装游戏' }).click();
    const urls = await app.evaluate(async expectedCount => {
      for (let attempt = 0; attempt < 40 && globalThis.testUrls.length < expectedCount; attempt++) {
        await new Promise(resolve => setTimeout(resolve, 50));
      }
      return globalThis.testUrls.slice();
    }, requests+1);
    assert.equal(urls.length,requests+1);
    assert.equal(urls.at(-1),`steam://install/${firstPack.items[0].id}`);
    await w.keyboard.press('Escape');
    await actions.waitFor({state:'detached'});
    await stage.locator('#againBtn').click({ timeout: 12000 });
    // The iframe replaces the old spread only after the next draw is accepted.
    await currentCard.waitFor({state: 'detached', timeout: 12000});
    const secondPack = (await load()).history[0];
    assert.notEqual(secondPack.key, firstPack.key);
    assert.equal(secondPack.items[0].id, firstPack.items[0].id);
    assert.ok(secondPack.items.slice(1).every(item => !firstPack.items.some(old => old.id === item.id)));
    await openImmersiveCards(secondPack);
    await stage.locator('#againBtn').waitFor({timeout:12000});
    const detailsCard = stage.locator(`[data-card-id="steam-${secondPack.items[0].id}"]`);
    await inspectCard(detailsCard);
    await actions.getByRole('button',{name:'详情',exact:true}).click();
    await w.locator('.showcase h1').filter({hasText:secondPack.items[0].name}).waitFor();
    await w.keyboard.press('Escape');
    await w.locator('.showcase').waitFor({state:'detached'});
    // Returning from details preserves the pack. Exit it explicitly before history navigation.
    await actions.waitFor();
    await immersiveExit().click();
    await w.locator('.pk-immersive-frame').waitFor({state:'detached'});
    assert.equal((await load()).history[0].key, secondPack.key);
    assert.deepEqual(await cards(), secondPack.items.map(item => item.name));
    await btn('上一批').click();
    assert.deepEqual(await cards(), firstPack.items.map(item => item.name));
    await btn('下一批').click();
    assert.deepEqual(await cards(), secondPack.items.map(item => item.name));
    for (const height of [721,720,680]) {
      await resize(1080,height);
      await layout('compact-'+height);
    }
    await app.evaluate(({BrowserWindow}) => BrowserWindow.getAllWindows()[0].setSize(1080,680));
    await layout('minimum-window');
  }
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(1120, 720));
  await w.waitForTimeout(350);
  assert.ok(
    await w.evaluate(() =>
      [...document.querySelectorAll('.pk-foot')].every((x) => x.scrollWidth <= x.clientWidth + 1),
    ),
  );
  assert.ok(await verifySize());
  await shot('small');
  await btn('抽卡偏好').click();
  await btn('高级设置').click();
  await w.locator('.pk-sheet input[type=range]').first().fill('2');
  await btn('保存设置').click();
  await w.locator('dialog').waitFor({ state: 'hidden' });
  assert.equal((await load()).prefs.factors.fresh, 2);
  if (await btn('换卡池').isVisible()) await btn('换卡池').click();
  await btn('卡池目录').click();
  await btn('情景管理').click();
  await btn('＋ 新建情景').click();
  await w.getByPlaceholder('例如 周五晚上').fill('测试周末');
  await btn('保存并应用').click();
  await w.locator('dialog').waitFor({ state: 'hidden' });
  assert.equal((await load()).prefs.custom[0].name, '测试周末');
  await btn('筛选').click();
  await w.getByLabel('游戏来源').selectOption('family');
  await btn('应用筛选').click();
  await w.getByText('没有符合条件的游戏').waitFor();
  await btn('调整筛选').click();
  await btn('重置筛选和情景').click();
  await btn('应用筛选').click();
  await btn(process.env.PICKER_LAYOUT ? '沉浸' : '快速').click();
  await btn('抽卡偏好').click();
  await w.getByLabel('自定义抽卡张数（2–10 款）').selectOption('10');
  await btn('保存并抽 10 款').click();
  if (process.env.PICKER_LAYOUT) {
    await w.locator('.pk-immersive-overlay').waitFor();
    const pack = (await load()).history[0];
    assert.equal(pack.items.length, 10);
    await app.evaluate(({BrowserWindow}) => BrowserWindow.getAllWindows()[0].setSize(1080,680));
    await w.getByRole('group', {name:'切换沉浸开包风格'}).getByRole('button', {name:'莱茵',exact:true}).click();
    await immersiveFrame().locator('html[data-pack-theme="rhine"][data-vessel3d="1"]').waitFor();
    await openImmersiveCards(pack);
    await immersiveFrame().locator('#againBtn').waitFor({ timeout:12000 });
    await w.waitForTimeout(900);
    assert.ok(await immersiveFrame().locator('.card[data-card-id]').evaluateAll(cards =>
      cards.every(card => {
        const r = card.getBoundingClientRect();
        return r.width > 20 && r.left >= 0 && r.right <= innerWidth && r.top >= 0 && r.bottom <= innerHeight;
      }),
    ));
    await shot('immersive-ten');
    await immersiveExit().click();
    assert.deepEqual(await cards(), pack.items.map(item => item.name));
  }
  await waitForBatch(10);
  assert.equal((await cards()).length, 10);
  if (process.env.PICKER_LAYOUT) {
    await app.evaluate(({BrowserWindow}) => BrowserWindow.getAllWindows()[0].setSize(1080,680));
    await w.waitForTimeout(350);
    await shot('ten');
    assert.ok(await w.evaluate(() => {
      const el = document.querySelector('.pk-main');
      return el.scrollHeight <= el.clientHeight + 1 && [...document.querySelectorAll('.pk-cards article')]
        .every(t => t.getBoundingClientRect().bottom < document.querySelector('.pk-actions').getBoundingClientRect().top);
    }));
  }
  await drawCards(10);
  await waitForBatch(8);
  assert.equal((await cards()).length, 8);
  await drawCards(5);
  await waitForBatch(5);
  await btn('抽卡偏好').click();
  await btn('排除与推荐管理').click();
  await btn('抽卡权重偏好').click();
  await w.keyboard.press('Escape');
  await btn('筛选').click();
  await w.locator('dialog details').first().click();
  await w.keyboard.press('Escape');
  await w.locator('.pk-cards article').first().hover();
  await w.locator('.pk-foot button:last-child').first().click();
  await w.getByText('永久排除（加入黑名单）').click();
  await btn('撤销').click();
  const blacklistCleared = () => w.evaluate(async () =>
    !(await window.steamPicker.getLibrary()).games.some(g => g.blacklisted));
  const deadline = Date.now() + 10000;
  while (!(await blacklistCleared())) {
    assert.ok(Date.now() < deadline, 'Waiting for the blacklist update to commit');
    await w.waitForTimeout(60);
  }
  await w.locator('.pk-cards:not(.revealing)').waitFor();
  const first = await load();
  assert.equal(first.prefs.size, 5);
  assert.ok(first.history.some((h) => h.chosen));
  assert.ok(first.history.length >= 4);
  await app.close();
  await boot();
  await w.getByTestId('picker-page').waitFor();
  assert.equal((await load()).prefs.size, 5);
  await btn('抽卡历史').click();
  await btn('恢复本批').click();
  await w.locator('.pk-info strong').nth(4).waitFor();
  assert.equal((await cards()).length, 5);
  const navWidth = () => w.locator('.sidebar').evaluate((el) => el.offsetWidth);
  if (process.env.PICKER_GROUPS) {
    await btn('沉浸').click();
    await app.evaluate(()=>{
      globalThis.fetch=async (url)=>{
        if(String(url).includes('GetTagList')) return Response.json({response:{tags:[{tagid:1,name:'卡牌'},{tagid:2,name:'肉鸽'}]}});
        if(String(url).includes('GetItems')){
          const {ids,data_request}=JSON.parse(new URL(url).searchParams.get('input_json'));
          if(!data_request.include_basic_info)throw Error('missing basic info');
          return Response.json({response:{store_items:ids.map(({appid})=>({
            appid,type:0,success:1,visible:true,tagids:appid===383870?[1,2]:[2],
            basic_info:{developers:[{name:appid===383870?'样例工作室':'其他工作室'}],publishers:[{name:'样例发行'}]}
          }))}});
        }
        return new Response(null,{status:404});
      };
    });
    const sync=await w.evaluate(()=>window.steamPicker.syncTags(true));
    assert.equal(sync.succeeded,18,JSON.stringify(sync));
    await w.reload();
    await w.getByTestId('nav-library').click();
    await w.getByTestId('game-card-383870').click();
    await w.locator('.showcase aside button').last().click();
    await w.locator('.drawer-close').click();
    await w.locator('.drawer').waitFor({state:'hidden'});
    const folder=path.join(dir,'test-steam','userdata','1','config','cloudstorage');
    fs.mkdirSync(folder,{recursive:true});
    const source=path.join(folder,'cloud-storage-namespace-1.json');
    const setCollection=(name,appid)=>fs.writeFileSync(source,JSON.stringify(name?[
      ['user-collections.test',{value:JSON.stringify({id:'test',name,added:[appid],removed:[]})}],
      ['user-collections.skip',{value:JSON.stringify({id:'skip',name:'暂不导入',added:[ids[1]],removed:[]})}]
    ]:[]));
    const library = () => w.getByTestId('nav-library').click();
    const manage = () => btn('管理分组 ↗').click();
    const draw = name => w.getByTitle('从「'+name+'」抽卡');
    setCollection('轻松周末',ids[0]);
    await manage();
    await btn('列表视图').click();
    await btn('导入 Steam 收藏夹').click();
    await w.getByLabel('暂不导入',{exact:false}).uncheck();
    setCollection('预览已更新',ids[0]);
    await btn('导入所选 (1)').click();
    await w.getByText('预览已更新',{exact:true}).waitFor();
    assert.ok(await btn('导入所选 (0)').isDisabled());
    await w.getByLabel('预览已更新',{exact:false}).check();
    await shot('collections-preview');
    await btn('导入所选 (1)').click();
    const selector=w.getByLabel('游戏库分组');
    await draw('预览已更新').waitFor();
    await btn('复制为手动组').click();
    await btn('保存分组').click();
    await btn('编辑成员').waitFor();
    setCollection('Steam 新组名',ids[1]);
    await btn('同步收藏夹').click();
    await w.locator('.group-tile').filter({hasText:'Steam 新组名'}).waitFor();
    await library();
    await selector.selectOption({label:'Steam 新组名 · 1'});
    await w.getByTestId('game-card-'+ids[1]).waitFor();
    await w.getByTestId('game-card-'+ids[0]).waitFor({state:'detached'});
    await shot('collections-linked');
    setCollection();
    await w.getByTestId('nav-picker').click();
    await w.getByTestId('nav-library').click();
    await selector.selectOption({label:'Steam 新组名 · 1 · 来源缺失'});
    await manage();
    await btn('删除分组').click();
    await btn('确认删除').click();
    await draw('预览已更新（副本）').waitFor();
    await w.getByTestId('game-row-'+ids[0]).waitFor();
    await btn('删除分组').click();
    await btn('确认删除').click();
    assert.equal(fs.readFileSync(source,'utf8'),'[]');
    await btn('新建分组').click();
    await w.getByLabel('分组名称').fill('周末玩');
    await w.getByLabel('搜索组内候选').fill('383870');
    await btn('全选结果 (1)').click();
    await w.getByLabel('搜索组内候选').fill('');
    await shot('groups-manual');
    await btn('保存分组').click();
    await w.getByTestId('game-row-383870').click({button:'right'});
    await w.getByText('管理所属分组',{exact:true}).waitFor();
    await shot('groups-assign');
    await btn('保存归属').click();
    await btn('新建分组').click();
    await w.getByLabel('分组名称').fill('肉鸽卡牌');
    await btn('自动归类').click();
    await btn('＋ 卡牌').click();
    await btn('＋ 肉鸽').click();
    await w.getByLabel('规则类型').selectOption('developers');
    await btn('＋ 样例工作室').click();
    await w.getByText('匹配预览 · 1 款',{exact:true}).waitFor();
    assert.ok(await w.locator('.group-editor .view-toggle button').evaluateAll(nodes=>nodes.every(n=>n.scrollHeight<=n.clientHeight)));
    await shot('groups-editor');
    await btn('保存分组').click();
    await btn('编辑规则').waitFor();
    await library();
    await shot('groups-library');
    await w.getByLabel('游戏库分组').selectOption('-1');
    await w.getByTestId('game-card-383870').waitFor({state:'detached'});
    await w.getByLabel('游戏库分组').selectOption({label:'周末玩 · 1'});
    await manage();
    await draw('周末玩').click();
    await w.locator('.pk-immersive-overlay').waitFor();
    assert.deepEqual((await load()).history[0].items.map(item=>item.id),[383870]);
    await immersiveExit().click();
    await btn('快速').click();
    await w.locator('.pk-cards:not(.revealing)').waitFor();
    await w.locator('.pk-cards article').first().hover();
    await w.locator('[aria-label^="更多操作"]').first().click();
    await w.getByText('管理手动分组',{exact:true}).click();
    await w.getByLabel('周末玩',{exact:true}).click();
    await w.locator('dialog').waitFor({state:'hidden'});
    await btn('返回分组').click();
    await draw('周末玩').waitFor();
    assert.ok(await draw('周末玩').isDisabled());
    await btn('删除分组').click();
    await btn('确认删除').click();
    await draw('肉鸽卡牌').waitFor();
    await w.getByTestId('game-row-383870').waitFor();
    const savedScope=(await load()).prefs.scope;
    await draw('肉鸽卡牌').click();
    await btn('返回分组').waitFor();
    await waitForBatch(1);
    assert.equal((await load()).history[0].count,1);
    await w.locator('.pk-outline').filter({hasText:'筛选'}).click();
    await w.getByLabel('游玩目标').selectOption('stock');
    await w.getByLabel('最低好评率').selectOption('85');
    await shot('scene-settings');
    await w.getByText('首页快捷组合',{exact:false}).click();
    await w.getByPlaceholder('例如 下班半小时').fill('周末清库');
    await btn('保存当前组合').click();
    await btn('应用筛选').click();
    await btn('卡池目录').click();
    await btn('周末清库').waitFor();
    await w.keyboard.press('Escape');
    assert.deepEqual((await load()).prefs.scope,savedScope);
    assert.equal((await load()).prefs.plans[0].scope.include.length,1);
    assert.equal((await load()).prefs.plans[0].minScore,85);
    await w.locator('.pk-outline').filter({hasText:'筛选'}).click();
    await w.getByLabel('最低好评率').selectOption('0');
    await btn('应用筛选').click();
    await w.locator('dialog').waitFor({state:'hidden'});
    await btn('旧债清偿').click();
    await drawCards(1);
    await w.locator('.pk-cards:not(.revealing)').waitFor();
    await w.locator('.pk-cards article').first().hover();
    await w.locator('.pk-lock').first().click();
    await w.locator('.pk-cards article').first().hover();
    await w.locator('[aria-label^="更多操作"]').first().click();
    await btn('此情景不再抽卡').click();
    await btn('查看原因').click();
    await btn('恢复本情景全部排除项').waitFor();
    assert.deepEqual(await cards(),[]);
    assert.deepEqual((await load()).prefs.scope,savedScope);
    await btn('恢复本情景全部排除项').click();
    await w.locator('.candidate-num').filter({hasText:'1'}).waitFor();
    await btn('返回分组').click();
    await draw('肉鸽卡牌').waitFor();
    await w.getByTestId('game-row-383870').waitFor();
    await w.getByTestId('nav-picker').click();
  }
  const width = await navWidth();
  for (const [id, page] of [
    ['library', 'library'],
    ['names', 'name'],
    ['sync', 'sync'],
  ]) {
    await w.getByTestId('nav-' + id).click();
    await w.getByTestId(page + '-page').waitFor();
    assert.equal(await navWidth(), width);
    assert.equal(await w.evaluate(() => document.body.scrollWidth <= innerWidth), true);
    await w
      .locator('.nav-item.active')
      .evaluate((el) => Promise.all(el.getAnimations().map((animation) => animation.finished)));
    await shot(id);
  }
  await app.evaluate(() => {
    globalThis.fetch = async () => {
      await new Promise((resolve) => setTimeout(resolve, 180));
      return new Response(new Uint8Array([255,216,255,192,0,11,8,3,132,2,88,1,1,17,0,255,217]), { headers: { 'content-type': 'image/jpeg' } });
    };
  });
  const panel = w.getByTestId('image-settings');
  await panel.getByText(/补齐后预计共占/).waitFor();
  await panel.getByText('扫描本地图片').click();
  await panel.getByText('扫描本地图片').waitFor();
  if (process.env.PICKER_IMAGES) {
    const fixture = path.join(dir, 'test-steam', 'appcache', 'librarycache', String(ids[0]));
    fs.mkdirSync(fixture, { recursive: true });
    fs.copyFileSync(
      path.resolve(process.env.PICKER_IMAGES, ids[0] + '-capsule_616x353.jpg'),
      path.join(fixture, 'header.jpg'),
    );
    await panel.getByText('扫描本地图片').click();
    await panel.getByText(/已复用 Steam 图片.*1 张/).waitFor();
  }
  await panel.getByText('重试失败').click();
  await panel.getByText('暂停下载').click();
  await panel.getByText('继续下载').click();
  await shot('images');
  await panel.getByText('下载缺失图片').waitFor({ timeout: 12000 });
  if (await panel.getByText('下载缺失图片').isEnabled()) await panel.getByText('下载缺失图片').click();
  await panel.getByText('已全部缓存', { exact: false }).waitFor({ timeout: 12000 });
  const status = await w.evaluate(() => window.steamPicker.images('status'));
  assert.deepEqual(status.counts, [18, 18, 18, 18]);
  await shot('images-done');
  const other = await w.evaluate((t) => window.steamPicker.importSnapshot(t), snapshot('76561197960265730'));
  assert.ok(other.ok);
  const state = await load();
  assert.equal(state.prefs, null);
  assert.equal(state.history.length, 0);
  if (process.env.PICKER_AUDIO) await checkSound();
  if (process.env.PICKER_GROUPS) {
    await w.reload();
    await w.getByTestId('picker-page').waitFor();
    await checkShelf();
  }
  await checkOverview();
  await checkBrowserLibrary();
  assert.deepEqual(errors, []);
  }
  console.log('PASS', output);
} catch (e) {
  if (w && !w.isClosed()) {
    console.log((await w.locator('body').innerText()).slice(-430));
    await shot('error').catch(err => console.warn('Failure screenshot unavailable:', err.message));
  }
  console.log(errors);
  console.error(e.message);
  throw e;
} finally {
  await app?.close();
}

async function checkOverview() {
  const steamRoot = path.join(dir,'overview-steam');
  fs.mkdirSync(path.join(steamRoot,'steamapps'), {recursive:true});
  for (const id of ids.slice(1)) {
    fs.writeFileSync(path.join(steamRoot,'steamapps','appmanifest_'+id+'.acf'),
      '"AppState" { "appid" "'+id+'" "StateFlags" "4" "SizeOnDisk" "1048576" }');
  }
  async function scan(root) {
    return w.evaluate(async steamRootOverride => {
      const api = window.steamPicker;
      await api.updateSettings({steamRootOverride});
      return (await api.scanInstall()).install.ok;
    }, root);
  }
  assert.ok(await scan(steamRoot));
  const focusOn = name => w.waitForFunction(id => document.activeElement?.dataset.testid === id, name);
  await app.evaluate(({BrowserWindow}) => BrowserWindow.getAllWindows()[0].setSize(1080,680));
  await w.reload();
  const test = key => w.getByTestId(key);
  await test('picker-page').waitFor();
  await test('nav-library').click();
  await test('library-search').fill('看火人');
  await test('library-tab-overview').click();
  const hero = w.locator('.lo-treasure-name');
  await hero.first().waitFor();
  assert.equal(await hero.count(),3);
  assert.equal(await w.locator('[data-metric-key="all"] .lo-kpi-val').innerText(), '18');
  const first = await hero.allTextContents();
  await test('overview-treasure-shuffle').click();
  assert.notDeepEqual(await hero.allTextContents(),first);
  for (const theme of ['forest','prism','balatro','endfield','rhine','apple']) {
    await w.evaluate(t => { document.body.dataset.theme = document.documentElement.dataset.theme = t; },theme);
    assert.ok(await w.locator('.lo-treasure-foot, .lo-hero-actions, .lo-kpi-card').evaluateAll(nodes =>
      nodes.every(n => n.getBoundingClientRect().bottom <= innerHeight && n.getBoundingClientRect().right <= innerWidth)),theme);
  }
  await shot('library-overview');
  const before = await load();
  await test('overview-treasure-draw').click();
  await waitForBatch(3);
  const firstBatch = await load();
  assert.equal(firstBatch.history.length, before.history.length + 1);
  assert.equal(firstBatch.history[0].count,18);
  await test('return-library').click();
  await focusOn('overview-treasure-draw');
  await w.locator('.lo-kpi-card[data-metric-key="zero"]').click();
  assert.equal(await test('library-search').inputValue(),'');
  await test('library-save-dynamic-group').waitFor();
  await shot('library-list-filtered');
  const results = test('library-results');
  await results.evaluate(el => {el.scrollTop=180;});
  const position = await results.evaluate(el => el.scrollTop);
  assert.ok(position > 0);
  await test('library-draw-normal').click();
  await waitForBatch(3);
  await test('return-library').click();
  await test('library-save-dynamic-group').waitFor();
  await focusOn('library-draw-normal');
  assert.equal(await results.evaluate(el=>el.scrollTop),position);
  const afterScroll = await load();
  await test('library-search').fill('383870');
  await test('library-draw-immersive').click();
  await immersiveExit().waitFor({timeout:12000});
  const next = await load();
  assert.equal(next.history.length,afterScroll.history.length+1);
  assert.deepEqual(next.history[0].items.map(g=>g.id),[383870]);
  await immersiveExit().click();
  await test('return-library').click();
  await focusOn('library-draw-immersive');
  assert.equal(await test('library-search').inputValue(),'383870');
  const old = afterScroll.history[0];
  const overlapId = old.items[0].id;
  await test('library-search').fill(String(overlapId));
  await test('library-draw-normal').click();
  await waitForBatch(1);
  assert.deepEqual((await load()).history[0].items.map(g=>g.id),[overlapId]);
  // Both a partially overlapping batch and one entirely outside the current filter.
  for (const outside of [false,true]) {
    if (outside) {
      await test('return-library').click();
      const id = Array.from({length:15},(_,i)=>2800003+i).find(id=>!old.items.some(x=>x.id===id));
      await test('library-search').fill(String(id));
      await test('library-draw-normal').click();
      await waitForBatch(1);
    }
    const target = old.items.find(g=>g.id!==overlapId);
    // A newer one-card batch can contain the same game. Restore the exact older batch.
    const row = w.locator(`.pk-rule[data-batch-key="${old.key}"]`);
    const cross = row.getByRole('button',{name:'退出筛选并恢复本批'});
    await btn('抽卡历史').click();
    assert.equal(await row.locator('.pk-tags button').count(), old.items.length);
    await row.locator('.pk-tags button').filter({hasText:target.name}).first().click();
    await w.locator('.showcase h1').filter({hasText:target.name}).waitFor();
    assert.equal(await w.locator('.showcase .sc-primary').count(), 0);
    await w.keyboard.press('Escape');
    await w.locator('.showcase').waitFor({state:'detached'});
    await btn('抽卡历史').click();
    const n = (await load()).history.length;
    await cross.click();
    await waitForBatch(3);
    assert.deepEqual(await cards(),old.items.map(x=>x.name));
    assert.equal((await load()).history.length,n);
  }
  await test('return-library').click();
  await test('library-search').fill('');
  await test('library-source').selectOption('owned');
  await test('library-status').selectOption('installed');
  await test('library-save-dynamic-group').click();
  await w.getByLabel('分组名称',{exact:true}).fill('自动发现');
  await btn('保存分组').click();
  await w.locator('.group-editor').waitFor({state:'hidden'});
  const saved = (await load()).groups.find(g=>g.name==='自动发现');
  assert.deepEqual(saved.libraryRules,['zero','owned','installed']);
  await test('library-tab-overview').click();
  assert.equal(await w.locator('[data-metric-key="all"] .lo-kpi-val').innerText(),'2');
  await test('nav-sync').click();
  await test('nav-library').click();
  await test('library-overview').waitFor();
  assert.equal(await w.locator('[data-metric-key="all"] .lo-kpi-val').innerText(),'18');
  const groupId = await w.evaluate(async () => {
    const api = window.steamPicker;
    const profile = (await api.getBootstrap()).activeProfile.id;
    const groups = await api.groups(profile,{op:'save',group:{id:0,mode:'manual',name:'无本盘安装',members:[383870]}});
    return groups.find(g=>g.name==='无本盘安装').id;
  });
  await test('nav-sync').click();
  await test('nav-library').click();
  await w.locator('.lo-volumes button').first().click();
  await w.getByLabel('游戏库分组').selectOption(String(groupId));
  await test('game-card-383870').waitFor();
  assert.equal(await test('library-draw-bar').locator('button.btn-secondary').count(),0);
  await test('library-tab-overview').click();
  assert.equal(await scan(path.join(steamRoot,'missing')),false);
  await w.reload();
  await test('nav-library').click();
  await test('library-overview').waitFor();
  assert.equal(await w.locator('[data-metric-key="disk"] .lo-kpi-val').innerText(),'—');
  assert.equal(await w.locator('.lo-volumes').count(),0);
  assert.equal(await w.locator('[data-metric-key="idle"]').count(),0);
  assert.ok(await scan(steamRoot));
  console.log('PASS library overview');
}

async function checkShelf() {
  // On a CPU-only display it can take seconds to produce each of the two
  // stable frames Playwright requires for a real click on the WebGL shelf.
  if (env.PICKER_SWIFTSHADER === '1') w.setDefaultTimeout(60000);
  try {
    await exerciseShelf();
  } finally {
    w.setDefaultTimeout(desktopTimeout);
  }
}

async function exerciseShelf() {
  // Group draws remember the profile's last mode, including after the audio checks.
  const immersive = await btn('沉浸').getAttribute('aria-pressed') === 'true';
  const nav = id => w.getByTestId('nav-'+id).click();
  await nav('groups');
  await w.getByText('创建你的第一个分组').waitFor();
  assert.equal(await w.locator('.shelf-frame').count(),0);
  await w.evaluate(async()=>{
    const api = window.steamPicker, profile = (await api.getBootstrap()).activeProfile.id;
    const all = (await api.getLibrary()).games.map(game => game.appid);
    for(const [name,members] of [['试试这些',[413150,1868140]],['一起玩',[413150]],['待整理',[]],['所有收藏',all]]) {
      await api.groups(profile,{op:'save',group:{id:0,mode:'manual',name,members}});
    }
  });
  await app.evaluate(({BrowserWindow}) => BrowserWindow.getAllWindows()[0].setSize(1080,680));
  await nav('library');
  await w.getByLabel('游戏库分组').selectOption({label:'试试这些 · 2'});
  assert.equal(await btn('新建分组').count(),0);
  await btn('管理分组 ↗').click();
  const ready = () => w.locator('.shelf-frame[data-ready="true"]').waitFor({timeout:20000});
  await ready();
  const info = w.locator('.shelf-info h2');
  const playlist = w.getByTestId('shelf-playlist');
  const track = id => w.getByTestId('shelf-track-'+id);
  const currentTrack = playlist.locator('[data-testid^="shelf-track-"]:is([data-current="true"],[aria-selected="true"])');
  const selected = async () => Number((await currentTrack.getAttribute('data-testid')).slice('shelf-track-'.length));
  const query = w.getByLabel('搜索组内游戏',{exact:true});
  const detail = w.locator('.showcase');
  const presented = (mode, id) => w.frameLocator('.shelf-frame')
    .locator('canvas[data-presented="'+mode+'"]'+(id ? '[data-selection$="/'+id+'"]' : ''))
    .waitFor({timeout:30000});
  const name = await info.textContent();
  await presented('archive');
  await shot('shelf');
  await w.keyboard.press('ArrowDown');
  const next = await info.textContent();
  if (process.env.PICKER_AUDIO) await w.waitForFunction(() => window.sfxPeak > 0.001);
  assert.notEqual(next,name);
  await btn('游戏特写').click();
  await w.getByRole('button',{name:/^(安装|启动)游戏$/}).waitFor();
  await presented('inspect');
  await shot('shelf-detail');
  await btn('查看详情').click();
  await w.locator('.showcase').waitFor();
  await w.keyboard.press('Escape');
  await w.locator('.showcase').waitFor({state:'hidden'});
  await btn('返回收藏架').click();
  await w.keyboard.press('s');
  await track(413150).waitFor();
  await presented('members',await selected());
  await shot('shelf-list');
  await track(413150).click();
  assert.equal(await selected(),413150);
  assert.equal(await detail.count(),0);
  await w.keyboard.press('ArrowDown');
  assert.equal(await selected(),1868140);
  await presented('members',1868140);
  // Even a short group with no scrollbar should respond to a wheel step.
  await track(1868140).hover();
  await w.mouse.wheel(0,-110);
  await track(413150).and(currentTrack).waitFor();
  await w.keyboard.press('ArrowDown');
  await w.keyboard.press('Enter');
  await detail.getByRole('heading',{name:'潜水员戴夫',exact:true}).waitFor();
  await w.keyboard.press('Escape');
  await detail.waitFor({state:'hidden'});
  assert.equal(await selected(),1868140);
  await track(413150).dblclick();
  await detail.getByRole('heading',{name:'星露谷物语',exact:true}).waitFor();
  await w.keyboard.press('Escape');
  await detail.waitFor({state:'hidden'});
  assert.equal(await selected(),413150);
  await playlist.getByRole('button',{name:'查看「潜水员戴夫」详情'}).click();
  await detail.getByRole('heading',{name:'潜水员戴夫',exact:true}).waitFor();
  await w.keyboard.press('Escape');
  await detail.waitFor({state:'hidden'});
  assert.equal(await selected(),1868140);
  await track(1868140).click({button:'right'});
  await w.getByText('管理所属分组',{exact:true}).waitFor();
  await w.keyboard.press('Escape');
  await w.getByText('管理所属分组',{exact:true}).waitFor({state:'hidden'});
  await playlist.waitFor();
  await w.keyboard.press('/');
  await w.waitForFunction(()=>document.activeElement?.getAttribute('aria-label')==='搜索组内游戏');
  await query.fill('戴夫');
  await query.press('ArrowDown');
  assert.equal(await selected(),1868140);
  await query.press('Enter');
  await detail.waitFor();
  await w.keyboard.press('Escape');
  await detail.waitFor({state:'hidden'});
  assert.equal(await query.inputValue(),'戴夫');
  assert.equal(await selected(),1868140);
  await query.fill('这里没有匹配游戏');
  await query.press('Enter');
  assert.equal(await currentTrack.count(),0);
  assert.equal(await detail.count(),0);
  await shot('shelf-no-matches');
  await query.fill('戴夫');
  await w.getByTitle('从「试试这些」抽卡').click();
  if (immersive) {
    await immersiveExit().waitFor();
    const key = (await load()).history[0].key;
    await immersiveExit().click();
    await btn('快速').click();
    assert.equal((await load()).history[0].key, key);
  }
  await btn('返回分组').waitFor();
  // Search in the playlist has no effect on the full-group draw scope.
  await waitForBatch(2);
  assert.equal((await load()).history[0].count,2);
  await btn('返回分组').click();
  await ready();
  await presented('members',1868140);
  assert.equal(await selected(),1868140);
  assert.equal(await query.inputValue(),'戴夫');
  await w.keyboard.press('Escape');
  assert.equal(await info.textContent(),'潜水员戴夫');
  await w.keyboard.press('/');
  await w.getByLabel('搜索分组',{exact:true}).fill('一起玩');
  await w.locator('.group-tile').click();
  await w.getByTitle('从「一起玩」抽卡').waitFor();
  await playlist.waitFor();
  assert.equal(await selected(),413150);
  await w.keyboard.press('Escape');
  await w.keyboard.press('ArrowRight');
  assert.ok(await w.getByTitle('从「待整理」抽卡').isDisabled());
  await w.keyboard.press('ArrowLeft');
  await ready();
  await w.getByTitle('从「一起玩」抽卡').click();
  await btn('返回分组').waitFor();
  await waitForBatch(1);
  assert.equal((await load()).history[0].count,1);
  await btn('返回分组').click();
  await ready();
  assert.equal(await info.textContent(),'星露谷物语');
  await btn('列表视图').click();
  await shot('shelf-grid');
  await w.locator('.group-tile').filter({hasText:'试试这些'}).click();
  await w.getByTestId('game-row-1868140').waitFor();
  await nav('library'); await nav('groups');
  await w.getByTestId('game-row-1868140').waitFor();
  await w.evaluate(()=>document.documentElement.dataset.perf='low');
  await w.waitForFunction(()=>document.querySelector('.groups-switch button')?.disabled);
  assert.equal(await w.locator('.shelf-frame').count(),0);
  await w.evaluate(()=>document.documentElement.dataset.perf='normal');
  await btn('3D 收藏架').click();
  await ready();
  await playlist.waitFor();
  await btn('返回收藏架').click();
  await info.waitFor();
  // Confirm the live WebGL frame receives each style and lighting change.
  // A screenshot alone can show the previous frame on a busy compositor.
  const frame = await (await w.locator('.shelf-frame').elementHandle()).contentFrame();
  await frame.evaluate(() => {
    const skin = window.testShelfSkin = {};
    window.addEventListener('message', ({ source, data }) => {
      if (source !== parent) return;
      if (data?.type === 'rhine-set-theme') skin.lighting = data.theme;
      if (data?.type === 'rhine-set-style') skin.style = data.style;
    });
  });
  const themes = ['prism','rhine','balatro','endfield','apple','forest'];
  if (await w.evaluate(() => document.documentElement.dataset.theme) === themes[0]) themes.reverse();
  for (const theme of themes) {
    await w.evaluate(t=>{document.documentElement.dataset.theme=t;document.body.dataset.theme=t;},theme);
    const lighting = ['rhine','endfield'].includes(theme) ? 'day' : 'night';
    const style = theme === 'rhine' ? 'default' : theme;
    await frame.waitForFunction(({ lighting, style }) =>
      window.testShelfSkin?.lighting === lighting && window.testShelfSkin.style === style, { lighting, style });
    await w.waitForTimeout(400);
    await shot('shelf-'+theme);
  }
  await btn('浏览组内游戏').click();
  await presented('members',await selected());
  const sizes = [[1080,680],[1280,720],[1280,760],[1920,1080]];
  for (const [i,theme] of themes.entries()) {
    await w.evaluate(t=>{document.documentElement.dataset.theme=t;document.body.dataset.theme=t;},theme);
    await frame.waitForFunction(style => window.testShelfSkin.style === style,theme === 'rhine' ? 'default' : theme);
    const sample = sizes[i%sizes.length];
    for (const size of env.PICKER_SHELF_ONLY ? sizes : [sample]) {
      await app.evaluate(({BrowserWindow},size) => BrowserWindow.getAllWindows()[0].setContentSize(...size),size);
      // Electron rounds the client area by 1–2 CSS pixels at Windows display scale.
      await w.waitForFunction(([width,height])=>Math.abs(innerWidth-width)<=2 && Math.abs(innerHeight-height)<=2, size);
      if (size === sample) {
        await w.waitForTimeout(430);
        await shot('shelf-playlist-'+theme);
      }
      const layout = await playlist.evaluate(node=>{
        const rect = node.getBoundingClientRect();
        const host = node.closest('.groups-page').getBoundingClientRect();
        // The two rotated backing sheets intentionally extend past the page.
        // They must fit the host, and the actual sheet and list must not overflow.
        const overflow = Math.max(...['.playlist-sheet','.playlist-viewport'].map(selector => {
          const content = node.querySelector(selector);
          return content.scrollWidth-content.clientWidth;
        }));
        return {left:(rect.left-host.left)/host.width, right:host.right-rect.left-node.scrollWidth,
          bottom:host.bottom-rect.bottom, overflow};
      });
      assert.ok(layout.left > .4 && layout.right >= -1 && layout.bottom > 0 && layout.overflow <= 2,
        theme+' '+size.join('x')+' '+JSON.stringify(layout));
    }
  }
  await w.keyboard.press('Escape');
  await info.waitFor();
  await app.evaluate(({BrowserWindow}) => BrowserWindow.getAllWindows()[0].setContentSize(1280,760));
  await w.locator('.shelf-groups button').filter({hasText:'所有收藏'}).click();
  await playlist.waitFor();
  await w.keyboard.press('End');
  const last = await selected();
  await presented('members',last);
  await w.keyboard.press('Home');
  const first = await selected();
  assert.notEqual(first,last);
  await presented('members',first);
  if (env.PICKER_SHELF_ONLY) {
    const tracks = playlist.locator('[data-testid^="shelf-track-"]');
    assert.ok(await tracks.count() < 60, '1,200 games must not render as 1,200 rows');
    await currentTrack.hover();
    await w.mouse.wheel(0,260);
    await w.waitForFunction(first => {
      const row = document.querySelector('[data-testid^="shelf-track-"]:is([aria-selected="true"],[data-current="true"])');
      return row && row.dataset.testid !== 'shelf-track-'+first;
    }, first);
    for (let i=0; i<12; i++) await w.mouse.wheel(0, 210 + 10*i);
    await w.waitForTimeout(340);
    const afterWheel = await selected();
    await presented('members',afterWheel);
    const offset = () => playlist.locator('.playlist-viewport').evaluate(el => el.scrollTop);
    const beforeDetail = await offset();
    assert.ok(beforeDetail > 300);
    await w.keyboard.press('Enter');
    await detail.waitFor();
    await w.keyboard.press('Escape');
    await detail.waitFor({state:'hidden'});
    assert.equal(await selected(),afterWheel);
    assert.equal(await offset(),beforeDetail,'closing details must not jump the list');
    await shot('shelf-long');
    await w.getByTitle('从「所有收藏」抽卡').click();
    await btn('返回分组').click();
    await ready();
    await presented('members',afterWheel);
    assert.equal(await selected(),afterWheel);
    assert.equal(await offset(),beforeDetail,'group draw should preserve the viewport');
    await query.fill('2800999');
    await presented('members',2800999);
    assert.equal(await selected(),2800999);
    await query.fill('');
    assert.equal(await selected(),2800999);
    await w.keyboard.press('Escape');
    await info.waitFor();
    await w.keyboard.press('Enter');
    await playlist.waitFor();
    assert.equal(await selected(),2800999);
  }
  await query.fill('星露谷');
  await presented('members',413150);
  await w.frameLocator('.shelf-frame').locator('canvas').evaluate(c=>c.dispatchEvent(new Event('webglcontextlost')));
  await w.locator('.groups-notice').waitFor();
  await w.getByTestId('game-row-413150').waitFor();
  assert.equal(await query.inputValue(),'星露谷');
  await shot('shelf-fallback');
  assert.equal(await w.locator('.shelf-frame').count(),0);
}

async function checkUpdates() {
  const version = w.getByRole('button', { name: /^检查更新，当前版本/ });
  await app.evaluate(() => {
    const original = globalThis.fetch;
    globalThis.fetch = async url => {
      if (!String(url).includes('api.github.com/')) return original(url);
      globalThis.fetch = original;
      return new Response(null, { status: 503 });
    };
  });
  await version.click();
  const failed = w.getByRole('dialog', { name: '检查更新失败' });
  if (env.PICKER_AUDIT === '1' || env.PICKER_AUDIT?.split(',').includes('visual')) {
    await failed.waitFor();
    for (const key of ['', 'Tab', 'Tab', 'Tab', 'Shift+Tab', 'Shift+Tab', 'Shift+Tab']) {
      if (key) await w.keyboard.press(key);
      assert.ok(await failed.evaluate(el => el.matches(':modal') && el.contains(document.activeElement)),
        'Focus escaped the update dialog on ' + (key || 'open'));
    }
    await w.keyboard.press('Escape');
    await failed.waitFor({state:'detached'});
    assert.ok(await version.evaluate(el => el === document.activeElement));
    console.log('PASS V3 initial focus, Tab, Shift+Tab, Escape and trigger restoration');
  } else await failed.getByRole('button', { name: '关闭' }).click();
  await app.evaluate(() => {
    const original = globalThis.fetch;
    globalThis.fetch = async url => {
      if (!String(url).includes('api.github.com/')) return original(url);
      globalThis.fetch = original;
      return Response.json({ tag_name: 'v99.0.0', html_url: 'https://example.org/' });
    };
  });
  await version.click();
  const found = w.getByRole('dialog', { name: '发现新版本 v99.0.0' });
  await found.waitFor();
  await shot('update');
  await found.getByRole('link', { name: '前往 GitHub 发布页' }).click();
  assert.deepEqual(await app.evaluate(() => globalThis.testUrls.splice(0)),
    ['https://github.com/mM513084743/steam-picker/releases/latest']);
}

// Monitor Web Audio output before the destination without using a microphone or changing gain.
async function checkSound() {
  await w.context().addInitScript(() => {
    window.sfxPeak = 0;
    window.sfxFiles = new Set();
    window.sfxCues = new Set();
    window.__smktSfxHook = cue => window.sfxCues.add(cue);
    const fetchFile = window.fetch.bind(window);
    window.fetch = (resource, ...args) => {
      const url = new URL(resource.url ?? resource, location.href);
      if (/\/(sfx-cc0|theme-sfx)\//.test(url.pathname)) window.sfxFiles.add(url.href);
      return fetchFile(resource, ...args);
    };
    const connect = AudioNode.prototype.connect;
    AudioNode.prototype.connect = function(dest, ...args) {
      if (dest instanceof AudioDestinationNode) {
        const analyser = this.context.createAnalyser();
        const data = new Float32Array(analyser.fftSize);
        connect.call(this, analyser);
        setInterval(() => {
          analyser.getFloatTimeDomainData(data);
          for (const v of data) window.sfxPeak = Math.max(window.sfxPeak, Math.abs(v));
        }, 15);
      }
      return connect.call(this, dest, ...args);
    };
  });
  await w.reload();
  await w.getByTestId('picker-page').waitFor();
  const prefs = (await load()).prefs;
  async function configure(sound, lowPerf = false) {
    await w.evaluate(async value => {
      const a = window.steamPicker;
      localStorage.setItem('smkt-pack-muted', value.sound ? '1' : '0');
      await a.batchCommand((await a.getBootstrap()).activeProfile.id, { op:'prefs', value });
    }, { ...prefs, sound, lowPerf, motion:600, pack:'balatro' });
    await w.reload();
    await w.getByTestId('picker-page').waitFor();
  }
  async function pack() {
    await drawCards(3, '沉浸');
    await immersiveFrame().locator('#grabZone[aria-label^="卡包内有"]').waitFor({state:'attached',timeout:14000});
    const frame = w.frames().find(f => f.url().includes('prism-holo-pack'));
    await frame.waitForFunction(() => window.__vessel3d?.isReady(), null, {timeout:14000});
    return frame;
  }

  await configure(true, true);
  await drawCards(3);
  await w.waitForFunction(() => window.sfxPeak > 0.001);
  assert.equal(await w.locator('.pk-pack').count(), 0);
  await configure(false);
  const muted = await pack();
  await muted.locator('#vesselCanvas').press('Enter');
  await muted.locator('.card[data-card-id]').first().waitFor({timeout:12000});
  for (const frame of [w, muted]) assert.equal(await frame.evaluate(() => window.sfxPeak), 0);

  await configure(true);
  const live = await pack();
  await live.waitForFunction(() => window.sfxPeak > 0.001);
  const switcher = w.getByRole('group', { name: '切换沉浸开包风格' });
  for (const [label, theme] of [['暮色','forest'],['极光','prism'],['终末','endfield'],['莱茵','rhine'],['流体','apple'],['像素','balatro']]) {
    await switcher.getByRole('button', { name: label, exact: true }).click();
    await live.waitForFunction(key => document.documentElement.dataset.packTheme === key, theme);
  }
  await live.waitForFunction(() => window.__vessel3d?.isReady(), null, { timeout:14000 });
  // Decode the recordings actually requested by the built app, including the
  // three original host-side switcher clicks, rather than unused bundled files.
  const counts = await w.evaluate(async () => {
    const ctx = new OfflineAudioContext(1, 44100, 44100);
    let original = 0, recent = 0;
    for (const url of window.sfxFiles) {
      const audio = await ctx.decodeAudioData(await (await fetch(url)).arrayBuffer());
      if (!audio.getChannelData(0).some(v => Math.abs(v) > 0.001)) throw new Error(url);
      if (url.includes('/sfx-cc0/')) original++;
      else recent++;
    }
    return { original, recent };
  });
  assert.deepEqual(counts, { original:19, recent:12 });
  console.log('PASS active recordings', counts);
  await w.waitForTimeout(1750);
  await live.evaluate(() => { window.sfxPeak = 0; });
  await live.locator('#vesselCanvas').press('Enter');
  await live.waitForFunction(() => window.sfxPeak > 0.001, null, { timeout: 500 });
  await live.locator('.card[data-card-id]').first().waitFor({timeout:12000});
  await live.locator('#againBtn').waitFor({timeout:12000});
  await live.locator('#flipAllBtn').evaluate(button => button.click());
  await live.waitForFunction(() => ['click','burst','cardFlip'].every(cue => window.sfxCues.has(cue)));
  assert.deepEqual(await live.evaluate(() => [...window.sfxFiles]), [], 'immersive effects should be synthesized');
  console.log('PASS sound, mute, six theme switches and synthesized pack effects');
}

async function checkBrowserLibrary() {
  await w.getByTestId('nav-sync').click();
  await w.getByTestId('source-method-browser').click();
  const panel = w.getByTestId('browser-library');
  await panel.getByLabel('导入目标 SteamID64').fill('https://steamcommunity.com/profiles/76561197960265730/');
  const file = panel.getByTestId('browser-library-file');
  const supply = ids => file.setInputFiles({ name:'userdata.json', mimeType:'application/json',
    buffer: Buffer.from(JSON.stringify({rgOwnedApps:ids, rgWishlist:[999999]})) });
  await supply([]);
  await panel.getByRole('alert').waitFor();
  await supply([480, 413150, 413150, 991122]);
  await btn('预览个人游戏库').click();
  const submit = btn('确认合并游戏库');
  await submit.waitFor();
  assert.equal(await submit.isEnabled(), false);
  assert.equal(await panel.getByRole('checkbox', {name:/联网补全/}).isChecked(), false);
  const library = () => w.evaluate(async () => (await window.steamPicker.getLibrary()).games.map(g => g.appid));
  assert.equal((await library()).length, 18);
  await panel.getByRole('checkbox', { name:/已核对/ }).check();
  await submit.scrollIntoViewIfNeeded();
  await shot('browser-preview');
  await submit.click();
  await panel.getByRole('button', {name:'预览个人游戏库'}).waitFor();
  const after = await library();
  assert.equal(after.length,19);
  assert.ok(after.includes(991122) && !after.includes(999999));
  console.log('PASS browser import');
}

// Windows Electron, synthetic profile. Log frame intervals without hardware-dependent pass thresholds.
async function checkImmersivePerformance() {
  await app.evaluate(({BrowserWindow}) => {
    const win = BrowserWindow.getAllWindows()[0];
    win.webContents.setBackgroundThrottling(false);
    win.setContentSize(1440,900);
  });
  const prefs = (await load()).prefs;
  // Use real-sized synthetic JPEGs so decoding and first paint are exercised offline.
  const jpeg = await app.evaluate(({nativeImage}) => {
    const pixels = Buffer.alloc(600*900*4);
    for (let i=0; i<pixels.length; i+=4) {
      const x = (i>>2)%600, y = Math.floor(i/2400);
      pixels[i] = (x+y*3)%256;
      pixels[i+1] = (y^x)%256;
      pixels[i+2] = x>>2;
      pixels[i+3] = 255;
    }
    return nativeImage.createFromBitmap(pixels,{width:600,height:900}).toJPEG(89).toString('base64');
  });
  for (const {appid} of JSON.parse(snapshot('76561197960265729')).apps) {
    fs.writeFileSync(path.join(covers,'library_600x900-'+appid+'.jpg'),Buffer.from(jpeg,'base64'));
  }
  const themes = ['forest','forest','prism','endfield','rhine','apple','balatro'];
  for (const [pack,lowPerf] of [...themes.map(key => [key,false]), ['balatro',true], ['forest',true]]) {
    await w.evaluate(async value => {
      const a = window.steamPicker;
      await a.batchCommand((await a.getBootstrap()).activeProfile.id,{op:'prefs',value});
    }, {...prefs,pack,size:5,sound:false,lowPerf});
    await w.reload();
    await w.getByTestId('picker-page').waitFor();
    const start = Date.now();
    await drawCards(5, '沉浸');
    await immersiveFrame().locator('#grabZone[aria-label^="卡包内有 5"]').waitFor({state:'attached',timeout:12000});
    const frame = w.frames().find(f => f.url().includes('/prism-holo-pack/'));
    const box = ['rhine','apple','balatro'].includes(pack);
    if (box) await frame.waitForFunction(() => window.__vessel3d?.isReady(), null, {timeout:12000});
    const readyMs = Date.now() - start;
    assert.equal(await frame.evaluate(() => !!window.__vessel3d), box);
    assert.equal(new URL(frame.url()).searchParams.get('perf'), lowPerf ? 'low' : 'normal');
    await frame.evaluate(() => {
      window.fxFrames = [];
      function sample(t) { window.fxFrames.push(t); requestAnimationFrame(sample); }
      requestAnimationFrame(sample);
    });
    const sample = () => frame.evaluate(() => {
      const frames = window.fxFrames.splice(0);
      const gaps = frames.slice(1).map((t,i) => t-frames[i]).sort((a,b) => a-b);
      return [gaps.length, Math.round(gaps[Math.floor(gaps.length*0.95)]), Math.round(gaps.at(-1))];
    });
    await w.waitForTimeout(1200);
    const enter = await sample();
    const rect = await frame.locator(box ? '#vesselCanvas' : '#grabZone').boundingBox();
    const x = rect.x + rect.width * (box ? 0.4 : 0.22);
    const y = rect.y + rect.height * (box ? 0.64 : 0.18);
    await w.mouse.move(x,y);
    await w.mouse.down();
    const begin = Date.now();
    for (let u = 0; u < 1;) {
      u = Math.min(1,(Date.now()-begin)/850);
      await w.mouse.move(x+(box ? 75 : rect.width*0.75)*u, y-(box ? rect.height*0.29 : 15)*u);
      await w.waitForTimeout(6);
    }
    await w.mouse.up();
    const drag = await sample();
    await frame.locator('#againBtn').waitFor({timeout:12000});
    const fly = await sample();
    await frame.locator('#flipAllBtn').evaluate(el => el.click());
    await frame.waitForFunction(() => document.querySelectorAll('.card.revealed').length === 5);
    await w.waitForTimeout(800);
    const flip = await sample();
    assert.equal(await frame.locator('.card img.card-full-art').evaluateAll(images =>
      images.length === 5 && images.every(img => img.naturalWidth === 600)), true);
    if (pack === 'prism') {
      const history = (await load()).history.length;
      const switcher = w.locator('.pk-immersive-switcher');
      await switcher.getByText('流体').click();
      await frame.waitForFunction(() => window.__vessel3d?.isReady(), null, {timeout:12000});
      await switcher.getByText('暮色').click();
      await frame.locator('html[data-vessel3d="0"][data-pack-theme="forest"]').waitFor();
      await w.waitForTimeout(1050);
      await frame.locator('#grabZone').press('Enter');
      await frame.locator('#againBtn').waitFor({timeout:12000});
      assert.equal((await load()).history.length, history);
    }
    console.log('FX count/p95ms/maxMs',JSON.stringify({pack,lowPerf,readyMs,enter,drag,fly,flip}));
    await immersiveExit().click();
  }
}

// Isolated Electron run. Simulate slow animation ticks only while flipping.
async function stressImmersive() {
  await app.evaluate(({BrowserWindow}) => {
    const win = BrowserWindow.getAllWindows()[0];
    win.webContents.setBackgroundThrottling(false);
    win.setContentSize(1080,680);
  });
  const prefs = (await load()).prefs;
  await w.evaluate(async value => {
    const api = window.steamPicker;
    await api.batchCommand((await api.getBootstrap()).activeProfile.id,{op:'prefs',value});
  }, {...prefs,pack:'forest',size:5,sound:false,lowPerf:false});
  await w.reload();
  await w.getByTestId('picker-page').waitFor();
  const memory = async label => {
    const metrics = await app.evaluate(({app}) => app.getAppMetrics()
      .filter(m => ['GPU','Tab'].includes(m.type))
      .map(m => ({pid:m.pid, type:m.type, rss:Math.round(m.memory.workingSetSize/1024)})));
    const gpu = metrics.find(m => m.type === 'GPU');
    if (gpu && process.platform === 'win32') {
      // Dedicated GPU bytes are distinct from the GPU process working set.
      const {execFileSync} = await import('node:child_process');
      const command = "Get-CimInstance Win32_PerfFormattedData_GPUPerformanceCounters_GPUProcessMemory " +
        "-Filter \"Name LIKE 'pid_" + gpu.pid + "_%'\" | Where-Object { $_.Name.StartsWith('pid_" +
        gpu.pid + "_') } | Measure-Object DedicatedUsage -Sum | ForEach-Object { if ($_.Count) { $_.Sum } }";
      try {
        const bytes = execFileSync('powershell.exe',['-NoProfile','-Command',command],
          {encoding:'utf8',windowsHide:true,timeout:15000}).trim();
        if (bytes) gpu.dedicated = Math.round(Number(bytes)/1048576);
      } catch { console.warn('GPU memory counter unavailable'); }
    }
    console.log(label, JSON.stringify(metrics));
    return gpu;
  };
  const open = async (count = 5) => {
    await drawCards(5, '沉浸');
    await immersiveFrame().locator(`#grabZone[aria-label^="卡包内有 ${count}"]`).waitFor({state:'attached',timeout:12000});
    return w.frames().find(f => f.url().includes('/prism-holo-pack/'));
  };
  const switchTo = (...themes) => w.evaluate(keys => {
    const stage = document.querySelector('.pk-immersive-frame').contentWindow;
    for (const theme of keys) stage.postMessage({type:'prism-set-theme',theme},'*');
  },themes);
  const ready = f => f.waitForFunction(() => window.__vessel3d?.isReady() &&
    !document.querySelector('#gestureHint').classList.contains('hidden'),null,{timeout:15000});
  const before = (await load()).history.length;
  const cdp = await w.context().newCDPSession(w);
  const settled = async label => {
    await cdp.send('HeapProfiler.collectGarbage');
    await w.waitForTimeout(700);
    console.log(label, await cdp.send('Memory.getDOMCounters'));
    await memory(label+' MiB');
  };
  if (process.env.PICKER_FX_MEMORY === '3d') {
    let baseline;
    for (let i = 1; i <= 20; i++) {
      const f = await open();
      await switchTo(i % 2 ? 'apple' : 'rhine');
      await ready(f);
      await f.evaluate(() => {
        const controller = window.__vessel3d;
        const gl = document.querySelector('#vesselCanvas').getContext('webgl2');
        if (!gl || gl.isContextLost()) throw new Error('missing live WebGL2 context');
        const dispose = controller.dispose.bind(controller);
        controller.dispose = () => {
          dispose();
          parent.postMessage({ type: 'test-disposed', lost: gl.isContextLost() }, '*');
        };
      });
      await w.evaluate(() => {
        window.disposed = false;
        window.addEventListener('message', function done(e) {
          if (e.data?.type !== 'test-disposed') return;
          window.disposed = e.data.lost;
          window.removeEventListener('message', done);
        });
      });
      await immersiveExit().click();
      await w.waitForFunction(() => window.disposed && !document.querySelector('.pk-immersive-frame'));
      assert.ok(f.isDetached());
      if (i % 4) continue;
      // Allow driver cleanup before each dedicated-memory sample.
      await w.waitForTimeout(3000);
      await cdp.send('HeapProfiler.collectGarbage');
      const dom = await cdp.send('Memory.getDOMCounters');
      const gpu = await memory('3D closed ' + i);
      assert.ok(gpu);
      console.log(dom);
      baseline ??= { gpu, dom };
      assert.equal(gpu.pid, baseline.gpu.pid);
      assert.ok(dom.nodes <= baseline.dom.nodes + 350);
      assert.ok(gpu.rss < baseline.gpu.rss + 192);
      if (baseline.gpu.dedicated != null) assert.ok(gpu.dedicated < baseline.gpu.dedicated + 192);
    }
    await cdp.detach();
    return;
  }
  if (process.env.PICKER_FX_MEMORY) {
    // Dedicated fixture, no theme switch or flips. Compare warm samples in one renderer.
    const diagnose = process.env.PICKER_FX_MEMORY === 'diagnose';
    let warm, firstOverBudget;
    const measureRenderer = async (label) => {
      const dom = await cdp.send('Memory.getDOMCounters');
      const tab = await app.evaluate(({ app, BrowserWindow }) => {
        const pid = BrowserWindow.getAllWindows()[0].webContents.getOSProcessId();
        return app.getAppMetrics().find(m => m.pid === pid && m.type === 'Tab');
      });
      const rss = tab?.memory.workingSetSize;
      assert.ok(rss);
      const heap = await cdp.send('Runtime.getHeapUsage');
      const sample = { heapMiB: +(heap.usedSize / 1048576).toFixed(1) };
      if (process.platform === 'linux') {
        // Shared renderer caches are reclaimable and do not show up in JS heap snapshots.
        try {
          const rollup = fs.readFileSync('/proc/' + tab.pid + '/smaps_rollup','utf8');
          for (const [,key,kib] of rollup.matchAll(/^(Pss_Anon|Pss_Shmem):\s+(\d+) kB$/gm))
            sample[key + '_MiB'] = Math.round(Number(kib) / 1024);
        } catch { /* /proc can be restricted in containers. */ }
      }
      console.log('reopens', label, Math.round(rss / 1024), 'MiB', dom, sample);
      warm ??= { pid: tab.pid, rss, ...dom };
      assert.equal(tab.pid, warm.pid, 'renderer restarted during memory check');
      return { dom, rss };
    };
    for (let i = 1; i <= 84; i++) {
      const f = await open();
      await immersiveExit().click();
      await w.waitForFunction(() => !document.querySelector('.pk-immersive-frame'));
      assert.ok(f.isDetached());
      if (i % 12) continue;
      await w.waitForTimeout(550);
      await cdp.send('HeapProfiler.collectGarbage');
      const { dom, rss } = await measureRenderer(i);
      assert.ok(dom.nodes <= warm.nodes + 350, 'retained DOM nodes');
      assert.ok(dom.documents <= warm.documents + 12, 'unbounded pack SVG documents');
      assert.ok(dom.jsEventListeners <= warm.jsEventListeners + 10, 'retained frame listeners');
      if (rss - warm.rss >= 192 * 1024) {
        firstOverBudget ??= i;
        if (!diagnose) assert.fail('renderer grew by 192 MiB since warmup');
      }
    }
    if (diagnose) {
      // Simulate pressure in this isolated test process only. Reclaiming
      // memory later never turns a previous budget violation into a pass.
      await w.waitForTimeout(5000);
      await measureRenderer('idle');
      await cdp.send('Memory.simulatePressureNotification', { level: 'critical' });
      await w.waitForTimeout(2000);
      await measureRenderer('critical');
      assert.equal(firstOverBudget, undefined, 'renderer grew by 192 MiB since warmup');
    }
    await cdp.detach();
    return;
  }
  await settled('start');
  for (const failure of ['webgl','model']) {
    const f = await open();
    await f.evaluate(kind => {
      window.failedTest = false;
      if (kind === 'webgl') {
        const get = HTMLCanvasElement.prototype.getContext;
        HTMLCanvasElement.prototype.getContext = function(type,...args) {
          if (type.startsWith('webgl')) { window.failedTest = true; return null; }
          return get.call(this,type,...args);
        };
      } else {
        const fetch = window.fetch;
        window.fetch = (input,...args) => {
          if (String(input.url || input).includes('.glb')) {
            window.failedTest = true;
            return Promise.resolve(new Response('',{status:404}));
          }
          return fetch(input,...args);
        };
      }
    },failure);
    await switchTo('apple');
    await f.waitForFunction(() => window.failedTest && document.documentElement.dataset.vessel3d === '0',null,{timeout:10000});
    await openImmersiveCards((await load()).history[0]);
    await immersiveExit().click();
    console.log('PASS fallback',failure);
  }
  const stage = await open();
  await switchTo(...Array.from({length:12},()=>['apple','forest','rhine','prism']).flat(),'balatro');
  await ready(stage);
  assert.equal(await stage.evaluate(() => document.documentElement.dataset.packTheme),'balatro');
  const dims = () => stage.evaluate(() => {
    const c = document.querySelector('#confettiCanvas');
    return [document.documentElement.dataset.fxQuality,c.width,innerWidth,devicePixelRatio];
  });
  for (let i=0;i<12;i++) {
    await ready(stage);
    const [quality,width,viewport,dpr] = await dims();
    assert.equal(quality,'normal');
    assert.equal(width,Math.floor(viewport*Math.min(1.5,dpr)));
    await stage.locator('#vesselCanvas').press('Enter');
    await stage.locator('#againBtn').waitFor({timeout:10000});
    if (!i) {
      await stage.evaluate(() => {
        const raf = window.requestAnimationFrame.bind(window);
        window.requestAnimationFrame = cb => setTimeout(() => cb(performance.now()),36);
        window.restoreFrames = () => { window.requestAnimationFrame = raf; };
        document.querySelector('#flipAllBtn').click();
      });
      await stage.waitForFunction(() => document.documentElement.dataset.fxQuality === 'low');
      assert.equal((await dims())[1], Math.floor(viewport*Math.min(0.75,dpr)));
      await stage.evaluate(() => window.restoreFrames());
    } else await stage.locator('#flipAllBtn').evaluate(el => el.click());
    await stage.waitForFunction(() => document.querySelectorAll('.card.revealed').length === 5);
    if (i % 4 === 3) await memory('pack '+(i+1));
    if (i < 11) {
      await stage.locator('#againBtn').click();
      await stage.locator('.card[data-card-id]').first().waitFor({state:'detached'});
    }
  }
  await immersiveExit().click();
  for (let i=0;i<12;i++) {
    const f=await open(i === 11 ? 3 : 5); // 128 games, 25 full packs and a partial final pack.
    await switchTo('apple');
    await ready(f);
    await immersiveExit().click();
    await w.waitForFunction(() => !document.querySelector('.pk-immersive-frame'));
    assert.ok(f.isDetached());
    if (i % 4 === 3) await settled('closed '+(i+1));
  }
  assert.equal((await load()).history.length,before+26);
  await w.waitForTimeout(3000);
  await settled('idle');
  await cdp.detach();
  console.log('PASS rapid switches, flip downgrade, recovery, 12 packs, 12 reopens, history');
}
