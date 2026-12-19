/** 构建主进程与 preload（esbuild）。页面注入脚本在构建时内联进主进程。 */
import { build } from 'esbuild';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const pageApiFile = path.join(root, 'dist', 'page', 'familyPageApi.js');
if (!fs.existsSync(pageApiFile)) {
  console.error('[build-main] 缺少 dist/page/familyPageApi.js，请先运行 npm run build:page');
  process.exit(1);
}
const pageScript = fs.readFileSync(pageApiFile, 'utf8');

/** 把页面脚本作为字符串模块提供给主进程 */
const virtualPageScript = {
  name: 'virtual-page-script',
  setup(b) {
    b.onResolve({ filter: /^virtual:page-script$/ }, () => ({ path: 'virtual:page-script', namespace: 'page-script' }));
    b.onLoad({ filter: /.*/, namespace: 'page-script' }, () => ({
      contents: `export default ${JSON.stringify(pageScript)};`,
      loader: 'js',
    }));
  },
};

await build({
  entryPoints: [path.join(root, 'src/main/index.ts')],
  outfile: path.join(root, 'dist/main/main.js'),
  bundle: true,
  platform: 'node',
  format: 'cjs',
  target: 'node24',
  external: ['electron', 'better-sqlite3'],
  logLevel: 'warning',
  plugins: [virtualPageScript],
});

await build({
  entryPoints: [path.join(root, 'src/preload/index.ts')],
  outfile: path.join(root, 'dist/preload/index.js'),
  bundle: true,
  platform: 'node',
  format: 'cjs',
  target: 'node24',
  external: ['electron'],
  logLevel: 'warning',
});

console.log(
  `[build-main] main=${fs.statSync(path.join(root, 'dist/main/main.js')).size}B preload=${fs.statSync(path.join(root, 'dist/preload/index.js')).size}B`,
);
