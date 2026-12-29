// Explicit opt-in stdio process. Only the bundled synthetic inventory exists here.
// No user paths, account selectors, network access or persistent configuration.
import { build } from 'esbuild';
import { fileURLToPath } from 'node:url';
import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { CallToolRequestSchema, ListToolsRequestSchema } from '@modelcontextprotocol/sdk/types.js';

const mode = process.argv[2];
if (process.argv.length !== 3 || !['--demo', '--demo-personal'].includes(mode)) {
  console.error('仅限模拟数据。指定 --demo 或 --demo-personal 才能运行。');
  process.exit(2);
}
const { outputFiles } = await build({
  entryPoints: [fileURLToPath(new URL('../../tests/lab/readerDemo.ts', import.meta.url))],
  format: 'esm',
  platform: 'browser',
  write: false,
  bundle: true,
});
const { readerDemo } = await import(
  'data:text/javascript;base64,' + Buffer.from(outputFiles[0].contents).toString('base64')
);
const { session, scope } = readerDemo(mode === '--demo-personal');
const server = new Server(
  { name: 'pickdeck-offline-demo', version: '0.0.0' },
  { capabilities: { tools: {} }, instructions: '只提供虚构的游戏库存。结果仅用于协议实验。' },
);
const transport = new StdioServerTransport(process.stdin, process.stdout, { maxBufferSize: 65536 });
let ready = false;
server.oninitialized = () => {
  ready = true;
};
server.setRequestHandler(ListToolsRequestSchema, () => ({ tools: ready ? session.list(scope) : [] }));
server.setRequestHandler(CallToolRequestSchema, ({ params }) => {
  if (!ready) return { isError: true, content: [{ type: 'text', text: '请先完成初始化' }] };
  return session.call(scope, params.name, params.arguments ?? {});
});
const close = () => {
  ready = false;
  session.revoke();
};
server.onclose = close;
process.stdin.once('end', async () => {
  close();
  await server.close();
});
process.once('SIGTERM', async () => {
  close();
  await server.close();
  process.exit(0);
});
await server.connect(transport);
