import assert from 'node:assert/strict';

export async function checkShelfNavigation(ctx) {
  const { w, env, desktopTimeout } = ctx;
  // On a CPU-only display it can take seconds to produce each of the two
  // stable frames Playwright requires for a real click on the WebGL shelf.
  if (env.PICKER_SWIFTSHADER === '1') w.setDefaultTimeout(60000);
  try {
    await exerciseShelf(ctx);
  } finally {
    w.setDefaultTimeout(desktopTimeout);
  }
}

async function exerciseShelf({ w, app, btn, env, load, shot, waitForBatch }) {
  // A one-off immersive opening must not change the mode used for group draws.
  const mode = await w.locator('.pool-mode [aria-pressed=true]').innerText();
  const nav = id => w.getByTestId('nav-'+id).click();
  await nav('groups');
  await w.getByText('创建你的第一个分组').waitFor();
  assert.equal(await w.locator('.shelf-frame').count(),0);
  await w.evaluate(async()=>{
    const api = window.steamPicker, profile = (await api.getBootstrap()).activeProfile.id;
    const all = (await api.getLibrary()).games.map(game => game.appid);
    for(const [name,members] of [['试试这些',[413150,1868140]],['一起玩',[413150]],['待整理',[]],['所有收藏',all]]) {
      await api.groups(profile,{op:'save',group:{id:0,mode:'manual',name,members}});
    }
  });
  await app.evaluate(({BrowserWindow}) => BrowserWindow.getAllWindows()[0].setSize(1080,680));
  await nav('library');
  await w.getByLabel('游戏库分组').selectOption({label:'试试这些 · 2'});
  assert.equal(await btn('新建分组').count(),0);
  const fallback = w.locator('.groups-notice').filter({hasText:'3D 收藏架暂时无法显示，已切换到列表'});
  if (env.PICKER_SHELF_RECOVERY === 'initial') {
    await w.addInitScript(() => {
      if (!location.pathname.endsWith('/shelf/index.html')) return;
      const get = HTMLCanvasElement.prototype.getContext;
      HTMLCanvasElement.prototype.getContext = function(type, ...args) {
        return type.startsWith('webgl') ? null : get.call(this, type, ...args);
      };
    });
  }
  await btn('管理分组 ↗').click();
  // Graphics checks already confirmed that both WebGL contexts are unavailable in no-GPU mode.
  if (env.PICKER_SHELF_RECOVERY === 'initial' || (env.PICKER_NO_GPU === '1' && !env.PICKER_SHELF_RECOVERY)) {
    await fallback.waitFor({timeout:30000});
    assert.equal(await w.locator('.shelf-frame').count(), 0);
    assert.ok(await btn('3D 收藏架').isEnabled());
    await shot('shelf-initial-recovery');
    console.log('PASS first 3D load without WebGL falls back to the list and permits retry');
    return;
  }
  const ready = () => w.locator('.shelf-frame[data-ready="true"]').waitFor({timeout:20000});
  await ready();
  const info = w.locator('.shelf-info h2');
  const playlist = w.getByTestId('shelf-playlist');
  const track = id => w.getByTestId('shelf-track-'+id);
  const currentTrack = playlist.locator('[data-testid^="shelf-track-"]:is([data-current="true"],[aria-selected="true"])');
  const selected = async () => Number((await currentTrack.getAttribute('data-testid')).slice('shelf-track-'.length));
  const query = w.getByLabel('搜索组内游戏',{exact:true});
  const detail = w.locator('.showcase');
  const presented = (mode, id) => w.frameLocator('.shelf-frame')
    .locator('canvas[data-presented="'+mode+'"]'+(id ? '[data-selection$="/'+id+'"]' : ''))
    .waitFor({timeout:30000});
  const name = await info.textContent();
  await presented('archive');
  if (env.PICKER_SHELF_RECOVERY) {
    // 'software' exercises the real slow adapter. Otherwise reproduce a live
    // iframe whose rendering has stopped, without touching the production app.
    const canvas = w.frameLocator('.shelf-frame').locator('canvas[data-presented="archive"]');
    const members = env.PICKER_SHELF_RECOVERY === 'members';
    const mode = members ? 'members' : 'inspect';
    const expected = members ? 1868140 : Number((await canvas.getAttribute('data-selection')).split('/').at(-1));
    const before = (await load()).history;
    if (env.PICKER_SHELF_RECOVERY !== 'software') {
      await canvas.evaluate(() => { window.requestAnimationFrame = () => 0; });
    }
    const start = Date.now();
    if (members) {
      await btn('浏览组内游戏').click();
      await query.fill('戴夫');
      await track(expected).and(currentTrack).waitFor();
    } else {
      await btn('游戏特写').click();
    }
    if (env.PICKER_SHELF_RECOVERY !== 'software') {
      await w.locator('.shelf-waiting').filter({ hasText:'正在切换 3D 画面…' }).waitFor();
      await shot('shelf-' + mode + '-waiting');
    }
    await fallback.waitFor({ timeout:90000 });
    assert.equal(await w.locator('.shelf-waiting').count(), 0);
    if (members) assert.equal(await query.inputValue(), '戴夫');
    const current = w.locator('.group-member[data-current="true"]');
    await current.getByTestId('game-row-' + expected).waitFor();
    assert.equal(await w.locator('.shelf-frame').count(), 0);
    assert.ok(await btn('3D 收藏架').isEnabled());
    assert.deepEqual((await load()).history, before);
    const elapsed = Date.now() - start;
    await shot('shelf-' + mode + '-recovery');
    console.log('PASS stalled 3D', mode, 'falls back to the current game, retry available, no extra draw', elapsed, 'ms');
    if (env.PICKER_SHELF_RECOVERY !== 'software') {
      await btn('3D 收藏架').click();
      await ready();
      await presented('members', expected);
      if (members) assert.equal(await query.inputValue(), '戴夫');
      await w.locator('.shelf-waiting').waitFor({state:'detached'});
      assert.equal(await selected(), expected);
      assert.deepEqual((await load()).history, before);
      console.log('PASS a fresh 3D scene retries at the same selection without redrawing');
    }
    return;
  }
  await shot('shelf');
  await w.keyboard.press('ArrowDown');
  const next = await info.textContent();
  if (process.env.PICKER_AUDIO) await w.waitForFunction(() => window.sfxPeak > 0.001);
  assert.notEqual(next,name);
  await btn('游戏特写').click();
  await w.getByRole('button',{name:/^(安装|启动)游戏$/}).waitFor();
  await presented('inspect');
  await shot('shelf-detail');
  await btn('查看详情').click();
  await w.locator('.showcase').waitFor();
  await w.keyboard.press('Escape');
  await w.locator('.showcase').waitFor({state:'hidden'});
  await btn('返回收藏架').click();
  await w.keyboard.press('s');
  await track(413150).waitFor();
  await presented('members',await selected());
  await shot('shelf-list');
  await track(413150).click();
  assert.equal(await selected(),413150);
  assert.equal(await detail.count(),0);
  await w.keyboard.press('ArrowDown');
  assert.equal(await selected(),1868140);
  await presented('members',1868140);
  // Even a short group with no scrollbar should respond to a wheel step.
  await track(1868140).hover();
  await w.mouse.wheel(0,-110);
  await track(413150).and(currentTrack).waitFor();
  await w.keyboard.press('ArrowDown');
  await w.keyboard.press('Enter');
  await detail.getByRole('heading',{name:'潜水员戴夫',exact:true}).waitFor();
  await w.keyboard.press('Escape');
  await detail.waitFor({state:'hidden'});
  assert.equal(await selected(),1868140);
  await track(413150).dblclick();
  await detail.getByRole('heading',{name:'星露谷物语',exact:true}).waitFor();
  await w.keyboard.press('Escape');
  await detail.waitFor({state:'hidden'});
  assert.equal(await selected(),413150);
  await playlist.getByRole('button',{name:'查看「潜水员戴夫」详情'}).click();
  await detail.getByRole('heading',{name:'潜水员戴夫',exact:true}).waitFor();
  await w.keyboard.press('Escape');
  await detail.waitFor({state:'hidden'});
  assert.equal(await selected(),1868140);
  await track(1868140).click({button:'right'});
  await w.getByText('管理所属分组',{exact:true}).waitFor();
  await w.keyboard.press('Escape');
  await w.getByText('管理所属分组',{exact:true}).waitFor({state:'hidden'});
  await playlist.waitFor();
  await w.keyboard.press('/');
  await w.waitForFunction(()=>document.activeElement?.getAttribute('aria-label')==='搜索组内游戏');
  await query.fill('戴夫');
  await query.press('ArrowDown');
  assert.equal(await selected(),1868140);
  await query.press('Enter');
  await detail.waitFor();
  await w.keyboard.press('Escape');
  await detail.waitFor({state:'hidden'});
  assert.equal(await query.inputValue(),'戴夫');
  assert.equal(await selected(),1868140);
  await query.fill('这里没有匹配游戏');
  await query.press('Enter');
  assert.equal(await currentTrack.count(),0);
  assert.equal(await detail.count(),0);
  await shot('shelf-no-matches');
  await query.fill('戴夫');
  await w.getByTitle('从「试试这些」抽卡').click();
  await btn('返回分组').waitFor();
  assert.equal(await w.locator('.pk-immersive-overlay').count(), 0);
  assert.equal(await w.locator('.pool-mode [aria-pressed=true]').innerText(), mode);
  // Search in the playlist has no effect on the full-group draw scope.
  await waitForBatch(2);
  assert.equal((await load()).history[0].count,2);
  await btn('返回分组').click();
  await ready();
  await presented('members',1868140);
  assert.equal(await selected(),1868140);
  assert.equal(await query.inputValue(),'戴夫');
  await w.keyboard.press('Escape');
  assert.equal(await info.textContent(),'潜水员戴夫');
  await w.keyboard.press('/');
  await w.getByLabel('搜索分组',{exact:true}).fill('一起玩');
  await w.locator('.group-tile').click();
  await w.getByTitle('从「一起玩」抽卡').waitFor();
  await playlist.waitFor();
  assert.equal(await selected(),413150);
  await w.keyboard.press('Escape');
  await w.keyboard.press('ArrowRight');
  assert.ok(await w.getByTitle('从「待整理」抽卡').isDisabled());
  await w.keyboard.press('ArrowLeft');
  await ready();
  await w.getByTitle('从「一起玩」抽卡').click();
  await btn('返回分组').waitFor();
  await waitForBatch(1);
  assert.equal((await load()).history[0].count,1);
  await btn('返回分组').click();
  await ready();
  assert.equal(await info.textContent(),'星露谷物语');
  await btn('列表视图').click();
  await shot('shelf-grid');
  await w.locator('.group-tile').filter({hasText:'试试这些'}).click();
  await w.getByTestId('game-row-1868140').waitFor();
  await nav('library'); await nav('groups');
  await w.getByTestId('game-row-1868140').waitFor();
  await w.evaluate(()=>document.documentElement.dataset.perf='low');
  await w.waitForFunction(()=>document.querySelector('.groups-switch button')?.disabled);
  assert.equal(await w.locator('.shelf-frame').count(),0);
  await w.evaluate(()=>document.documentElement.dataset.perf='normal');
  await btn('3D 收藏架').click();
  await ready();
  await playlist.waitFor();
  await btn('返回收藏架').click();
  await info.waitFor();
  // Confirm the live WebGL frame receives each style and lighting change.
  // A screenshot alone can show the previous frame on a busy compositor.
  const frame = await (await w.locator('.shelf-frame').elementHandle()).contentFrame();
  await frame.evaluate(() => {
    const skin = window.testShelfSkin = {};
    window.addEventListener('message', ({ source, data }) => {
      if (source !== parent) return;
      if (data?.type === 'rhine-set-theme') skin.lighting = data.theme;
      if (data?.type === 'rhine-set-style') skin.style = data.style;
    });
  });
  const themes = ['prism','rhine','balatro','endfield','apple','forest'];
  if (await w.evaluate(() => document.documentElement.dataset.theme) === themes[0]) themes.reverse();
  for (const theme of themes) {
    await w.evaluate(t=>{document.documentElement.dataset.theme=t;document.body.dataset.theme=t;},theme);
    const lighting = ['rhine','endfield'].includes(theme) ? 'day' : 'night';
    const style = theme === 'rhine' ? 'default' : theme;
    await frame.waitForFunction(({ lighting, style }) =>
      window.testShelfSkin?.lighting === lighting && window.testShelfSkin.style === style, { lighting, style });
    await w.waitForTimeout(400);
    await shot('shelf-'+theme);
  }
  await btn('浏览组内游戏').click();
  await presented('members',await selected());
  const sizes = [[1080,680],[1280,720],[1280,760],[1920,1080]];
  for (const [i,theme] of themes.entries()) {
    await w.evaluate(t=>{document.documentElement.dataset.theme=t;document.body.dataset.theme=t;},theme);
    await frame.waitForFunction(style => window.testShelfSkin.style === style,theme === 'rhine' ? 'default' : theme);
    const sample = sizes[i%sizes.length];
    for (const size of env.PICKER_SHELF_ONLY ? sizes : [sample]) {
      await app.evaluate(({BrowserWindow},size) => BrowserWindow.getAllWindows()[0].setContentSize(...size),size);
      // Electron rounds the client area by 1–2 CSS pixels at Windows display scale.
      await w.waitForFunction(([width,height])=>Math.abs(innerWidth-width)<=2 && Math.abs(innerHeight-height)<=2, size);
      if (size === sample) {
        await w.waitForTimeout(430);
        await shot('shelf-playlist-'+theme);
      }
      const layout = await playlist.evaluate(node=>{
        const rect = node.getBoundingClientRect();
        const host = node.closest('.groups-page').getBoundingClientRect();
        // The two rotated backing sheets intentionally extend past the page.
        // They must fit the host, and the actual sheet and list must not overflow.
        const overflow = Math.max(...['.playlist-sheet','.playlist-viewport'].map(selector => {
          const content = node.querySelector(selector);
          return content.scrollWidth-content.clientWidth;
        }));
        return {left:(rect.left-host.left)/host.width, right:host.right-rect.left-node.scrollWidth,
          bottom:host.bottom-rect.bottom, overflow};
      });
      assert.ok(layout.left > .4 && layout.right >= -1 && layout.bottom > 0 && layout.overflow <= 2,
        theme+' '+size.join('x')+' '+JSON.stringify(layout));
    }
  }
  await w.keyboard.press('Escape');
  await info.waitFor();
  await app.evaluate(({BrowserWindow}) => BrowserWindow.getAllWindows()[0].setContentSize(1280,760));
  await w.locator('.shelf-groups button').filter({hasText:'所有收藏'}).click();
  await playlist.waitFor();
  await w.keyboard.press('End');
  const last = await selected();
  await presented('members',last);
  await w.keyboard.press('Home');
  const first = await selected();
  assert.notEqual(first,last);
  await presented('members',first);
  if (env.PICKER_SHELF_ONLY) {
    const tracks = playlist.locator('[data-testid^="shelf-track-"]');
    assert.ok(await tracks.count() < 60, '1,200 games must not render as 1,200 rows');
    await currentTrack.hover();
    await w.mouse.wheel(0,260);
    await w.waitForFunction(first => {
      const row = document.querySelector('[data-testid^="shelf-track-"]:is([aria-selected="true"],[data-current="true"])');
      return row && row.dataset.testid !== 'shelf-track-'+first;
    }, first);
    for (let i=0; i<12; i++) await w.mouse.wheel(0, 210 + 10*i);
    await w.waitForTimeout(340);
    const afterWheel = await selected();
    await presented('members',afterWheel);
    const offset = () => playlist.locator('.playlist-viewport').evaluate(el => el.scrollTop);
    const beforeDetail = await offset();
    assert.ok(beforeDetail > 300);
    await w.keyboard.press('Enter');
    await detail.waitFor();
    await w.keyboard.press('Escape');
    await detail.waitFor({state:'hidden'});
    assert.equal(await selected(),afterWheel);
    assert.equal(await offset(),beforeDetail,'closing details must not jump the list');
    await shot('shelf-long');
    await w.getByTitle('从「所有收藏」抽卡').click();
    await btn('返回分组').click();
    await ready();
    await presented('members',afterWheel);
    assert.equal(await selected(),afterWheel);
    assert.equal(await offset(),beforeDetail,'group draw should preserve the viewport');
    await query.fill('2800999');
    await presented('members',2800999);
    assert.equal(await selected(),2800999);
    await query.fill('');
    assert.equal(await selected(),2800999);
    await w.keyboard.press('Escape');
    await info.waitFor();
    await w.keyboard.press('Enter');
    await playlist.waitFor();
    assert.equal(await selected(),2800999);
  }
  await query.fill('星露谷');
  await presented('members',413150);
  await w.frameLocator('.shelf-frame').locator('canvas').evaluate(c=>c.dispatchEvent(new Event('webglcontextlost')));
  await w.locator('.groups-notice').waitFor();
  await w.getByTestId('game-row-413150').waitFor();
  assert.equal(await query.inputValue(),'星露谷');
  await shot('shelf-fallback');
  assert.equal(await w.locator('.shelf-frame').count(),0);
}
