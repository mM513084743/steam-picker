/** Start the built Electron app on a separate copy of the v0.5.9 test backup. */
import { _electron } from 'playwright-core';
import { graphicsArgs, checkGraphics, captureFailure } from './picker-graphics.mjs';
import { createRequire } from 'node:module';
import { once } from 'node:events';
import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';

// A working set includes shared caches and unused pages. In the optional
// diagnostic run, inspect live data after GC and apply pressure only to this
// disposable Chromium instance once all interactions have finished.
async function rendererSample(app) {
  return app.evaluate(({ BrowserWindow, app }) => {
    const pid = BrowserWindow.getAllWindows()[0].webContents.getOSProcessId();
    const tab = app.getAppMetrics().find(m => m.pid === pid);
    const { workingSetSize, privateBytes } = tab.memory;
    return { pid, rss: Math.round(workingSetSize / 1024),
      privateMiB: privateBytes == null ? undefined : Math.round(privateBytes / 1024) };
  });
}

async function diagnose(app, session, label) {
  await session.send('HeapProfiler.collectGarbage');
  const counters = await session.send('Memory.getDOMCounters');
  const heap = await session.send('Runtime.getHeapUsage');
  const renderer = await rendererSample(app);
  const mib = bytes => bytes == null ? undefined : +(bytes / 1048576).toFixed(1);
  console.log('diagnostic', label, JSON.stringify({
    ...renderer, heapMiB: mib(heap.usedSize), heapCapacityMiB: mib(heap.totalSize),
    embedderMiB: mib(heap.embedderHeapUsedSize), backingMiB: mib(heap.backingStorageSize), ...counters,
  }));
}

