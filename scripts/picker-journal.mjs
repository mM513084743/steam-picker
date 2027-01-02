/** Optional C042 coverage against the real preload bridge and the smoke profile. */
import assert from 'node:assert/strict';

export async function checkJournal({ w, app, bootPicker, btn, draw, load, shot }) {
  const standalone = process.env.PICKER_AUDIT === 'journal';
  const initial = await load();
  const journalPrefs = { pack:'forest', scene:'any', lowPerf:true, cooling:'off', goal:undefined };
  await bootPicker(journalPrefs);
  const daily = w.locator('.pool-banner[data-pool="daily_fortune"]');
  const pick = daily.locator('.al-today .al-line button').first();
  await pick.waitFor();
  const almanac = await w.evaluate(() => {
    const now = new Date();
    const local = [now.getFullYear(), now.getMonth() + 1, now.getDate()].map(n => String(n).padStart(2, '0')).join('-');
    return window.steamPicker.gameAlmanac(local);
  });
  const { day, recommended } = almanac;
  const report = unit => w.evaluate(async ({ day, unit }) => {
    const api = window.steamPicker;
    return api.activityReport((await api.getBootstrap()).activeProfile.id, day, unit);
  }, { day, unit });
  const focused = locator => locator.evaluate(el => el === document.activeElement);
  const ordinary = w.locator('.pool-banner[data-pool="any"]');
  await pick.press('ArrowRight');
  const selected = ordinary.locator('.pool-markers button[aria-current="page"]');
  await selected.waitFor();
  assert.ok(await focused(selected), 'arrow navigation must retain keyboard focus');
  await w.keyboard.press('Space');
  await ordinary.waitFor();
  await w.keyboard.press('ArrowLeft');
  await pick.waitFor();
  const odds = btn('完整黄历与概率');
  await odds.press('Enter');
  const full = w.getByRole('dialog', { name:'完整黄历与概率' });
  const date = await full.locator('.al-date').innerText();
  assert.ok(date.startsWith(day) && date.includes(almanac.officer + '日'), date);
  assert.deepEqual(await full.locator('.pool-rates td').allTextContents(), ['1.0%', '4.0%', '13.0%', '32.0%', '50.0%']);
  await w.keyboard.press('Escape');
  await full.waitFor({ state:'detached' });
  assert.ok(await focused(odds));

  // The first suggestion varies by local day, including days mapped to the general pool.
  assert.ok((await pick.textContent()).includes(recommended[0].label));
  await pick.press('Space');
  const target = w.locator('.pool-banner[data-pool="' + recommended[0].scene + '"]');
  const marker = target.locator('.pool-markers button[aria-current="page"][aria-disabled="false"]');
  await marker.waitFor();
  assert.ok(await focused(marker), 'the disappearing suggestion must leave focus on its destination');
  if (standalone && !initial.history.length) {
    await btn('抽卡历史').click();
    await btn('回顾').click();
    await btn('打开「日课宜忌」').press('Enter');
    await w.locator('dialog:modal').waitFor({ state:'hidden' });
    assert.equal((await report('week')).totals.newCards, 0);
  } else {
    await target.locator('.pool-markers').getByRole('button', { name:'日课宜忌' }).press('Enter');
  }
  await pick.waitFor();
  assert.deepEqual((await load()).history, initial.history, 'reading or following a suggestion must not draw');

  const cardsIn = (data, scene) => data.scenes.find(row => row.scene === scene)?.cards ?? 0;
  // A settings save is not a request to switch between the two full-library posters.
  const manage = async () => {
    await btn('卡池目录').click();
    await btn('情景管理').click();
    await btn('保存设置').waitFor();
  };
  const closePanel = () => w.locator('dialog:modal').waitFor({ state:'hidden' });
  const original = await load();
  if (standalone) {
    const saveDaily = async (button, reason) => {
      await btn(button).click();
      await closePanel();
      assert.equal(await w.locator('.pool-banner').getAttribute('data-pool'), 'daily_fortune', reason);
    };
    await btn('抽卡偏好').click();
    await saveDaily('保存设置', 'unchanged weights');
    await btn('抽卡偏好').click();
    await btn('恢复默认偏好').click();
    await saveDaily('保存设置', 'default preferences');
    await btn('筛选').click();
    await btn('自由抽卡').click();
    await btn('重置筛选和情景').click();
    await saveDaily('应用筛选', 'reset discarded the scene choice');
    await btn('筛选').click();
    await w.locator('.pk-tags button').nth(1).click();
    await w.locator('summary').filter({ hasText:'兼容旧版预设' }).click();
    await w.locator('button[data-testid^="preset-"]').first().click();
    await saveDaily('应用筛选', 'legacy preset superseded the scene choice');
    await manage();
    await btn('＋ 新建情景').click();
    await w.getByPlaceholder('例如 周五晚上').fill('日课切换测试');
    await btn('保存并应用').click();
    await closePanel();
    const { prefs, history } = await load();
    assert.equal(prefs.custom.find(s => s.id === prefs.scene)?.name, '日课切换测试');
    assert.equal(await daily.count(), 0);
    assert.deepEqual(history, original.history);
    await bootPicker({ ...original.prefs, ...journalPrefs });
    await pick.waitFor();
    console.log('PASS daily weights, defaults, filter reset, legacy preset and explicit custom scene');
  }
  await manage();
  await btn('保存设置').press('Enter');
  await closePanel();
  assert.equal(await w.locator('.pool-banner').getAttribute('data-pool'), 'daily_fortune', 'no-op scene save');
  assert.deepEqual((await load()).prefs, original.prefs);
  await manage();
  await w.locator('.pk-stack').filter({ hasText:'自由抽卡' }).first().click();
  await ordinary.waitFor();
  await ordinary.locator('.pool-markers').getByRole('button', { name:'日课宜忌' }).click();
  await pick.waitFor();
  await btn('筛选').click();
  await btn('自由抽卡').click();
  await btn('应用筛选').click();
  await ordinary.waitFor();
  await ordinary.locator('.pool-markers').getByRole('button', { name:'日课宜忌' }).click();
  await pick.waitFor();
  await btn('筛选').click();
  await w.locator('summary').filter({ hasText:'首页快捷组合' }).click();
  await w.getByPlaceholder('例如 下班半小时').fill('日课回归');
  await btn('保存当前组合').click();
  await btn('应用筛选').click();
  await closePanel();
  await pick.waitFor();
  // Reload the serialized shortcut. An omitted goal and an explicit default have identical rules.
  await bootPicker(journalPrefs);
  await pick.waitFor();
  assert.deepEqual((await load()).history, original.history);

  const before = await report('week');
  const batch = await draw(3);
  assert.equal(batch.scene.id, 'any');
  assert.equal(batch.options.scene, 'any');
  assert.equal(batch.almanacDay, day);
  const dayBanner = w.locator('.pk-scene-banner[data-scene="daily_fortune"]');
  const caption = await dayBanner.locator('.pk-scene-quote').innerText();
  if (standalone) {
    await w.locator('.pk-pick').first().click();
    await w.locator('.pk-pick[aria-pressed=true]').waitFor();
  }
  await btn('换卡池').click();
  const savedBatch = (await load()).history[0];
  const available = await w.getByTestId('candidate-count').innerText();
  assert.equal(await daily.locator('.bl-count b').innerText(), await w.locator('.candidate-num').innerText());
  await btn('卡池目录').click();
  await btn('日课回归').press('Enter');
  await closePanel();
  assert.equal(await w.locator('.pool-banner').getAttribute('data-pool'), 'daily_fortune', 'compatible shortcut');
  assert.equal(await w.getByTestId('candidate-count').innerText(), available, 'shortcut must not reset the round');
  assert.ok(await btn('返回本批').isVisible());
  assert.deepEqual((await load()).history[0], savedBatch);
  const chooseOrdinary = () => daily.locator('.pool-markers').getByRole('button', { name:'万游归藏' }).press('Enter');
  if (standalone) {
    await daily.getByText('已锁定 1 款，抽卡条件变化时开始新一轮').waitFor();
    await manage();
    await btn('保存设置').click();
    await closePanel();
    await pick.waitFor();
    await daily.getByText('已锁定 1 款，抽卡条件变化时开始新一轮').waitFor();
    await shot('journal-daily-locked');
  }
  await chooseOrdinary();
  await ordinary.waitFor();
  assert.equal(await w.getByTestId('candidate-count').innerText(), available);
  if (standalone) {
    await ordinary.getByText('已锁定 1 款，抽卡条件变化时开始新一轮').waitFor();
    await btn('返回本批').click();
    await dayBanner.waitFor();
    await btn('全部解锁').click();
    await btn('全部解锁').waitFor({ state:'hidden' });
    await btn('换卡池').click();
    await chooseOrdinary();
    await ordinary.waitFor();
  }
  const general = await draw(1);
  assert.equal(general.scene.id, 'any');
  assert.equal(general.almanacDay, undefined);
  const freeBanner = w.locator('.pk-scene-banner[data-scene="free_draw"]');
  await freeBanner.waitFor();
  await btn('上一批').click();
  assert.equal(await dayBanner.locator('.pk-scene-quote').innerText(), caption);
  await btn('换卡池').click();
  await daily.locator('.pool-markers').getByRole('button', { name:'万游归藏' }).click();
  await btn('返回本批').click();
  await dayBanner.waitFor();
  await btn('下一批').click();
  await freeBanner.waitFor();
  const saved = (await load()).history;
  assert.equal(saved.length, initial.history.length + 2);

  const panel = w.getByRole('dialog', { name:'抽卡历史' });
  const width = px => w.waitForFunction(n => document.querySelector('dialog.pk-panel:modal')?.offsetWidth === n, px);
  const action = name => panel.getByRole('button', { name, exact:true });
  await btn('抽卡历史').press('Enter');
  // Opening the empty report earlier leaves that tab selected when the drawer reopens.
  await action('最近记录').press('Enter');
  await width(540);
  await action('回顾').press('Space');
  await width(660);

  for (const [unit, name] of [['week','本周'], ['month','本月'], ['year','本年']]) {
    if (unit !== 'week') await action(name).press('Enter');
    const data = await report(unit);
    await panel.locator('.hr-funnel').waitFor();
    assert.equal(await action(name).getAttribute('aria-pressed'), 'true');
    assert.ok(await action('下一周期').isDisabled());
    assert.ok((await panel.locator('.hr-nav strong').textContent()).startsWith(data.period.start));
    const counts = await panel.locator('.hr-funnel strong').evaluateAll(nodes => nodes.map(el => parseInt(el.textContent, 10)));
    assert.deepEqual(counts, [data.totals.newCards, data.totals.choices, data.totals.launchRequests]);
    if (unit === 'week') {
      assert.equal(data.totals.newCards, before.totals.newCards + 4);
      for (const [id, count] of [['daily_fortune',3], ['any',1]])
        assert.equal(cardsIn(data, id), cardsIn(before, id) + count, id + ' new cards');
    }
  }

  const rarity = panel.getByRole('region', { name:'卡面稀有度分布' });
  await rarity.locator('.hr-ring').waitFor();
  await rarity.getByRole('button', { name:'条形' }).press('Space');
  await rarity.locator('.hr-track').first().waitFor();
  const pools = panel.getByRole('region', { name:'最爱逛的卡池' });
  await pools.getByRole('button', { name:'饼图' }).press('Enter');
  for (const name of ['万游归藏', '日课宜忌']) {
    const legend = pools.locator('.hr-legend button').filter({ hasText:name });
    const index = await legend.getAttribute('data-slice');
    await pools.locator('.hr-ring path[data-slice="' + index + '"]').press('Space');
    assert.equal(await legend.getAttribute('aria-pressed'), 'true');
    assert.ok((await pools.locator('.hr-ring span').innerText()).includes(await legend.locator('b').innerText()));
  }

  // bootPicker fixes random() at zero, guaranteeing a lucky day for the calendar link.
  const luckyDay = await panel.locator('.hr-lucky > strong').textContent();
  await panel.locator('.hr-lucky button').press('Enter');
  await width(540);
  assert.ok(await focused(action('日历')));
  assert.equal(await panel.getByTestId('history-cal-selected').locator('strong').textContent(), luckyDay);
  assert.ok((await panel.locator('.al-calendar .al-date').innerText()).startsWith(luckyDay));
  // Arrow movement across a month boundary must survive the async data refresh.
  const first = luckyDay.slice(0, 8) + '01';
  const prior = new Date(Date.parse(first + 'T00:00:00Z') - 86400000).toISOString().slice(0, 10);
  const dayCell = date => panel.locator('.hc-day[data-day="' + date + '"]');
  for (const [from, key, to] of [[first, 'ArrowLeft', prior], [prior, 'ArrowRight', first]]) {
    await dayCell(from).press(key);
    await panel.locator('.hc-day.is-selected[data-day="' + to + '"]').waitFor();
    await panel.locator('.hc-summary[aria-busy="false"]').waitFor();
    assert.ok(await focused(dayCell(to)), 'calendar focus after ' + key);
  }
  await action('查看整月').press('Enter');
  await panel.locator('.hc-summary[aria-busy="false"]').waitFor();
  assert.equal(await panel.locator('.hc-day.is-selected').count(), 0);
  await action('回顾').press('Enter');
  await width(660);
  await action('最近记录').press('Enter');
  await width(540);
  await panel.locator('.pk-rule[data-batch-key="' + batch.key + '"]').waitFor();
  await w.keyboard.press('Escape');
  await panel.waitFor({ state:'detached' });
  assert.ok(await focused(btn('抽卡历史')));
  assert.deepEqual((await load()).history, saved, 'report, chart and calendar navigation must be read-only');
  if (standalone && process.env.PICKER_LAYOUT === '1') {
    await checkJournalLayout({ w, app, bootPicker, btn, shot });
    assert.deepEqual((await load()).history, saved, 'theme previews must not record new draws');
  }
  await bootPicker({ ...initial.prefs, plans: initial.prefs?.plans, goal: initial.prefs?.goal });
  console.log('PASS C042 daily almanac, suggestion, report attribution and periods, charts, calendar and drawer focus');
  return { saved, caption };
}

