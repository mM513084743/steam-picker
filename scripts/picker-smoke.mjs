/** Offline functional checks for development or a packaged executable. */
import { _electron } from 'playwright-core';
import { graphicsArgs, checkGraphics, checkPouchEdges, captureHiddenWindow, captureFailure } from './picker-graphics.mjs';
import { accountFixture, checkAccounts, checkPickerAudit, validateAudit } from './picker-regressions.mjs';
import assert from 'node:assert/strict';
import path from 'node:path';
import fs from 'node:fs';
import os from 'node:os';
import { fileURLToPath } from 'node:url';
import { desktopTarget, verifyDesktopTarget } from './picker-target.mjs';
const root = path.resolve(fileURLToPath(new URL('../', import.meta.url)));
const ids = [383870, 413150, 1868140];
const names = ['看火人', '星露谷物语', '潜水员戴夫'];
const critical = process.argv[2] === '--critical';
if (critical) {
  assert.equal(process.argv.length, 3, '--critical uses a development-only test entry');
  process.env.PICKER_AUDIT = 'modes,journal,pool,draft,history';
}
validateAudit(process.env);
const target = critical ? desktopTarget() : desktopTarget(...process.argv.slice(2));
const { executablePath, packaged } = target;
// A Windows TEMP alias must not become the simulated picker selection or backup root.
const tempRoot = fs.realpathSync.native(os.tmpdir());
// Output belongs to the caller. Only the fresh profile created below is disposable.
const output = process.env.PICKER_OUTPUT
  ? path.resolve(process.env.PICKER_OUTPUT)
  : fs.mkdtempSync(path.join(tempRoot, 'steam-picker-shots-'));
