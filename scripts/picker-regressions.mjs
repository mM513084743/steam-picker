/** Optional offline regression suite. Run with PICKER_AUDIT=1 (or a comma-separated list of case names). */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const account = '76561197960265729';
const other = '76561197960265730';
const gameId = 383870;

// Validate before launching. Unknown names used to run just the shared setup and report success.
export function validateAudit({ PICKER_AUDIT: audit, PICKER_WALL_LAPS: laps, PICKER_FX_MEMORY: memory, PICKER_FX_FIXED: fixed }) {
  if (fixed !== undefined && (audit || !['3d', '3d-diagnose'].includes(memory) || !['apple', 'rhine', 'balatro'].includes(fixed)))
    throw Error('PICKER_FX_FIXED 仅支持 apple、rhine 或 balatro，请与 3d 或 3d-diagnose 一起单独运行。');
  if (audit === 'wall') {
    if (laps !== undefined && !(Number.isSafeInteger(Number(laps)) && Number(laps) > 0))
      throw Error('PICKER_WALL_LAPS 应为正整数，省略时只做快速检查。');
    return;
  }
  const cases = audit ? audit.split(',') : [];
  if (laps !== undefined || cases.some(key => key.trim() === 'wall'))
    throw Error('请单独运行 PICKER_AUDIT=wall，其他用例另行运行。');
  if (audit === '1') return;
  const supported = ['print', 'modes', 'journal', 'pool', 'draft', 'visual', 'immersive', 'group',
    'history', 'flip', 'undo', 'focus', 'backs', 'scene', 'alias', 'ownership'];
  for (const key of cases) {
    if (!supported.includes(key)) throw Error('无法识别的 PICKER_AUDIT 用例 ' + JSON.stringify(key));
  }
}

export function accountFixture(dir) {
  const folder = path.join(dir, 'test-steam', 'config');
  fs.mkdirSync(folder, { recursive: true });
  fs.writeFileSync(path.join(folder, 'loginusers.vdf'), '"users" { "' + account + '" {"AccountName" "private-one"} "' +
    other + '" {"AccountName" "private-two"} }');
}

export async function checkAccounts(w) {
  const select = w.getByLabel('选择导入账号');
  assert.equal(await select.count(), 0);
  const trigger = w.getByText(/用自己的浏览器导入个人游戏库/);
  await trigger.click();
  await select.waitFor();
  assert.doesNotMatch(await select.evaluate(el => el.outerHTML), /private-|7656\d{13}/);
  assert.equal(await select.locator('option').count(), 3);
  await select.selectOption({ label: '本机账号（76561…5730）' });
  await w.waitForFunction(id => document.querySelector('[aria-label="导入目标 SteamID64"]').value === id, other);
  const input = w.getByLabel('导入目标 SteamID64');
  await input.fill('');
  await trigger.click();
  await select.waitFor({state: 'detached'});
  console.log('PASS S5 deferred and masked account list');
}

