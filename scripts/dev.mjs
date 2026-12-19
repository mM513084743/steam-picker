/** 开发启动：完整构建后用 Electron 打开（不使用 Vite 开发服务器，CSP 与正式版一致）。 */
import { spawn, spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const electronPath = require('electron');

const build = spawnSync(process.platform === 'win32' ? 'npm.cmd' : 'npm', ['run', 'build'], {
  cwd: root,
  stdio: 'inherit',
  shell: process.platform === 'win32',
});
if (build.status !== 0) process.exit(build.status ?? 1);

const child = spawn(electronPath, ['.'], {
  cwd: root,
  stdio: 'inherit',
  env: { ...process.env, STEAM_PICKER_DEVTOOLS: process.env.STEAM_PICKER_DEVTOOLS ?? '1' },
});
child.on('exit', (code) => process.exit(code ?? 0));
