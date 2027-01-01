import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

export function criticalEntry(root, dir) {
  const fixture = path.join(dir, 'test-app');
  const { name, version } = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
  fs.mkdirSync(fixture);
  fs.writeFileSync(path.join(fixture, 'package.json'), JSON.stringify({ name, version, main:'entry.cjs' }));
  const entry = path.join(root, 'scripts', 'picker-fixture.cjs');
  fs.writeFileSync(path.join(fixture, 'entry.cjs'), 'require(' + JSON.stringify(entry) + ');');
  return fixture;
}

export async function checkPendingCommands({ w, app, btn, bootPicker, direct, ids, load, waitForBatch, installSample }) {
  const arm = op => app.evaluate((_, op) => {
    const fixture = globalThis.pickerFixture;
    fixture.writes = [];
    fixture.hold = op;
  }, op);
  const release = () => app.evaluate(() => {
    globalThis.pickerFixture.release();
    return globalThis.pickerFixture.writes.slice();
  });

  await bootPicker({ scene:'any', pack:'forest', equal:true, lowPerf:true, cooling:'off', votes:{} });
  const before = (await load()).history.length;
  const expectFailure = op => app.evaluate((_, op) => { globalThis.pickerFixture.rejectNext = op; }, op);
  await w.locator('.al-today .al-date').waitFor();
  await expectFailure('picker:almanac');
  await w.reload();
  await w.locator('.al-today [role="status"]').filter({ hasText:'黄历暂不可用' }).waitFor();
  assert.equal(await w.locator('.pool-banner .talisman, .al-today .al-line button').count(), 0);
  assert.match(await w.locator('.al-today .bl-count').innerText(), /完全随机/);
  assert.ok(await btn('完整黄历与概率').isEnabled());
  console.log('PASS almanac failure hides suggestions and seal, keeps draw summary and odds');

  const next = btn('下一个卡池');
  await w.locator('.pool-banner[data-pool="daily_fortune"]').waitFor();
  await next.click();
  await w.locator('.pool-banner[data-pool="any"]').waitFor();
  await next.focus();
  await arm('prefs');
  await w.keyboard.press('Space');
  await w.locator('.pool-next[aria-disabled="true"]').waitFor();
  for (let i = 0; i < 4; i++) await w.keyboard.press('Space');
  assert.equal(await w.locator('.pool-tiers button:disabled').count(), 4);
  assert.deepEqual(await release(), ['prefs']);
  await w.locator('.pool-banner[data-pool="stock"]').waitFor();
  assert.ok(await next.evaluate(node => node === document.activeElement));
  assert.equal((await load()).history.length, before);
  await btn('上一个卡池').click();
  await w.locator('.pool-banner[data-pool="any"]').waitFor();

  await arm('batch');
  await direct(3);
  await w.locator('.pool-tiers button:disabled').first().waitFor();
  await w.keyboard.press('Space');
  assert.equal((await load()).history.length, before);
  assert.deepEqual(await release(), ['batch']);
  await waitForBatch(3);
  const original = await load();
  assert.equal(original.history.length, before + 1);
  assert.deepEqual(await ids(), original.history[0].items.map(item => item.id));
  console.log('PASS pending pool change and draw, repeated Space, focus and one batch');

  await btn('抽卡偏好').click();
  const count = w.getByLabel('自定义抽卡张数（2–10 款）');
  const mode = w.getByLabel('抽卡方式');
  await mode.selectOption('smart');
  await count.selectOption('4');
  await app.evaluate(() => {
    globalThis.pickerFixture.writes = [];
    globalThis.pickerFixture.rejectNext = 'batch';
  });
  const save = btn('保存并抽 4 款');
  await save.click();
  await w.getByText(/抽卡未保存，已保留原结果，请重试。.*模拟抽卡写入失败/).first().waitFor();
  const failed = await load();
  assert.deepEqual(failed.prefs, original.prefs);
  assert.deepEqual(failed.history, original.history);
  assert.deepEqual(failed.recent, original.recent);
  assert.equal(await mode.inputValue(), 'smart');
  assert.equal(await count.inputValue(), '4');
  await save.click();
  await waitForBatch(4);
  const saved = await load();
  assert.equal(saved.history.length, before + 2);
  assert.equal(saved.prefs.size, 4);
  assert.equal(saved.prefs.equal, false);
  assert.deepEqual(await ids(), saved.history[0].items.map(item => item.id));
  assert.deepEqual(await app.evaluate(() => globalThis.pickerFixture.writes), ['batch', 'batch']);
  console.log('PASS rejected write leaves the old batch and editable draft, retry commits once');

  const themes = ['forest', 'prism', 'balatro', 'endfield', 'rhine', 'apple'];
  for (const theme of [...themes.slice(1), themes[0]]) {
    await btn('外观').click();
    await w.locator('.pk-theme-bar button').nth(themes.indexOf(theme)).click();
    await w.locator('html[data-theme="' + theme + '"]').waitFor();
    if (await w.locator('.pk-appearance:popover-open').count()) await w.keyboard.press('Escape');
    assert.deepEqual((await load()).history, saved.history);
    assert.deepEqual(await ids(), saved.history[0].items.map(item => item.id));
  }
  console.log('PASS switching all six themes preserves the current cards, grades and history');

  await btn('抽卡历史').click();
  await btn('回顾').click();
  await w.locator('.hr-funnel').waitFor();
  await expectFailure('picker:activity-report');
  await btn('本月').press('Enter');
  await w.locator('.hr-blank[role="alert"]').filter({ hasText:'模拟读取失败' }).waitFor();
  await btn('重试').press('Enter');
  await w.locator('.hr-funnel').waitFor();
  assert.ok(await btn('本月').evaluate(el => el === document.activeElement), 'Retry should focus the selected unit');
  await btn('最近记录').click();
  await w.keyboard.press('Escape');
  await w.locator('dialog:modal').waitFor({ state:'hidden' });
  assert.deepEqual((await load()).history, saved.history);
  console.log('PASS failed monthly report, keyboard retry and preserved period focus');

  const current = saved.history[0];
  const originalIds = current.items.map(item => item.id);
  const card = w.getByTestId('pick-card');
  const pick = w.locator('.pk-confirm-card').first();
  const undo = w.locator('.pk-undo');
  await arm('batch');
  await w.locator('.pk-pick').nth(1).click({ button:'right' });
  await btn('本轮跳过').click();
  await w.locator('.pk-actions button.pk-outline:disabled').first().waitFor({state:'attached'});
  assert.ok(await pick.isDisabled(), 'Confirm must not discard undo during replacement');
  await pick.evaluate(node => node.click());
  await btn('抽卡历史').click();
  assert.ok(await btn('当前批次').isDisabled(), 'History may be read but not restored during a write');
  await btn('当前批次').evaluate(node => node.click());
  await w.keyboard.press('Escape');
  assert.deepEqual(await release(), ['batch']);
  await waitForBatch(4, current.items[1].name);
  await undo.waitFor();
  const replacement = await load();
  assert.equal(replacement.history.length, saved.history.length + 1);
  assert.ok(!(await ids()).includes(originalIds[1]));

  await expectFailure('prefs');
  await btn('抽卡历史').click();
  await w.locator('[data-batch-key="' + original.history[0].key + '"] .pk-outline').click();
  await w.getByText(/未能恢复这一批，请重试。.*模拟恢复写入失败/).first().waitFor();
  await w.keyboard.press('Escape');
  await expectFailure('choose');
  await card.first().hover();
  await pick.click();
  await w.getByText(/选择未保存，请重试。.*模拟确认写入失败/).first().waitFor();
  assert.ok(await undo.isVisible());
  assert.deepEqual((await load()).history, replacement.history);
  assert.deepEqual((await load()).prefs, replacement.prefs);
  await w.keyboard.press('Control+z');
  await undo.waitFor({state:'detached'});
  await waitForBatch(4);
  assert.deepEqual(await ids(), originalIds);
  console.log('PASS failed restore and confirm keep undo after replacement, Ctrl+Z restores the original hand');

  // A skip already took effect even if storing the replacement card fails.
  await arm('batch');
  await expectFailure('batch');
  await w.locator('.pk-pick').nth(1).click({ button:'right' });
  await btn('本轮跳过').click();
  await w.locator('.pk-confirm-card:disabled').first().waitFor({state:'attached'});
  assert.equal(await undo.count(), 0, 'Do not consume the undo window while waiting for a card');
  assert.deepEqual(await release(), ['batch']);
  await undo.waitFor();
  assert.ok(!(await ids()).includes(originalIds[1]));
  assert.deepEqual((await load()).history, replacement.history);
  await btn('撤销').click();
  await undo.waitFor({state:'detached'});
  assert.deepEqual(await ids(), originalIds);
  console.log('PASS a rejected replacement can still be undone without adding history');

  // Locks have a real queue. A second fast click must still reach the store.
  const lock = w.locator('.pk-lock');
  await expectFailure('locks');
  await lock.first().evaluate(node => node.click());
  await w.getByText(/锁定状态未保存，请重试。.*模拟锁卡写入失败/).first().waitFor();
  assert.equal(await lock.first().getAttribute('aria-pressed'), 'false');
  assert.deepEqual((await load()).history, replacement.history);
  await arm('locks');
  await lock.nth(0).evaluate(node => node.click());
  await w.locator('.pk-confirm-card:disabled').first().waitFor({state:'attached'});
  assert.ok(await lock.nth(1).isEnabled());
  await lock.nth(1).evaluate(node => node.click());
  assert.deepEqual(await release(), ['locks']);
  await w.locator('.pk-lock[aria-pressed=true]').nth(1).waitFor();
  await w.locator('.pk-confirm-card:enabled').first().waitFor({state:'attached'});
  const locked = (await load()).history.find(h => h.key === current.key);
  assert.deepEqual(locked.locks, originalIds.slice(0, 2));
  await arm('choose');
  await w.keyboard.press('1');
  await btn('就玩这款').click();
  assert.ok(await btn('取消选择').isDisabled());
  assert.ok(await lock.nth(2).isDisabled());
  assert.ok(await w.locator('.pk-foot button:last-child').nth(2).isDisabled());
  await card.nth(2).dispatchEvent('contextmenu');
  assert.equal(await w.locator('dialog[open]').count(), 0);
  await btn('取消选择').evaluate(node => node.click());
  await w.keyboard.press('3');
  assert.equal(await w.locator('.pk-cards article.picked').getAttribute('data-appid'), String(originalIds[0]));
  await btn('抽卡历史').click();
  await btn('回顾').click();
  const choices = w.locator('.hr-funnel strong').nth(1);
  const beforeChoose = parseInt(await choices.textContent(), 10);
  assert.deepEqual(await release(), ['choose']);
  await w.waitForFunction(n => parseInt(document.querySelectorAll('.hr-funnel strong')[1]?.textContent, 10) === n,
    beforeChoose + 1);
  await w.keyboard.press('Escape');
  await w.locator('.pk-final').waitFor();
  assert.equal((await load()).history.find(h => h.key === current.key).chosen, originalIds[0]);
  console.log('PASS rapid locks queue in order, pending choice cannot be replaced or cancelled');

  // A negative vote persists separately from the replacement. Unlike skip,
  // it has a recovery path through the scene settings, not the undo bar.
  await bootPicker({ scene:'stock', pack:'forest', equal:false, votes:{}, cooling:'off' });
  await direct(3);
  await waitForBatch(3);
  const hand = (await load()).history;
  const excluded = hand[0].items[0].id;
  await expectFailure('batch');
  await w.locator('.pk-pick').first().click({button:'right'});
  await btn('此情景不再抽卡').click();
  await w.getByText(/已从本情景排除，补卡未保存。可在「筛选 → 本情景的个人反馈」中恢复。.*模拟抽卡写入失败/).first().waitFor();
  const voted = await load();
  assert.equal(voted.prefs.votes.stock[excluded], -1);
  assert.deepEqual(voted.history, hand);
  assert.equal(await undo.count(), 0);
  assert.ok(!(await ids()).includes(excluded));
  await btn('筛选').click();
  await w.getByText('本情景的个人反馈', {exact:true}).click();
  await btn('恢复默认').click();
  await btn('应用筛选').click();
  await w.locator('.pk-panel').waitFor({state:'detached'});
  assert.equal((await load()).prefs.votes?.stock?.[excluded], undefined);
  console.log('PASS a rejected scene replacement keeps the vote and explains how to restore it');

  await installSample();
  await bootPicker({ scene:'any', pack:'forest', equal:true, votes:{}, cooling:'off' });
  await direct(3);
  await waitForBatch(3);
  const savedState = await load();
  await w.locator('.pk-pick').first().click({button:'right'});
  const pause = w.getByRole('button', {name:/7 天内不推荐/});
  await expectFailure('personal');
  await pause.click();
  await w.getByText(/游戏状态未保存，请重试。.*模拟状态写入失败/).first().waitFor();
  assert.deepEqual((await load()).personal, savedState.personal);
  await pause.click();
  await undo.waitFor();
  const paused = await load();
  await expectFailure('personal');
  await btn('撤销').click();
  await w.getByText(/未能撤销，刚才的操作仍然有效。.*模拟状态写入失败/).first().waitFor();
  assert.deepEqual((await load()).personal, paused.personal);
  await btn('抽卡偏好').click();
  await btn('排除与推荐管理').click();
  await w.getByText('批量恢复筛选出的 1 款', {exact:true}).click();
  await expectFailure('personal');
  await btn('确认恢复').click();
  await w.getByText(/未能批量恢复，请重试。.*模拟状态写入失败/).first().waitFor();
  assert.deepEqual((await load()).personal, paused.personal);
  await btn('确认恢复').click();
  await w.getByText('这里还没有匹配的游戏。', {exact:true}).waitFor();
  await w.keyboard.press('Escape');
  await w.locator('.pk-panel').waitFor({state:'detached'});

  // shell.openExternal is intercepted in the isolated Electron test harness.
  // The request has already been delivered when saving its history fails.
  await w.keyboard.press('1');
  await btn('就玩这款').click();
  await w.locator('.pk-final').waitFor();
  const confirmed = (await load()).history[0];
  await expectFailure('launch');
  await btn('启动游戏').click();
  await w.getByText(/已向 Steam 发送启动请求，但启动记录未保存。.*模拟启动记录写入失败/).first().waitFor();
  assert.deepEqual((await load()).history[0], confirmed);
  assert.deepEqual(await app.evaluate(() => globalThis.testUrls.splice(0)), ['steam://rungameid/' + confirmed.chosen]);
  console.log('PASS failed feedback, undo, bulk restore and launch history, one intercepted launch request');

  // The shell remains intercepted. Check a real pending database write while
  // the calendar is open, without navigating away to force another read.
  await arm('launch');
  await btn('启动游戏').click();
  await btn('抽卡历史').click();
  await btn('日历').click();
  const pendingRow = w.locator('.pk-rule[data-batch-key="' + confirmed.key + '"]');
  await pendingRow.getByText(/已选/).first().waitFor();
  assert.ok(await pendingRow.locator('.pk-outline').isDisabled());
  assert.deepEqual(await release(), ['launch']);
  await pendingRow.getByText(/已发起启动/).first().waitFor();
  assert.deepEqual(await app.evaluate(() => globalThis.testUrls.splice(0)), ['steam://rungameid/' + confirmed.chosen]);
  await w.keyboard.press('Escape');
  console.log('PASS open report and calendar refresh after pending choice and intercepted launch');
}
