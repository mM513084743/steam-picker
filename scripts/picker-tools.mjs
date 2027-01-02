import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import {buffer} from 'node:stream/consumers';
import {pickerResize, textContrast} from './picker-visuals.mjs';

const sizes = [[1080,680], [1280,720], [1280,760], [1920,1080]];
const themes = ['forest','prism','balatro','endfield','rhine','apple'];

// Opt in with PICKER_OVERVIEW_ONLY=1 PICKER_TOOLS_LAYOUT=1 or PICKER_ASSISTANT_LAYOUT=1. Resize the
// synthetic Electron window only. No preferences or real profiles are used.
export async function checkLibraryLayout({app,w,shot}, stage) {
  const original = await w.evaluate(() => ({
    size: [innerWidth,innerHeight], theme: document.documentElement.dataset.theme,
  }));
  const minimumSize = await app.evaluate(({BrowserWindow}) => BrowserWindow.getAllWindows()[0].getMinimumSize());
  const resize = pickerResize(app,w);
  const theme = value => w.evaluate(async t => {
    document.body.dataset.theme = document.documentElement.dataset.theme = t;
    await document.fonts.ready;
    await new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(done)));
  },value);
  const checks = {
    'assistant-start': '.assistant-notice',
    'assistant-guide': '.assistant-examples blockquote',
    'assistant-launch': '.assistant-apply .btn-primary',
    'assistant-mod': '.assistant-advanced summary',
    'assistant-full': '.assistant-advanced summary',
    'assistant-advanced': '.assistant-advanced summary',
    'assistant-review': '.assistant-review .btn-primary',
    'assistant-granted': '.assistant-count',
    'recommendations': '.tool-project-caution',
    'party-start': '.party-start .lo-btn:disabled',
    'party-match': '.party-members + .tool-line .lo-btn:disabled, .tool-remove',
    'party-leave': 'dialog:modal .btn-danger-ghost',
    'value-steam': '.tool-remove',
    'value-clear': 'dialog:modal .btn-danger-ghost',
    'value-range': '.value-hours-form .btn-primary',
    'value-adjusted': '.value-hours',
  };
  let minimum = Infinity;
  try {
    for (const size of sizes) {
      await resize(...size);
      for (const name of themes) {
        await theme(name);
        const failures = await w.evaluate(() => {
          const issues = [];
          const nodes = document.querySelectorAll(
            '.assistant-card, .assistant-columns, .assistant-controls, .assistant-line, .assistant-guide, ' +
            '.assistant-permissions, .assistant-picker, .assistant-examples, .assistant-notice, ' +
            '.library-head, .tool-head, .tool-notice, .tool-line, .tool-body, .tool-card, .tool-value-grid, ' +
            '.tool-table, .party-start, .library-tools .lo-btn, .xp-report, .xp-key, .xp-numbers, .xp-options section, .xp-table');
          for (const node of nodes) {
            // A collapsed <details> can retain stale geometry across sizes.
            // Its contents are measured in the explicit expanded-log state.
            if (node.closest('details:not([open])') && !node.matches('details')) continue;
            const rect = node.getBoundingClientRect();
            if (node.scrollWidth>node.clientWidth+1 || rect.right>innerWidth+1 || rect.left<0)
              issues.push([node.parentElement.className, node.className, node.scrollWidth, node.clientWidth, rect.left, rect.right]);
          }
          if (!nodes.length || document.documentElement.scrollWidth>innerWidth) issues.push('window');
          const projects = document.querySelector('.tool-projects');
          if (projects) {
            const body = projects.closest('.modal-body');
            if (body.scrollWidth>body.clientWidth || body.scrollHeight>body.clientHeight ||
                [...projects.querySelectorAll('a')].some(a=>a.getBoundingClientRect().bottom>innerHeight))
              issues.push('project links clipped');
          }
          const hours = document.querySelector('.value-hours-form');
          if (hours) {
            const body = hours.closest('.modal-body');
            if (body.scrollWidth>body.clientWidth+1 || body.scrollHeight>body.clientHeight+1 ||
                hours.querySelector('.btn-primary').getBoundingClientRect().bottom>innerHeight)
              issues.push('valuation range editor clipped');
          }
          const tools = document.querySelector('.library-tools');
          const assistant = document.querySelector('.assistant-page');
          if (assistant) {
            const guide = document.querySelector('.assistant-guide');
            if (!guide && document.querySelector('.assistant-apply')?.getBoundingClientRect().bottom>innerHeight)
              issues.push('primary grant action below fold');
            if (guide && guide.closest('.modal-body').scrollHeight>guide.closest('.modal-body').clientHeight+1)
              issues.push('guide requires scrolling');
            const nav = document.querySelector('.assistant-experimental').getBoundingClientRect();
            if (!nav.height || nav.bottom>innerHeight || nav.left<0) issues.push('experiment label clipped');
          }
          const current = document.querySelectorAll('.sidebar [aria-current="page"]');
          if (current.length !== 1 || current[0].dataset.testid !== (assistant ? 'nav-assistant' : tools ? 'nav-tools' : 'nav-library'))
            issues.push('current sidebar page');
          const sidebar = document.querySelector('.sidebar');
          if (sidebar.scrollHeight>sidebar.clientHeight+1 ||
              [...sidebar.querySelectorAll('.nav-label')].some(el=>el.scrollWidth > el.clientWidth+1))
            issues.push('sidebar overflow');
          if (tools) {
            const notice = tools.querySelector('.tool-notice').getBoundingClientRect();
            const body = tools.querySelector('.tool-body').getBoundingClientRect();
            if (notice.top<0 || !notice.height || notice.bottom>body.top || body.height<1) issues.push('notice');
            if (tools.querySelectorAll('.tool-switch [aria-pressed="true"]').length !== 1) issues.push('active tool');
          }
          if (document.querySelectorAll('.xp-options .lo-btn-primary, .library-tools .lo-btn-primary').length>1)
            issues.push('multiple primary actions');
          return issues;
        });
        assert.deepEqual(failures,[],stage+' '+size.join('x')+' '+name+' '+JSON.stringify(failures));
        if (size[0]===1080) {
          await w.waitForFunction(() => !document.getAnimations().some(a => a instanceof CSSTransition &&
            a.effect.target.closest('.assistant-page, .xp-report, .library-tools, .library-head, dialog:modal')));
          if (['endfield','forest','rhine'].includes(name)) await shot(stage+'-'+name+'-compact');
          if (checks[stage]) {
            const buttons = await w.locator(checks[stage]).all();
            assert.equal(buttons.length,stage==='recommendations' ? 3 : stage==='party-match' ? 2 : 1,stage);
            for (const button of buttons) {
              const ratio = await textContrast(app,w,button);
              assert.ok(ratio>=4.5,stage+' '+name+' '+await button.innerText()+' contrast '+ratio);
              minimum = Math.min(minimum,ratio);
            }
          }
        }
      }
    }
    console.log('PASS library layout',stage,sizes.length+' sizes × '+themes.length+' themes',
      Number.isFinite(minimum) ? 'minimum contrast '+minimum.toFixed(2) : '');
  } finally {
    try {
      await resize(...original.size);
      await theme(original.theme);
    } finally {
      await app.evaluate(({BrowserWindow},minimum) =>
        BrowserWindow.getAllWindows()[0].setMinimumSize(...minimum),minimumSize);
    }
  }
}

