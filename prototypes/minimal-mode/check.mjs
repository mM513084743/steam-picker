// Offline, synthetic UI exercise. Does not load Electron or use a Steam profile.
import assert from 'node:assert/strict';
import { chromium } from 'playwright-core';

const url = new URL('./index.html', import.meta.url).href;
const driver = process.env.LAB_CHROME
  ? { executablePath: process.env.LAB_CHROME }
  : process.platform === 'win32'
    ? { channel: 'chrome' }
    : {};
const browser = await chromium.launch({
  ...driver,
  headless: true,
  args: ['--disable-background-networking'],
});
const errors = [];
let screens = 0,
  scans = 0;
try {
  const context = await browser.newContext({ offline: true, viewport: { width: 1080, height: 680 } });
  if (process.env.LAB_AXE) await context.addInitScript({ path: process.env.LAB_AXE });
  const page = await context.newPage();
  page.setDefaultTimeout(5000);
  page.on('pageerror', (error) => errors.push(error.message));
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(m.text());
  });
  page.on('request', (r) => {
    if (r.url() !== url && !r.url().startsWith('data:')) errors.push('unexpected request');
  });
  const el = (id) => page.locator('#' + id);
  const open = (id) => el(id).click();
  const q = el('q');
  const focused = (selector) => page.evaluate((s) => document.activeElement.matches(s), selector);
  const count = () => page.locator('#library [data-play]').count();
  const inspect = async (state, audit) => {
    assert(await el(state).isVisible());
    assert(
      await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1),
      state + ' overflows',
    );
    screens++;
    if (!process.env.LAB_AXE || !audit) return;
    const issues = await page.evaluate(async () => {
      const { violations } = await window.axe.run(document, {
        runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa'] },
      });
      return violations.map((v) => [v.id, v.nodes[0].target, v.nodes[0].failureSummary]);
    });
    if (issues.length) errors.push([state, issues]);
    scans++;
  };
  await page.goto(url);
  await open('mini');
  assert(await focused('#q'));
  for (const [query, expected] of [
    ['黑魂', 2],
    ['黑魂三', 1],
    ['DARK souls', 2],
    ['DARKSOULS', 2],
    ['星露谷', 1],
    ['XLGWY', 1],
    ['xing lu gu wu yu', 1],
    ['戴夫', 1],
    ['ＢＡＬＡＴＲＯ', 1],
    ['khr', 1],
    ['不存在', 0],
    ['', 8],
  ]) {
    await q.fill(query);
    assert.equal(await count(), expected, query);
  }
  // Composition must neither trigger an action nor swallow the first confirmed query.
  await q.dispatchEvent('compositionstart');
  await q.fill('黑魂');
  await q.press('Enter');
  assert(await focused('#q'));
  await q.dispatchEvent('compositionend');
  assert.equal(await count(), 2);
  await el('local').check();
  assert.equal(await count(), 1);
  await open('random');
  assert(await el('random').isDisabled());
  assert(await focused('#result [data-play]'));
  assert.equal(await page.locator('#result b').innerText(), '黑暗之魂 III');
  await q.press('Escape');
  assert(await el('local').isChecked());
  assert.equal(await count(), 4);
  await q.fill('小丑牌');
  assert(await el('random').isDisabled());
  await open('reset');
  assert.equal(await count(), 8);
  await q.fill('小丑牌');
  await q.press('Enter');
  assert(await focused('.row [data-play]'));
  assert.equal(await el('status').innerText(), '');
  await page.keyboard.press('Enter');
  assert.match(await el('status').innerText(), /安装.*小丑牌/);
  await open('clear');
  await open('random');
  await q.press('Enter');
  assert(await focused('#result [data-play]'));
  assert.equal(await el('status').innerText(), '');
  await page.keyboard.press('Enter');
  assert.match(await el('status').innerText(), /交互演示/);
  await page.locator('.close').click();
  assert(await focused('#random'));
  for (const [query, installed, n] of [
    ['黑魂', false, 2],
    ['', true, 4],
    ['', false, 8],
  ]) {
    await q.fill(query);
    await el('local').setChecked(installed);
    const seen = await page.evaluate((size) => {
      // An extreme deterministic stream also exposes missing items at round boundaries.
      const random = Math.random;
      Math.random = () => 0;
      try {
        const picks = [];
        for (let j = 0; j < size * 10; j++) {
          document.querySelector('#random').click();
          picks.push(document.querySelector('#result [data-play]').dataset.play);
          const ids = [...document.querySelectorAll('#library [data-play]')].map((b) => b.dataset.play);
          if (ids.length !== size || new Set(ids).size !== size) throw Error('duplicate row');
          if (j === size - 1) document.querySelector('.close').click();
        }
        return picks;
      } finally {
        Math.random = random;
      }
    }, n);
    for (let j = 0; j < seen.length; j += n) assert.equal(new Set(seen.slice(j, j + n)).size, n);
    for (let j = 1; j < seen.length; j++) assert.notEqual(seen[j - 1], seen[j]);
  }
  await q.fill('黑魂');
  await el('local').check();
  await open('switcher');
  await open('advanced');
  await open('refresh');
  const cards = page.locator('[data-full]');
  assert.equal(await cards.count(), 3);
  await cards.last().click();
  assert.equal(await cards.last().getAttribute('aria-pressed'), 'true');
  await open('fullplay');
  assert((await el('fullnotice').innerText()).includes(await cards.last().innerText()));
  await open('switcher');
  await open('mini');
  assert.equal(await q.inputValue(), '黑魂');
  assert(await el('local').isChecked());
  assert.equal(await count(), 1);
  for (const width of [320, 375, 728, 1080, 1366]) {
    await page.setViewportSize({ width, height: 740 });
    for (const mode of ['light', 'dark', 'contrast']) {
      await page.emulateMedia({
        colorScheme: mode === 'dark' ? 'dark' : 'light',
        forcedColors: mode === 'contrast' ? 'active' : 'none',
      });
      await page.reload();
      const audit = (width === 375 || width === 1080) && mode !== 'contrast';
      await inspect('choose', audit);
      await open('mini');
      await inspect('library', audit);
      await q.fill('黑魂');
      await open('random');
      await inspect('result', audit);
      await q.fill('不在库存');
      await inspect('empty', audit);
      await open('switcher');
      await open('advanced');
      await inspect('complete', audit);
    }
  }
  assert.deepEqual(errors.slice(0, 3), []);
  console.log(
    JSON.stringify({
      browser: browser.version(),
      queries: 12,
      rounds: 30,
      screens,
      scans,
      errors: errors.length,
    }),
  );
  await context.close();
} finally {
  await browser.close();
}