fs.mkdirSync(output, { recursive: true });
const dir = fs.mkdtempSync(path.join(tempRoot, 'steam-picker-040-'));
const covers = path.join(dir, 'covers');
const env = { ...process.env, STEAM_PICKER_TEST_ART: '1', STEAM_PICKER_USER_DATA: dir };
const wallAudit = env.PICKER_AUDIT === 'wall';
delete env.ELECTRON_RUN_AS_NODE;
let entry = root;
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
const drawCards = async count => {
  await btn('快速').click();
  await w.locator(`.pool-tiers button[data-count="${count}"]`).click();
};
async function shot(name) {
  const file = path.join(output, name + '.png');
  if (env.PICKER_HEADLESS !== '1' && env.PICKER_SWIFTSHADER !== '1')
    return w.screenshot({ scale: 'css', path: file });
  // DevTools can stall when a window is hidden or WebGL is software-rendered.
  await w.evaluate(async () => { await document.fonts.ready; });
  const { png, repainted } = await app.evaluate(captureHiddenWindow);
  if (repainted) console.log('Captured fresh offscreen paint after UnknownVizError:', name);
  fs.writeFileSync(file, Buffer.from(png,'base64'));
}
const immersiveFrame = () => w.frameLocator('.pk-immersive-frame');
const immersiveExit = () => w.getByRole('button', { name: /退出沉浸/ });
async function openImmersiveCards(batch) {
  const frame = immersiveFrame();
  const count = batch.items.length;
  const pack = frame.locator(`#grabZone[aria-label^="卡包内有 ${count} 款游戏"]`);
  await pack.waitFor({ state:'attached', timeout: 12000 });
  const embedded = w.frames().find(child => child.url().includes('/prism-holo-pack/index.html'));
  // The initial 3D flag records intent. Failed models or contexts can still
  // replace the box with a tearable wrapper for the same batch.
  await embedded.waitForFunction(() => document.documentElement.dataset.vessel3d === '0' ||
    (document.documentElement.dataset.vessel3d === '1' && window.__vessel3d?.isReady()), null, { timeout: 12000 });
  assert.equal(await frame.locator('#footRight').textContent(), count + (count === 1 ? ' PICK CARD' : ' PICK CARDS'));
  assert.equal(await frame.locator('#backBlurb').evaluate(el => el.firstChild?.textContent),
    count + (count === 1 ? ' Curated Steam Game' : ' Curated Steam Games'));
  assert.equal(await frame.locator('#vesselCanvas').getAttribute('aria-label'),
    `3D 卡包内有 ${count} 款游戏，按回车或空格开盒`);
  if (await frame.locator('html[data-vessel3d="1"]').count()) {
    assert.notEqual(env.PICKER_NO_GPU, '1', 'no-GPU pack must fall back to tearing');
    await frame.locator('#vesselCanvas').press('Enter');
  } else {
    await checkPouchEdges(frame);
    // The moving pack accepts keyboard input once its entrance finishes.
    await w.waitForTimeout(1050);
    if (env.PICKER_NO_GPU === '1') {
      const theme = await frame.locator('html').getAttribute('data-pack-theme');
      if (['balatro', 'rhine', 'apple'].includes(theme)) {
        assert.equal(await frame.locator('#pack > .pouch-face').first().evaluate(el => getComputedStyle(el).backdropFilter), 'none');
        await shot('fallback-' + theme + '-print');
      }
    }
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
    ...(packaged && process.platform === 'linux' ? {chromiumSandbox:true} : {}),
    // Apply the same graphics settings to the candidate and the development app.
    args: [
      // With fractional Windows scaling the hidden frame can skip even heights (719 → 721).
      // Only pin the scale for offscreen suites that check exact CSS breakpoints.
      ...(process.platform === 'win32' && env.PICKER_HEADLESS === '1' &&
        (env.PICKER_DECK || wallAudit || (env.PICKER_OVERVIEW_ONLY && env.PICKER_TOOLS_LAYOUT) ||
          (env.PICKER_AUDIT === 'journal' && env.PICKER_LAYOUT === '1') ||
          env.PICKER_AUDIT?.split(',').some(key => key === '1' || key === 'visual'))
        ? ['--force-device-scale-factor=1'] : []),
      // Chromium chooses its shared-memory budget before the app's main JS runs.
      ...graphicsArgs(env),
      ...(env.PICKER_HEADLESS === '1' ? ['--disable-backgrounding-occluded-windows', '--disable-renderer-backgrounding'] : []),
      ...(packaged ? [] : [entry]),
    ],
    env,
    cwd: root,
    timeout: 25000,
  });
  w = await app.firstWindow();
  await verifyDesktopTarget(app, target, dir);
  w.setDefaultTimeout(desktopTimeout);
  w.on('pageerror', (err) => errors.push(err.message));
  await checkGraphics(env, app, w);
  if (process.env.PICKER_FX_STRESS) w.on('console', msg => {
    if (/vessel3d|WebGLRenderer|3D 卡盒不可用/.test(msg.text())) console.warn(msg.text().slice(0,240));
  });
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
        return Response.json({response:{store_items:ids.map(({appid})=>({appid,type:0,success:1,visible:true,reviews:{summary_filtered:{review_count:500,percent_positive:92,review_score_label:'特别好评'}},categories:{feature_categoryids:appid===383870?[22,23,30,36]:appid===413150?[22,30,38,44]:[22,30]}}))}});
      }
      return new Response(null,{status:404});
    };
  });
}
try {
  fs.mkdirSync(covers);
  if (critical) entry = (await import('./picker-critical.mjs')).criticalEntry(root, dir);
  if (env.PICKER_AUDIT) accountFixture(dir);
  await boot();
  await w.getByTestId('mode-full').click({ timeout: 25000 });
  if (env.PICKER_OVERVIEW_ONLY) {
    await w.getByTestId('nav-tools').press('Enter');
    await w.getByRole('heading',{name:'工具箱'}).waitFor();
    assert.equal(await w.getByTestId('library-tools').count(),0);
    await w.getByRole('button',{name:'推荐插件'}).waitFor();
    await w.waitForFunction(()=>!document.getAnimations().some(a=>a instanceof CSSTransition && a.effect.target.closest('.sidebar')));
    await shot('tools-empty');
    await w.getByRole('button',{name:'去导入游戏库'}).click();
    await w.getByTestId('onboarding').waitFor();
  }
  await checkFallbackScripts();
  await checkUpdates();
  if (env.PICKER_AUDIT) await checkAccounts(w);
  await w.getByText(/用自己的浏览器导入个人游戏库/).click();
  await w.getByTestId('browser-library').getByText(/只在 Steam 官网登录.*请勿分享/).waitFor();
  await w.getByTestId('browser-library').getByRole('button', { name:'浏览器导入隐私说明' }).click();
  const privacyNote = w.getByTestId('browser-library').locator('.ht-popover:popover-open');
  await privacyNote.getByText(/不上传原文件，也不读取浏览器 Cookie/).waitFor();
  await w.keyboard.press('Escape');
  await privacyNote.waitFor({ state:'hidden' });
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
  if (process.env.PICKER_POSTERS && !wallAudit) {
    for (const id of ids.slice(1)) fs.copyFileSync(
      path.join(process.env.PICKER_POSTERS,id+'.jpg'),path.join(covers,'library_600x900-'+id+'.jpg'));
  }
  const sample = snapshot('76561197960265729');
  if (wallAudit || (env.PICKER_SHELF_ONLY && !env.PICKER_POSTERS)) {
    // Distinct offline prints make stale artwork and stretching visible.
    const games = JSON.parse(sample).apps.slice(0, wallAudit ? 18 : ids.length);
    const prints = await w.evaluate(names => names.map((name,i) => {
      const canvas = document.createElement('canvas');
      canvas.width = 600;
      canvas.height = 900;
      const ctx = canvas.getContext('2d');
      const gradient = ctx.createLinearGradient(0,0,0,900);
      gradient.addColorStop(0,['#ae4536','#195242','#194263'][i % 3]);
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
      ctx.fillText(String(i+1).padStart(2,'0'),300,556);
      return canvas.toDataURL('image/jpeg').split(',')[1];
    }),games.map(game => game.name));
    games.forEach(({ appid },i) => fs.writeFileSync(path.join(covers,'library_600x900-'+appid+'.jpg'),Buffer.from(prints[i],'base64')));
  }
  // Synthetic accounts, no access to a user's actual snapshots.
  await w.getByTestId('snapshot-file-input').setInputFiles({
    name: 'sample.json',
    mimeType: 'application/json',
    buffer: Buffer.from(sample),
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
    const journal = await checkPickerAudit({ w, app, dir, critical, btn, cards, load, shot, snapshot, waitForBatch, openImmersiveCards, inspectCard, immersiveFrame });
    if (journal) {
      await app.close();
      await boot();
      const { checkJournalRestart } = await import('./picker-journal.mjs');
      await checkJournalRestart({ w, btn, load, snapshot, shot }, journal);
    }
    assert.deepEqual(errors, []);
  } else if (process.env.PICKER_FX_STRESS || process.env.PICKER_FX_MEMORY) {
    await stressImmersive();
    assert.deepEqual(errors, []);
  } else if (process.env.PICKER_FX_ONLY) {
    await checkImmersivePerformance();
    assert.deepEqual(errors, []);
  } else if (env.PICKER_SHELF_ONLY || env.PICKER_SHELF_RECOVERY) {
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
      if (theme === 'endfield') assert.equal(await w.locator('.pk-num').first().isVisible(), true);
      // pickerStyles.test.ts pins the approved color and contrast. Check the rendered cascade here.
      const ink = await w.locator('.pool-tiers button[data-count="5"]').evaluate(el => {
        const swatch = document.createElement('span').style;
        swatch.color = getComputedStyle(el.closest('.pk-page')).getPropertyValue('--pool-five-ink');
        return { actual: getComputedStyle(el).color, expected: swatch.color };
      });
      assert.equal(ink.actual, ink.expected, theme + ' five-draw hero label color');
      assert.deepEqual(await cards(),original);
    }
    await w.locator('.pk-pick').first().click();
    await w.locator('.pk-pick[aria-pressed=true]').waitFor();
    const beforeImmersive = (await load()).history[0];
    await btn('沉浸开包').click();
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
  await btn('快速').click();
  await btn('抽卡偏好').click();
  await w.getByLabel('自定义抽卡张数（2–10 款）').selectOption('10');
  if (process.env.PICKER_LAYOUT) {
    await btn('保存设置').click();
    await w.getByTitle('3D 沉浸撕包 · 当前 10 连').click();
    await w.locator('.pk-immersive-overlay').waitFor();
    const pack = (await load()).history[0];
    assert.equal(pack.items.length, 10);
    await app.evaluate(({BrowserWindow}) => BrowserWindow.getAllWindows()[0].setSize(1080,680));
    await w.getByRole('group', {name:'切换沉浸开包风格'}).getByRole('button', {name:'莱茵',exact:true}).click();
    const rhine = immersiveFrame().locator('html[data-pack-theme="rhine"]');
    await rhine.waitFor();
    await openImmersiveCards(pack);
    // The initial flag requests 3D. Check the actual mode after the model loads or falls back.
    assert.equal(await rhine.getAttribute('data-vessel3d'), env.PICKER_NO_GPU === '1' ? '0' : '1');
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
  } else await btn('保存并抽 10 款').click();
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
    await btn('快速').click();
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
    await waitForBatch(1);
    assert.equal(await w.locator('.pk-immersive-overlay').count(), 0);
    assert.deepEqual((await load()).history[0].items.map(item=>item.id),[383870]);
    await btn('沉浸开包').click();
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
  console.error(e.message, 'Screenshots:', output, errors);
  await captureFailure(w, () => shot('error'), desktopTimeout);
  throw e;
} finally {
  await app?.close();
  if (env.SMOKE_KEEP === '1') console.log('Retained synthetic profile', dir);
  else fs.rmSync(dir, { recursive: true, force: true, maxRetries: 3 });
}

async function libraryLayout(stage) {
  if (env.PICKER_OVERVIEW_ONLY && env.PICKER_TOOLS_LAYOUT) {
    const {checkLibraryLayout} = await import('./picker-tools.mjs');
    await checkLibraryLayout({app,w,shot},stage);
  }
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
  await w.evaluate(async()=>{
    const profile = (await window.steamPicker.getBootstrap()).activeProfile.id;
    localStorage.setItem('library.overview.'+profile,'tools');
  });
  await test('nav-library').click();
  await test('library-search').fill('看火人');
  assert.equal(await test('library-mode-tabs').getByRole('button').count(),3);
  assert.equal(await test('library-tab-tools').count(),0);
  assert.equal(await test('nav-library').getAttribute('aria-current'),'page');
  assert.equal(await test('tools-page').count(),0);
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
    // Let the new theme paint before measuring or taking a screenshot. In particular,
    // a frame midway from Rhine to the dark theme has grey buttons and unreadable labels.
    await w.evaluate(() => new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done))));
    await w.waitForFunction(() => !document.getAnimations().some(a => a instanceof CSSTransition &&
      a.effect.target.closest('[data-testid="library-overview"], [data-testid="library-mode-tabs"]')));
    assert.ok(await w.locator('.lo-treasure-foot, .lo-hero-actions, .lo-kpi-card').evaluateAll(nodes =>
      nodes.every(n => n.getBoundingClientRect().bottom <= innerHeight && n.getBoundingClientRect().right <= innerWidth)),theme);
    if (env.PICKER_OVERVIEW_ONLY && theme !== 'apple') await shot('library-overview-' + theme);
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
  assert.equal(await test('nav-library').getAttribute('aria-current'),'page');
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
  await test('library-tab-explore').click();
  await test('explore-pool-zero').waitFor();
  assert.equal(await test('explore-pool-installed').count(),0);
  await app.evaluate(() => {
    globalThis.overviewFetch = globalThis.fetch;
    globalThis.fetch = async input => {
      const url = new URL(String(input));
      if (url.pathname.includes('GetTagList')) return Response.json({ response: {
        tags: ['休闲','动作','角色扮演','策略','独立','模拟经营'].map((name,i) => ({ name, tagid: i+1 })),
      }});
      if (!url.pathname.includes('GetItems')) return new Response(null,{status:404});
      const { ids } = JSON.parse(url.searchParams.get('input_json'));
      return Response.json({ response: { store_items: ids.map(({appid}) => ({
        appid, type:0, success:1, visible:true, tagids:[1,2,3,4,5,6].filter(tag => appid % tag === 0),
        basic_info:{developers:[], publishers:[]},
        categories:{feature_categoryids: appid === 383870 ? [23,36] : appid === 413150 ? [22,38,44] : [22]},
      })) }});
    };
  });
  try {
    const sync = await w.evaluate(() => window.steamPicker.syncTags(true));
    assert.equal(sync.succeeded,18,JSON.stringify(sync));
  } finally {
    await app.evaluate(() => { globalThis.fetch = globalThis.overviewFetch; delete globalThis.overviewFetch; });
  }
  assert.ok(await scan(steamRoot));
  await w.reload();
  await test('nav-library').click();
  await test('explore-pool-installed').waitFor();
  assert.match(await test('explore-total').innerText(),/\/ 18$/);
  const group = w.getByLabel('游戏库分组');
  await group.selectOption(String(groupId));
  await w.waitForFunction(() => document.querySelector('[data-testid="explore-total"]')?.innerText.endsWith('/ 1'));
  assert.ok(await test('explore-pool-installed').getByRole('button').first().isDisabled());
  await group.selectOption('0');
  await w.waitForFunction(() => document.querySelector('[data-testid="explore-total"]')?.innerText.endsWith('/ 18'));
  if (env.PICKER_OVERVIEW_ONLY) {
    for (const theme of ['forest','prism','balatro','endfield','rhine','apple']) {
      await w.evaluate(t => { document.body.dataset.theme = document.documentElement.dataset.theme = t; },theme);
      await w.evaluate(() => new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done))));
      await w.waitForFunction(() => !document.getAnimations().some(a => a instanceof CSSTransition &&
        a.effect.target.closest('.xp-report, .library-head')));
      assert.ok(await w.locator('.xp-report, .xp-options section, .library-head').evaluateAll(nodes =>
        nodes.every(n => n.scrollWidth <= n.clientWidth + 1 && n.getBoundingClientRect().right <= innerWidth)),theme);
      await shot('exploration-' + theme);
    }
  }
  await libraryLayout('explore');
  const rows = w.locator('.xp-table button');
  assert.equal(await rows.count(),6);
  await rows.first().click();
  await focusOn('library-tab-list');
  assert.equal(await test('library-subset').innerText(),'休闲');
  await test('library-tab-explore').click();
  await test('explore-zero').click();
  await test('library-subset').waitFor();
  assert.equal(await test('library-save-dynamic-group').count(),0);
  await group.selectOption(String(groupId));
  await test('library-subset').waitFor({state:'detached'});
  await group.selectOption('0');
  await test('library-tab-explore').click();
  const startDraw = test('explore-pool-installed').getByRole('button').first();
  const prev = (await load()).history.length;
  await startDraw.click();
  await waitForBatch(2);
  const current = (await load()).history;
  assert.equal(current.length, prev+1);
  assert.ok(current[0].items.every(g => ids.slice(1).includes(g.id)));
  await test('return-library').click();
  await test('library-exploration').waitFor();
  await w.waitForFunction(() => document.activeElement?.id === 'explore-draw-installed');
  const expectedDrawn = await w.evaluate(async () => {
    const api = window.steamPicker;
    return (await api.exploration((await api.getBootstrap()).activeProfile.id)).filter(row => row.views).length;
  });
  assert.equal(Number(await test('explore-drawn').locator('strong').innerText()),expectedDrawn);
  await test('library-tab-list').click();
  await test('library-status').selectOption('cloud-yes');
  await test('game-card-383870').locator('[data-cloud="yes"]').waitFor();
  assert.equal(await w.locator('.game-card').count(),1);
  await test('library-status').selectOption('cloud-unknown');
  await test('library-search').fill('413150');
  await test('game-card-413150').locator('[data-cloud="unknown"]').waitFor();
  const openCloud = async () => {
    await test('game-card-413150').click();
    await w.locator('.showcase aside button').last().click();
    await test('cloud-panel').waitFor();
  };
  await openCloud();
  await test('cloud-panel').getByRole('combobox').selectOption('no');
  await test('cloud-panel').locator('[data-cloud="no"]').waitFor();
  if (env.PICKER_OVERVIEW_ONLY) {
    await w.locator('.drawer-overlay').evaluate(el => Promise.allSettled(
      el.getAnimations({subtree:true}).filter(a => a.effect.getTiming().iterations !== Infinity).map(a=>a.finished)));
    await shot('cloud-detail');
  }
  await w.locator('.drawer-close').click();
  await test('game-card-413150').waitFor({ state:'detached' });
  await test('library-status').selectOption('cloud-no');
  await test('game-card-413150').locator('[data-cloud="no"]').waitFor();
  await openCloud();
  await test('cloud-panel').getByRole('combobox').selectOption('unknown');
  await test('cloud-panel').locator('[data-cloud="unknown"]').waitFor();
  await w.locator('.drawer-close').click();
  await test('game-card-413150').waitFor({state:'detached'});
  await test('nav-tools').press('Enter');
  await test('save-tool').waitFor();
  assert.equal(await test('nav-tools').getAttribute('aria-current'),'page');
  assert.equal(await test('library-mode-tabs').count(),0);
  assert.equal(await test('tools-page').getByRole('heading',{level:1}).innerText(),'工具箱');
  await test('nav-library').click();
  assert.equal(await test('library-search').inputValue(),'413150');
  assert.equal(await test('library-status').inputValue(),'cloud-no');
  await test('nav-tools').click();
  await test('save-tool').waitFor();
  console.log('PASS sidebar toolbox, legacy tab, library filters and independent active page');
  const fixture = fs.mkdtempSync(path.join(tempRoot,'sp-game-save-'));
  const saveFile = path.join(fixture,'slot.sav');
  fs.writeFileSync(saveFile,'original');
  const settings = await app.evaluate(({dialog,shell}, fixture) => {
    globalThis.restoreSaveDialogs = {open:dialog.showOpenDialog,confirm:dialog.showMessageBox,reveal:shell.showItemInFolder};
    shell.showItemInFolder = file => { globalThis.restoreSaveDialogs.revealed = file; };
    dialog.showOpenDialog = async () => ({canceled:false,filePaths:[fixture]});
    dialog.showMessageBox = async (_win,opts) => {
      const mock = globalThis.restoreSaveDialogs;
      mock.last = {action:opts.message,defaultId:opts.defaultId,cancelId:opts.cancelId};
      return {response:mock.cancel ? opts.cancelId : 1};
    };
    // Isolate the Windows flag as well. Do not read the tester's Steam settings.
    if (process.platform === 'win32') {
      const child = process.getBuiltinModule('node:child_process');
      const original = child.execFileSync;
      globalThis.restoreSaveDialogs.child = original;
      child.execFileSync = (exe,args,options) => {
        if (String(exe).toLowerCase().endsWith('reg.exe') && args?.at(-1) === 'Running') {
          if (!args[1].endsWith('\\Apps\\413150')) throw Error('Unexpected AppID');
          return '    Running    REG_DWORD    0x0\r\n';
        }
        return original(exe,args,options);
      };
    }
    return process.platform;
  },fixture);
  try {
    const save = test('save-tool');
    if (env.PICKER_OVERVIEW_ONLY) await shot('save-start');
    await libraryLayout('save-start');
    await w.getByLabel('搜索存档游戏').fill('413150');
    const records = save.getByRole('button',{name:'备份记录',exact:true});
    await records.click();
    await test('save-versions').getByText(/还没有这款游戏的本机备份/).waitFor();
    await save.getByRole('button',{name:'收起记录'}).click();
    assert.ok(await records.evaluate(btn=>btn===document.activeElement));
    if (settings==='linux') {
      await test('library-tools').getByText(/备份和恢复已暂停/).waitFor();
      for (const name of ['授权存档文件夹','查找 Steam 存档'])
        assert.ok(await save.getByRole('button',{name}).isDisabled());
      assert.equal(await test('save-folders').count(),0);
      await save.getByRole('button',{name:'备份记录',exact:true}).click();
      await test('save-versions').getByText(/还没有这款游戏的本机备份/).waitFor();
    } else {
      const authorize = save.getByRole('button',{name:'授权存档文件夹'});
      await authorize.press('Enter');
      await save.getByText('待预览',{exact:false}).waitFor();
      assert.ok(await authorize.evaluate(btn=>btn===document.activeElement));
      await save.getByRole('button',{name:'预览备份'}).press('Enter');
    }
    if (settings === 'win32') {
      const backup = save.getByRole('button',{name:/备份 1 款/});
      const scan = save.getByRole('button',{name:'预览备份',exact:true});
      await backup.waitFor();
      assert.ok(await save.getByRole('button',{name:'重新预览'}).evaluate(btn=>btn===document.activeElement));
      await w.keyboard.press('Tab');
      assert.ok(await backup.evaluate(btn=>btn===document.activeElement));
      await app.evaluate(()=>{globalThis.restoreSaveDialogs.cancel=true;});
      await w.keyboard.press('Enter');
      await save.getByRole('status').filter({hasText:'已取消备份'}).waitFor();
      assert.deepEqual(await app.evaluate(()=>globalThis.restoreSaveDialogs.last),
        {action:'确认已退出游戏并备份',defaultId:0,cancelId:0});
      assert.ok(await scan.evaluate(btn=>btn===document.activeElement));
      assert.equal(await backup.count(),0);
      assert.equal(fs.readdirSync(path.join(dir,'save-backups'),{recursive:true}).filter(f=>f.endsWith('.zip')).length,0);
      assert.equal(fs.readFileSync(saveFile,'utf8'),'original');
      await app.evaluate(()=>{globalThis.restoreSaveDialogs.cancel=false;});
      await w.keyboard.press('Enter');
      await backup.press('Enter');
      await save.getByText('已备份 1 款到本机',{exact:false}).waitFor();
      await save.getByText('已备份到本机 8 B',{exact:true}).waitFor();
      assert.ok(await scan.evaluate(btn=>btn===document.activeElement));
      if (env.PICKER_OVERVIEW_ONLY) await shot('save-complete');
      fs.writeFileSync(saveFile,'updated');
      const rowRecords = save.getByRole('button',{name:/星露谷物语的备份记录/});
      await rowRecords.click();
      const reveal = save.getByRole('button',{name:'显示文件'});
      await reveal.click();
      await w.waitForFunction(()=>document.activeElement?.textContent==='显示文件' && !document.activeElement.disabled);
      const {checkRevealedSave} = await import('./picker-tools.mjs');
      await checkRevealedSave(dir,await app.evaluate(()=>globalThis.restoreSaveDialogs.revealed),packaged);
      if (env.PICKER_OVERVIEW_ONLY) await shot('save-versions');
      await save.getByRole('button',{name:'收起记录'}).click();
      assert.ok(await rowRecords.evaluate(btn=>btn===document.activeElement));
      await records.click();
      await save.getByRole('button',{name:'预览恢复'}).click();
      await save.getByText(/将覆盖/).waitFor();
      assert.equal(fs.readFileSync(saveFile,'utf8'),'updated');
      if (env.PICKER_OVERVIEW_ONLY) await shot('save-restore');
      await libraryLayout('save-restore');
      const recordsFocused = async () => {
        const heading = test('save-versions').getByRole('heading',{name:/备份记录/});
        await heading.waitFor();
        assert.ok(await heading.evaluate(el=>el===document.activeElement),'Focus should return to backup history');
      };
      await test('save-review').getByRole('button',{name:'取消'}).click();
      await recordsFocused();
      assert.equal(await test('save-review').count(),0);
      assert.equal(fs.readFileSync(saveFile,'utf8'),'updated');
      await save.getByRole('button',{name:'预览恢复'}).click();
      await app.evaluate(()=>{globalThis.restoreSaveDialogs.cancel=true;});
      await save.getByRole('button',{name:'核对目录并确认恢复'}).click();
      await save.getByRole('status').filter({hasText:'已取消恢复'}).waitFor();
      await recordsFocused();
      assert.deepEqual(await app.evaluate(()=>globalThis.restoreSaveDialogs.last),
        {action:'确认恢复存档',defaultId:0,cancelId:0});
      assert.equal(fs.readFileSync(saveFile,'utf8'),'updated');
      assert.equal(await save.getByRole('button',{name:'预览回滚'}).count(),0);
      await app.evaluate(()=>{globalThis.restoreSaveDialogs.cancel=false;});
      await save.getByRole('button',{name:'预览恢复'}).click();
      await save.getByRole('button',{name:'核对目录并确认恢复'}).click();
      await recordsFocused();
      await save.getByRole('button',{name:'预览回滚'}).click();
      assert.equal(fs.readFileSync(saveFile,'utf8'),'original');
      await save.getByRole('button',{name:'核对目录并确认回滚'}).click();
      await save.getByText(/已处理 1 个文件/).waitFor();
      await recordsFocused();
      assert.deepEqual(await app.evaluate(()=>globalThis.restoreSaveDialogs.last),
        {action:'确认回滚存档',defaultId:0,cancelId:0});
      assert.equal(fs.readFileSync(saveFile,'utf8'),'updated');
      await save.getByRole('button',{name:/解除授权/}).click();
      await test('save-folders').waitFor({state:'detached'});
      assert.ok(await w.getByLabel('搜索存档游戏').evaluate(input=>input===document.activeElement));
      console.log('PASS keyboard backup, default cancellation without ZIP, retry and grant removal');
      await save.getByRole('button',{name:'授权存档文件夹'}).click();
      await test('save-folders').waitFor();
      const id = await resetActiveProfile();
      await test('save-folders').waitFor({state:'detached'});
      assert.deepEqual(await w.evaluate(id=>window.steamPicker.saves(id,{op:'list'}),id),{rows:[]});
      assert.equal(fs.readFileSync(saveFile,'utf8'),'updated');
      console.log('PASS same-profile reset releases save folder without touching save files');
    } else {
      if (settings!=='linux') await save.getByText('游戏正在运行或状态未知').waitFor();
      assert.equal(fs.readFileSync(saveFile,'utf8'),'original');
    }
    if (env.PICKER_OVERVIEW_ONLY) await shot('save-tools');
    assert.ok(await test('library-tools').evaluate(e => e.scrollWidth <= e.clientWidth + 1));
  } finally {
    await app.evaluate(({dialog,shell})=>{
      const old = globalThis.restoreSaveDialogs;
      shell.showItemInFolder = old.reveal;
      dialog.showOpenDialog = old.open;
      dialog.showMessageBox = old.confirm;
      if (old.child) process.getBuiltinModule('node:child_process').execFileSync = old.child;
      delete globalThis.restoreSaveDialogs;
    });
    fs.rmSync(fixture,{recursive:true,force:true});
  }
  console.log('PASS local save grants and state gate');
  await checkPrices();
  await checkParty(focusOn);
  await test('nav-library').click();
  await test('library-tab-overview').click();
  const {checkValueHours} = await import('./picker-tools.mjs');
  await checkValueHours({app,w,snapshot,libraryLayout,packaged});
  console.log('PASS library overview, exploration and cloud checks');
}