// Only inspect the synthetic archive returned by the mocked Show in Folder.
// The source checkout includes yauzl. Standalone package checks need only Playwright.
export async function checkRevealedSave(profile, file, packaged) {
  const root = path.join(profile,'save-backups');
  const relative = path.relative(root,file).split(path.sep).join('/');
  assert.match(relative,/^profiles\/[^/]+\/archives\/\d+\/413150\/save\/413150_[^/]+\.zip$/);
  assert.equal(path.relative(root,fs.realpathSync.native(file)).split(path.sep).join('/'),relative);
  const bytes = fs.readFileSync(file);
  const receipt = JSON.parse(fs.readFileSync(file+'.json','utf8'));
  const sha = data=>createHash('sha256').update(data).digest('hex');
  assert.equal(receipt.kind,'save');
  assert.equal(receipt.sha256,sha(bytes));
  assert.equal(bytes.readUInt32LE(0),0x04034b50);
  if (packaged) return;
  const {fromBufferPromise} = await import('yauzl');
  const zip = await fromBufferPromise(bytes);
  try {
    const entries = new Map();
    assert.equal(zip.entryCount,2);
    for await (const entry of zip.eachEntry()) {
      assert.ok(entry.uncompressedSize < 2048);
      entries.set(entry.fileName,await buffer(await zip.openReadStreamPromise(entry)));
    }
    const index = JSON.parse(entries.get('index.json').toString());
    assert.equal(index.appid,413150);
    assert.equal(index.kind,'save');
    assert.equal(index.files.length,1);
    assert.match(index.files[0].key,/\/slot\.sav$/);
    assert.equal(index.files[0].sha256,sha(Buffer.from('original')));
    assert.deepEqual(entries.get('data/0'),Buffer.from('original'));
    console.log('PASS revealed ZIP, receipt, save index and original bytes after live file changed');
  } finally { zip.close(); }
}

