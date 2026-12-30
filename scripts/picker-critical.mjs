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

export async function checkPendingCommands({ w, app, btn, bootPicker, direct, ids, load, waitForBatch }) {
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
  const next = btn('下一个卡池');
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
    globalThis.pickerFixture.rejectNext = true;
  });
  const save = btn('保存并抽 4 款');
  await save.click();
  await w.getByText(/模拟抽卡写入失败/).first().waitFor();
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
}