// Reuse the desktop suite's exact CSS sizes and pixel samples on the rendered paper.
async function checkJournalLayout({ w, app, bootPicker, btn, shot }) {
  const { pickerResize, textContrast } = await import('./picker-visuals.mjs');
  const resize = pickerResize(app, w);
  const panel = w.getByRole('dialog', { name:'抽卡历史' });
  const inspect = async (label, selector) => {
    const problems = await w.locator(selector).evaluateAll(elements => elements.flatMap(el => {
      const r = el.getBoundingClientRect();
      const clipped = el.scrollWidth > el.clientWidth + 1 && el.clientWidth > 0;
      return !r.width || r.left < -1 || r.right > innerWidth + 1 || clipped
        ? [[el.className, r.left, r.right, el.clientWidth, el.scrollWidth]] : [];
    }));
    assert.deepEqual(problems, [], label);
  };
  for (const pack of ['forest','prism','balatro','endfield','rhine','apple']) {
    await bootPicker({ pack, scene:'any', lowPerf:true });
    await w.locator('html[data-theme="' + pack + '"] .al-today .al-line button').first().waitFor();
    if (pack === 'balatro') {
      const effects = await w.locator('.pool-banner').evaluate(el => {
        const style = selector => getComputedStyle(el.querySelector(selector));
        return [
          getComputedStyle(el,'::after').display, getComputedStyle(el).boxShadow,
          style('.wall-card').boxShadow, style('.al-today').boxShadow,
          style('.art-title').textShadow, style('.art-title').filter,
        ];
      });
      assert.ok(effects.every(value => value === 'none'), 'low-performance pixel decorations: ' + effects.join(', '));
    }
    const contrast = async selector => {
      const target = w.locator(selector).first();
      await target.scrollIntoViewIfNeeded();
      const ratio = await textContrast(app, w, target);
      assert.ok(ratio >= 4.5, pack + ' ' + selector + ' contrast ' + ratio.toFixed(2));
      return ratio.toFixed(2);
    };
    for (const [width,height] of [[1280,720],[1080,680]]) {
      await resize(width,height);
      await inspect(pack + ' ' + width, '.al-today, .al-today .al-line, .al-today .bl-count, .al-today button, .al-foot');
      assert.ok(await w.locator('.al-today').evaluate(el => el.scrollHeight <= el.clientHeight + 1),
        pack + ' ' + width + ' daily summary must fit without scrolling');
      const tiles = await w.locator('.pool-tiers button, .al-today button').evaluateAll(nodes =>
        nodes.filter(el => !el.checkVisibility() || el.getBoundingClientRect().bottom > innerHeight)
          .map(el => el.innerText));
      assert.deepEqual(tiles, [], pack + ' hidden controls');
      await shot('journal-' + pack + '-daily-' + width);
    }
    const ratios = [await contrast('.al-today .al-foot > span'), await contrast('.al-today .bl-count')];
    await btn('完整黄历与概率').click();
    await w.locator('.al-full .al-date').waitFor();
    await inspect(pack, '.al-full, .al-full .al-line, .pool-rates');
    await shot('journal-' + pack + '-full');
    await w.keyboard.press('Escape');
    await btn('抽卡历史').click();
    await panel.getByRole('button', { name:'回顾', exact:true }).click();
    await panel.locator('.hr-funnel').waitFor();
    await inspect(pack, '.hr-report, .hr-head, .hr-card, .hr-nav, .hr-section-head, .hr-legend');
    const noteFits = await panel.locator('.hr-ice .hr-note').evaluate(el => {
      const range = document.createRange();
      range.selectNodeContents(el);
      const lines = range.getClientRects();
      return lines.length > 0 && lines[lines.length - 1].top - lines[0].top < 2;
    });
    assert.ok(noteFits, pack + ' icebreaker note should fit on one line');
    await shot('journal-' + pack + '-report');
    ratios.push(await contrast('.hr-funnel strong'), await contrast('.hr-ice .hr-note'));
    const visible = await panel.locator('.hr-report > :last-child').evaluate(async section => {
      const dialog = section.closest('dialog');
      dialog.scrollTo({ top:dialog.scrollHeight, behavior:'instant' });
      await new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done)));
      const last = section.lastElementChild.getBoundingClientRect();
      return last.top >= 0 && last.bottom <= innerHeight;
    });
    assert.ok(visible, pack + ' last report note must fit after scrolling');
    ratios.push(await contrast('.hr-report > :last-child .hr-note'));
    await shot('journal-' + pack + '-charts');
    await panel.getByRole('button', { name:'日历', exact:true }).click();
    await panel.locator('.al-calendar .al-date').waitFor();
    await inspect(pack, '.al-calendar, .al-calendar .al-line');
    await shot('journal-' + pack + '-calendar');
    await w.keyboard.press('Escape');
    await panel.waitFor({ state:'detached' });
    console.log('PASS C042 journal layout', pack, 'contrast', ratios.join('/'));
  }
}

