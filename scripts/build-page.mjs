/** 构建页面脚本：注入用 page API、控制台脚本、书签脚本、油猴脚本。 */
import { build } from 'esbuild';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const distPage = path.join(root, 'dist', 'page');
fs.mkdirSync(distPage, { recursive: true });

const common = {
  bundle: true,
  platform: 'browser',
  target: 'es2022',
  logLevel: 'warning',
};

// 1) 注入到内嵌登录窗口的页面 API（IIFE，压缩）
await build({
  ...common,
  entryPoints: [path.join(root, 'src/page/familyPageApi.ts')],
  outfile: path.join(distPage, 'familyPageApi.js'),
  format: 'iife',
  minify: true,
  legalComments: 'none',
});

// 2) 控制台脚本（可读）
await build({
  ...common,
  entryPoints: [path.join(root, 'src/page/familyExporter.ts')],
  outfile: path.join(distPage, 'family-console.js'),
  format: 'iife',
  minify: false,
  legalComments: 'none',
  banner: {
    js: '/* Steam 游戏抽选器 · 控制台导出脚本（v0.2）\n * 用法：登录 https://store.steampowered.com/ 后打开开发者工具 Console，粘贴本文件全部内容并回车。\n * 脚本使用当前登录状态查询 Steam 商店，登录过期时可能向 login.steampowered.com 请求续期。无需密码或验证码。\n * 自动下载的 steam_family_probe_report.json 含账号和游戏信息，请勿分享或用作诊断报告。\n */',
  },
});

// 3) 书签脚本（压缩后 URL 编码）
const minified = await build({
  ...common,
  entryPoints: [path.join(root, 'src/page/familyExporter.ts')],
  format: 'iife',
  minify: true,
  legalComments: 'none',
  write: false,
});
const minifiedCode = minified.outputFiles[0].text.trim();
const bookmarklet = `javascript:${encodeURIComponent(minifiedCode)}`;
fs.writeFileSync(path.join(distPage, 'family-bookmarklet.txt'), bookmarklet, 'utf8');

// 4) 油猴脚本
const USERSCRIPT_HEADER = `// ==UserScript==
// @name         Steam 家庭库导出（Steam 游戏抽选器）
// @namespace    steam-picker
// @version      0.2.0
// @description  在 Steam 商店页面添加导出按钮。使用当前登录状态查询游戏库，必要时向 Steam 请求续期。下载的 JSON 含账号和游戏信息，请勿分享。
// @match        https://store.steampowered.com/*
// @run-at       document-idle
// @grant        none
// @noframes
// ==/UserScript==
`;
await build({
  ...common,
  entryPoints: [path.join(root, 'src/page/familyUserscript.ts')],
  outfile: path.join(distPage, 'family-userscript.user.js'),
  format: 'iife',
  minify: false,
  legalComments: 'none',
  banner: { js: USERSCRIPT_HEADER },
});

// The desktop always consumes this build. Refresh standalone copies only on request.
if (process.argv.includes('--export')) {
  const resources = path.join(root, 'resources');
  fs.mkdirSync(resources, { recursive: true });
  for (const file of ['family-console.js', 'family-bookmarklet.txt', 'family-userscript.user.js']) {
    fs.copyFileSync(path.join(distPage, file), path.join(resources, file));
  }
}

const pageApiSize = fs.statSync(path.join(distPage, 'familyPageApi.js')).size;
console.log(
  `[build-page] pageApi=${pageApiSize}B console=${fs.statSync(path.join(distPage, 'family-console.js')).size}B bookmarklet=${bookmarklet.length}B userscript=${fs.statSync(path.join(distPage, 'family-userscript.user.js')).size}B`,
);
