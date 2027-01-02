/** Six-theme checks against the actual Electron renderer. Uses synthetic data only. */
import assert from 'node:assert/strict';

function contrast(ink, base) {
  function luminance(rgb) {
    return [0.2126, 0.7152, 0.0722].reduce((value, factor, i) => {
      const n = rgb[i] / 255;
      return value + factor * (n <= 0.04045 ? n/12.92 : ((n + 0.055)/1.055) ** 2.4);
    }, 0);
  }
  const a = luminance(ink), b = luminance(base);
  return (Math.max(a,b) + 0.05) / (Math.min(a,b) + 0.05);
}

async function colors(locator) {
  return locator.evaluate(el => {
    const ctx = document.createElement('canvas').getContext('2d');
    const rgb = css => {
      ctx.clearRect(0,0,1,1);
      ctx.fillStyle = css;
      ctx.fillRect(0,0,1,1);
      return Array.from(ctx.getImageData(0,0,1,1).data);
    };
    const s = getComputedStyle(el);
    return {ink:rgb(s.color), base:rgb(s.backgroundColor), scheme:s.colorScheme, opacity:Number(s.opacity)};
  });
}

// Chromium can return the previous offscreen frame even after requestAnimationFrame.
// Sample only a frame displaying the current marker, regardless of its contrast.
let sampleId = 0;
async function sampleWindow(app, w, rect, xs, ys) {
  const marker = [24, 240, 8 + 7 * (sampleId++ % 32)];
  const point = await w.evaluate(rgb => {
    const dot = document.createElement('div');
    dot.id = 'sample-marker';
    dot.style.cssText = 'all:initial; position:fixed; left:16px; top:16px; width:8px; height:8px;' +
      'pointer-events:none; z-index:2147483647';
    dot.style.background = 'rgb(' + rgb.join(',') + ')';
    (document.querySelector('dialog:modal') || document.body).append(dot);
    // A filtered dialog can be the containing block for fixed elements.
    const { x, y, width, height } = dot.getBoundingClientRect();
    return [x + width / 2, y + height / 2];
  }, marker);
  try {
    const until = Date.now() + 4000;
    do {
      await w.evaluate(() => new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done))));
      const samples = await sampleFrame(app, { ...rect, marker, point }, xs, ys);
      if (samples) return samples;
    } while (Date.now() < until);
    throw new Error('Missing fresh frame for pixel sampling');
  } finally {
    await w.evaluate(() => document.getElementById('sample-marker')?.remove());
  }
}

async function sampleFrame(app, rect, xs, ys) {
  return app.evaluate(async ({BrowserWindow,nativeImage}, {box,xs,ys}) => {
    const page = BrowserWindow.getAllWindows()[0].webContents;
    const bitmap = nativeImage.createFromBuffer((await page.capturePage(undefined, {stayHidden:true})).toPNG());
    const {width,height} = bitmap.getSize();
    const pixels = bitmap.toBitmap();
    const pixel = (x, y) => {
      const col = Math.floor(x * width / box.viewWidth);
      const row = Math.floor(y * height / box.viewHeight);
      const i = 4 * (col + row * width);
      return [pixels[i+2], pixels[i+1], pixels[i]];
    };
    if (pixel(...box.point).some((v, i) => Math.abs(v - box.marker[i]) > 2)) return null;
    return xs.flatMap(u => ys.map(v => pixel(box.x + box.width*u, box.y + box.height*v)));
  }, {box:rect,xs,ys});
}

// Sample the rendered backdrop behind the text, including gradients and translucent layers.
export async function textContrast(app, w, locator) {
  const {ink, opacity} = await colors(locator);
  const rect = await locator.evaluate(el => {
    const range = document.createRange();
    range.selectNodeContents(el);
    const r = range.getBoundingClientRect();
    el.style.setProperty('-webkit-text-fill-color','transparent','important');
    return {x:r.x,y:r.y,width:r.width,height:r.height,viewWidth:innerWidth,viewHeight:innerHeight};
  });
  try {
    const samples = await sampleWindow(app, w, rect, [0.35,0.5,0.65,0.8], [0.05,0.5,0.95]);
    const alpha = opacity * ink[3] / 255;
    return Math.min(...samples.map(base =>
      contrast(base.map((v,i) => v + (ink[i] - v)*alpha),base)));
  } finally {
    await locator.evaluate(el => el.style.removeProperty('-webkit-text-fill-color'));
  }
}