async function checkParty(focusOn) {
  const test = key=>w.getByTestId(key);
  const file = path.join(dir,'联机清单.json');
  const alternate = path.join(dir,'另一份清单.json');
  const saved = async()=>w.evaluate(async()=>{
    const api = window.steamPicker;
    return (await api.party((await api.getBootstrap()).activeProfile.id,{op:'load'})).squad;
  });
  await app.evaluate(({dialog},file)=>{
    globalThis.partyMocks = {open:dialog.showOpenDialog,confirm:dialog.showMessageBox,save:dialog.showSaveDialog};
    dialog.showOpenDialog = async()=>({canceled:false,filePaths:[globalThis.partyFixture ?? file]});
    dialog.showSaveDialog = async()=>({canceled:false,filePath:file});
    dialog.showMessageBox = async(_win,opts)=>({
      response:!globalThis.partyMocks.cancel && opts.defaultId===0 && opts.cancelId===0 ? 1 : 0,
    });
  },file);
  try {
    await test('tools-party').click();
    const panel = test('party-tool');
    const button = name=>panel.getByRole('button',{name,exact:true});
    await button('制作我的清单').waitFor();
    if (env.PICKER_OVERVIEW_ONLY) await shot('party-start');
    await libraryLayout('party-start');
    const privacy = w.getByRole('button',{name:'小队说明'});
    await privacy.press('Enter');
    const note = w.getByRole('note').filter({hasText:'数据库备份'});
    await note.waitFor();
    await w.keyboard.press('Escape');
    await note.waitFor({state:'hidden'});
    await button('制作我的清单').click();
    const out = test('party-export');
    assert.ok(await out.getByRole('button',{name:'预览清单'}).isDisabled());
    await w.getByLabel('搜索要分享的游戏').fill('413150');
    await out.getByRole('checkbox',{name:/星露谷物语/}).check();
    await w.getByLabel('搜索要分享的游戏').fill('383870');
    await out.getByRole('checkbox',{name:/看火人/}).check();
    await out.getByRole('button',{name:'预览清单'}).click();
    assert.equal(await out.locator('tbody tr').count(),2);
    if (env.PICKER_OVERVIEW_ONLY) await shot('party-preview');
    await libraryLayout('party-preview');
    const guard = w.getByRole('dialog',{name:'放弃本次更改？'});
    await out.getByRole('button',{name:'返回小队'}).click();
    await guard.getByText(/这次勾选/).waitFor();
    assert.equal(await w.evaluate(()=>document.activeElement?.textContent),'继续编辑');
    await w.keyboard.press('Escape');
    await guard.waitFor({state:'detached'});
    assert.equal(await out.locator('tbody tr').count(),2);
    await out.getByRole('button',{name:'导出 JSON'}).click();
    await panel.getByRole('status').filter({hasText:'清单已保存'}).waitFor();
    assert.ok(await button('制作我的清单').evaluate(node => node===document.activeElement));
    const share = JSON.parse(fs.readFileSync(file,'utf8'));
    assert.deepEqual(share,{format:'pickdeck-party-1',date:share.date,games:[{appid:413150},{appid:383870}]});
    const add = async name=>{
      await w.getByLabel('好友的本地称呼').fill(name);
      await button('导入好友清单').click();
      await panel.getByRole('checkbox',{name}).waitFor();
    };
    await w.getByLabel('好友的本地称呼').fill('临时称呼');
    const recommendation = test('tools-page').getByRole('button',{name:'推荐插件'});
    const projects = w.getByRole('dialog',{name:'推荐插件'});
    const urls = ['https://github.com/Auk1sa/FamilyNext','https://github.com/dyang886/Game-Cheats-Manager',
      'https://www.dogfight360.com/blog/18682/'];
    const prior = await app.evaluate(()=>globalThis.testUrls.slice());
    assert.ok(!urls.some(url=>prior.includes(url)));
    await recommendation.press('Enter');
    await projects.waitFor();
    assert.equal(await projects.getByRole('link').count(),3);
    assert.equal(await projects.getByRole('link',{name:/作者博客/}).count(),1);
    for (const risk of ['Steam 用户协议','仅限单机','系统证书']) await projects.getByText(new RegExp(risk)).waitFor();
    await libraryLayout('recommendations');
    if (env.PICKER_OVERVIEW_ONLY) await shot('recommended-projects');
    assert.deepEqual(await app.evaluate(()=>globalThis.testUrls.slice()),prior);
    for (const [index,url] of urls.entries()) {
      const link = projects.getByRole('link').nth(index);
      assert.equal(await link.getAttribute('rel'),'noopener noreferrer');
      assert.equal(await link.getAttribute('target'),'_blank');
      assert.equal(await link.getAttribute('href'),url);
      await link.press('Enter');
      assert.deepEqual(await app.evaluate(()=>globalThis.testUrls.slice()),[...prior,...urls.slice(0,index+1)]);
    }
    await w.keyboard.press('Escape');
    await projects.waitFor({state:'detached'});
    assert.ok(await recommendation.evaluate(btn=>btn===document.activeElement));
    assert.equal(await guard.count(),0);
    assert.equal(await w.getByLabel('好友的本地称呼').inputValue(),'临时称呼');
    assert.equal(await test('tools-party').getAttribute('aria-pressed'),'true');
    console.log('PASS three external project links, no automatic navigation, keyboard return and preserved draft');
    await test('nav-sync').click();
    await guard.getByRole('button',{name:'继续编辑'}).click();
    assert.equal(await w.getByLabel('好友的本地称呼').inputValue(),'临时称呼');
    await test('nav-tools').click();
    assert.equal(await guard.count(),0);
    await test('nav-library').press('Enter');
    await guard.waitFor();
    await w.keyboard.press('Escape');
    await guard.waitFor({state:'detached'});
    await focusOn('nav-library');
    assert.equal(await test('nav-tools').getAttribute('aria-current'),'page');
    assert.equal(await w.getByLabel('好友的本地称呼').inputValue(),'临时称呼');
    await test('nav-library').click();
    await guard.getByRole('button',{name:'放弃并离开'}).click();
    await test('library-page').waitFor();
    await test('nav-tools').click();
    await panel.waitFor();
    assert.equal(await w.getByLabel('好友的本地称呼').inputValue(),'');
    assert.equal(await saved(),undefined);
    await add('队友甲');
    await test('tools-value').click();
    await guard.getByText(/小队里未保存/).waitFor();
    if (env.PICKER_OVERVIEW_ONLY) await shot('party-leave');
    await libraryLayout('party-leave');
    await guard.getByRole('button',{name:'继续编辑'}).click();
    await button('制作我的清单').click();
    await out.getByRole('checkbox',{name:/星露谷物语/}).check();
    await test('tools-value').click();
    await guard.getByText(/小队里未保存的更改和未导出的选择/).waitFor();
    await w.keyboard.press('Enter');
    await guard.waitFor({state:'detached'});
    assert.ok(await out.getByRole('checkbox',{name:/星露谷物语/}).isChecked());
    await out.getByRole('button',{name:'返回小队'}).click();
    await guard.getByText(/这次勾选/).waitFor();
    await guard.getByRole('button',{name:'放弃并离开'}).click();
    assert.ok(await panel.getByRole('checkbox',{name:'队友甲'}).isChecked());
    assert.equal(await saved(),undefined);
    await test('party-count').filter({hasText:/匹配 2 款/}).waitFor();
    fs.writeFileSync(alternate,JSON.stringify({...share,games:[{appid:413150,minutes:0}]}));
    await app.evaluate((_,file)=>{ globalThis.partyFixture = file; },alternate);
    await add('队友乙');
    assert.equal(await saved(),undefined);
    await test('party-count').filter({hasText:/匹配 1 款/}).waitFor();
    const condition = w.getByLabel('联机条件');
    await condition.selectOption('fresh');
    await test('party-count').filter({hasText:/匹配 0 款/}).waitFor();
    await condition.selectOption('oneShort');
    await panel.locator('tbody').getByText('队友乙').waitFor();
    assert.equal(await test('party-draw').count(),0);
    await condition.selectOption('all');
    await w.getByLabel('联机玩法').selectOption('coop');
    await test('party-count').filter({hasText:/可抽 1 款/}).waitFor();
    await button('保存小队').click();
    await panel.getByRole('status').filter({hasText:'已保存到当前档案'}).waitFor();
    assert.equal((await saved()).members.length,2);
    await condition.selectOption('fresh');
    assert.ok(await button('保存小队').isEnabled());
    await condition.selectOption('all');
    await panel.getByRole('checkbox',{name:'队友甲'}).uncheck();
    await panel.getByRole('checkbox',{name:'队友甲'}).check();
    assert.ok(await button('保存小队').isDisabled());
    await test('tools-value').click();
    await test('tools-party').click();
    await test('party-count').filter({hasText:/可抽 1 款/}).waitFor();
    assert.equal(await w.getByLabel('联机玩法').inputValue(),'coop');
    await w.getByLabel('搜索联机游戏').fill('413150');
    assert.ok(await test('library-tools').evaluate(e=>e.scrollWidth<=e.clientWidth+1));
    if (env.PICKER_OVERVIEW_ONLY) await shot('party-match');
    await libraryLayout('party-match');
    const friend = panel.getByRole('checkbox',{name:'队友乙'});
    await friend.uncheck();
    for (const immersive of [false,true]) {
      const id = immersive ? 'party-immersive' : 'party-draw';
      const before = (await load()).history.length;
      await test(id).click();
      if (immersive) await immersiveExit().waitFor({timeout:12000});
      else await waitForBatch(1);
      const history = (await load()).history;
      assert.equal(history.length,before+1);
      assert.deepEqual(history[0].items.map(g=>g.id),[413150]);
      if (immersive) await immersiveExit().click();
      else {
        await test('nav-sync').click();
        await guard.getByRole('button',{name:'继续编辑'}).click();
      }
      assert.equal(await test('return-library').innerText(),'返回工具箱');
      if (immersive) await test('return-library').click();
      else {
        await test('nav-library').click();
        await guard.getByRole('button',{name:'继续编辑'}).click();
        await test('nav-tools').click();
      }
      await focusOn(id);
      assert.equal(await test('nav-tools').getAttribute('aria-current'),'page');
      assert.equal(await friend.isChecked(),false);
      assert.equal((await saved()).members[1].active,true);
      assert.equal(await w.getByLabel('搜索联机游戏').inputValue(),'413150');
      assert.equal(await w.getByLabel('联机玩法').inputValue(),'coop');
    }
    const batches = (await load()).history.length;
    await w.getByLabel('好友的本地称呼').fill('临时草稿');
    await test('party-draw').click();
    await waitForBatch(1);
    await test('enter-minimal').click();
    await guard.getByRole('button',{name:'继续编辑'}).click();
    await test('enter-minimal').click();
    await guard.getByRole('button',{name:'放弃并离开'}).click();
    await test('minimal-search').waitFor();
    await test('enter-full').click();
    await test('return-library').click();
    await test('library-tools').waitFor();
    assert.equal(await test('tools-party').getAttribute('aria-pressed'),'true','return to party after mode switch');
    await friend.waitFor();
    assert.ok(await friend.isChecked());
    assert.equal(await w.getByLabel('好友的本地称呼').inputValue(),'');
    assert.equal((await saved()).members.length,2);
    assert.equal((await load()).history.length,batches+1);
    assert.ok(await button('保存小队').isDisabled());
    await app.evaluate(()=>{globalThis.partyMocks.cancel=true;});
    await button('清空小队').click();
    await w.waitForFunction(()=>!document.querySelector('[aria-label="好友的本地称呼"]').disabled);
    assert.equal((await saved()).members.length,2);
    assert.ok(await panel.getByRole('checkbox',{name:'队友甲'}).isChecked());
    await app.evaluate(()=>{globalThis.partyMocks.cancel=false;});
    await button('清空小队').click();
    await panel.getByRole('status').filter({hasText:'已清空小队'}).waitFor();
    assert.equal(await saved(),undefined);
    console.log('PASS local party selection, shared scope, saved squad and both draws');
  } finally {
    await app.evaluate(({dialog})=>{
      const old = globalThis.partyMocks;
      dialog.showOpenDialog = old.open;
      dialog.showMessageBox = old.confirm;
      dialog.showSaveDialog = old.save;
      delete globalThis.partyMocks;
      delete globalThis.partyFixture;
    });
  }
}

