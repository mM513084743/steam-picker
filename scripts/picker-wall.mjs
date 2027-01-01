/** PICKER_AUDIT=wall uses 18 numbered offline posters in the disposable smoke profile. */
import assert from 'node:assert/strict';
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

export async function checkPosterWall({ w, app, load, shot, bootPicker }) {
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
  } finally {
    await w.emulateMedia({ reducedMotion:null });
  }
}