export function pickerResize(app, w) {
  return async (width, height) => {
    // On Windows the hidden native frame can round requested dimensions by 1–2 pixels.
    const size = (x,y) => app.evaluate(({BrowserWindow}, args) => {
      const win = BrowserWindow.getAllWindows()[0];
      win.setMinimumSize(1024, 620);
      win.setContentSize(...args);
    }, [x,y]);
    await size(width, height);
    if (process.platform === 'win32') {
      // A one-pixel breakpoint change makes the previous frame look close enough.
      // Let the renderer acknowledge the resize before measuring native rounding.
      await w.waitForFunction(([a,b]) => Math.abs(innerWidth-a) <= 2 && Math.abs(innerHeight-b) <= 2, [width,height]);
      const [dx,dy] = await w.evaluate(async ([a,b]) => {
        await new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done)));
        return [a-innerWidth,b-innerHeight];
      }, [width,height]);
      if (dx || dy) await size(width+dx, height+dy);
    }
    await w.waitForFunction(([a,b]) => innerWidth === a && innerHeight === b, [width,height]);
    // Native offscreen capture may still refer to the pre-resize surface until a frame is painted.
    await w.evaluate(async () => {
      await document.fonts.ready;
      await new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done)));
    });
  };
}

// Check hit targets and visible order on the poster and below the cards.
async function checkDrawLayout(w, label, count) {
  const layout = await w.locator('.pk-main').evaluate((main, count) => {
    const rect = el => el.getBoundingClientRect();
    const visible = el => {
      const r = rect(el);
      return el.checkVisibility() && r.width > 0 && r.height > 0 && r.top >= -1 && r.left >= -1 &&
        r.right <= innerWidth + 1 && r.bottom <= innerHeight + 1 &&
        el.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2));
    };
    const tiers = [...main.querySelectorAll('.pool-tiers button')];
    const note = main.querySelector('.pool-tier-note');
    const back = main.querySelector('.pk-back-pool');
    const cards = [...main.querySelectorAll('.pk-cards article')];
    const errors = [];
    const sizes = tiers.map(el => Number(el.dataset.count));
    if (tiers.length !== 4 || !note) return { sizes, errors:['missing draw controls'] };
    if (tiers.some((el,i) => !visible(el) || (i && rect(el).left < rect(tiers[i-1]).right)) ||
        rect(tiers[3]).width <= rect(tiers[2]).width) errors.push('tier order or emphasis');
    if (!visible(note) || note.scrollWidth > note.clientWidth + 1 ||
        rect(note).top < rect(tiers[3]).bottom || Math.abs(rect(note).right - rect(tiers[3]).right) > 1)
      errors.push('five-draw note');
    if (cards.length !== count || Boolean(back) !== Boolean(count)) errors.push('unexpected result view');
    if (back && count) {
      const button = rect(back), grid = rect(main.querySelector('.pk-cards'));
      if (!visible(back) || Math.abs(button.left + button.right - grid.left - grid.right) > 2 ||
          cards.some(card => rect(card).bottom > button.top + 1) ||
          button.bottom > rect(main.querySelector('.pk-decision')).top + 1) errors.push('switch placement');
      if (back.querySelector('.pk-back-pool-current').textContent !== main.querySelector('.pk-scene-heading strong').textContent)
        errors.push('pool name');
    }
    return { sizes, errors };
  }, count);
  assert.deepEqual(layout, { sizes:[1,3,10,5], errors:[] }, label);
}

