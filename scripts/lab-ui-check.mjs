// Verify the fully offline artifact using an isolated headless browser.
// Install a matching Playwright Chromium separately or set LAB_CHROME.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { chromium } from 'playwright-core';
import { fromBufferPromise } from 'yauzl';
import { buffer } from 'node:stream/consumers';
import { createHash } from 'node:crypto';

const target = path.resolve('.tmp-pickdeck-lab/index.html');
const pageUrl = pathToFileURL(target).href;
const themes = ['forest', 'prism', 'balatro', 'endfield', 'rhine', 'apple'];
const pages = ['calendar', 'draw', 'discover', 'team', 'organize', 'market', 'vault', 'tools', 'skins'];
const widths = [1280, 1080, 820, 740, 375, 320];
const expected = fs.readFileSync(target, 'utf8');
assert(!/<(?:script[^>]+src|iframe|form|object\b|link[^>]*https?:)/i.test(expected));
assert(expected.includes("connect-src 'none'"));
const errors = [];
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
try {
  const context = await browser.newContext({
    offline: true,
    acceptDownloads: true,
    viewport: { width: 1280, height: 800 },
    reducedMotion: 'reduce',
  });
  if (process.env.LAB_AXE) await context.addInitScript({ path: process.env.LAB_AXE });
  const page = await context.newPage();
  page.setDefaultTimeout(6000);
  page.on('request', (r) => {
    if (!r.url().startsWith(pageUrl) && !r.url().startsWith('data:'))
      errors.push('unexpected request: ' + r.url().slice(0, 80));
  });
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(m.text().slice(0, 160));
  });
  page.on('pageerror', (e) => errors.push(e.message.slice(0, 160)));
  await page.goto(pageUrl);
  const scope = page.locator('[data-screen]:not([hidden])');
  const btn = (text) => scope.getByRole('button', { name: text, exact: typeof text === 'string' });
  const chk = (text) => scope.getByRole('checkbox', { name: text, exact: true });
  const visit = async (key) => {
    if (page.viewportSize().width <= 1030) await page.locator('.mobile-menu select').selectOption(key);
    else await page.locator('nav a[href="#' + key + '"]').click();
    await page.locator('[data-screen="' + key + '"]:not([hidden])').waitFor();
  };
  const skin = async (key) => {
    await page.locator('.theme select').selectOption(key);
    await page.locator('.app[data-theme="' + key + '"]').waitFor();
  };
  await page.locator('.app').waitFor();
  await page.keyboard.press('Tab');
  assert(await page.locator('nav a:focus-visible').count());
  await btn('上个月').click();
  assert.match(await scope.innerText(), /11 月/);
  await btn('回到 12 月 30 日').click();
  await btn(/12 月 22 日/).click();
  assert.match(await scope.innerText(), /冬至/);
  await btn('周报').click();
  assert.equal(await scope.locator('.histogram i').count(), 7);
  await btn('年报').click();
  assert.equal(await scope.locator('.histogram i').count(), 12);
  await scope.locator('summary').click();
  assert.match(await scope.innerText(), /启动请求不代表实际游玩/);
  await visit('draw');
  const results = scope.locator('tbody tr');
  const rating = scope.getByLabel('评分对概率的影响');
  assert.match(await scope.innerText(), /每种方案试抽 500 万张/);
  assert.deepEqual(await results.locator('td:nth-child(3)').allTextContents(), ['50183', '84163', '59938']);
  await rating.selectOption('1');
  assert(Number(await results.first().locator('td:nth-child(3)').innerText()) < 50183);
  await rating.selectOption('2');
  assert(Number(await results.first().locator('td:nth-child(3)').innerText()) > 50183);
  await rating.selectOption('0');
  await btn('90 抽保底').click();
  assert.equal(await scope.locator('.card').count(), 10);
  let top = false;
  for (let i = 0; i < 9; i++) {
    if (i) await btn('再抽 10 张').click();
    top ||= (await scope.locator('.tier-UR [data-back=emperor]').count()) > 0;
  }
  assert(top);
  await btn('翻到正面').click();
  assert.equal(await scope.locator('.card b').count(), 10);
  await btn('重置').click();
  assert.match(await scope.innerText(), /连续 10 张/);
  await btn('180 抽保底').click();
  await scope.locator('summary').click();
  for (const key of themes) {
    await skin(key);
    const special = ['forest', 'prism'].includes(key);
    assert.equal(await scope.locator('.card[data-back=compass]').count(), special ? 10 : 0);
    assert.equal(await scope.locator('.inline-demo img').count(), special ? 1 : 0);
  }
  await visit('discover');
  await visit('organize');
  const progress = scope.getByLabel('游戏进度', { exact: true });
  const selectStage = async (stage) => progress.selectOption(stage);
  await selectStage('finished');
  await scope.getByLabel('本次短评').fill('xyzPrivateComment');
  await scope.getByLabel('按进度查看').selectOption('finished');
  assert.equal(await scope.locator('tbody:visible tr').count(), 2);
  await visit('discover');
  assert.match(await scope.innerText(), /\/ 21 款/);
  await visit('team');
  assert.doesNotMatch(await scope.locator('.games-list').innerText(), /纸上花园/);
  await scope.locator('summary').click();
  assert.doesNotMatch(await scope.getByLabel('我的清单', { exact: true }).inputValue(), /xyzPrivateComment/);
  await scope.locator('summary').click();
  await visit('organize');
  await btn('还原样本').click();
  assert.equal(await scope.getByLabel('本次短评').inputValue(), '');
  await btn('空间试算').click();
  const verdict = scope.getByRole('status');
  assert.match(await verdict.innerText(), /可用范围/);
  await scope.getByLabel('目标盘剩余空间').selectOption('8');
  assert.match(await verdict.innerText(), /还差 7.5 GiB/);
  await btn('清空勾选').click();
  await chk('流星港口').check();
  assert.match(await verdict.innerText(), /暂时无法判断/);
  await btn('模拟账单').click();
  assert.match(await scope.locator('.figures:visible').innerText(), /146\.00/);
  await btn('港币').click();
  assert.match(await scope.locator('.figures:visible').innerText(), /25\.00/);
  await visit('discover');
  assert.match(await scope.innerText(), /\/ 22 款/);
  const seen = [new Set(), new Set(), new Set()];
  for (let i = 0; i < 20; i++) {
    const choices = await scope.locator('.picks li:first-child strong').allTextContents();
    choices.forEach((v, k) => seen[k].add(v));
    await btn('三组一起换').click();
  }
  assert(
    seen.every((s) => s.size > 4),
    'recommendations should vary after repeated draws',
  );
  await btn('清空偏好').click();
  const strings = await scope.locator('.picks').allInnerTexts();
  assert.equal(strings[1], strings[2]);
  await btn('15 分钟').click();
  await chk('仅已安装').check();
  await chk('确认无云存档').check();
  if (await btn('三组一起换').isEnabled()) await btn('三组一起换').click();
  await visit('team');
  await btn('记住这队').click();
  await btn(/星尘/).click();
  assert.match(await scope.innerText(), /清单不可见/);
  await btn('恢复小队').click();
  assert.doesNotMatch(await scope.innerText(), /清单不可见/);
  await btn('差一人').click();
  assert.equal(await btn(/款里抽/).count(), 0);
  await btn('可以试试').click();
  await btn(/款里抽/).click();
  assert.match(await scope.innerText(), /这次试试/);
  const names = new Set();
  let last;
  for (let i = 0; i < 30; i++) {
    await btn(/款里抽/).click();
    last = (await scope.getByRole('status').innerText()).match(/「([^」]+)」/)[1];
    names.add(last);
  }
  assert(names.size > 4, 'party should vary after repeated draws');
  await visit('organize');
  const markGame = async (name) => {
    await btn('游玩进度').click();
    await scope.getByLabel('选择要标记的游戏').selectOption({ label: name });
    await selectStage('finished');
  };
  await markGame(last === '纸上花园' ? '远行笔记' : '纸上花园');
  await visit('team');
  assert((await scope.getByRole('status').innerText()).includes('「' + last + '」'));
  await visit('organize');
  await markGame(last);
  await visit('team');
  assert.doesNotMatch(await scope.innerText(), /这次试试/);
  await visit('organize');
  await btn('还原样本').click();
  await visit('team');
  assert.doesNotMatch(await scope.innerText(), /这次试试/);
  await scope.locator('summary').click();
  const mine = JSON.parse(await scope.getByLabel('我的清单', { exact: true }).inputValue());
  assert(mine.games.length && mine.games.every((g) => Object.keys(g).length === 1 && g.appid));
  await scope.getByLabel('导入清单', { exact: true }).fill('{"steamid":"not allowed"}');
  await btn('检查清单').click();
  assert.match(await scope.innerText(), /不符合要求/);
  await btn('填入示例').click();
  await btn('检查清单').click();
  await btn('加入小队').click();
  await btn('恢复小队').click();
  assert.equal(await btn('导入的清单').getAttribute('aria-pressed'), 'false');
  assert.match(await scope.innerText(), /已导入，未选入当前小队/);
  await btn('移除清单').click();
  assert.equal(await btn('恢复小队').count(), 1);
  assert.equal(await btn('导入的清单').count(), 0);
  await btn(/星尘/).click();
  await btn(/南风/).click();
  await btn(/阿橘/).click();
  assert.match(await scope.innerText(), /已读 0 份清单 · 小队已记在此页/);
  await btn('恢复小队').click();
  await visit('organize');
  const titles = await scope.getByLabel('选择要标记的游戏').locator('option').allTextContents();
  for (const name of titles) await markGame(name);
  await visit('team');
  assert.match(await scope.innerText(), /查看通关标记/);
  await visit('discover');
  assert.match(await scope.innerText(), /查看通关标记/);
  await visit('organize');
  await btn('还原样本').click();
  await visit('market');
  await scope.getByLabel('报价地区').selectOption('HK');
  await chk('只看没玩过').check();
  await chk('模拟报价过期').check();
  assert.match(await scope.locator('.figures').innerText(), /暂无报价/);
  await btn('平台支持').click();
  await btn('确认无云').click();
  const cloud = await scope.locator('tbody tr td:first-of-type').allInnerTexts();
  assert(cloud.length && cloud.every((v) => v === '确认无'));
  await visit('vault');
  await btn('确认无云存档').click();
  const got = page.waitForEvent('download');
  await scope.getByRole('link', { name: /下载 1 份/ }).click();
  const downloaded = await got;
  assert.match(downloaded.suggestedFilename(), /^PickDeck-demo-904\.zip$/);
  const bytes = fs.readFileSync(await downloaded.path());
  const archive = await fromBufferPromise(bytes);
  const payload = {};
  try {
    for await (const entry of archive.eachEntry())
      payload[entry.fileName] = await buffer(await archive.openReadStreamPromise(entry));
  } finally {
    archive.close();
  }
  assert.deepEqual(Object.keys(payload).sort(), ['904_demo.zip', 'manifest.json']);
  assert.equal(
    JSON.parse(payload['manifest.json']).archives[0].sha256,
    createHash('sha256').update(payload['904_demo.zip']).digest('hex'),
  );
  await downloaded.delete();
  await visit('market');
  await btn('待核实').click();
  assert.equal(await scope.getByLabel('边界以南云支持').count(), 0);
  const manual = scope.getByLabel('纸上花园云支持');
  await manual.focus();
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('ArrowDown');
  assert.equal(await manual.inputValue(), 'no');
  await page.keyboard.press('Tab');
  assert.equal(await manual.count(), 0);
  await visit('vault');
  assert.equal(
    await scope.getByRole('link', { name: /下载 2 份/ }).getAttribute('download'),
    'PickDeck-demo-901-904.zip',
  );
  await visit('market');
  await btn('撤销全部标记').click();
  await visit('vault');
  assert.equal(await scope.getByRole('link', { name: /下载 1 份/ }).count(), 1);
  await btn('自己勾选').click();
  await chk('纸上花园').uncheck();
  await chk('余烬档案').uncheck();
  assert.equal(await scope.getByRole('link').count(), 0);
  await btn('查看恢复记录').click();
  assert.match(await scope.innerText(), /手动回滚/);
  await visit('tools');
  await btn('授权本次演练').click();
  await btn('运行查询').click();
  assert.match(await scope.innerText(), /1024/);
  await btn('撤销授权').click();
  assert.equal(await btn('运行查询').count(), 0);
  await scope.getByRole('checkbox').check();
  await btn('授权本次演练').click();
  await scope.locator('select').selectOption('simulate_draw');
  await btn('运行查询').click();
  assert.match(await scope.innerText(), /historyWritten/);
  await scope.locator('textarea').fill('{"account":2}');
  await btn('运行查询').click();
  assert.match(await scope.innerText(), /参数超出/);
  await visit('skins');
  const fourth = scope.locator('.swatches button').nth(3);
  await fourth.focus();
  await page.keyboard.press('Enter');
  assert(await fourth.evaluate((n) => document.activeElement === n));
  assert.equal(await fourth.getAttribute('aria-pressed'), 'true');
  await scope.locator('textarea').fill('{"script":"not allowed"}');
  await btn('检查并试用').click();
  assert.match(await scope.innerText(), /已回到内置配色/);
  await btn('恢复').click();
  await btn('检查并试用').click();
  assert.match(await scope.innerText(), /已应用/);
  await visit('calendar');
  assert.equal(await scope.locator('.histogram i').count(), 12);
  await page.setViewportSize({ width: 320, height: 700 });
  const nonOverlapping = await scope.locator('.histogram small:visible').evaluateAll((ticks) => {
    const spans = ticks.map((t) => t.getBoundingClientRect());
    return spans.length >= 6 && spans.every((s, i) => i === 0 || s.left >= spans[i - 1].right);
  });
  assert(nonOverlapping, 'year labels collide at 320px');
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.reload();
  await page.locator('.calendar').waitFor();
  await visit('tools');
  assert.equal(await btn('授权本次演练').count(), 1);
  assert.equal(await page.evaluate(() => localStorage.length + sessionStorage.length), 0);
  let layouts = 0,
    a11y = 0;
  for (const width of widths) {
    await page.setViewportSize({ width, height: width === 1080 ? 680 : 820 });
    for (const [p, subview] of pages.flatMap((p) =>
      p === 'market'
        ? ['库存估值', '平台支持'].map((s) => [p, s])
        : p === 'organize'
          ? ['游玩进度', '空间试算', '模拟账单'].map((s) => [p, s])
          : [[p, null]],
    )) {
      await visit(p);
      if (subview) await btn(subview).click();
      for (const key of themes) {
        await skin(key);
        const broken = await scope.evaluate((el) => {
          const off = [];
          if (document.documentElement.scrollWidth > innerWidth + 1)
            off.push('page width ' + document.documentElement.scrollWidth);
          for (const element of el.querySelectorAll(
            'button,.card,.figures,.block,select,.bar,.controls,.cal-grid,.notice,table,.check',
          )) {
            if (!element.getClientRects().length) continue;
            if (element.scrollWidth > element.clientWidth + 2 && element.clientWidth > 0)
              off.push(element.className || element.tagName);
          }
          return off;
        });
        if (broken.length) errors.push([width, p, subview, key, ...broken].join('/'));
        if (process.env.LAB_AXE && (width === 1280 || width === 375)) {
          const violations = await page.evaluate(async () => {
            const result = await window.axe.run(document, {
              runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa'] },
            });
            return result.violations.map(
              (v) =>
                v.id +
                ' ' +
                v.nodes[0].target.join(' ') +
                ' ' +
                (v.nodes[0].failureSummary || '').slice(0, 190),
            );
          });
          errors.push(...violations.map((v) => [width, p, subview, key, v].join('/')));
          a11y++;
        }
        layouts++;
      }
    }
  }
  assert.deepEqual(errors.slice(0, 12), []);
  console.log(
    JSON.stringify({
      browser: browser.version(),
      pages: pages.length,
      themes: themes.length,
      layouts,
      widths,
      a11y,
      downloadVerified: true,
      errors: errors.length,
      externalRequests: 0,
    }),
  );
  await context.close();
} finally {
  await browser.close();
}
