/** PICKER_AUDIT=wall uses 18 numbered offline posters in the disposable smoke profile. */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { pickerResize } from './picker-visuals.mjs';

// Measure the actual CSS animation. The second group must meet the first on the next lap.
function measureWall(wall) {
  const area = wall.parentElement.getBoundingClientRect();
  const bounds = wall.getBoundingClientRect();
  const matrix = new DOMMatrix(getComputedStyle(wall).transform);
  const angle = Math.atan2(matrix.b, matrix.a);
  const cos = Math.cos(angle), sin = Math.sin(angle);
  const margins = [];
  // Project the four corners of the unobscured right 40% into the rotated wall.
  for (const x of [area.right - area.width * .4, area.right]) {
    for (const y of [area.top, area.bottom]) {
      const dx = x - bounds.left - bounds.width / 2;
      const dy = y - bounds.top - bounds.height / 2;
      margins.push(wall.offsetWidth / 2 - Math.abs(dx*cos + dy*sin),
        wall.offsetHeight / 2 - Math.abs(dy*cos - dx*sin));
    }
  }
  const tracks = [...wall.querySelectorAll('.wall-track')].map(track => {
    const animation = track.getAnimations()[0];
    const start = animation.currentTime;
    const { duration, delay, easing, iterations } = animation.effect.getTiming();
    const position = (t, group) => {
      animation.currentTime = t;
      return track.children[group].firstElementChild.getBoundingClientRect();
    };
    const a = position(0, 0), b = position(1000, 0);
    const end = position(duration + delay - 1, 1), next = position(duration + delay + 1, 0);
    animation.currentTime = start;
    return { duration, delay, easing, repeats:iterations === Infinity,
      dx:b.x - a.x, dy:b.y - a.y, seam:Math.hypot(next.x - end.x, next.y - end.y) };
  });
  return { angle:angle*180/Math.PI, margin:Math.min(...margins), tracks };
}

// Do not seek the animation during this optional real-time run. The geometry
// checks below deliberately move currentTime and are not evidence of playback.
async function checkPlayback(w, wall, laps) {
  const sample = await wall.evaluateHandle(el => {
    const images = [...el.querySelectorAll('.pk-poster')];
    const tracks = [...el.querySelectorAll('.wall-track')].map(track => {
      const animation = track.getAnimations()[0];
      const state = { track, animation, start: animation.currentTime, cycles: 0 };
      state.count = () => state.cycles++;
      track.addEventListener('animationiteration', state.count);
      return state;
    });
    return { images, tracks };
  });
  let requests = 0;
  const count = request => { if (request.url().startsWith('steamcover:')) requests++; };
  w.on('request', count);
  try {
    for (let lap = 1; lap <= laps; lap++) {
      await w.waitForFunction(({ sample, lap }) => sample.tracks.every(({ animation, start, cycles }) =>
        cycles >= lap && animation.currentTime - start >= lap * 48000),
      { sample, lap }, { polling: 250, timeout: 60000 });
      const result = await sample.evaluate(({ images, tracks }) => ({
        images: images.length, distinct: new Set(images.map(img => img.src)).size,
        decoded: images.every(img => img.isConnected && img.complete && img.naturalWidth === 600),
        running: tracks.filter(({ track, animation }) => track.isConnected &&
          track.getAnimations()[0] === animation && animation.playState === 'running').length,
      }));
      assert.deepEqual(result, { images: 36, distinct: 18, decoded: true, running: 3 });
      assert.equal(requests, 0, 'unexpected cover requests during steady playback');
      console.log('PASS wall live lap', lap, result, 'additional cover requests', requests);
    }
  } finally {
    w.off('request', count);
    await sample.evaluate(({ tracks }) => {
      for (const state of tracks) state.track.removeEventListener('animationiteration', state.count);
    });
    await sample.dispose();
  }
}

// Give a second profile six existing posters, six landscape-only covers and
// six games without artwork. Use distinct IDs rather than removing warm files.
async function checkFallbacks({ w, btn, dir, load, shot, other }, wall, checkStatic) {
  const wide = await w.evaluate(() => {
    const c = document.createElement('canvas');
    c.width = 616;
    c.height = 353;
    const g = c.getContext('2d');
    g.fillStyle = '#304766';
    g.fillRect(0, 0, c.width, c.height);
    g.fillStyle = '#fff2cf';
    g.font = 'bold 44px sans-serif';
    g.textAlign = 'center';
    g.fillText('横图', 308, 190);
    return c.toDataURL('image/jpeg').split(',')[1];
  });
  other.apps.forEach((game, i) => {
    if (i % 3 === 0) return;
    game.appid = 3800000 + i;
    if (i % 3 === 1)
      fs.writeFileSync(path.join(dir, 'covers', 'capsule_616x353-' + game.appid + '.jpg'), Buffer.from(wide, 'base64'));
  });
  const imported = await w.evaluate(text => window.steamPicker.importSnapshot(text), JSON.stringify(other));
  assert.ok(imported.ok);
  // Let the new profile initialise its own preferences.
  await w.reload();
  await w.locator('.pool-banner[data-pool="daily_fortune"]').waitFor();
  const mixed = async () => {
    await w.waitForFunction(() => {
      const nodes = selector => [...document.querySelectorAll('.poster-wall ' + selector)];
      return nodes('.pk-poster.ready').length === 12 && nodes('.pk-monogram').length === 12 &&
        nodes('.pk-wide').filter(img => img.naturalWidth === 616 && img.naturalHeight === 353).length === 12;
    });
    const groups = await wall.locator('.wall-group').evaluateAll(groups => groups.map(group =>
      [...group.querySelectorAll('.pk-art')].map(art => art.querySelector('.pk-poster, .pk-wide')?.src ?? art.textContent)));
    assert.equal(groups.length, 6);
    for (let i = 0; i < groups.length; i += 2) assert.deepEqual(groups[i], groups[i + 1]);
  };
  await mixed();
  await shot('wall-mixed');
  await btn('卡池目录').click();
  await w.locator('dialog:modal').waitFor();
  await w.emulateMedia({ reducedMotion:'reduce' });
  await w.locator('.poster-wall[data-wall-mode="static"]').waitFor();
  await checkStatic();
  await w.emulateMedia({ reducedMotion:'no-preference' });
  await mixed();
  const states = () => wall.locator('.wall-track').evaluateAll(list => list.map(el => el.getAnimations()[0].playState));
  assert.deepEqual(await states(), ['paused', 'paused', 'paused']);
  await w.keyboard.press('Escape');
  await w.locator('dialog:modal').waitFor({ state:'detached' });
  assert.deepEqual(await states(), ['running', 'running', 'running']);
  assert.deepEqual((await load()).history, []);
  console.log('PASS wall mixed artwork, cloned groups, reduce motion toggled inside directory, resume without a draw');
}

