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