// A separate synthetic profile leaves the all-zero library used by the other
// workflows intact. Intercept the entire request including the native prompt.
export async function checkValueHours({app,w,snapshot,libraryLayout,packaged}) {
  const original = await w.evaluate(async()=> (await window.steamPicker.getBootstrap()).activeProfileId);
  const fixture = JSON.parse(snapshot('76561197960265733'));
  fixture.apps = fixture.apps.slice(0,5);
  for (const [i,minutes] of [0,149,150,151,0].entries()) fixture.apps[i].rt_playtime_raw=minutes;
  fixture.apps[4].playtime_unknown=true;
  const result = await w.evaluate(t=>window.steamPicker.importSnapshot(t),JSON.stringify(fixture));
  assert.ok(result.ok && result.profileId!==original);
  const go = async()=>{
    await w.reload();
    await w.getByTestId('nav-tools').click();
    await w.getByTestId('tools-value').click();
  };
  const panel = w.getByTestId('price-tool');
  const edit = panel.getByRole('button',{name:/没玩过 ·/});
  const dialog = w.getByRole('dialog',{name:'哪些游戏算没玩过？'});
  const field = dialog.getByRole('spinbutton',{name:'时长上限（小时）'});
  const confirm = dialog.getByRole('button',{name:'应用'});
  const summary = panel.locator('.tool-value-grid');
  const choose = async value=>{
    await edit.click();
    await field.fill(value);
    await field.press('Enter');
    await dialog.waitFor({state:'detached'});
    await w.waitForFunction(()=>document.activeElement?.classList.contains('value-hours'));
  };
  const reads = ()=>app.evaluate(()=>globalThis.hoursTest.requests);
  const times = ()=>w.evaluate(async()=> (await window.steamPicker.getLibrary()).games
    .map(g=>[g.appid,g.playtimeMinutes,g.playtimeSource]));
  await app.evaluate(({dialog})=>{
    const state = globalThis.hoursTest = {confirm:dialog.showMessageBox,fetch:globalThis.fetch,requests:[],prompts:[]};
    dialog.showMessageBox = async (_win,opts)=>{
      state.prompts.push(opts.detail);
      return {response:opts.title==='确认联网查询' && opts.defaultId===0 ? 1 : 0};
    };
    globalThis.fetch = async url=>{
      if (!String(url).startsWith('https://api.steampowered.com/IStoreBrowseService/GetItems/v1/'))
        throw Error('Unexpected test endpoint');
      const ids = JSON.parse(new URL(url).searchParams.get('input_json')).ids.map(row=>row.appid);
      state.requests.push(ids);
      return Response.json({response:{store_items:ids.map(appid=>({
        appid,success:1,visible:true,type:0,is_free:true,
      }))}});
    };
  });
  try {
    await go();
    const before = await times();
    assert.match(await edit.innerText(),/仅 0 分钟/);
    if (packaged) {
      await edit.click();
      await field.fill('2.5');
      await dialog.getByRole('status').filter({hasText:'0 至 149 分钟 · 计入 2 款自有游戏'}).waitFor();
      await confirm.click();
      await go();
      assert.match(await edit.innerText(),/低于 2\.5 小时/);
      assert.deepEqual(await times(),before);
      assert.deepEqual(await reads(),[]);
      console.log('PASS packaged offline threshold, persistence and no requests');
      return;
    }
    await w.getByLabel('查询哪些游戏').selectOption('untouched');
    await panel.getByRole('button',{name:'查看发送清单'}).click();
    const ids = panel.locator('.tool-identifiers');
    assert.equal(await ids.innerText(),'383870');
    await edit.click();
    await w.waitForFunction(()=>document.activeElement?.getAttribute('aria-label')==='时长上限（小时）');
    for (const text of ['','0','-1','0.001','1000001']) {
      await field.fill(text);
      assert.ok(await confirm.isDisabled());
    }
    await field.fill('2.5');
    await dialog.getByRole('status').filter({hasText:'0 至 149 分钟 · 计入 2 款自有游戏'}).waitFor();
    await libraryLayout('value-range');
    await field.press('Escape');
    await dialog.waitFor({state:'detached'});
    assert.equal(await ids.innerText(),'383870');
    await choose('2.5');
    assert.deepEqual((await ids.innerText()).split('、').sort(),['383870','413150']);
    assert.deepEqual(await reads(),[]);
    await panel.getByRole('button',{name:'联网查询 2 款'}).click();
    await summary.getByText('自有且没玩过 · 2 款').waitFor();
    assert.deepEqual((await reads()).map(ids=>ids.sort()),[[383870,413150]]);
    assert.match(await app.evaluate(()=>globalThis.hoursTest.prompts[0]),/低于 2\.5 小时/);
    await w.getByLabel('筛选报价明细').selectOption('untouched');
    await choose('3');
    await summary.getByText('自有且没玩过 · 4 款').waitFor();
    assert.match(await summary.innerText(),/有报价 2 款 · 缺价 2 款/);
    assert.equal(await panel.locator('tbody tr').count(),4);
    assert.equal(await w.getByLabel('筛选报价明细').inputValue(),'untouched');
    assert.match(await panel.locator('.price-source').innerText(),/仅没玩过 · 低于 2\.5 小时/);
    await panel.getByText(/已按「低于 3 小时」在本机重算/).waitFor();
    await choose('2.5');
    await summary.getByText('自有且没玩过 · 2 款').waitFor();
    assert.equal(await panel.locator('tbody tr').count(),2);
    assert.equal(await panel.getByText(/在本机重算/).count(),0);
    await panel.getByRole('button',{name:'收起清单'}).click();
    await libraryLayout('value-adjusted');
    assert.equal((await reads()).length,1);
    assert.equal(await app.evaluate(()=>globalThis.hoursTest.prompts.length),1);
    assert.deepEqual(await times(),before);
    await go();
    assert.match(await edit.innerText(),/低于 2\.5 小时/);
    await w.evaluate(id=>window.steamPicker.switchProfile(id),original);
    await go();
    assert.match(await edit.innerText(),/仅 0 分钟/);
    await w.evaluate(id=>window.steamPicker.switchProfile(id),result.profileId);
    await go();
    assert.match(await edit.innerText(),/低于 2\.5 小时/);
    await edit.click();
    await dialog.getByRole('button',{name:'恢复仅 0 分钟'}).click();
    await w.getByLabel('查询哪些游戏').selectOption('untouched');
    await panel.getByRole('button',{name:'联网查询 1 款'}).waitFor();
    await go();
    assert.match(await edit.innerText(),/仅 0 分钟/);
    assert.equal((await reads()).length,1);
    console.log('PASS valuation-only cutoff, 149/150 minutes, unknown, preview, missing prices, one confirmed request, reload, profiles and reset');
  } finally {
    await app.evaluate(({dialog})=>{
      dialog.showMessageBox=globalThis.hoursTest.confirm;
      globalThis.fetch=globalThis.hoursTest.fetch;
      delete globalThis.hoursTest;
    });
    await w.evaluate(id=>window.steamPicker.switchProfile(id),original);
    await w.reload();
    await w.getByTestId('picker-page').waitFor();
  }
}
