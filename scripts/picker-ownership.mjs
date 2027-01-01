/** Synthetic profile only. Run last so earlier cases keep their original accounts. */
import assert from 'node:assert/strict';

export async function checkOwnership({w, btn, snapshot, bootPicker, draw, ids, load, shot}) {
  const sample = JSON.parse(snapshot('76561197960265731'));
  const other = '76561197960265732';
  sample.members.push({ steamid: other, role: 2 });
  const shared = [], unknown = [];
  for (const [i, app] of sample.apps.entries()) {
    if (i % 3 === 0) continue;
    app.owned_by_me = false;
    app.owner_unknown = i % 3 === 2;
    app.owner_steamids = app.owner_unknown ? [] : [other];
    (app.owner_unknown ? unknown : shared).push(app.appid);
  }
  const preview = await w.evaluate(text => window.steamPicker.previewSnapshot(text), JSON.stringify(sample));
  assert.deepEqual([preview.appCount, preview.ownedByMe, preview.familyOnly, preview.ownerUnknown], [18, 6, 6, 6]);
  const imported = await w.evaluate(text => window.steamPicker.importSnapshot(text), JSON.stringify(sample));
  assert.ok(imported.ok);
  // The first visit seeds this new profile's full, validated preferences.
  await w.reload();
  await w.getByTestId('picker-page').waitFor();
  const saveGroup = (name, members) => w.evaluate(async ({name, members}) => {
    const api = window.steamPicker;
    const profile = (await api.getBootstrap()).activeProfile.id;
    const groups = await api.groups(profile, {op:'save', group:{id:0, mode:'manual', name, members}});
    return groups.find(g => g.name === name).id;
  }, {name, members});
  const empty = await saveGroup('空组', []);
  const emptyScope = {include:[empty], exclude:[], all:false};
  await bootPicker({pack:'forest', scene:'any', size:5, scope:emptyScope});
  const markers = w.locator('.pool-markers button');
  const summary = w.locator('.pool-summary');
  const groups = w.getByLabel('切换自定义分组');
  assert.equal(await markers.count(), 14);
  assert.equal(await w.locator('.pool-title h2').innerText(), '私藏别录');
  assert.match(await summary.innerText(), /当前范围内没有本组游戏/);
  assert.equal(await groups.count(), 0);
  assert.equal(await w.locator('.pool-tiers button:disabled').count(), 4);
  await shot('empty-group');
  await markers.and(w.getByRole('button', {name:'万游归藏', exact:true})).click();
  await w.locator('.pool-banner[data-pool="any"]').waitFor();
  assert.equal((await load()).prefs.scope, undefined);
  assert.equal((await load()).history.length, 0);
  const source = async (value, count) => {
    await btn('筛选').click();
    const select = w.getByLabel('游戏来源');
    assert.equal(await select.locator('option[value="all"]').innerText(), '全部来源（含归属未知）');
    await select.selectOption(value);
    await w.getByText('当前范围 18 款 · 符合条件 ' + count + ' 款', {exact:true}).waitFor();
    if (value === 'family') await shot('only-family-preview');
    await btn('应用筛选').click();
    await select.waitFor({ state:'hidden' });
    assert.equal((await load()).prefs.filters.source, value);
    assert.equal(await w.getByTestId('candidate-count').locator('.candidate-num').innerText(), String(count));
  };
  await source('owned', 6);
  await source('family', 6);
  await w.locator('.pool-summary').filter({hasText:'本轮可抽 6 款'}).waitFor();
  await draw(5);
  const picks = await ids();
  assert.equal(picks.length, 5);
  assert.ok(picks.every(id => shared.includes(id)));
  assert.ok((await w.locator('.pk-info small').allInnerTexts()).every(text => text.includes('家庭共享')));
  await draw(1);
  assert.deepEqual([...picks, ...await ids()].sort(), [...shared].sort());
  await btn('换卡池').click();
  await w.locator('.pool-summary').filter({hasText:'新一轮可抽 6 款'}).waitFor();
  const count = w.getByTestId('candidate-count');
  assert.equal(await count.getAttribute('title'), '新一轮可抽');
  assert.equal(await count.locator('.candidate-num').innerText(), '6');
  await shot('new-round');
  await source('all', 18);

  await saveGroup('待核实', unknown);
  await bootPicker({pack:'forest', scope:emptyScope});
  assert.equal(await markers.count(), 15);
  assert.equal(await groups.inputValue(), '', 'Do not silently adopt another group');
  assert.equal(await summary.locator('option:disabled').innerText(), '请选择分组');
  await btn('移除分组范围').click();
  await w.locator('.pool-banner[data-pool="any"]').waitFor();
  await w.locator('.pool-markers').getByRole('button', {name:'私藏别录'}).click();
  await groups.waitFor();
  assert.deepEqual(await groups.locator('option').allTextContents(), ['待核实']);
  // Every candidate here has unknown ownership. The dock cannot claim a purchase or a family licence.
  const notice = await w.locator('.pool-draw .dock-meme').innerText();
  assert.match(notice, /当前游戏库/);
  assert.doesNotMatch(notice, /已购|自有|共享/);
  await shot('unknown-pool');
  await draw(5);
  assert.ok((await ids()).every(id => unknown.includes(id)));
  const labels = await w.locator('.pk-info small').allInnerTexts();
  assert.equal(labels.length, 5);
  assert.ok(labels.every(text => text.includes('归属未知') && !text.includes('家庭共享')));
  await shot('unknown-source');
  console.log('PASS ownership preview 6/6/6, source filtering, empty groups and unknown-only collection');
}
