import assert from 'node:assert/strict';
import {textContrast} from './picker-visuals.mjs';

const sizes = [[1080,680], [1280,720], [1280,760], [1920,1080]];
const themes = ['forest','prism','balatro','endfield','rhine','apple'];

// Opt in with PICKER_OVERVIEW_ONLY=1 PICKER_TOOLS_LAYOUT=1. Resize the
// synthetic Electron window only. No preferences or real profiles are used.
export async function checkLibraryLayout({app,w,shot}, stage) {
  const original = await w.evaluate(() => ({
    size: [innerWidth,innerHeight], theme: document.documentElement.dataset.theme,
  }));
  async function resize([width,height]) {
    const set = (x,y) => app.evaluate(({BrowserWindow},size) =>
      BrowserWindow.getAllWindows()[0].setContentSize(...size),[x,y]);
    await set(width,height);
    // Hidden Windows windows may round a frame edge by one DIP.
    await w.waitForFunction(([x,y]) => Math.abs(x-innerWidth)<=1 && Math.abs(y-innerHeight)<=1,[width,height]);
    const [dx,dy] = await w.evaluate(([x,y]) => [x-innerWidth,y-innerHeight],[width,height]);
    if (dx || dy) await set(width+dx,height+dy);
    await w.waitForFunction(([x,y]) => innerWidth===x && innerHeight===y,[width,height]);
  }
  const theme = value => w.evaluate(async t => {
    document.body.dataset.theme = document.documentElement.dataset.theme = t;
    await document.fonts.ready;
    await new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(done)));
  },value);
  const checks = {
    'party-start': '.party-start .lo-btn:disabled',
    'party-match': '.party-members + .tool-line .lo-btn:disabled, .tool-remove',
    'party-leave': 'dialog:modal .btn-danger-ghost',
    'value-steam': '.tool-remove',
    'value-clear': 'dialog:modal .btn-danger-ghost',
  };
  let minimum = Infinity;
  try {
    for (const size of sizes) {
      await resize(size);
      for (const name of themes) {
        await theme(name);
        const failures = await w.evaluate(() => {
          const issues = [];
          const nodes = document.querySelectorAll(
            '.library-head, .tool-head, .tool-notice, .tool-line, .tool-body, .tool-card, .tool-value-grid, ' +
            '.tool-table, .party-start, .library-tools .lo-btn, .xp-report, .xp-key, .xp-numbers, .xp-options section, .xp-table');
          for (const node of nodes) {
            const rect = node.getBoundingClientRect();
            if (node.scrollWidth>node.clientWidth+1 || rect.right>innerWidth+1 || rect.left<0)
              issues.push([node.className, node.scrollWidth, node.clientWidth, rect.left, rect.right]);
          }
          if (!nodes.length || document.documentElement.scrollWidth>innerWidth) issues.push('window');
          const tools = document.querySelector('.library-tools');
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
            a.effect.target.closest('.xp-report, .library-tools, .library-head, dialog:modal')));
          if (['endfield','forest','rhine'].includes(name)) await shot(stage+'-'+name+'-compact');
          if (checks[stage]) {
            const buttons = await w.locator(checks[stage]).all();
            assert.equal(buttons.length,stage==='party-match' ? 2 : 1,stage);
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
    await resize(original.size);
    await theme(original.theme);
  }
}