export async function checkDesktopUpgrade(root, dir) {
  const packaged = process.env.PICKER_UPGRADE_EXE;
  const require = createRequire(import.meta.url);
  const executablePath = packaged ? path.resolve(packaged) : require('electron');
  fs.accessSync(executablePath, fs.constants.X_OK);
  const rounds = Number(process.env.PICKER_UPGRADE_DRAWS || 8);
  // Two thousand draws expose 9,500 cards, still within one 10k round.
  assert.ok(Number.isInteger(rounds) && rounds >= 1 && rounds <= 2000);
  const pause = Number(process.env.PICKER_UPGRADE_PAUSE_MS || 0);
  assert.ok(Number.isInteger(pause) && pause >= 0 && pause <= 30000);
  const profile = path.join(dir, 'desktop');
  const database = path.join(profile, 'data', 'steam-picker.db');
  fs.mkdirSync(path.dirname(database), { recursive: true });
  fs.copyFileSync(path.join(dir, 'previous.db'), database, fs.constants.COPYFILE_EXCL);
  fs.mkdirSync(path.join(profile, 'test-steam', 'steamapps'), { recursive: true });
  const env = { ...process.env, STEAM_PICKER_USER_DATA: profile, STEAM_PICKER_TEST_ART: '1', PICKER_HEADLESS: '1' };
  delete env.ELECTRON_RUN_AS_NODE;
  const output = env.PICKER_OUTPUT;
  if (output) fs.mkdirSync(output, { recursive: true });
  const errors = [];
  let app, page;
  const test = name => page.getByTestId(name);
  async function shot(name) {
    if (!output) return;
    const png = await app.evaluate(async ({ BrowserWindow }) =>
      (await BrowserWindow.getAllWindows()[0].webContents.capturePage(undefined, { stayHidden: true })).toPNG().toString('base64'));
    fs.writeFileSync(path.join(output, 'upgrade-' + name + '.png'), Buffer.from(png, 'base64'));
  }
  async function start() {
    const start = performance.now();
    app = await _electron.launch({
      executablePath, cwd: root, env,
      args: ['--disable-backgrounding-occluded-windows', '--disable-renderer-backgrounding',
        ...graphicsArgs(env), ...(packaged ? [] : [root])],
    });
    page = await app.firstWindow();
    const identity = await app.evaluate(({ app }) => [app.isPackaged, app.getVersion()]);
    assert.deepEqual(identity, [!!packaged, require('../package.json').version], 'unexpected desktop executable');
    console.log('PASS desktop target', packaged ? 'packaged' : 'development', identity[1]);
    page.on('pageerror', error => errors.push(error.message));
    page.setDefaultTimeout(25000);
    assert.equal(await app.evaluate(({ app, shell }) => {
      shell.openExternal = async () => { throw Error('Unexpected external launch'); };
      globalThis.fetch = async () => new Response(null, { status: 404 });
      return app.getPath('userData');
    }), profile);
    await test('picker-page').waitFor();
    assert.equal(await test('mode-full').count(), 0);
    await checkGraphics(env, app, page);
    const boot = await page.evaluate(() => window.steamPicker.getBootstrap());
    assert.equal(boot.dbPath, database);
    assert.equal(boot.profiles.length, 2);
    assert.equal(boot.settings.apiKeyState, 'legacy');
    assert.equal(boot.settings.proxyUrl, '');
    assert.match(boot.settings.proxyError, /联网请求已暂停/);
    console.log('PASS existing installation, no first-run prompt, unsafe proxy blocked, ms', Math.round(performance.now() - start));
    return boot.activeProfileId;
  }
  const load = (id, extra = {}) => page.evaluate(([id, extra]) =>
    window.steamPicker.batchCommand(id, { op: 'load', ...extra }), [id, extra]);
  try {
    const id = await start();
    await test('images-later').click();
    const original = await load(id);
    assert.equal(original.history.length, 1);
    assert.equal(original.history[0].key, 'legacy');
    assert.deepEqual(original.history[0].locks, [10000]);
    assert.equal(original.history[0].chosen, 10001);
    assert.ok(original.history[0].items.every(item => item.rarity === undefined));
    assert.equal(original.groups.length, 2);
    assert.equal(original.prefs.lowPerf, true);
    await test('enter-minimal').click();
    const search = test('minimal-search');
    await search.fill('甲的译名');
    await page.locator('[data-testid="minimal-row"][data-appid="10000"]').waitFor();
    await test('minimal-pick').click();
    await page.locator('[data-picked="true"][data-appid="10000"]').waitFor();
    await shot('minimal');
    await test('enter-full').click();
    await test('picker-page').waitFor();
    assert.deepEqual((await load(id)).history, original.history);
    await page.getByRole('button', { name: '快速', exact: true }).first().click();

    const observed = new Map([['legacy', original.history[0].items.map(item => item.id)]]);
    const drawn = new Set();
    const latencies = [];
    const renderer = await rendererSample(app);
    const session = env.PICKER_UPGRADE_DIAGNOSE === '1' ? await page.context().newCDPSession(page) : null;
    const startedAt = Date.now() / 1000;
    const runStarted = performance.now();
    let previous = 'legacy';
    for (let n = 0; n < rounds; n++) {
      const count = [1, 3, 5, 10][n % 4];
      // Space out a soak test without counting the pause as draw latency.
      if (pause) await page.waitForTimeout(pause);
      const start = performance.now();
      await page.locator('.pool-tiers button[data-count="' + count + '"]').click();
      await page.waitForFunction(({ previous, count }) => {
        const row = document.querySelector('.pk-cards:not(.revealing)');
        return row && row.dataset.batchKey !== previous && row.querySelectorAll('[data-testid="pick-card"]').length === count;
      }, { previous, count });
      latencies.push(performance.now() - start);
      const { key, cards } = await page.locator('.pk-cards').evaluate(row => ({
        key: row.dataset.batchKey, cards: [...row.querySelectorAll('[data-testid="pick-card"]')].map(el => Number(el.dataset.appid)),
      }));
      assert.ok(key && !observed.has(key));
      for (const card of cards) {
        assert.ok(!drawn.has(card), 'repeated game in a single round at draw ' + (n + 1));
        drawn.add(card);
      }
      assert.ok(!cards.some(i => i === 10003 || i === 10004 || i === 10005));
      observed.set(key, cards);
      previous = key;
      if ((n + 1) % 20 === 0 || n + 1 === rounds) {
        const sample = await rendererSample(app);
        assert.equal(sample.pid, renderer.pid, 'renderer restarted');
        assert.ok(sample.rss > 0);
        console.log('draws', n + 1, 'renderer MiB', sample.rss);
        if (session && (n === 19 || (n + 1) % 200 === 0 || n + 1 === rounds)) {
          await diagnose(app, session, n + 1);
        }
      }
    }
    console.log('PASS no repeated games in the round', drawn.size);
    console.log('Draw loop seconds', +((performance.now() - runStarted) / 1000).toFixed(1));
    latencies.sort((a, b) => a - b);
    console.log('PASS full-mode tiers, click to result incl. animation (ms)', {
      rounds, median: Math.round(latencies[Math.ceil(rounds / 2) - 1]), p95: Math.round(latencies[Math.ceil(rounds * 0.95) - 1]),
    });
    if (session) {
      await page.waitForTimeout(5000);
      await diagnose(app, session, 'idle');
      await session.send('Memory.simulatePressureNotification', { level: 'critical' });
      await page.waitForTimeout(2000);
      await diagnose(app, session, 'pressure');
      await session.detach();
    }
    await shot('full');
    const saved = await load(id);
    assert.equal(saved.history.length, Math.min(observed.size, 200));
    assert.equal(saved.history[0].key, previous);
    assert.ok(saved.history[0].items.every(item => item.rarity));
    // Close the last window as a player would, including the normal database
    // checkpoint. Wait for the process, not just the renderer, before restart.
    const closing = performance.now();
    const exited = once(app.process(), 'exit', { signal: AbortSignal.timeout(30000) });
    await app.evaluate(({ BrowserWindow }) => {
      const [win] = BrowserWindow.getAllWindows();
      setImmediate(() => win.close());
    });
    const [code, signal] = await exited;
    app = undefined;
    assert.deepEqual([code, signal], [0, null]);
    console.log('PASS main window closed, process exit in ms', Math.round(performance.now() - closing));
    assert.equal(await start(), id);
    assert.deepEqual((await load(id)).history, saved.history);
    // The recent window is capped at 200 entries. Also read each calendar
    // page to check the complete set across a restart or month boundary.
    const all = [];
    const month = seconds => {
      const date = new Date(seconds * 1000);
      return date.getFullYear() + '-' + String(date.getMonth() + 1).padStart(2, '0');
    };
    const legacy = original.history[0];
    const legacyMonth = month(legacy.at);
    const legacyDate = legacyMonth + '-' + String(new Date(legacy.at * 1000).getDate()).padStart(2, '0');
    assert.notEqual(legacyMonth, month(startedAt));
    const months = new Set([legacyMonth, month(startedAt), month(Date.now() / 1000)]);
    for (const m of [...months].sort().reverse()) {
      const first = all.length;
      let draws;
      for (let offset = 0; ; offset += 50) {
        const result = await load(id, { month: m, offset });
        if (!offset) {
          draws = Object.values(result.days).reduce((sum, d) => sum + d.draws, 0);
          if (m === legacyMonth) {
            assert.deepEqual(result.days, { [legacyDate]: { day: legacyDate, draws: 1, chosen: 1, launched: 1 } });
            assert.deepEqual(result.history, [legacy]);
          }
        }
        all.push(...result.history);
        assert.ok(all.length <= observed.size);
        if (!result.more) break;
        assert.equal(result.history.length, 50);
      }
      assert.equal(all.length - first, draws, 'daily totals and page results differ in ' + m);
    }
    assert.equal(all.length, observed.size);
    assert.deepEqual(all.map(batch => [batch.key, batch.items.map(item => item.id)]), [...observed].reverse());
    console.log('PASS previous month, chosen and launched totals, daily counts and order across calendar pages');
    assert.deepEqual(errors, []);
    console.log('PASS upgraded desktop, mode switch, restart, full calendar, no duplicate batches', all.length);
  } catch (error) {
    console.error('Upgrade desktop check failed', error, errors);
    await captureFailure(page, () => shot('failure'));
    throw error;
  } finally {
    if (app) await app.close();
  }
}