export async function checkPosterWall(ctx) {
  const { w, app, load, shot, bootPicker } = ctx;
  const laps = Number(process.env.PICKER_WALL_LAPS ?? 0);
  assert.ok(Number.isSafeInteger(laps) && laps >= 0, 'Invalid PICKER_WALL_LAPS');
  const resize = pickerResize(app, w);
  const before = (await load()).history;
  const ids = await w.evaluate(async () => (await window.steamPicker.getLibrary()).games.map(g => g.appid));
  assert.equal(ids.length, 18);
  const wall = w.locator('.poster-wall');
  const ready = n => w.waitForFunction(count =>
    document.querySelectorAll('.poster-wall .pk-poster.ready').length === count, n);
  const show = async (n, lowPerf = false, pack = 'forest') => {
    const votes = { any:Object.fromEntries(ids.slice(n).map(id => [id, -1])) };
    await bootPicker({ scene:'any', equal:false, lowPerf, pack, votes });
    await wall.waitFor();
    assert.equal(Number(await w.locator('.candidate-num').innerText()), n);
    await ready(lowPerf ? Math.min(n, 9) : n < 6 ? n : 36);
    await wall.evaluate(el => Promise.all(el.getAnimations({ subtree:true })
      .filter(a => a instanceof CSSTransition && a.transitionProperty === 'opacity')
      .map(a => a.finished)));
  };
  const checkStatic = async () => {
    assert.equal(await wall.getAttribute('data-wall-mode'), 'static');
    assert.equal(await wall.locator('.pool-print').count(), 9);
    assert.equal(await wall.locator('.wall-track, [data-wall-clone]').count(), 0);
  };
  try {
    await w.emulateMedia({ reducedMotion:'no-preference' });
    await show(18);
    if (laps) await checkPlayback(w, wall, laps);
    for (const [width, height] of [[1080,680], [1280,720], [1920,1080]]) {
      await resize(width, height);
      const { angle, margin, tracks } = await wall.evaluate(measureWall);
      assert.ok(Math.abs(angle - 17) < .01 && margin >= -1, JSON.stringify({ angle, margin }));
      assert.equal(tracks.length, 3);
      for (const [i, t] of tracks.entries()) {
        assert.equal(t.duration, 48000);
        assert.equal(t.delay, [0, -6000, -12000][i]);
        assert.equal(t.easing, 'linear');
        assert.ok(t.repeats && t.dx > 0 && t.dy < 0);
        assert.ok(Math.abs(Math.atan2(t.dx, -t.dy)*180/Math.PI - 17) < .05);
        assert.ok(Math.hypot(t.dx - tracks[0].dx, t.dy - tracks[0].dy) < .05);
        const travel = Math.hypot(t.dx, t.dy) * .002;
        assert.ok(Math.abs(t.seam - travel) < .02, 'unexpected wall jump across ±1 ms: ' + t.seam);
      }
      console.log('PASS wall', width, height, JSON.stringify({ margin, tracks }));
      await shot('wall-forest-' + width);
    }
    await w.emulateMedia({ reducedMotion:'reduce' });
    await ready(9);
    await checkStatic();
    await w.emulateMedia({ reducedMotion:'no-preference' });
    await ready(36);
    await resize(1280,720);
    for (const theme of ['prism','balatro','endfield','rhine','apple']) {
      await show(18, false, theme);
      await shot('wall-' + theme + '-1280');
    }
    await show(5);
    await checkStatic();
    const fade = el => getComputedStyle(el).transitionDuration;
    assert.equal(await wall.locator('.pk-poster').first().evaluate(fade), '0.22s');
    await shot('wall-small');
    await show(6);
    assert.equal(await wall.locator('.wall-track').count(), 3);
    await show(18, true);
    await checkStatic();
    assert.equal(await wall.locator('.pk-poster').first().evaluate(fade), '0s');
    await shot('wall-low');
    assert.deepEqual((await load()).history, before);
    console.log('PASS wall six themes, live reduced motion, five/six threshold, small poster fade and low performance');
    await checkFallbacks(ctx, wall, checkStatic);
  } finally {
    await w.emulateMedia({ reducedMotion:null });
  }
}