// Only the standalone journal run restarts Electron. Other audit cases keep their own window.
export async function checkJournalRestart({ w, btn, load, snapshot, shot }, { saved, caption }) {
  await w.getByTestId('picker-page').waitFor();
  const [ordinary, daily] = saved;
  assert.ok(daily.almanacDay && !ordinary.almanacDay);
  assert.deepEqual((await load()).history, saved);
  const restore = async (batch, calendar) => {
    await btn('抽卡历史').click();
    await btn(calendar ? '日历' : '最近记录').click();
    const row = w.locator('.pk-rule[data-batch-key="' + batch.key + '"]');
    const name = batch.almanacDay ? '日课宜忌' : batch.scene.name;
    assert.ok((await row.locator('small').first().innerText()).includes(name));
    await row.getByRole('button', { name:'恢复本批', exact:true }).click();
    await w.locator('.pk-cards[data-batch-key="' + batch.key + '"]').waitFor();
    const scene = batch.almanacDay ? 'daily_fortune' : 'free_draw';
    const banner = w.locator('.pk-scene-banner[data-scene="' + scene + '"]');
    await banner.waitFor();
    if (batch.almanacDay) assert.equal(await banner.locator('.pk-scene-quote').innerText(), caption);
    assert.deepEqual((await load()).history, saved, 'restoring a batch must not draw or change history');
  };
  await restore(daily, false);
  await shot('journal-daily-restored');
  await restore(ordinary, true);
  await restore(daily, true);
  await btn('换卡池').click();
  await w.locator('.pool-banner[data-pool="daily_fortune"]').waitFor();
  const other = JSON.parse(snapshot('76561197960265730'));
  other.apps = other.apps.slice(0, 1);
  const profile = await w.evaluate(async text => {
    const api = window.steamPicker;
    const id = (await api.getBootstrap()).activeProfile.id;
    if (!(await api.importSnapshot(text)).ok) throw Error('Synthetic profile import failed');
    return id;
  }, JSON.stringify(other));
  assert.deepEqual((await load()).history, [], 'a different profile must not inherit daily draws');
  // With only one candidate, skipping the final card returns to the posters.
  // Switching the poster before undo must not change the restored draw's origin.
  await w.reload();
  await w.locator('.pool-banner[data-pool="daily_fortune"]').waitFor();
  await btn('快速').click();
  await w.locator('.pool-tiers button[data-count="1"]').click();
  await w.locator('.pk-cards .pk-pick').first().click({ button:'right' });
  const single = (await load()).history[0];
  assert.ok(single.almanacDay);
  await btn('本轮跳过').click();
  await w.locator('.pool-banner .pk-undo').waitFor();
  await w.locator('.pool-markers').getByRole('button', { name:'万游归藏' }).click();
  await w.locator('.pool-banner[data-pool="any"]').waitFor();
  await btn('撤销').click();
  await w.locator('.pk-cards[data-batch-key="' + single.key + '"]').waitFor();
  await w.locator('.pk-scene-banner[data-scene="daily_fortune"]').waitFor();
  assert.deepEqual((await load()).history, [single]);
  console.log('PASS C042 undo after skipping the last game and switching the poster');
  await w.evaluate(id => window.steamPicker.switchProfile(id), profile);
  await w.reload();
  await w.getByTestId('picker-page').waitFor();
  await restore(daily, false);
  console.log('PASS C042 Electron restart, recent and calendar restore, unchanged daily quote and profile isolation');

  // Only advance the isolated renderer's clock, after all test draws. A same-day
  // restore alone cannot distinguish the original quote from a fresh lookup.
  await btn('换卡池').click();
  const poster = w.locator('.pool-banner[data-pool="daily_fortune"]');
  await poster.locator('.al-date').waitFor();
  const next = new Date(Date.parse(daily.almanacDay + 'T00:00:00Z') + 86400000).toISOString().slice(0, 10);
  await w.clock.setFixedTime(await w.evaluate(day => new Date(day + 'T12:00:00').getTime(), next));
  await w.evaluate(() => window.dispatchEvent(new Event('focus')));
  const newDate = poster.locator('.al-date').filter({ hasText:next.slice(5) });
  await newDate.waitFor();
  const tomorrow = await poster.locator('.quote-text').innerText();
  assert.ok(tomorrow && tomorrow !== caption, 'the new day must change the idle poster quote');
  await btn('返回本批').click();
  const line = w.locator('.pk-scene-banner[data-scene="daily_fortune"] .pk-scene-quote');
  assert.equal(await line.innerText(), caption);
  await w.reload();
  await newDate.waitFor();
  await restore(daily, false);
  console.log('PASS C042 next-day poster refreshed, old batch kept the original quote after reload');
}
