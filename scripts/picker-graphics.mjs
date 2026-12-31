/** Graphics overrides and assertions for isolated Electron checks only. */
import assert from 'node:assert/strict';

export function graphicsArgs(env) {
  const args = env.PICKER_LOW_MEMORY === '1' ? ['--enable-low-end-device-mode'] : [];
  if (env.PICKER_NO_GPU === '1') {
    // With just --disable-gpu, Windows can still serve WebGL via the Basic Render Driver.
    args.push('--disable-gpu', '--disable-webgl', '--disable-software-rasterizer');
  } else if (env.PICKER_SWIFTSHADER === '1') {
    args.push('--use-gl=angle', '--use-angle=swiftshader');
  }
  return args;
}

export async function checkGraphics(env, app, page) {
  if (env.PICKER_NO_GPU !== '1') return;
  await page.waitForLoadState('domcontentloaded');
  assert.equal(await app.evaluate(({ app }) => app.isHardwareAccelerationEnabled()), false);
  const contexts = await page.evaluate(() => ['webgl', 'webgl2'].map(
    type => !!document.createElement('canvas').getContext(type),
  ));
  assert.deepEqual(contexts, [false, false]);
  console.log('PASS hardware acceleration disabled, neither WebGL version available');
}

// Each moving side keeps its shape without a separate compositor mask.
export async function checkPouchEdges(frame) {
  const edges = await frame.locator('#pack > .gusset-slice').evaluateAll(slices =>
    slices.map(el => {
      const slice = getComputedStyle(el);
      const paint = getComputedStyle(el, '::before');
      return {
        movingMask: slice.clipPath !== 'none',
        depth: slice.transform !== 'none',
        points: paint.clipPath.startsWith('polygon(')
          ? Array.from(paint.clipPath.matchAll(/(-?[\d.]+)%/g), m => Number(m[1])) : [],
        painted: paint.content !== 'none' && paint.backgroundColor !== 'rgba(0, 0, 0, 0)' &&
          parseFloat(paint.width) > 0 && parseFloat(paint.height) > 0 &&
          paint.width === slice.width && paint.height === slice.height,
      };
    }));
  assert.equal(edges.length, 18, 'nine slices on each side of the pouch');
  assert.ok(edges.every(e => !e.movingMask), 'unexpected clip on a transformed pouch slice');
  assert.ok(edges.every(e => e.depth && e.points.length === 30 && e.painted), 'missing curved pouch edge');
  // The two runs of nine slices share the same depths and use mirrored X coordinates.
  for (let i = 0; i < 9; i++) {
    const opposite = edges[i + 9].points;
    assert.ok(edges[i].points.every((v, j) => j % 2
      ? v === opposite[j]
      : Math.abs(v + opposite[j] - 100) < 0.02), 'pouch edges should be mirror images');
  }
}

// A stalled compositor may never return a screenshot. Log the original
// failure first and bound the time spent gathering further evidence.
export async function captureFailure(page, takeScreenshot, timeout = 10000) {
  if (!page || page.isClosed()) return;
  let timer;
  try {
    console.error((await page.locator('body').innerText({ timeout: 3000 }).catch(() => '')).slice(-500));
    await Promise.race([takeScreenshot(), new Promise((_, reject) => {
      timer = setTimeout(() => reject(Error('capture timed out')), timeout);
    })]);
  } catch (error) {
    console.warn('Failure screenshot unavailable:', error.message);
  } finally {
    clearTimeout(timer);
  }
}
