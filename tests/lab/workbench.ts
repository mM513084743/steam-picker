import { build } from 'esbuild';
import { createHash, randomUUID } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { artwork, packs } from './skins';
import { yearbook } from './yearbook';
import { forecasts } from './forecasts';
import { downloads } from './downloads';
import type { Data } from '../../src/lab/workbench/parts';

function embedded(value: unknown) {
  return JSON.stringify(value).replace(/</g, '\\u003c');
}
async function run() {
  const result = await build({
    entryPoints: ['src/lab/workbench/main.tsx'],
    platform: 'browser',
    target: 'es2022',
    format: 'iife',
    jsx: 'automatic',
    write: false,
    bundle: true,
    minify: true,
    define: { 'process.env.NODE_ENV': '"production"' },
    legalComments: 'none',
    charset: 'utf8',
    metafile: true,
  });
  if (
    Object.keys(result.metafile.inputs).some(
      (k) => k.includes('src/main/') || k.includes('src/page/') || k.includes('src/preload/'),
    )
  )
    throw Error('页面不能打包主进程、网页脚本或预加载代码');
  const text = result.outputFiles[0].text.replace(/\r\n?/g, '\n');
  if (/<\/script/i.test(text)) throw Error('内联脚本含提前结束标记');
  const sha = createHash('sha256').update(text).digest('base64');
  const data: Data = {
    forecasts: forecasts(),
    themes: packs(),
    art: artwork(),
    book: await yearbook(),
    ...(await downloads()),
  };
  const css = fs.readFileSync('src/lab/workbench/styles.css', 'utf8');
  const notices = ['react', 'react-dom', 'scheduler', 'lunar-typescript', 'lucide-react']
    .map((pkg) => pkg + '\n' + fs.readFileSync('node_modules/' + pkg + '/LICENSE', 'utf8'))
    .join('\n\n');
  const document = [
    '<!doctype html><html lang="zh-CN"><head><meta charset="utf-8">',
    '<meta http-equiv="Content-Security-Policy" content="default-src \'none\'; script-src \'sha256-' +
      sha +
      "'; style-src 'unsafe-inline'; img-src data:; connect-src 'none'; form-action 'none'; object-src 'none'; base-uri 'none'\">",
    '<meta name="viewport" content="width=device-width, initial-scale=1">',
    '<title>PickDeck · 离线实验室</title><link rel="icon" href="' + data.art.logo + '">',
    '<style>' + css + '</style></head><body>',
    '<div id="root"><p style="color:#fff;padding:32px">正在准备模拟库存，请用浏览器打开完整的离线文件。</p></div>',
    '<script type="application/json" id="samples">' + embedded(data) + '</script>',
    '<script type="application/json" id="licenses">' + embedded(notices) + '</script>',
    '<script>' + text + '</script></body></html>',
  ].join('\n');
  const dir = path.resolve('.tmp-pickdeck-lab');
  fs.mkdirSync(dir, { recursive: true });
  if (!fs.lstatSync(dir).isDirectory()) throw Error('预览输出目录异常');
  const tmp = path.join(dir, randomUUID() + '.tmp');
  const dest = path.join(dir, 'index.html');
  fs.writeFileSync(tmp, document, { flag: 'wx' });
  fs.renameSync(tmp, dest);
  console.log(
    JSON.stringify({
      file: dest,
      bytes: Buffer.byteLength(document),
      periods: Object.keys(data.book.reports).length,
      archives: Object.keys(data.bundles).length,
      themes: data.themes.length,
    }),
  );
}
run().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
