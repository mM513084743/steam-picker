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
    'assistant-granted': '.assistant-count',
    'recommendations': '.tool-project-caution',
    'party-start': '.party-start .lo-btn:disabled',
    'party-match': '.party-members + .tool-line .lo-btn:disabled, .tool-remove',
    'party-leave': 'dialog:modal .btn-danger-ghost',
    'value-steam': '.tool-remove',
    'value-clear': 'dialog:modal .btn-danger-ghost',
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