export async function checkPickerVisuals({ w, app, btn, shot, draw, bootPicker, history }) {
  const resize = pickerResize(app, w);
  const tile = w.getByTestId('pick-card').first();
  const waitMotion = async () => {
    await w.evaluate(async () => {
      await new Promise(done => requestAnimationFrame(done));
      await Promise.all(document.getAnimations().filter(a => a.effect.getComputedTiming().endTime <= 450)
        .map(a => a.finished.catch(() => {})));
    });
  };
  const verifyPass = async label => {
    await waitMotion();
    const problems = await tile.evaluate(article => {
      const box = el => el.getBoundingClientRect();
      const card = box(article);
      const parts = ['.pk-num','.pk-confirm-card','.pk-lock'].map(selector => article.querySelector(selector));
      const problems = [];
      for (const [i,el] of parts.entries()) {
        const a = box(el);
        if (a.width <= 0 || a.height <= 0 || a.left < card.left-1 || a.top < card.top-1 ||
            a.right > card.right+1 || a.bottom > card.bottom+1) problems.push(el.className + ' out of bounds');
        if (+getComputedStyle(el).opacity < 0.9) problems.push(el.className + ' is hidden');
        for (const other of parts.slice(i+1)) {
          const b = box(other);
          const x = Math.min(a.right,b.right) - Math.max(a.left,b.left);
          const y = Math.min(a.bottom,b.bottom) - Math.max(a.top,b.top);
          if (x > 0 && y > 0) problems.push([el.className,other.className,x,y]);
        }
      }
      return problems;
    });
    assert.deepEqual(problems, [], label + ' ' + JSON.stringify(problems));
  };
  // Resizing an Electron offscreen surface can discard unchanged accelerated
  // canvas layers. Set the viewport before drawing and verify the composed image.
  await resize(1280,720);
  await bootPicker({ pack:'endfield', badge:'total' });
  // Hold only the pass renderer's Image requests. PosterArt uses ordinary DOM images.
  await w.evaluate(() => {
    const Original = window.Image;
    const assign = Object.getOwnPropertyDescriptor(HTMLImageElement.prototype, 'src').set;
    window.auditPass = new Map();
    window.Image = function() {
      const image = new Original();
      Object.defineProperty(image, 'src', {set(value) {
        if (String(value).startsWith('steamcover://poster/') || String(value).startsWith('steamcover://capsule/')) {
          window.auditPass.set(value, {
            fail: () => image.dispatchEvent(new Event('error')),
            load: () => assign.call(image, document.querySelector('.brand-logo img').src),
          });
        } else assign.call(image, value);
      }});
      return image;
    };
  });
  const source = await draw();
  const rows = w.getByTestId('pick-card');
  const title = i => rows.nth(i).locator('.pk-info strong');
  const canvas = i => rows.nth(i).locator('.pk-endfield-pass');
  for (const i of [0,1,2]) {
    assert.equal(await title(i).innerText(), source.items[i].name);
    assert.ok(await title(i).isVisible());
    assert.ok(!await canvas(i).isVisible());
  }
  await w.evaluate(ids => {
    const poster = id => window.auditPass.get('steamcover://poster/' + id);
    const canvases = document.querySelectorAll('.pk-endfield-pass');
    canvases[2].getContext = () => null;
    poster(ids[0]).load();
    poster(ids[1]).fail();
    window.auditPass.get('steamcover://capsule/' + ids[1]).fail();
    poster(ids[2]).load();
  }, source.items.map(item => item.id));
  await canvas(0).waitFor();
  await canvas(0).dispatchEvent('contextlost');
  await title(0).waitFor();
  await canvas(0).dispatchEvent('contextrestored');
  await canvas(0).waitFor();
  await waitMotion();
  const { rect, rgba } = await canvas(0).evaluate(el => {
    const r = el.getBoundingClientRect();
    const ctx = el.getContext('2d');
    return {
      rect: { x:r.x, y:r.y, width:r.width, height:r.height, viewWidth:innerWidth, viewHeight:innerHeight },
      rgba: Array.from(ctx.getImageData(el.width/2, el.height/2, 1, 1).data),
    };
  });
  // The synthetic logo has a flat centre. A visible but empty layer must fail.
  const [painted] = await sampleWindow(app, w, rect, [0.5], [0.5]);
  assert.equal(rgba[3], 255);
  assert.ok(painted.every((v,i) => Math.abs(v-rgba[i]) <= 12),
    'Restored pass missing from window: ' + JSON.stringify({painted, rgba}));
  assert.ok(!await title(0).isVisible());
  for (const i of [1,2]) {
    assert.ok(await title(i).isVisible());
    assert.ok(!await canvas(i).isVisible());
  }
  await shot('audit-endfield-fallback');
  console.log('PASS Endfield slow/missing art, unavailable canvas and restoration');
  for (const size of [6,7,8,9,10]) {
    await bootPicker({size, pack:'endfield', badge:'total'});
    await draw(size);
    await tile.locator('.pk-num').filter({hasText:'92%'}).waitFor();
    for (const [width,height] of [[1080,680],[1280,720]]) {
      const label = [size,width,height].join('-');
      await resize(width,height);
      await tile.hover();
      await verifyPass(label + ' hover');
      await w.mouse.move(2,2);
      await tile.locator('.pk-pick').focus();
      await w.keyboard.press('Tab');
      await verifyPass(label + ' keyboard');
      await tile.locator('.pk-lock').click();
      await tile.and(w.locator('[data-locked=true]')).waitFor();
      await verifyPass(label + ' locked');
      if (size === 10) await shot('audit-endfield-' + label);
      await tile.locator('.pk-lock').click();
      await tile.and(w.locator('[data-locked=false]')).waitFor();
    }
  }
  console.log('PASS V1 Endfield 6–10, 1080×680 and 1280×720, hover/focus/locked');

  const measured = [];
  const assertContrast = (label, ratio, minimum = 4.5) => {
    assert.ok(ratio >= minimum, label + ' contrast ' + ratio);
    measured.push([label, Number(ratio.toFixed(2))]);
  };
  const checkDisabled = async (button, theme, state) => {
    await w.mouse.move(5,5);
    await waitMotion();
    const appearance = () => button.evaluate(el => {
      const s = getComputedStyle(el);
      return [s.color, s.background, s.opacity, s.outlineStyle, s.cursor, s.boxShadow, s.filter];
    });
    const idle = await appearance();
    assert.deepEqual(idle.slice(2), ['1', 'dashed', 'not-allowed', 'none', 'none'], theme + ' ' + state);
    assertContrast(theme + ' ' + state, await textContrast(app,w,button));
    await shot('audit-' + theme + '-' + state);
    await button.hover();
    await waitMotion();
    assert.deepEqual(await appearance(), idle, theme + ' ' + state + ' hover');
  };
  const tabs = async (first,second) => {
    const a = btn(first), b = btn(second);
    for (const [selected,other] of [[a,b],[b,a]]) {
      await selected.click();
      await w.mouse.move(2,2);
      await waitMotion();
      assert.equal(await selected.getAttribute('aria-pressed'),'true');
      assert.equal(await other.getAttribute('aria-pressed'),'false');
      const mark = el => getComputedStyle(el,'::after').content;
      assert.notEqual(await selected.evaluate(mark), 'none', first);
      assert.equal(await other.evaluate(mark), 'none', second);
      await selected.focus();
      await w.keyboard.press(selected === a ? 'Tab' : 'Shift+Tab');
      assert.ok(await other.evaluate(el => el === document.activeElement &&
        el.matches(':focus-visible') && getComputedStyle(el).outlineStyle !== 'none'), first);
    }
    await w.keyboard.press('Escape');
    await w.locator('.pk-panel').waitFor({state:'detached'});
  };
  for (const theme of ['forest','prism','balatro','endfield','rhine','apple']) {
    await w.evaluate(async () => {
      const id = (await window.steamPicker.getBootstrap()).activeProfile.id;
      localStorage.removeItem('picker.locks.' + id);
    });
    await bootPicker({ pack:theme, badge:'total' });
    await w.locator('html[data-theme="' + theme + '"]').waitFor();
    await resize(1080,680);
    await checkDrawLayout(w, theme + ' poster', 0);
    if (theme === 'balatro') {
      const pixel = await w.locator('.pool-banner').evaluate(el => {
        const selectors = ['.art-title', '.quote-text', '.pool-next span', '.pool-tier-note', '.pool-tiers strong'];
        return [...document.fonts].some(font => font.family.includes('BalatroPixel') && font.status === 'loaded') &&
          selectors.every(selector => {
            const style = getComputedStyle(el.querySelector(selector));
            return style.fontFamily.startsWith('BalatroPixel') && style.fontSynthesisWeight === 'none';
          });
      });
      assert.ok(pixel, 'pixel poster uses the bundled font without synthetic bold');
    }
    assertContrast(theme + ' poster note', await textContrast(app,w,w.locator('.pool-tier-note')));
    await shot('audit-' + theme + '-poster');
    const ten = await draw(10);
    await waitMotion();
    await checkDrawLayout(w, theme + ' ×10', 10);
    await shot('audit-' + theme + '-ten');
    await resize(1280,720);
    await checkDrawLayout(w, theme + ' ×10 at 1280×720', 10);
    const back = btn('换卡池');
    await back.focus();
    await w.keyboard.press('Enter');
    await w.locator('.pool-banner').waitFor();
    await btn('返回本批').click();
    assert.equal(await w.locator('.pk-cards').getAttribute('data-batch-key'), ten.key);
    await draw(5);
    await waitMotion();
    for (const [width,height] of [[1080,680],[1280,721],[1280,720]]) {
      await resize(width,height);
      await checkDrawLayout(w, theme + ' ×5 ' + width + '×' + height, 5);
    }
    await shot('audit-' + theme + '-five');
    const rims = await w.locator('.pool-tiers button').evaluateAll(nodes =>
      nodes.map(node => getComputedStyle(node).borderColor));
    const rim = theme === 'balatro' ? 'rgb(247, 244, 236)' : 'rgba(255, 255, 255, 0.32)';
    assert.deepEqual(rims, Array(4).fill(rim), theme + ' draw button rims');
    for (const count of [1,3,10,5]) {
      const tier = w.locator(`.pool-tiers button[data-count="${count}"]`);
      for (const line of ['strong', 'small']) {
        assertContrast(theme + ' ×' + count + ' ' + line, await textContrast(app,w,tier.locator(line)), count === 5 ? 6.8 : 4.5);
      }
    }
    await w.mouse.move(5,5);
    await waitMotion();
    for (const selector of ['.pk-back-pool span:first-of-type','.pk-back-pool-current','.pool-tier-note']) {
      assertContrast(theme + ' ' + selector, await textContrast(app,w,w.locator(selector)));
    }
    const hint = w.locator('.pk-decision > p');
    await hint.filter({hasText:'点击卡片锁定'}).waitFor();
    const checkHint = async (state, token) => {
      const colors = await hint.evaluate((el, token) => {
        const style = getComputedStyle(el);
        const swatch = document.createElement('span').style;
        const ink = style.getPropertyValue(token).trim();
        swatch.color = !ink && token === '--lock-note' ? style.getPropertyValue('--v56-border-locked').trim() : ink;
        return [style.color, swatch.color];
      }, token);
      assert.equal(colors[0], colors[1], theme + ' ' + state + ' hint color');
      assertContrast(theme + ' ' + state, await textContrast(app,w,hint));
    };
    await checkHint('hint', '--text-2');
    await tile.locator('.pk-pick').click();
    await hint.filter({hasText:'已锁定'}).waitFor();
    await waitMotion();
    await checkHint('locked', '--lock-note');
    await w.keyboard.press('2');
    await hint.filter({hasText:'已选中'}).waitFor();
    await waitMotion();
    await checkHint('selected', '--text');
    if (theme === 'apple') {
      assertContrast('apple primary',await textContrast(app,w,w.locator('.pk-decision .pk-primary')));
    }
    await w.keyboard.press('Escape');
    await history(false);
    await tabs('最近记录','日历');
    await w.locator('.pk-pick').nth(1).click();
    await w.waitForFunction(() => document.querySelectorAll('.pk-pick[aria-pressed=true]').length === 2);
    await btn('抽卡偏好').click();
    const count = w.getByLabel('自定义抽卡张数（2–10 款）');
    await count.selectOption('2');
    const save = btn('保存并抽 2 款');
    assert.ok(await save.isDisabled());
    await checkDisabled(save, theme, 'disabled');
    await count.selectOption('3');
    assert.ok(await btn('保存并抽 3 款').isEnabled());
    await tabs('抽卡权重偏好','排除与推荐管理');
    await shot('audit-' + theme);
    await w.keyboard.press('1');
    await w.locator('.pk-decision .pk-primary').click();
    const launch = w.locator('.pk-final .pk-actions .pk-primary');
    await launch.waitFor();
    // Intercept one request without forwarding a Steam URL or recording it
    // among the separate immersive suite's launch requests.
    await app.evaluate(({shell}) => {
      const capture = shell.openExternal;
      shell.openExternal = async () => {
        shell.openExternal = capture;
        await new Promise(resolve => { globalThis.releaseLaunch = resolve; });
      };
    });
    try {
      await launch.click();
      await w.locator('.pk-final .pk-primary:disabled').waitFor();
      await checkDisabled(launch, theme, 'final-disabled');
    } finally {
      await app.evaluate(() => { globalThis.releaseLaunch?.(); delete globalThis.releaseLaunch; });
    }
    await w.locator('.pk-final .pk-primary:enabled').waitFor();
    console.log('PASS V2 V4 V5',theme,measured.filter(([name]) => name.startsWith(theme)));
  }
  await resize(1280,760);
}