async function resetActiveProfile() {
  return w.evaluate(async()=>{
    const api = window.steamPicker;
    const id = (await api.getBootstrap()).activeProfileId;
    await api.switchProfile(id);
    return id;
  });
}

async function checkPrices() {
  const test = key => w.getByTestId(key);
  const file = path.join(dir,'本地报价.json');
  fs.writeFileSync(file,JSON.stringify({format:'steam-picker-prices-v1',source:'隔离测试',country:'CN',currency:'CNY',
    collectedAt:new Date().toISOString(),prices:[{appid:383870,current:0,low:0},{appid:413150,current:10.99,low:3.5}]}));
  await app.evaluate(({dialog},file)=>{
    globalThis.valueMocks = {open:dialog.showOpenDialog,confirm:dialog.showMessageBox,request:globalThis.fetch,count:0};
    globalThis.valueMocks.reading = new Promise(resolve=>{globalThis.valueMocks.started = resolve;});
    dialog.showOpenDialog = async () => ({canceled:false,filePaths:[file]});
    dialog.showMessageBox = async (_win,opts) => ({response:opts.title === '确认联网查询' && opts.defaultId === 0 ? 1 : 0});
    globalThis.fetch = async (url,init) => {
      if (String(url).startsWith('https://api.isthereanydeal.com/') && init.headers?.['ITAD-API-Key']==='fixture-steam-low') {
        const id = '00000000-0000-4000-8000-000000383870';
        const stamp = {shop:{id:61},timestamp:'2025-02-06T12:00:00+08:00',expiry:null};
        if (url.endsWith('/lookup/id/shop/61/v1')) return Response.json({'app/383870':id});
        if (url.endsWith('/games/storelow/v2?country=CN&shops=61')) return Response.json([
          {id,lows:[{...stamp,price:{amount:3,amountInt:300,currency:'CNY'}}]},
        ]);
        if (url.endsWith('/games/prices/v3?country=CN&vouchers=false&shops=61')) return Response.json([
          {id,historyLow:{all:{amount:0,amountInt:0,currency:'CNY'}},
            deals:[{...stamp,price:{amount:5,amountInt:500,currency:'CNY'}}]},
        ]);
        throw Error('Unexpected test endpoint');
      }
      if (String(url).startsWith('https://api.isthereanydeal.com/') && init.headers?.['ITAD-API-Key']==='fixture-cancel') {
        const state = globalThis.valueMocks;
        state.itad = (state.itad ?? 0)+1;
        // A stalled body that deliberately ignores init.signal.
        return new Response(new ReadableStream({
          pull() { state.started(); },
          cancel() { state.canceled = true; },
        },{highWaterMark:0}));
      }
      if (!String(url).startsWith('https://api.steampowered.com/IStoreBrowseService/GetItems/v1/'))
        throw Error('Unexpected mock request');
      const input = JSON.parse(new URL(url).searchParams.get('input_json'));
      globalThis.valueMocks.count++;
      if (init.credentials !== 'omit' || input.context.country_code !== 'CN') throw Error('Unexpected pricing data');
      return Response.json({response:{store_items:input.ids.map(({appid})=>({
        appid,type:0,item_type:0,success:1,visible:true,is_free:appid === 383870,
      }))}});
    };
  },file);
  try {
    await test('tools-value').click();
    const panel = test('price-tool');
    if (packaged) {
      await panel.getByRole('button',{name:'导入报价'}).waitFor();
      assert.equal(await w.getByLabel('报价来源').locator('option').count(),1);
      assert.equal(await w.getByLabel('报价来源').inputValue(),'file');
      for (const source of ['steam','itad','itad-steam']) {
        await assert.rejects(w.evaluate(async source=>{
          const api=window.steamPicker;
          return api.prices((await api.getBootstrap()).activeProfileId,
            {op:'query',region:'CN',scope:'owned',ids:[413150],source});
        },source),/仅支持本地报价文件/);
      }
    } else {
    await panel.getByRole('button',{name:'查看发送清单'}).waitFor();
    if (env.PICKER_OVERVIEW_ONLY) await shot('value-start');
    await panel.getByRole('button',{name:'查看发送清单'}).click();
    await panel.locator('.tool-identifiers').filter({hasText:/383870/}).waitFor();
    await w.getByLabel('报价来源').selectOption('file');
    }
    await panel.getByRole('button',{name:'导入报价'}).click();
    await test('price-report').filter({hasText:/本地文件.*隔离测试.*CNY/}).waitFor();
    assert.match(await panel.locator('.tool-number').first().innerText(),/10\.99/);
    await w.getByLabel('筛选报价明细').selectOption('free');
    await panel.getByRole('button',{name:/看火人/}).waitFor();
    assert.equal(await panel.locator('tbody tr').count(),1);
    if (env.PICKER_OVERVIEW_ONLY) await shot('value-file');
    await w.getByLabel('报价地区').selectOption('DE');
    await test('price-report').waitFor({state:'detached'});
    await test('nav-library').click();
    await test('nav-tools').click();
    assert.equal(await w.getByLabel('报价地区').inputValue(),'DE');
    assert.equal(await w.getByLabel('报价来源').inputValue(),'file');
    assert.equal(await panel.locator('.tool-identifiers').count(),0);
    assert.equal(await app.evaluate(()=>globalThis.valueMocks.count),0);
    const euro = JSON.stringify({format:'steam-picker-prices-v1',source:'独立地区',country:'DE',currency:'EUR',
      collectedAt:new Date().toISOString(),prices:[{appid:413150,current:7,low:2}]});
    fs.writeFileSync(file,euro);
    await w.getByLabel('报价来源').selectOption('file');
    await panel.getByRole('button',{name:'导入报价'}).click();
    await test('price-report').filter({hasText:/独立地区.*EUR/}).waitFor();
    await w.getByLabel('报价地区').selectOption('CN');
    await test('price-report').waitFor();
    if (packaged) {
      const profile=await resetActiveProfile();
      await test('price-report').waitFor({state:'detached'});
      assert.equal(await w.evaluate(id=>window.steamPicker.prices(id,{op:'read',region:'DE'}),profile),null);
      assert.equal(await app.evaluate(()=>globalThis.valueMocks.count),0);
      console.log('PASS packaged offline prices, IPC denial, import and reset');
      return;
    }
    await w.getByLabel('报价来源').selectOption('itad');
    await w.getByLabel('查询哪些游戏').selectOption('untouched');
    const credential = w.getByLabel('IsThereAnyDeal 密钥');
    await credential.fill('fixture-never-sent');
    await test('tools-saves').click();
    await test('tools-value').click();
    assert.equal(await w.getByLabel('报价来源').inputValue(),'itad');
    assert.equal(await w.getByLabel('查询哪些游戏').inputValue(),'untouched');
    assert.equal(await credential.inputValue(),'');
    await w.getByLabel('查询哪些游戏').selectOption('owned');
    await panel.getByRole('button',{name:/联网查询/}).click();
    await panel.getByRole('alert').filter({hasText:/密钥/}).waitFor();
    assert.equal(await app.evaluate(()=>globalThis.valueMocks.count),0);
    await w.getByLabel('报价来源').selectOption('steam');
    await panel.getByRole('button',{name:/联网查询/}).click();
    await w.getByText(/Steam 商店 · CNY/).waitFor();
    assert.equal(await app.evaluate(()=>globalThis.valueMocks.count),1);
    assert.match(await panel.locator('.tool-number').first().innerText(),/0\.00/);
    assert.equal(await panel.locator('.tool-number').nth(1).innerText(),'—');
    assert.ok(await test('library-tools').evaluate(e=>e.scrollWidth<=e.clientWidth+1));
    if (env.PICKER_OVERVIEW_ONLY) await shot('value-steam');
    await libraryLayout('value-steam');
    const clear = panel.getByRole('button',{name:'清除本区报价'});
    await clear.click();
    const dialog = w.getByRole('dialog',{name:'清除中国大陆的报价？'});
    await dialog.waitFor();
    assert.equal(await w.evaluate(()=>document.activeElement?.textContent),'取消');
    await libraryLayout('value-clear');
    await w.keyboard.press('Escape');
    await dialog.waitFor({state:'detached'});
    assert.ok(await test('price-report').isVisible());
    await clear.click();
    await dialog.getByRole('button',{name:'确认清除'}).click();
    await test('price-report').waitFor({state:'detached'});
    await w.waitForFunction(()=>document.activeElement?.getAttribute('aria-label')==='报价地区');
    await w.getByLabel('报价来源').selectOption('itad-steam');
    await credential.fill('fixture-steam-low');
    await panel.getByRole('button',{name:/联网查询/}).click();
    await test('price-report').filter({hasText:/仅 Steam.*CNY/}).waitFor();
    assert.equal(await credential.inputValue(),'');
    const priced = panel.locator('tbody tr').filter({hasText:/比史低高/});
    assert.match(await priced.innerText(),/5\.00.*比史低高.*2\.00.*3\.00.*2025\/2\/6/s);
    await libraryLayout('value-itad-steam');
    await w.getByLabel('报价来源').selectOption('itad');
    assert.match(await test('price-report').innerText(),/仅 Steam/);
    assert.equal(await panel.getByText('Steam 史低合计').count(),2);
    console.log('PASS Steam low date, difference and store provenance after switching sources');
    await w.getByLabel('报价地区').selectOption('DE');
    await test('price-report').filter({hasText:/独立地区.*EUR/}).waitFor();
    assert.equal(fs.readFileSync(file,'utf8'),euro);
    assert.equal(await app.evaluate(()=>globalThis.valueMocks.count),1);
    await w.getByLabel('报价来源').selectOption('itad');
    await credential.fill('fixture-cancel');
    await panel.getByRole('button',{name:/联网查询/}).click();
    await app.evaluate(()=>Promise.race([
      globalThis.valueMocks.reading,
      new Promise((_,reject)=>AbortSignal.timeout(5000).addEventListener('abort',()=>reject(Error('No quote body read')))),
    ]));
    assert.equal(await credential.inputValue(),'');
    await panel.getByRole('button',{name:'停止查询'}).click();
    await panel.getByRole('alert').filter({hasText:/查询已停止，本地原有报价未变/}).waitFor({timeout:5000});
    assert.equal(await app.evaluate(()=>globalThis.valueMocks.canceled),true);
    assert.equal(await app.evaluate(()=>globalThis.valueMocks.itad),1);
    await test('price-report').filter({hasText:/独立地区.*EUR/}).waitFor();
    assert.ok(await panel.getByRole('button',{name:/联网查询/}).isEnabled());
    console.log('PASS stopped a stalled quote body, kept prior report and released controls');
    await credential.fill('fixture-never-sent');
    const id = await resetActiveProfile();
    await test('price-report').waitFor({state:'detached'});
    assert.equal(await credential.inputValue(),'');
    assert.equal(await w.getByLabel('报价地区').inputValue(),'DE');
    assert.equal(await w.evaluate(id=>window.steamPicker.prices(id,{op:'read',region:'DE'}),id),null);
    assert.equal(await app.evaluate(()=>globalThis.valueMocks.count),1);
    console.log('PASS local price privacy, currency, region isolation and coverage');
    console.log('PASS same-profile reset clears quote and unsent key without a network request');
  } finally {
    await app.evaluate(({dialog})=>{
      const old = globalThis.valueMocks;
      dialog.showOpenDialog = old.open;
      dialog.showMessageBox = old.confirm;
      globalThis.fetch = old.request;
      delete globalThis.valueMocks;
    });
  }
}