export async function checkPickerAudit(ctx) {
  const { w, app, dir, btn, cards, load, shot, snapshot, waitForBatch, openImmersiveCards, inspectCard, immersiveFrame } = ctx;
  const test = key => w.getByTestId(key);
  const cases = process.env.PICKER_AUDIT.split(',');
  const run = key => cases.includes('1') || cases.includes(key);
  const settle = async () => {
    await w.waitForFunction(() => !document.querySelector('.pk-cards.revealing, .pk-cards article[inert], .pk-pack'));
  };
  const bootPicker = async prefs => {
    await w.evaluate(async patch => {
      const api = window.steamPicker;
      const id = (await api.getBootstrap()).activeProfile.id;
      const state = await api.batchCommand(id, {op:'load'});
      await api.batchCommand(id, {op:'prefs', value:{...state.prefs, ...patch}});
    }, { pack:'off', size:3, motion:0, sound:false, lowPerf:false, ...prefs });
    await w.reload();
    await test('picker-page').waitFor();
    await w.evaluate(() => { Math.random = () => 0; });
  };
  if (process.env.PICKER_AUDIT === 'wall') {
    const { checkPosterWall } = await import('./picker-wall.mjs');
    return checkPosterWall({ w, app, dir, btn, load, shot, bootPicker, other: JSON.parse(snapshot(other)) });
  }
  const immersive = async n => {
    const trigger = btn('沉浸开包');
    assert.equal(await trigger.getAttribute('title'), '3D 沉浸撕包 · 当前 ' + n + ' 连');
    await trigger.click();
  };
  const direct = async n => {
    await btn('快速').click();
    if ([1,3,5,10].includes(n)) {
      await w.locator(`.pool-tiers button[data-count="${n}"]`).click();
    } else {
      await btn('抽卡偏好').click();
      await w.getByLabel('自定义抽卡张数（2–10 款）').selectOption(String(n));
      await btn('保存并抽 ' + n + ' 款').click();
    }
  };
  const animateFromLibrary = async () => {
    await test('nav-library').click();
    await test('library-draw-normal').click();
  };
  const draw = async (n = 3) => {
    const grid = w.locator('.pk-cards');
    const previous = await grid.evaluateAll(nodes => nodes[0]?.dataset.batchKey);
    await direct(n);
    // An equally sized old grid can stay visible until the write completes.
    if (previous) await w.waitForFunction(key => {
      const current = document.querySelector('.pk-cards')?.dataset.batchKey;
      return current && current !== key;
    }, previous);
    await waitForBatch(n);
    await settle();
    const latest = (await load()).history[0];
    assert.equal(await grid.getAttribute('data-batch-key'), latest.key);
    return latest;
  };
  const row = key => w.locator('.pk-rule[data-batch-key="' + key + '"]');
  const verifyDetail = async name => {
    await w.waitForFunction(n => document.querySelector('.showcase h1')?.textContent === n, name);
  };
  const ids = () => test('pick-card').evaluateAll(nodes => nodes.map(n => Number(n.dataset.appid)));
  const cancel = async () => {
    await w.keyboard.press('Escape');
    await w.locator('.showcase').waitFor({ state:'detached' });
  };
  const waitChoice = async item => {
    await w.locator('.pk-final h2').filter({hasText:item.name}).waitFor();
    assert.equal((await load()).history[0].chosen, item.id);
  };
  const history = async calendar => {
    await btn('抽卡历史').click();
    const mode = btn(calendar ? '日历' : '最近记录');
    if (await mode.getAttribute('aria-pressed') !== 'true') await mode.click();
  };

  if (run('print')) {
    // Draw through the 18-title fixture. The last wrapper must advertise the
    // remaining games, while "again" continues to describe the requested limit.
    const initial = (await load()).prefs ?? {};
    await bootPicker({pack:'forest', scene:'any', equal:true, cooling:'off', size:1, revealSpeed:0.25});
    const seen = new Set();
    for (const [requested, actual] of [[1,1], [10,10], [10,7]]) {
      if ((await load()).prefs.size !== requested) {
        await btn('抽卡偏好').click();
        await w.getByLabel('自定义抽卡张数（2–10 款）').selectOption(String(requested));
        await btn('保存设置').click();
        await w.locator('dialog').waitFor({state:'detached'});
      }
      await immersive(requested);
      await w.locator('.pk-immersive-overlay').waitFor();
      const batch = (await load()).history[0];
      assert.equal(batch.options.size, requested);
      assert.equal(batch.items.length, actual);
      for (const item of batch.items) seen.add(item.id);
      await openImmersiveCards(batch);
      assert.equal(await immersiveFrame().locator('#againBtn').textContent(), '再来一包（最多 ' + requested + ' 款）');
      await w.locator('.pk-immersive-exit').click();
      await w.locator('.pk-immersive-overlay').waitFor({state:'detached'});
      await waitForBatch(actual);
      assert.deepEqual(await ids(), batch.items.map(item => item.id));
    }
    assert.equal(seen.size, 18);
    await bootPicker({equal:false, cooling:'reduce', ...initial});
    console.log('PASS C039 wrapper front, back, accessible count, next limit and revealed cards (1, 10, last 7)');
  }

  if (run('modes')) {
    const initial = (await load()).prefs ?? {};
    const key = await w.evaluate(async () => 'picker.drawMode.' + (await window.steamPicker.getBootstrap()).activeProfile.id);
    await w.evaluate(key => localStorage.setItem(key, 'immersive'), key);
    await bootPicker({ pack:'balatro', scene:'any', motion:600 });
    const before = (await load()).history.length;
    assert.equal(await btn('正常').getAttribute('aria-pressed'), 'true');
    assert.equal(await w.evaluate(key => localStorage.getItem(key), key), 'normal');
    // Three.js needs WebGL 2. Some desktops lack it even without an explicit no-GPU flag.
    const webgl2 = await w.evaluate(() => {
      const probe = document.createElement('canvas').getContext('webgl2');
      probe?.getExtension('WEBGL_lose_context')?.loseContext();
      return !!probe;
    });
    if (process.env.PICKER_NO_GPU === '1') assert.equal(webgl2, false);
    else if (process.env.PICKER_SWIFTSHADER === '1') assert.equal(webgl2, true);
    // The fallback can mount and release the pack within one frame without WebGL.
    await w.evaluate(() => {
      const phases = window.drawPhases = new Set();
      window.drawObserver = new MutationObserver(() => {
        for (const selector of ['.pk-pack', '.pk-pack[data-ready=true]', '.pk-cards.revealing', '.is-fanning-stage', '.is-just-flipped', '.pk-immersive-overlay']) {
          if (document.querySelector(selector)) phases.add(selector);
        }
      });
      window.drawObserver.observe(document.querySelector('.pk-page'), { subtree:true, childList:true, attributes:true });
    });
    await test('draw-btn').click();
    await waitForBatch(3);
    await settle();
    const phases = await w.evaluate(() => {
      const phases = [...window.drawPhases];
      window.drawPhases.clear();
      return phases;
    });
    assert.ok(phases.includes('.pk-pack'));
    assert.equal(phases.includes('.pk-pack[data-ready=true]'), webgl2, 'normal pack readiness must match WebGL 2 support');
    assert.ok(phases.includes('.is-fanning-stage') && phases.includes('.is-just-flipped'));
    assert.ok(!phases.includes('.pk-immersive-overlay'));
    const normal = (await load()).history;
    assert.equal(normal.length, before + 1);
    await direct(3);
    await w.waitForFunction(key => {
      const current = document.querySelector('.pk-cards')?.dataset.batchKey;
      return current && current !== key;
    }, normal[0].key);
    assert.equal((await load()).history.length, before + 2);
    assert.deepEqual(await w.evaluate(() => {
      window.drawObserver.disconnect();
      return [...window.drawPhases];
    }), []);
    await test('draw-immersive').press('Space');
    await w.locator('.pk-immersive-frame').waitFor();
    await w.locator('.pk-immersive-exit').click();
    await w.locator('.pk-immersive-overlay').waitFor({state:'detached'});
    assert.equal((await load()).history.length, before + 3);
    assert.equal(await btn('快速').getAttribute('aria-pressed'), 'true');
    assert.equal(await w.evaluate(key => localStorage.getItem(key), key), 'quick');
    await bootPicker(initial);
    assert.equal(await btn('快速').getAttribute('aria-pressed'), 'true');
    console.log('PASS normal pack and flip, instant draw, one-off immersive keyboard action, saved mode migration',
      webgl2 ? '(WebGL 2)' : '(fallback)');
  }

  if (run('journal')) {
    const { checkJournal } = await import('./picker-journal.mjs');
    const journal = await checkJournal({ w, app, bootPicker, btn, draw, load, shot });
    if (process.env.PICKER_AUDIT === 'journal') return journal;
  }

  if (run('pool')) {
    await bootPicker({pack:'forest', scene:'any'});
    const banner = w.locator('.pool-banner');
    await banner.waitFor();
    const before = (await load()).history.length;
    assert.equal(await banner.locator('.pool-markers button').count(), 14);
    assert.equal(await banner.getAttribute('data-pool'), 'daily_fortune');
    const wall = banner.locator('.poster-wall');
    const reduced = await w.evaluate(() => matchMedia('(prefers-reduced-motion: reduce)').matches);
    const checkTracks = async paused => {
      const state = await wall.evaluate(el => ({
        hidden: document.hidden,
        tracks: [...el.querySelectorAll('.wall-track')].map(track => track.getAnimations()[0]?.playState),
      }));
      assert.deepEqual(state.tracks, reduced ? [] : Array(3).fill(paused || state.hidden ? 'paused' : 'running'));
    };
    assert.equal(await wall.getAttribute('data-wall-mode'), reduced ? 'static' : 'scroll');
    assert.equal(await wall.locator('.pool-print').count(), reduced ? 9 : 18);
    assert.equal(await wall.locator('[data-wall-clone="1"]').count(), reduced ? 0 : 18);
    await checkTracks(false);
    await btn('外观').click();
    await w.locator('.pk-appearance:popover-open').waitFor();
    await checkTracks(true);
    await w.keyboard.press('Escape');
    await w.locator('.pk-appearance:popover-open').waitFor({ state:'hidden' });
    await checkTracks(false);
    // This dialog is rendered outside the picker. The desktop fixture intercepts the update request.
    await w.getByRole('button', { name:/^检查更新，当前版本/ }).click();
    await w.getByRole('dialog', { name:'检查更新失败' }).waitFor();
    await checkTracks(true);
    await w.keyboard.press('Escape');
    await w.locator('dialog:modal').waitFor({ state:'detached' });
    await checkTracks(false);
    await btn('卡池目录').click();
    await checkTracks(true);
    await w.locator('dialog:modal [data-pool-id="stock"]').click();
    await w.locator('.pool-banner[data-pool="stock"]').waitFor();
    await checkTracks(false);
    const previous = btn('上一个卡池');
    await previous.focus();
    await w.keyboard.press('Space');
    await w.locator('.pool-banner[data-pool="any"]').waitFor();
    assert.ok(await previous.evaluate(el => el === document.activeElement));
    await btn('卡池详情与概率公示').click();
    assert.deepEqual(await w.locator('dialog:modal .pool-rates td').allTextContents(),
      ['1.0%', '4.0%', '13.0%', '32.0%', '50.0%']);
    assert.equal(await w.locator('.pool-leaders li').count(), 4);
    await checkTracks(true);
    await w.keyboard.press('Escape');
    await w.locator('dialog').waitFor({state:'detached'});
    assert.ok(await btn('卡池详情与概率公示').evaluate(el => el === document.activeElement));
    assert.equal(await w.locator('#confession-hint').innerText(), '跳过游戏的趣味规则');
    await btn('赛博忏悔录').click();
    await checkTracks(true);
    await w.locator('dialog:modal .pool-confession-intro button').click();
    await w.getByRole('dialog',{name:'抽卡历史'}).waitFor();
    await checkTracks(true);
    await w.keyboard.press('Escape');
    await w.locator('dialog').waitFor({state:'detached'});
    await checkTracks(false);
    assert.equal((await load()).history.length, before);
    console.log('PASS poster wall pauses inside and outside the picker, resumes without drawing');
    const ten = await draw(10);
    const confirmations = await w.locator('.pk-confirm-card').evaluateAll(nodes =>
      nodes.map(node => [node.textContent, node.getAttribute('aria-label')]));
    assert.deepEqual(confirmations, ten.items.map(item => ['就玩这款', '就玩这款 ' + item.name]));
    for (const index of [1, 9]) await w.locator('.pk-pick').nth(index).click();
    await w.waitForFunction(() => document.querySelectorAll('.pk-pick[aria-pressed=true]').length === 2);
    await direct(1);
    await w.locator('.pk-decision [aria-live]').filter({hasText:'当前已锁定 2 张，可先解锁或选更多张数'}).waitFor();
    assert.equal((await load()).history[0].key, ten.key);
    const three = await draw();
    assert.deepEqual(three.items.slice(0,2), [ten.items[9], ten.items[1]]);
    assert.deepEqual(three.locks, [ten.items[1].id,ten.items[9].id]);
    assert.ok(!ten.items.some(item => item.id === three.items[2].id));
    await btn('换卡池').click();
    await banner.waitFor();
    assert.ok(await banner.evaluate(el => el === document.activeElement));
    await btn('返回本批').click();
    assert.ok(await w.locator('.pk-stage').evaluate(el => el === document.activeElement));
    assert.deepEqual(await ids(), three.items.map(item => item.id));
    await btn('全部解锁').click();
    await w.waitForFunction(() => !document.querySelector('.pk-pick[aria-pressed=true]'));
    const four = await draw(4);
    assert.equal(four.options.size,4);
    assert.equal((await load()).history.length, before + 3);
    const one = await draw(1);
    const redraw = await draw(1);
    assert.notEqual(redraw.items[0].id, one.items[0].id);
    assert.deepEqual(await ids(), [redraw.items[0].id]);
    assert.equal((await load()).history.length, before + 5);
    console.log('PASS pool directory, native dialogs, confirmation text, 10 → 3 locks, blocked downsize, custom draw and redraw');
  }

  if (run('draft')) {
    // A negative vote is ignored in equal mode, then applies again in smart mode.
    const initial = (await load()).prefs ?? {};
    await bootPicker({pack:'forest', scene:'any', equal:true, cooling:'off', votes:{any:{[gameId]:-1}}});
    const original = await draw();
    assert.equal(original.items[0].id, gameId);
    for (const i of [0,1]) await w.locator('.pk-pick').nth(i).click();
    await w.waitForFunction(() => document.querySelectorAll('.pk-pick[aria-pressed=true]').length === 2);
    await btn('抽卡偏好').click();
    const count = w.getByLabel('自定义抽卡张数（2–10 款）');
    await count.selectOption('2');
    assert.equal(await btn('保存并抽 2 款').isDisabled(), true);
    await w.getByLabel('抽卡方式').selectOption('smart');
    await w.getByText('有 1 款锁定的游戏不符合新条件，本次不保留。').waitFor();
    assert.equal(await btn('保存并抽 2 款').isEnabled(), true);
    await count.selectOption('3');
    await btn('保存并抽 3 款').click();
    await w.locator('dialog').waitFor({state:'detached'});
    await waitForBatch(3);
    const state = await load();
    const latest = state.history[0];
    assert.equal(state.history[1].key, original.key);
    assert.deepEqual(state.history[1].locks, original.items.slice(0,2).map(item => item.id));
    assert.equal(latest.options.equal, false);
    assert.equal(latest.items.length, 3);
    assert.deepEqual(latest.locks, [original.items[1].id]);
    assert.deepEqual(latest.items[1], original.items[1]);
    assert.ok(!latest.items.some(item => item.id === gameId));
    assert.deepEqual(await ids(), latest.items.map(item => item.id));
    await immersive(3);
    const exit = w.locator('.pk-immersive-exit');
    await exit.waitFor();
    const pack = (await load()).history[0];
    assert.notEqual(pack.key, latest.key);
    assert.deepEqual(pack.locks, latest.locks);
    assert.deepEqual(pack.items[1], latest.items[1]);
    assert.ok(!pack.items.some(item => item.id === gameId));
    await openImmersiveCards(pack);
    await exit.click();
    await w.locator('.pk-immersive-overlay').waitFor({state:'detached'});
    await waitForBatch(3);
    assert.deepEqual(await ids(), pack.items.map(item => item.id));
    assert.equal(await btn('快速').getAttribute('aria-pressed'), 'true');
    await bootPicker({equal:false, votes:{}, cooling:'reduce', ...initial});
    console.log('PASS draft rules, eligible locks and identical stored, immersive and quick results');
  }

  if (run('visual')) {
    const { checkPickerVisuals } = await import('./picker-visuals.mjs');
    await checkPickerVisuals({ ...ctx, draw, bootPicker, history });
  }

  const installSample = async () => {
    const steamRoot = path.join(dir, 'test-steam');
    fs.mkdirSync(path.join(steamRoot,'steamapps'), {recursive:true});
    for (const {appid} of JSON.parse(snapshot(account)).apps) {
      fs.writeFileSync(path.join(steamRoot,'steamapps','appmanifest_' + appid + '.acf'),
        '"AppState" {"appid" "' + appid + '" "StateFlags" "4" "SizeOnDisk" "1048576"}');
    }
    assert.ok(await w.evaluate(async root => {
      await window.steamPicker.updateSettings({steamRootOverride:root});
      return (await window.steamPicker.scanInstall()).install.ok;
    }, steamRoot));
  };

  if (run('immersive')) {
    const start = async () => {
      await bootPicker({pack:'forest'});
      await immersive(3);
      await w.locator('.pk-immersive-overlay').waitFor();
      const source = (await load()).history[0];
      await openImmersiveCards(source);
      const stage = immersiveFrame();
      await stage.locator('#againBtn').waitFor({timeout:16000});
      await inspectCard(stage.locator('[data-card-id="steam-' + source.items[0].id + '"]'));
      const actions = w.getByRole('region', {name:'当前检视游戏操作'});
      await actions.waitFor();
      const inspect = async () => {
        await actions.getByRole('button', {name:'详情',exact:true}).click();
        await verifyDetail(source.items[0].name);
      };
      await inspect();
      return {source, inspect, actions};
    };
    for (const installed of [false,true]) {
      if (installed) await installSample();
      const {source, inspect, actions} = await start();
      const target = source.items[installed ? 1 : 0];
      if (installed) {
        await w.keyboard.press('ArrowRight');
        await verifyDetail(target.name);
        await cancel();
        await actions.waitFor();
        assert.equal(await actions.locator('.pk-immersive-zoom-title').innerText(), source.items[0].name);
        assert.ok(!(await load()).history[0].chosen);
        await inspect();
        await w.keyboard.press('ArrowRight');
        await verifyDetail(target.name);
      }
      await w.locator('.showcase .sc-primary').click();
      await w.locator('.pk-immersive-overlay').waitFor({state:'detached'});
      await waitChoice(target);
      await btn(installed ? '启动游戏' : '安装游戏').click();
      await w.getByText(installed ? '已向 Steam 发送启动请求' : '已向 Steam 发送安装请求', {exact:true}).first().waitFor();
      const urls = await app.evaluate(() => globalThis.testUrls.splice(0));
      assert.deepEqual(urls, ['steam://' + (installed ? 'rungameid' : 'install') + '/' + target.id]);
      const result = (await load()).history[0];
      assert.equal(result.key, source.key);
      if (installed) assert.equal(result.launched, target.id);
      else assert.ok(!result.launched);
      await shot('audit-confirm-' + (installed ? 'next' : 'direct'));
    }
    console.log('PASS I1 immersive direct install, cancel, next-card confirmation and launch');
  }

  if (run('group')) {
    const names = ['测试甲组','测试乙组','测试丙组'];
    await w.evaluate(async ({names,gameId}) => {
      const api = window.steamPicker;
      const id = (await api.getBootstrap()).activeProfile.id;
      for (const [i, name] of names.entries()) {
        await api.groups(id,{op:'save',group:{id:0,name,mode:'manual',members:i ? [] : [gameId],
          tags:[],exclude:[],match:'all',developers:[],publishers:[]}});
      }
    }, {names, gameId});
    await bootPicker({});
    await test('nav-library').click();
    await test('library-search').fill(String(gameId));
    await test('library-draw-normal').click();
    await waitForBatch(1);
    await w.locator('.pk-pick').first().click({button:'right'});
    await w.getByText('管理手动分组',{exact:true}).click();
    // The checkbox is controlled by the asynchronous IPC save, not the click.
    await w.getByLabel(names[1]).click();
    await w.getByLabel(names[1]).and(w.locator(':checked:enabled')).waitFor();
    assert.deepEqual((await load()).groups.find(g => g.name === names[1]).members, [gameId]);
    await w.keyboard.press('Escape');
    await test('return-library').click();
    const select = w.getByLabel('游戏库分组', {exact:true});
    await select.and(w.locator(':enabled')).waitFor();
    const game = test('game-card-' + gameId).or(test('game-row-' + gameId));
    await game.click({button:'right'});
    await btn('保存归属').waitFor();
    for (const name of names.slice(0,2)) assert.ok(await w.getByLabel(name).isChecked(),name);
    await w.getByLabel(names[2]).check();
    await btn('保存归属').click();
    await btn('保存归属').waitFor({state:'hidden'});
    const groups = (await load()).groups.filter(g => names.includes(g.name));
    assert.deepEqual(groups.map(g => g.members), [[gameId], [gameId], [gameId]]);
    await test('library-search').fill('');
    for (const group of groups) {
      assert.ok((await select.innerText()).includes(group.name + ' · 1'));
      await select.selectOption(String(group.id));
      await test('library-draw-normal').click();
      await waitForBatch(1);
      assert.deepEqual(await ids(), [gameId]);
      await test('return-library').click();
      await select.and(w.locator(':enabled')).waitFor();
    }
    console.log('PASS I2 refreshed memberships, counts and scoped draws');
  }

  if (run('history')) {
    await bootPicker({});
    const first = await draw();
    await w.locator('.pk-pick').first().click();
    await direct(3);
    await waitForBatch(3, first.items[1].name);
    const current = (await load()).history[0];
    assert.equal(first.items[0].id, current.items[0].id);
    assert.notEqual(first.items[1].id, current.items[1].id);
    await test('pick-card').nth(1).hover();
    await w.locator('.pk-confirm-card').nth(1).click();
    await waitChoice(current.items[1]);
    await btn('返回本批').click();
    for (const calendar of [false,true]) {
      await history(calendar);
      await row(first.key).locator('.pk-tags button').first().click();
      await verifyDetail(first.items[0].name);
      assert.equal(await w.locator('.showcase .sc-primary').count(), 0);
      await w.keyboard.press('ArrowRight');
      await verifyDetail(first.items[1].name);
      await cancel();
      assert.equal((await load()).history[0].chosen, current.items[1].id);
      assert.deepEqual(await ids(), current.items.map(g => g.id));
    }
    await history(false);
    await row(first.key).locator('.pk-outline').click();
    await waitForBatch(3, current.items[1].name);
    await test('pick-card').first().hover();
    await w.locator('.pk-confirm-card').first().click();
    await w.locator('.pk-final').waitFor();
    const checked = (await load()).history;
    assert.equal(checked.find(h => h.key === first.key).chosen, first.items[0].id);
    assert.equal(checked.find(h => h.key === current.key).chosen, current.items[1].id);
    console.log('PASS I3 shared locked card, recent and calendar, explicit restoration');
  }

  if (ctx.critical) {
    const { checkPendingCommands } = await import('./picker-critical.mjs');
    await checkPendingCommands({ ...ctx, bootPicker, direct, ids, installSample });
  }

  if (run('flip')) {
    for (const action of ['r', 'button', 'Escape', 'auto']) {
      await bootPicker({motion:600, revealSpeed:0.25});
      const previous = (await load()).history.length;
      await animateFromLibrary();
      await w.locator('.pk-cards.is-fanning-stage').waitFor();
      if (action === 'button') await btn('帮我决定').click();
      else if (action !== 'auto') await w.keyboard.press(action);
      await waitForBatch(3);
      assert.equal(await w.locator('.pk-cards [inert], .pk-cards .is-back-facing').count(), 0);
      assert.equal((await load()).history.length, previous + 1);
      if (action === 'r' || action === 'button') await btn('取消选择').click();
      await w.locator('.pk-pick').first().click();
      await w.locator('.pk-pick[aria-pressed=true]').waitFor();
      assert.equal((await load()).history.length, previous + 1);
    }
    console.log('PASS I5 0.25x flips with R, button, Esc and automatic completion');
  }

  if (run('undo')) {
    await bootPicker({});
    const sample = await draw();
    await w.evaluate(async batch => {
      const api = window.steamPicker;
      const id = (await api.getBootstrap()).activeProfile.id;
      for (let n = 201; n > 0; n--) {
        await api.batchCommand(id, {op:'batch', shown:batch.items.map(x => x.id),
          batch:{...batch, key:'undo-' + n, locks:[batch.items[0].id]}});
      }
    }, sample);
    await bootPicker({});
    for (const n of [199, 200, 201]) {
      await history(true);
      // A refill pushes the same original batch down exactly one position.
      // The calendar keeps the page selected on the previous visit.
      await w.locator('.pk-rule[data-batch-key]').first().waitFor();
      const pageNumber = w.getByText(/^第 \d+ 页$/);
      let page = Number((await pageNumber.textContent()).match(/\d+/)[0]);
      while (page < Math.ceil(n / 50)) {
        await btn('下一页').click();
        await w.getByText('第 ' + ++page + ' 页', {exact:true}).waitFor();
      }
      const target = row('undo-199');
      await target.waitFor();
      assert.equal(await target.evaluate(el => [...document.querySelectorAll('.pk-rule[data-batch-key]')].indexOf(el)), (n - 1) % 50);
      await target.locator('.pk-outline').click();
      await target.waitFor({state:'detached'});
      await waitForBatch(3);
      const original = sample.items.map(item => item.id);
      assert.deepEqual(await ids(), original);
      const seen = w.locator('.pk-main footer span');
      const counter = await seen.textContent();
      await w.locator('.pk-pick').nth(1).click({button:'right'});
      await btn('本轮跳过').click();
      await waitForBatch(3, sample.items[1].name);
      await w.locator('.pk-decision .pk-undo').waitFor();
      const replacement = (await load()).history[0].key;
      await w.keyboard.press('Control+z');
      await w.locator('.pk-undo').waitFor({state:'detached'});
      await waitForBatch(3);
      assert.deepEqual(await ids(), original);
      assert.equal(await seen.textContent(), counter);
      assert.equal(await test('pick-card').first().getAttribute('data-locked'), 'true');
      await history(false);
      await row(replacement).locator('.pk-outline').click();
      await row(replacement).waitFor({state:'detached'});
      await waitForBatch(3, sample.items[1].name);
    }
    console.log('PASS I4 199/200/201 skip, refill, Ctrl+Z, locks, counter and navigation');
  }

  if (run('focus')) {
    await bootPicker({});
    await draw();
    const trigger = w.locator('.pk-details').first();
    await test('pick-card').first().hover();
    await trigger.focus();
    await w.mouse.move(1,1);
    assert.ok(await trigger.evaluate(el => el === document.activeElement));
    await w.keyboard.press('Enter');
    await w.locator('.showcase').waitFor();
    await cancel();
    const focus = await trigger.evaluate(el => document.activeElement === el ? 'trigger' :
      document.activeElement?.tagName + '.' + document.activeElement?.className);
    assert.equal(focus, 'trigger', 'Esc must restore the card detail trigger, got ' + focus);
    console.log('PASS V3 return focus to card');
  }
  if (run('backs')) {
    const themes = {forest:'暮色', prism:'极光', balatro:'像素', endfield:'终末', rhine:'莱茵', apple:'流体'};
    const check = (theme, batch, images) => {
      assert.deepEqual(batch.items.map(i => i.rarity).sort(), ['N', 'R', 'SR', 'SSR', 'UR']);
      for (const {id, rarity} of batch.items) {
        const image = images[id];
        assert.ok(image, theme + ' missing back for ' + id);
        if (theme !== 'forest' && theme !== 'prism') {
          assert.doesNotMatch(image, /card-back-(compass|emperor)/, theme);
        } else {
          const print = rarity === 'UR' ? 'emperor' : 'compass';
          assert.match(image.split(',')[0], new RegExp('card-back-' + print + '[.]webp'), theme + ' ' + rarity);
        }
      }
    };
    // Five consecutive rolls cover all grades, regardless of where sampling starts.
    await bootPicker({size:5, motion:600, revealSpeed:0.25});
    await w.evaluate(() => {
      const rolls = [0.75, 0.3, 0, 0.02, 0.1];
      let i = 0;
      Math.random = () => rolls[i++ % rolls.length];
    });
    await animateFromLibrary();
    await w.locator('.pk-cards.is-fanning-stage').waitFor();
    const normal = (await load()).history[0];
    const backs = await test('pick-card').evaluateAll((nodes, keys) => {
      const original = document.body.dataset.theme;
      try {
        return keys.map(theme => {
          document.body.dataset.theme = theme;
          return [theme, Object.fromEntries(nodes.map(n => [n.dataset.appid,
            getComputedStyle(n.querySelector('.pk-card-back')).backgroundImage]))];
        });
      } finally { document.body.dataset.theme = original; }
    }, Object.keys(themes));
    for (const [theme, images] of backs) check(theme, normal, images);
    await w.evaluate(async () => {
      for (const print of ['compass', 'emperor']) {
        const image = new Image();
        image.src = './fx-assets/card-back-' + print + '.webp';
        await image.decode();
        if (image.naturalWidth * 3 !== image.naturalHeight * 2) throw Error('Invalid aspect ratio ' + print);
      }
    });
    await shot('backs-normal');
    await w.keyboard.press('Escape');
    await waitForBatch(5);
    await immersive(5);
    await w.locator('.pk-immersive-overlay').waitFor();
    const batch = (await load()).history[0];
    const stage = immersiveFrame();
    for (const [theme, name] of Object.entries(themes)) {
      await w.locator('.pk-immersive-switcher').getByRole('button', {name, exact:true}).click();
      await stage.locator('html[data-pack-theme="' + theme + '"]').waitFor();
      if (theme === 'forest') {
        await stage.locator('#grabZone[aria-label^="卡包内有 5 款游戏"]').waitFor({state:'attached'});
        await stage.locator('#shakeBtn').click();
        await stage.locator('#gestureHint').filter({hasText:'本批最高卡面等级 UR'}).waitFor();
        // Wait for the iframe to paint the updated hint before capturing the host surface.
        await stage.locator('#gestureHint').evaluate(() => new Promise(done =>
          requestAnimationFrame(() => requestAnimationFrame(done))));
        await shot('peek-' + theme);
      }
      await openImmersiveCards(batch);
      const images = await stage.locator('.card[data-card-id]').evaluateAll(nodes =>
        Object.fromEntries(nodes.map(n => [n.dataset.cardId.slice('steam-'.length),
          getComputedStyle(n.querySelector('.card-back')).backgroundImage])));
      check(theme, batch, images);
      await stage.locator('#againBtn').waitFor({timeout:16000});
      await shot('backs-' + theme);
      assert.equal(await stage.locator('#againBtn').innerText(), '再来一包（最多 5 款）');
      if (await stage.locator('#flipAllBtn').isVisible()) await stage.locator('#flipAllBtn').click();
      const faces = stage.locator('.card[data-card-id].front-visible');
      await faces.nth(4).waitFor();
      const displayed = await faces.evaluateAll(nodes => nodes.map(el => ({
        id: Number(el.dataset.cardId.slice('steam-'.length)),
        label: el.getAttribute('aria-label'), text: el.querySelector('.card-face').innerText,
        mark: el.querySelector('.ap-badge')?.innerText,
      })));
      for (const { id, rarity } of batch.items) {
        const card = displayed.find(c => c.id === id);
        assert.ok(card?.label.includes('，' + rarity), theme + ' ' + rarity);
        assert.doesNotMatch(card.text, /\b(undefined|null|NaN)\b/, theme);
        if (theme === 'apple') {
          assert.equal(card.mark, {N:'◆', R:'◆◆', SR:'◆◆◆', SSR:'★★★', UR:'✦✦✦'}[rarity]);
        }
      }
      if (theme === 'apple') await shot('faces-apple');
    }
    await w.locator('.pk-immersive-exit').click();
    assert.deepEqual((await load()).history[0], batch);
    console.log('PASS C030/C038 backs, faces, peek and next pack size, 6 themes x 5 grades, unchanged batch');
  }

  if (run('scene')) {
    await app.evaluate(({BrowserWindow}) => BrowserWindow.getAllWindows()[0].setSize(1080,680));
    const quote = () => w.locator('.pk-scene-quote').innerText();
    const tip = w.locator('.ht-popover:popover-open');
    const closeTip = async () => {
      await w.keyboard.press('Escape');
      await tip.waitFor({state:'hidden'});
    };
    const fits = async locator => assert.ok(await locator.evaluate(el => {
      const r = el.getBoundingClientRect();
      return r.left >= 0 && r.top >= 0 && r.right <= innerWidth + 1 && r.bottom <= innerHeight + 1 &&
        el.scrollWidth <= el.clientWidth + 1;
    }), await locator.innerText());
    for (const pack of ['forest','prism','balatro','endfield','rhine','apple']) {
      await bootPicker({pack, scene:'any', lowPerf:pack === 'apple'});
      // The daily caption is fixed. Exercise the rotating bag on the second poster.
      await w.locator('.pool-markers').getByRole('button', {name:'万游归藏'}).click();
      await w.locator('.pool-banner[data-pool=any]').waitFor();
      await fits(w.locator('.pool-banner'));
      await fits(w.locator('.pool-quote'));
      assert.equal(await w.locator('.pool-tiers button').count(), 4);
      await fits(btn('快捷键与帮助'));
      await shot('scene-idle-' + pack);
      await btn('快捷键与帮助').click();
      await w.getByRole('dialog',{name:'键盘快捷键'}).waitFor();
      await w.keyboard.press('Escape');
      const first = await draw();
      const a = await quote();
      await w.locator('.pk-scene-banner[data-variant=compact]').waitFor();
      await fits(w.locator('.pk-scene-banner'));
      await fits(test('draw-btn'));
      await shot('scene-result-' + pack);
      if (pack === 'forest') {
        await test('draw-btn').click();
        await waitForBatch(3,first.items[1].name);
        await settle();
        const b = await quote();
        assert.notEqual(a,b);
        await btn('上一批').click();
        assert.equal(await quote(),a);
        await btn('下一批').click();
        assert.equal(await quote(),b);
        await test('enter-minimal').click();
        await test('minimal-search').waitFor();
        await test('enter-full').click();
        await test('picker-page').waitFor();
        assert.equal(await quote(),b);
      }
      await history(true);
      await btn('日历统计说明').click();
      await tip.waitFor();
      await fits(tip);
      await shot('scene-tip-' + pack);
      await closeTip();
      await test('history-calendar').waitFor();
      await w.keyboard.press('Escape');
      await test('history-calendar').waitFor({state:'detached'});
      console.log('PASS C033 scene, batch, help and calendar', pack);
    }
    await test('nav-sync').click();
    await test('sync-tab-all').click();
    const trust = test('trust-playtime-toggle');
    const original = await trust.isChecked();
    const trigger = btn('家庭共享时长说明');
    await trigger.click();
    await tip.waitFor();
    await fits(tip);
    await tip.locator('p').first().click();
    assert.equal(await trust.isChecked(),original,'reading the explanation never changes consent');
    await trigger.click();
    assert.equal(await tip.count(),0,'second click on ? closes the tip');
    assert.equal(await trust.isChecked(),original);
    await trigger.focus();
    await w.keyboard.press('Enter');
    await tip.waitFor();
    await closeTip();
    assert.ok(await trigger.evaluate(el => el === document.activeElement),'keyboard help keeps focus');
    await btn('批量导入格式说明').click();
    await tip.waitFor();
    await fits(tip);
    await closeTip();
    await test('nav-library').click();
    await test('library-tab-overview').click();
    await w.getByRole('region',{name:'吃灰游戏'}).waitFor();
    await test('library-tab-list').click();
    await test('game-card-383870').click();
    await w.locator('.showcase aside button').last().click();
    await btn('名称显示优先顺序').click();
    await tip.waitFor();
    await closeTip();
    assert.ok(await w.locator('.drawer').isVisible(), 'Escape keeps the underlying game drawer open');
    await w.locator('.drawer-close').click();
    await w.locator('.drawer').waitFor({state:'hidden'});
    console.log('PASS C033 help toggles, playtime consent, library overview and nested dismissal');
  }

  if (run('alias')) {
    await w.evaluate(sample => window.steamPicker.importSnapshot(sample), snapshot(other));
    await w.reload();
    await test('nav-sync').click();
    await test('sync-tab-all').click();
    await test('alias-import-text').fill('appid,name_zh\n383870,合成别名勿串档');
    await test('alias-preview-button').click();
    await test('alias-import-button').and(w.locator(':enabled')).waitFor();
    const active = () => w.evaluate(async () => (await window.steamPicker.getBootstrap()).activeProfile.id);
    const before = await active();
    await btn('切换到此档案').click();
    await w.waitForFunction(() => document.querySelector('[data-testid="alias-import-text"]')?.value === '');
    assert.notEqual(await active(), before);
    assert.ok(await test('alias-import-button').isDisabled());
    assert.equal(await test('alias-preview').count(), 0);
    console.log('PASS S3 account change discarded alias preview');
  }

  if (ctx.critical || run('ownership')) {
    const { checkOwnership } = await import('./picker-ownership.mjs');
    await checkOwnership({ ...ctx, bootPicker, draw, ids });
  }
}
