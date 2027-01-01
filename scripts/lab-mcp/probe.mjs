import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
const main = fileURLToPath(new URL('server.mjs', import.meta.url));
const off = spawnSync(process.execPath, [main], { timeout: 10000, encoding: 'utf8' });
assert.equal(off.status, 2);
assert.equal(off.stdout, '');
for (const personal of [false, true]) {
  const client = new Client({ name: 'pickdeck-probe', version: '0.0.0' });
  const transport = new StdioClientTransport({
    command: process.execPath,
    args: [main, personal ? '--demo-personal' : '--demo'],
  });
  let checked = 0;
  try {
    await client.connect(transport);
    assert.equal(client.getServerVersion()?.name, 'pickdeck-offline-demo');
    await client.ping();
    const list = await client.listTools();
    assert.equal(list.tools.length, personal ? 8 : 4);
    assert(list.tools.every((t) => t.annotations?.readOnlyHint && !t.annotations.openWorldHint));
    async function call(name, args = {}, deny = false) {
      const result = await client.callTool({ name, arguments: args });
      assert.equal(!!result.isError, deny);
      const text = result.content[0].text;
      assert(!/7656119|[a-z]:\\|\/home\/|private fixture/i.test(text));
      checked++;
      return JSON.parse(text);
    }
    assert.equal((await call('inventory_summary')).games, 1024);
    assert.equal((await call('game_detail', { appid: 901 })).game.name, '纸上花园');
    assert.equal((await call('search_games', { query: '花园' })).rows[0].appid, 901);
    const seen = new Set();
    let cursor = 0;
    while (cursor !== null) {
      const page = await call('filter_games', { fields: ['appid'], offset: cursor, limit: 50 });
      for (const row of page.rows) {
        assert.deepEqual(Object.keys(row), ['appid']);
        seen.add(row.appid);
      }
      cursor = page.next;
    }
    assert.equal(seen.size, 1024);
    await call('filter_games', { profile: 2 }, true);
    await call('game_detail', { appid: 901, fields: ['note'] }, true);
    await call('game_detail', { appid: 901, fields: ['minutes'] }, !personal);
    await call('disk_usage', { limit: 2 }, !personal);
    await call('list_groups', {}, !personal);
    await call('library_insights', {}, !personal);
    const draw = await call('simulate_draw', { count: 3, seed: 4 }, !personal);
    if (personal) {
      assert.equal(draw.rows.length, 3);
      assert.equal(draw.historyWritten, false);
      assert.deepEqual(draw, await call('simulate_draw', { count: 3, seed: 4 }));
      const rows = await call('filter_games', { group: 1, installed: true, fields: ['appid', 'installed'] });
      assert(rows.rows.length && rows.rows.every((g) => g.appid % 5 === 0 && g.installed));
    }
    console.log(
      JSON.stringify({
        synthetic: true,
        personal,
        tools: list.tools.length,
        games: seen.size,
        calls: checked,
      }),
    );
  } finally {
    await client.close();
  }
  assert.equal(transport.pid, null);
  await assert.rejects(client.listTools());
}