async function checkShelf() {
  const { checkShelfNavigation } = await import('./picker-shelf.mjs');
  await checkShelfNavigation({ w, app, btn, env, desktopTimeout, load, shot, immersiveExit, waitForBatch });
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
    }, { ...prefs, sound, lowPerf, motion:600, size:3, pack:'balatro' });
    await w.reload();
    await w.getByTestId('picker-page').waitFor();
  }
  const noWebGL = env.PICKER_NO_GPU === '1';
  const trigger = noWebGL ? '#grabZone' : '#vesselCanvas';
  async function waitForPack(frame) {
    if (noWebGL) {
      await frame.locator('html[data-vessel3d="0"] #grabZone').waitFor({timeout:14000});
      // The wrapper accepts keyboard input after the 900 ms entrance animation.
      await w.waitForTimeout(1050);
    } else {
      await frame.waitForFunction(() => window.__vessel3d?.isReady(), null, {timeout:14000});
    }
  }
  async function pack() {
    await btn('沉浸开包').click();
    await immersiveFrame().locator('#grabZone[aria-label^="卡包内有"]').waitFor({state:'attached',timeout:14000});
    const frame = w.frames().find(f => f.url().includes('prism-holo-pack'));
    await waitForPack(frame);
    return frame;
  }

  await configure(true, true);
  await drawCards(3);
  await w.waitForFunction(() => window.sfxPeak > 0.001);
  assert.equal(await w.locator('.pk-pack').count(), 0);
  await configure(false);
  const muted = await pack();
  await muted.locator(trigger).press('Enter');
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
  await waitForPack(live);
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
  await live.locator(trigger).press('Enter');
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
    await btn('沉浸开包').click();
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
  const fixed = env.PICKER_FX_FIXED;
  await app.evaluate(({BrowserWindow}) => {
    const win = BrowserWindow.getAllWindows()[0];
    win.webContents.setBackgroundThrottling(false);
    win.setContentSize(1080,680);
  });
  const prefs = (await load()).prefs;
  await w.evaluate(async value => {
    const api = window.steamPicker;
    await api.batchCommand((await api.getBootstrap()).activeProfile.id,{op:'prefs',value});
  }, {...prefs,pack:fixed ?? 'forest',size:5,sound:false,lowPerf:false});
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
    await btn('沉浸开包').click();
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
  const mode = process.env.PICKER_FX_MEMORY;
  if (['2d', '2d-diagnose', '3d', '3d-diagnose'].includes(mode)) {
    const pouch = mode.startsWith('2d');
    const label = fixed ? '3D-' + fixed : pouch ? '2D' : '3D';
    const diagnose = mode.endsWith('-diagnose');
    const overBudget = [];
    let baseline;
    for (let i = 1; i <= (diagnose ? 60 : 20); i++) {
      const f = await open();
      if (pouch) {
        await f.waitForFunction(() => document.documentElement.dataset.packTheme === 'forest' &&
          !document.querySelector('#gestureHint').classList.contains('hidden'));
        assert.equal(await f.evaluate(() => !!window.__vessel3d), false);
        if (i === 1) await checkPouchEdges(f);
      } else {
        const theme = fixed ?? (i % 2 ? 'apple' : 'rhine');
        if (!fixed) await switchTo(theme);
        await ready(f);
        assert.equal(await f.evaluate(() => document.documentElement.dataset.packTheme), theme);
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
      }
      await immersiveExit().click();
      await w.waitForFunction(isPouch => (isPouch || window.disposed) && !document.querySelector('.pk-immersive-frame'), pouch);
      assert.ok(f.isDetached());
      if (i % 4) continue;
      // Allow driver cleanup before each dedicated-memory sample.
      await w.waitForTimeout(3000);
      await cdp.send('HeapProfiler.collectGarbage');
      const dom = await cdp.send('Memory.getDOMCounters');
      const gpu = await memory(label + ' closed ' + i);
      assert.ok(gpu);
      console.log(dom);
      baseline ??= { gpu, dom };
      assert.equal(gpu.pid, baseline.gpu.pid);
      assert.ok(dom.nodes <= baseline.dom.nodes + 350);
      assert.ok(gpu.rss < baseline.gpu.rss + 192);
      if (process.platform === 'win32') {
        assert.ok(Number.isFinite(gpu.dedicated), 'Windows dedicated GPU memory counter unavailable');
      }
      if (baseline.gpu.dedicated != null && gpu.dedicated >= baseline.gpu.dedicated + 192) {
        const message = `dedicated GPU memory grew by ${gpu.dedicated - baseline.gpu.dedicated} MiB at close ${i}`;
        if (!diagnose) assert.fail(message);
        console.warn(message);
        overBudget.push(i);
      }
    }
    if (diagnose) {
      // Keep the original sampling and limit. Probe cache reclamation in this
      // disposable instance only, without turning any earlier failure into a pass.
      await w.waitForTimeout(16000);
      assert.equal((await memory(label + ' idle'))?.pid, baseline.gpu.pid);
      await cdp.send('Memory.simulatePressureNotification', { level:'critical' });
      await w.waitForTimeout(3000);
      assert.equal((await memory(label + ' critical'))?.pid, baseline.gpu.pid);
    }
    await cdp.detach();
    assert.deepEqual(overBudget, [], label + ' dedicated GPU memory grew by at least 192 MiB at these samples');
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
    // Check the shared backdrops independently of WebGL and model loading.
    await f.waitForFunction(() => {
      const layers = document.querySelectorAll('canvas.stage-backdrop-img');
      return layers.length === 2 && [...layers].every(c => c.width === 1920 && c.height === 1080);
    }, null, { timeout: 10000 });
    await w.evaluate(() => {
      const frame = document.querySelector('.pk-immersive-frame');
      const layers = frame.contentDocument.querySelectorAll('canvas.stage-backdrop-img');
      window.releasedWidths = null;
      frame.contentWindow.addEventListener('pagehide', () => {
        window.releasedWidths = [...layers].map(canvas => canvas.width);
      }, { once: true });
    });
    if (failure === 'webgl') {
      await f.evaluate(() => document.querySelector('canvas.stage-backdrop-dark')
        .dispatchEvent(new Event('contextlost')));
      await f.waitForFunction(() =>
        document.querySelector('img.stage-backdrop-dark')?.naturalWidth === 1920 &&
        document.querySelector('canvas.stage-backdrop-light')?.width === 1920);
    }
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
    await w.waitForFunction(() => !document.querySelector('.pk-immersive-frame'));
    assert.deepEqual(await w.evaluate(() => window.releasedWidths), [0, 0]);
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
