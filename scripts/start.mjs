#!/usr/bin/env node
/**
 * 一键启动脚本：环境自检 → 依赖 → 类型检查 → 单元测试 → 构建 →（可选）端到端冒烟 → 启动应用。
 *
 * 用法：
 *   node scripts/start.mjs                 校验 + 构建 + 启动应用
 *   node scripts/start.mjs --quick         只启动（跳过校验与构建，要求已有 dist）
 *   node scripts/start.mjs --smoke         校验 + 构建 + 端到端冒烟（需要真实快照）
 *   node scripts/start.mjs --smoke --start 冒烟通过后再启动应用
 *   node scripts/start.mjs --report D:\path\to\steam_family_probe_report.json --smoke
 *   node scripts/start.mjs --diagnose      只跑 Electron 原生模块自检后退出
 *   node scripts/start.mjs --help
 *
 * 选项：
 *   --quick                跳过 typecheck / 测试 / 构建，直接启动（dist 不存在会报错）
 *   --smoke                构建后运行 scripts/smoke.mjs（隔离临时 userData，不碰真实库）
 *   --start                与 --smoke 合用：冒烟结束后仍启动应用
 *   --report <路径>        指定真实快照 JSON（等价于 SMOKE_REPORT）
 *   --offline              冒烟时跳过在线标签同步（SMOKE_SKIP_ONLINE=1）
 *   --skip-steam-login     冒烟时跳过内嵌 Steam 登录窗口（SMOKE_SKIP_STEAM_LOGIN=1）
 *   --keep-userdata        冒烟后保留临时 userData（SMOKE_KEEP=1）
 *   --artifacts <目录>     冒烟截图与 summary.json 输出目录
 *   --exe <路径>           冒烟对象改为已打包的 exe，而不是开发目录
 *   --skip-install         即使缺依赖也不自动安装
 *   --skip-test            跳过单元测试
 *   --devtools             启动时打开 DevTools（STEAM_PICKER_DEVTOOLS=1）
 *   --verbose              启动 Electron 时附加 --enable-logging（Chromium 日志）
 *   --diagnose             只运行 scripts/probe-native.cjs 自检后退出
 *   --no-sandbox           以 --no-sandbox 启动 Electron（⚠ 关闭 Chromium 进程沙箱，
 *                          隔离强度下降；仅在沙箱被安全软件/受限环境拦截时本机临时使用）
 *   --no-auto-nosandbox    禁用「检测到 0x80000003 崩溃且自检确认是沙箱被拦时自动重试」
 *   --force                即使检测到已有实例在运行也照常启动（默认会先提醒并中止）
 *   --log <路径>           日志落盘位置（默认 <项目根>/logs/start-last.log）
 *   -- <参数...>           透传给 Electron 的额外参数（如 --disable-gpu）
 *
 * 安全说明：
 *   - 冒烟使用独立临时 userData（STEAM_PICKER_USER_DATA），不会读写 %APPDATA%\steam-picker 的真实数据库。
 *   - 快照文件只在本机读取；脚本不会把快照或数据库上传到任何地方。
 *   - 启动应用后是否写库完全取决于你在界面里的操作，脚本本身不导入、不回退、不改备份。
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const isWin = process.platform === 'win32';

// ------------------------------------------------------------------ 输出工具
const t0 = Date.now();
function say(msg) {
  console.log(msg);
}
function step(title) {
  console.log(`\n━━ ${title} ━━`);
}
function warn(msg) {
  console.log(`⚠ ${msg}`);
}
function fail(msg) {
  console.error(`\n✖ ${msg}`);
  process.exit(1);
}
function toHex(code) {
  if (typeof code !== 'number') return String(code);
  return `0x${(code >>> 0).toString(16).toUpperCase().padStart(8, '0')}`;
}

// ------------------------------------------------------------------ npm / 本地工具（不用 shell，规避 DEP0190）
function findNpmCli() {
  const candidates = [];
  if (process.env.npm_execpath) candidates.push(process.env.npm_execpath);
  const nodeDir = path.dirname(process.execPath);
  candidates.push(path.join(nodeDir, 'node_modules', 'npm', 'bin', 'npm-cli.js'));
  candidates.push(path.join(nodeDir, '..', 'node_modules', 'npm', 'bin', 'npm-cli.js'));
  for (const c of candidates) {
    if (c && fs.existsSync(c)) return c;
  }
  return null;
}
const npmCli = findNpmCli();

function npmArgs(args) {
  if (npmCli) return { cmd: process.execPath, args: [npmCli, ...args], shell: false };
  // 兜底：极少见布局才走 shell（会产生 DEP0190 警告，但能跑）
  return { cmd: isWin ? 'npm.cmd' : 'npm', args, shell: true };
}

function run(cmd, args, extraEnv, useShell = false) {
  const res = spawnSync(cmd, args, {
    cwd: root,
    stdio: 'inherit',
    shell: useShell,
    env: { ...process.env, ...(extraEnv ?? {}) },
  });
  return res.status ?? 1;
}
function runNpm(title, args, extraEnv) {
  const { cmd, args: full, shell } = npmArgs(args);
  mustRun(title, cmd, full, extraEnv, shell);
}
function mustRun(title, cmd, args, extraEnv, useShell = false) {
  step(title);
  const code = run(cmd, args, extraEnv, useShell);
  if (code !== 0) fail(`${title} 失败（退出码 ${code} / ${toHex(code)}），已中止。`);
}
function capture(cmd, args, useShell = false) {
  const res = spawnSync(cmd, args, { cwd: root, shell: useShell, encoding: 'utf8' });
  return (res.stdout ?? '').trim();
}

// ------------------------------------------------------------------ 参数
const argv = process.argv.slice(2);
const dashIndex = argv.indexOf('--');
const passthrough = dashIndex >= 0 ? argv.slice(dashIndex + 1) : [];
const own = dashIndex >= 0 ? argv.slice(0, dashIndex) : argv;
const has = (name) => own.includes(name);
const valueOf = (name) => {
  const i = own.indexOf(name);
  if (i < 0) return undefined;
  const v = own[i + 1];
  if (v === undefined || v.startsWith('--')) fail(`选项 ${name} 需要一个值`);
  return v;
};

const opt = {
  quick: has('--quick'),
  smoke: has('--smoke'),
  start: has('--start'),
  offline: has('--offline'),
  skipSteamLogin: has('--skip-steam-login'),
  keepUserData: has('--keep-userdata'),
  skipInstall: has('--skip-install'),
  skipTest: has('--skip-test'),
  devtools: has('--devtools'),
  verbose: has('--verbose'),
  diagnose: has('--diagnose'),
  noSandbox: has('--no-sandbox'),
  noAutoNoSandbox: has('--no-auto-nosandbox'),
  force: has('--force'),
  log: valueOf('--log'),
  report: valueOf('--report'),
  artifacts: valueOf('--artifacts'),
  exe: valueOf('--exe'),
};

if (has('--help') || has('-h')) {
  console.log(
    [
      '一键启动脚本',
      '',
      '  node scripts/start.mjs                    校验 + 构建 + 启动应用',
      '  node scripts/start.mjs --quick            只启动（要求已有 dist）',
      '  node scripts/start.mjs --smoke            校验 + 构建 + 端到端冒烟（需要真实快照）',
      '  node scripts/start.mjs --smoke --start    冒烟后再启动应用',
      '  node scripts/start.mjs --report <路径> --smoke',
      '  node scripts/start.mjs --diagnose         只跑 Electron 原生模块自检',
      '',
      '选项：--quick --smoke --start --report <路径> --offline --skip-steam-login',
      '      --keep-userdata --artifacts <目录> --exe <路径> --skip-install --skip-test',
      '      --devtools --verbose --diagnose --no-sandbox --no-auto-nosandbox --force',
      '      --log <路径>（默认 logs/start-last.log）  以及  -- <透传给 Electron 的参数>',
    ].join('\n'),
  );
  process.exit(0);
}

// ------------------------------------------------------------------ 日志落盘（便于事后排查；默认 logs/start-last.log）
const logPath = opt.log ? path.resolve(opt.log) : path.join(root, 'logs', 'start-last.log');
let logStream = null;
try {
  fs.mkdirSync(path.dirname(logPath), { recursive: true });
  logStream = fs.createWriteStream(logPath, { flags: 'w' });
  logStream.write(
    [
      '=== steam-picker start.mjs ===',
      `time: ${new Date().toISOString()}`,
      `args: ${process.argv.slice(2).join(' ') || '(none)'}`,
      `node: ${process.versions.node}  platform: ${process.platform}`,
      `cwd: ${root}`,
      `STEAM_PICKER_USER_DATA: ${process.env.STEAM_PICKER_USER_DATA ?? '(未设置，使用系统默认)'}`,
      '',
    ].join('\n'),
  );
} catch (error) {
  console.log(`⚠ 无法写入日志文件 ${logPath}：${error instanceof Error ? error.message : String(error)}`);
}
if (logStream) {
  const origOut = process.stdout.write.bind(process.stdout);
  const origErr = process.stderr.write.bind(process.stderr);
  process.stdout.write = (chunk, enc, cb) => {
    try {
      logStream.write(chunk);
    } catch {
      /* ignore */
    }
    return origOut(chunk, enc, cb);
  };
  process.stderr.write = (chunk, enc, cb) => {
    try {
      logStream.write(chunk);
    } catch {
      /* ignore */
    }
    return origErr(chunk, enc, cb);
  };
}
say(`日志文件：${logPath}`);

// ------------------------------------------------------------------ 1. 环境自检
step('环境自检');
const nodeMajor = Number.parseInt(process.versions.node.split('.')[0] ?? '0', 10);
const npmVersion = npmCli ? capture(process.execPath, [npmCli, '-v']) : '(未找到 npm-cli.js)';
say(`node ${process.versions.node}  npm ${npmVersion}  platform ${process.platform}`);
if (!Number.isFinite(nodeMajor) || nodeMajor < 20) {
  fail(`需要 Node.js 20 或更高版本，当前为 ${process.versions.node}`);
}
if (!fs.existsSync(path.join(root, 'package.json'))) {
  fail(`在 ${root} 下找不到 package.json`);
}

let electronPath;
try {
  electronPath = require('electron');
} catch {
  fail('无法解析 electron，请先执行 npm ci');
}
if (typeof electronPath !== 'string' || !fs.existsSync(electronPath)) {
  fail(`electron 可执行文件不存在：${String(electronPath)}（可执行 npm ci 重装）`);
}
const electronVersion = (() => {
  try {
    return require('electron/package.json').version;
  } catch {
    return '(未知)';
  }
})();
say(`electron ${electronVersion}  →  ${electronPath}`);

// ELECTRON_RUN_AS_NODE=1 会让 electron.exe 退化成纯 Node（require('electron') 为 undefined），
// 应用与冒烟都会立刻崩溃。启动脚本统一清掉它，避免被父环境（如某些终端/沙箱）注入。
const pollutedEnv = process.env.ELECTRON_RUN_AS_NODE;
if (pollutedEnv) {
  warn(`检测到环境变量 ELECTRON_RUN_AS_NODE=${pollutedEnv}，已在本脚本启动的 Electron 中清除（否则会以纯 Node 模式启动并崩溃）。`);
}
function electronEnv(extra) {
  const env = { ...process.env, ...(extra ?? {}) };
  delete env.ELECTRON_RUN_AS_NODE;
  return env;
}

// ------------------------------------------------------------------ Electron 自检
function runProbe(extraArgs = [], writeDirs = []) {
  const probeFile = path.join(root, 'scripts', 'probe-native.cjs');
  if (!fs.existsSync(probeFile)) {
    warn('缺少 scripts/probe-native.cjs，跳过自检。');
    return null;
  }
  const res = spawnSync(electronPath, [probeFile, ...extraArgs], {
    cwd: root,
    encoding: 'utf8',
    timeout: 90000,
    windowsHide: true,
    env: electronEnv(writeDirs.length > 0 ? { SP_PROBE_WRITE_DIRS: writeDirs.join(';') } : undefined),
  });
  const out = `${res.stdout ?? ''}${res.stderr ?? ''}`.trim();
  const line = out.split(/\r?\n/).find((l) => l.startsWith('[probe] {') || l.startsWith('[probe]{'));
  let parsed = null;
  if (line) {
    try {
      parsed = JSON.parse(line.slice(line.indexOf('{')));
    } catch {
      parsed = null;
    }
  }
  return {
    status: res.status ?? 1,
    signal: res.signal ?? null,
    spawnError: res.error ? res.error.message : null,
    raw: out,
    info: parsed,
  };
}

if (opt.diagnose) {
  step('Electron 原生模块自检');
  const plain = runProbe();
  if (!plain) process.exit(1);
  say(`默认启动：status=${plain.status} / ${toHex(plain.status)}${plain.signal ? ` signal=${plain.signal}` : ''}`);
  if (plain.info) say(JSON.stringify(plain.info, null, 2));
  else say(plain.raw ? `原始输出：\n${plain.raw}` : '（无输出：Electron 在进入主进程脚本前就退出了）');

  let ok = plain.status === 0 && plain.info?.betterSqlite3 === 'ok';
  if (!ok) {
    const relaxed = runProbe(['--no-sandbox']);
    if (relaxed) {
      say(`\n加 --no-sandbox 重试：status=${relaxed.status} / ${toHex(relaxed.status)}`);
      if (relaxed.info) say(JSON.stringify(relaxed.info, null, 2));
      if (relaxed.status === 0 && relaxed.info?.betterSqlite3 === 'ok') {
        console.log(
          [
            '',
            '结论：Electron 本身与 better-sqlite3 都正常，崩溃点是 Chromium 沙箱在启动阶段被拦截',
            '      （常见于安全软件/EDR、受限终端环境、显卡或系统策略）。',
            '',
            '可用 node scripts/start.mjs --no-sandbox 启动，但请注意：',
            '  ⚠ --no-sandbox 会关闭 Chromium 的进程沙箱，降低隔离强度，仅建议在本机自用时临时使用。',
          ].join('\n'),
        );
        ok = true;
      }
    }
  }
  if (ok && plain.status !== 0) {
    say('\n✔ 加 --no-sandbox 后可正常加载 better-sqlite3。');
  } else if (ok) {
    say('\n✔ better-sqlite3 可在 Electron 中正常加载。');
  } else {
    say('\n✖ better-sqlite3 无法在 Electron 中加载。');
    say(
      [
        '',
        '可尝试：',
        '  npx @electron/rebuild -f -w better-sqlite3',
        '  （或删除 node_modules 后重新 npm ci）',
      ].join('\n'),
    );
  }
  process.exit(ok ? 0 : 1);
}

// ------------------------------------------------------------------ 2. 快照定位（仅冒烟需要，提前校验以免白跑构建）
function findReport() {
  if (opt.report) return path.resolve(opt.report);
  if (process.env.SMOKE_REPORT) return path.resolve(process.env.SMOKE_REPORT);
  const direct = path.join(root, 'steam_family_probe_report.json');
  if (fs.existsSync(direct)) return direct;
  // 有限深度搜索，避开 node_modules / release / dist
  const skip = new Set(['node_modules', 'release', 'dist', '.git']);
  const target = 'steam_family_probe_report.json';
  const queue = [{ dir: root, depth: 0 }];
  while (queue.length > 0) {
    const { dir, depth } = queue.shift();
    let entries = [];
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const e of entries) {
      const full = path.join(dir, e.name);
      if (e.isFile() && e.name === target) return full;
      if (e.isDirectory() && depth < 3 && !skip.has(e.name)) queue.push({ dir: full, depth: depth + 1 });
    }
  }
  return null;
}

function inspectReport(file) {
  let data;
  try {
    data = JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch (error) {
    fail(`快照不是合法 JSON：${file}\n  ${error instanceof Error ? error.message : String(error)}`);
  }
  const problems = [];
  if (typeof data?.steamid !== 'string' || !data.steamid) problems.push('缺少 steamid 字段');
  if (!Array.isArray(data?.apps)) problems.push('缺少 apps 数组');
  else {
    if (data.apps.length === 0) problems.push('apps 为空');
    const bad = data.apps.find((a) => !Array.isArray(a?.owner_steamids) || typeof a?.exclude_reason !== 'number');
    if (bad) problems.push('apps 里存在缺少 owner_steamids / exclude_reason 的条目');
  }
  if (problems.length > 0) {
    fail(`快照结构不符合冒烟脚本预期（${file}）：\n  - ${problems.join('\n  - ')}`);
  }
  const me = data.steamid;
  const owned = data.apps.filter((a) => a.owner_steamids.includes(me)).length;
  say(`快照：${file}`);
  say(`  共 ${data.apps.length} 款；自有 ${owned} 款；家庭独有 ${data.apps.length - owned} 款`);
}

let reportPath = null;
if (opt.smoke) {
  step('冒烟前置检查');
  reportPath = findReport();
  if (!reportPath) {
    fail(
      '找不到真实快照 steam_family_probe_report.json。\n' +
        '  用 --report <路径> 或环境变量 SMOKE_REPORT 指定，例如：\n' +
        '    node scripts/start.mjs --smoke --report D:\\backup\\steam_family_probe_report.json\n' +
        '  （不想跑冒烟就去掉 --smoke，只启动应用）',
    );
  }
  if (!fs.existsSync(reportPath)) fail(`指定的快照不存在：${reportPath}`);
  inspectReport(reportPath);
}

// ------------------------------------------------------------------ 3. 依赖
const needDeps = ['node_modules/better-sqlite3', 'node_modules/electron', 'node_modules/vite'];
const missingDeps = needDeps.filter((p) => !fs.existsSync(path.join(root, p)));
if (missingDeps.length > 0) {
  if (opt.skipInstall) {
    fail(`缺少依赖（${missingDeps.join(', ')}），且已指定 --skip-install。请先执行 npm ci`);
  }
  const lock = path.join(root, 'package-lock.json');
  runNpm('安装依赖', [fs.existsSync(lock) ? 'ci' : 'install']);
} else {
  say('依赖已就绪，跳过安装。');
}

// ------------------------------------------------------------------ 4. 校验与构建
if (!opt.quick) {
  runNpm('类型检查（tsc --noEmit）', ['run', 'typecheck']);
  if (!opt.skipTest) {
    // 直接跑本地 vitest 入口；固定 threads 池（默认 forks 池在部分 Windows 沙箱 EPERM spawn）
    const vitestEntry = path.join(root, 'node_modules', 'vitest', 'vitest.mjs');
    if (!fs.existsSync(vitestEntry)) fail('缺少 node_modules/vitest/vitest.mjs，请先 npm ci');
    mustRun('单元测试（vitest）', process.execPath, [
      vitestEntry,
      'run',
      '--pool=threads',
      '--maxWorkers=2',
    ]);
  } else {
    say('已跳过单元测试（--skip-test）。');
  }
  runNpm('构建（renderer / page / main）', ['run', 'build']);
} else {
  const entry = path.join(root, 'dist', 'main', 'main.js');
  if (!fs.existsSync(entry)) {
    fail('缺少 dist/main/main.js，--quick 需要先有一次成功构建。请去掉 --quick 重试。');
  }
  say('--quick：跳过校验与构建。');
}

// ------------------------------------------------------------------ 5. 冒烟
let smokeFailed = false;
if (opt.smoke) {
  const smokeEnv = { SMOKE_REPORT: reportPath };
  if (opt.offline) smokeEnv.SMOKE_SKIP_ONLINE = '1';
  if (opt.skipSteamLogin) smokeEnv.SMOKE_SKIP_STEAM_LOGIN = '1';
  if (opt.keepUserData) smokeEnv.SMOKE_KEEP = '1';
  if (opt.artifacts) smokeEnv.SMOKE_ARTIFACTS = path.resolve(opt.artifacts);
  if (opt.exe) smokeEnv.SMOKE_EXE = path.resolve(opt.exe);

  step('端到端冒烟（隔离临时 userData，不触碰真实数据库）');
  const code = run(process.execPath, [path.join('scripts', 'smoke.mjs')], smokeEnv, false);
  if (code !== 0) {
    smokeFailed = true;
    warn(`冒烟未通过（退出码 ${code} / ${toHex(code)}）。`);
  } else {
    say('冒烟通过。');
  }
  if (!opt.start) {
    console.log(`\n总耗时 ${((Date.now() - t0) / 1000).toFixed(1)}s`);
    process.exit(smokeFailed ? 1 : 0);
  }
}

// ------------------------------------------------------------------ 6. 启动应用
step('启动应用');

// 开发版与打包版共用同一个 userData（主进程 app.setName('steam-picker') → %APPDATA%\steam-picker），
// 且启用了单实例锁：已有实例在跑时，新实例拿不到锁会立刻 app.quit()，表现就是「窗口一闪就关」。
function findRunningInstances() {
  if (!isWin) return [];
  const script =
    '[Console]::OutputEncoding = [System.Text.Encoding]::UTF8; ' +
    'Get-Process -ErrorAction SilentlyContinue | ' +
    "Where-Object { $_.Path -and ($_.Path -like '*steam-picker*' -or $_.ProcessName -like '*Steam 游戏抽选器*') } | " +
    "ForEach-Object { $_.Id.ToString() + '|' + $_.ProcessName + '|' + $_.Path }";
  const res = spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script], {
    encoding: 'utf8',
    windowsHide: true,
    timeout: 20000,
  });
  if (res.error || res.status !== 0) return [];
  return String(res.stdout ?? '')
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean)
    .map((line) => {
      const [pid, name, ...rest] = line.split('|');
      return { pid, name, path: rest.join('|') };
    })
    .filter((p) => p.path && Number(p.pid) !== process.pid);
}

const usingDefaultUserData = !(process.env.STEAM_PICKER_USER_DATA ?? '').trim();
if (usingDefaultUserData && !opt.force) {
  const running = findRunningInstances();
  if (running.length > 0) {
    const groups = new Map();
    for (const proc of running) {
      const key = proc.path;
      const entry = groups.get(key) ?? { name: proc.name, path: proc.path, pids: [] };
      entry.pids.push(proc.pid);
      groups.set(key, entry);
    }
    warn('检测到已有实例正在运行：');
    for (const g of groups.values()) {
      console.log(`  ${g.name} × ${g.pids.length}（PID ${g.pids.join(', ')}）`);
      console.log(`    ${g.path}`);
    }
    console.log('');
    console.log('开发版与打包版共用同一个 userData（%APPDATA%\\steam-picker），并且启用了单实例锁：');
    console.log('已有实例在跑时，新实例拿不到锁会立刻退出——这正是「打开完自己就关了」的典型原因。');
    console.log('请先关掉上面这些窗口/进程再启动；确认要强行启动请加 --force。');
    process.exit(1);
  }
}

say('提示：Electron 是 GUI 程序，主进程日志经管道转发到本终端（关闭应用即结束本脚本）。');

const baseArgs = ['.'];
if (opt.verbose) baseArgs.push('--enable-logging');
baseArgs.push(...passthrough);

function launchOnce(args) {
  return new Promise((resolve) => {
    const startedAt = Date.now();
    const tail = [];
    const pushTail = (chunk) => {
      tail.push(chunk);
      if (tail.length > 200) tail.shift();
    };
    const child = spawn(electronPath, args, {
      cwd: root,
      // 关键：GUI 子系统下 inherit 拿不到主进程输出，必须用管道再转发
      stdio: ['ignore', 'pipe', 'pipe'],
      env: electronEnv({
        STEAM_PICKER_DEVTOOLS: opt.devtools ? '1' : (process.env.STEAM_PICKER_DEVTOOLS ?? '0'),
      }),
    });
    child.stdout.on('data', (buf) => {
      const s = buf.toString();
      process.stdout.write(s);
      pushTail(s);
    });
    child.stderr.on('data', (buf) => {
      const s = buf.toString();
      process.stderr.write(s);
      pushTail(s);
    });
    child.on('error', (error) => {
      console.error(`启动 Electron 失败：${error.message}`);
      resolve({ code: 1, signal: null, tail, spawnError: error.message, ms: Date.now() - startedAt });
    });
    child.on('exit', (code, signal) =>
      resolve({ code: code ?? 0, signal, tail, ms: Date.now() - startedAt }),
    );
  });
}

let launchArgs = [...baseArgs];
if (opt.noSandbox) {
  warn('--no-sandbox：已关闭 Chromium 进程沙箱（隔离强度下降，仅建议本机自用时临时使用）。');
  launchArgs.push('--no-sandbox');
}

let result = await launchOnce(launchArgs);

// 沙箱被拦截的典型特征：立刻以 0x80000003 / 0xC0000005 退出且无主进程输出。
// 先用最小入口验证「加 --no-sandbox 就能起来」，确认后再自动重试一次。
const SANDBOX_CRASH = new Set(['0x80000003', '0xC0000005']);
if (
  result.code !== 0 &&
  !opt.noSandbox &&
  !opt.noAutoNoSandbox &&
  SANDBOX_CRASH.has(toHex(result.code))
) {
  console.log(`\n检测到 ${toHex(result.code)} 退出，先确认是否为 Chromium 沙箱被拦截…`);
  const relaxed = runProbe(['--no-sandbox']);
  if (relaxed?.status === 0 && relaxed.info?.betterSqlite3 === 'ok') {
    warn('确认：加 --no-sandbox 后 Electron 与 better-sqlite3 均正常，崩溃点是 Chromium 沙箱被拦截。');
    warn('即将自动以 --no-sandbox 重新启动（⚠ 关闭进程沙箱会降低隔离强度；如需禁用该自动重试请加 --no-auto-nosandbox）。');
    launchArgs = [...baseArgs, '--no-sandbox'];
    result = await launchOnce(launchArgs);
  } else if (relaxed) {
    console.log(`加 --no-sandbox 自检未通过（status=${relaxed.status} / ${toHex(relaxed.status)}），不自动重试。`);
  }
}

const raw = result.code;
console.log(`\n应用已退出（code ${raw} / ${toHex(raw)}${result.signal ? `，signal ${result.signal}` : ''}），总耗时 ${((Date.now() - t0) / 1000).toFixed(1)}s`);

// ---- 针对日志里已知特征的定向解释（无论退出码是否为 0）
const tailText = result.tail.join('');
const hints = [];
if (/另一个程序正在使用此文件|being used by another process/i.test(tailText)) {
  hints.push('GPU/缓存文件被其它进程占用：通常是**另一个实例正在运行**，或上次崩溃留下了残留进程。');
}
if (/Lock file can not be created|拒绝访问|Access is denied/i.test(tailText)) {
  hints.push('Electron 建不了 userData 锁文件：多半是已有一个实例占着 %APPDATA%\\steam-picker，或当前终端环境被限制写入。');
}
if (/GPU process isn't usable|GPU process launch failed|launch-failed/i.test(tailText)) {
  hints.push('GPU 进程反复崩溃：多为 Chromium 沙箱 / 显卡驱动问题，可试 --no-sandbox 或 `-- --disable-gpu`。');
}
if (raw === 0 && typeof result.ms === 'number' && result.ms < 5000) {
  hints.push('几秒内以 code 0 干净退出：最常见原因是**单实例锁没拿到**（已有一个实例在跑），其次是窗口被关闭。');
}
if (hints.length > 0) {
  console.log('\n━━ 日志特征诊断 ━━');
  for (const h of hints) console.log(`• ${h}`);
}

if (raw !== 0) {
  console.log('\n━━ 异常退出排查 ━━');
  console.log(`退出码 ${toHex(raw)} 常见含义：`);
  console.log('  0x80000003 / 0xC0000005  原生层崩溃（Chromium 沙箱被拦截、原生模块 ABI 不匹配、缺 VC++ 运行库、显卡驱动）');
  console.log('  0xC0000135                找不到 DLL（缺 Microsoft Visual C++ Redistributable）');
  console.log('  0xC0000142                DLL 初始化失败');
  console.log('');
  console.log('建议依次尝试：');
  console.log('  1) node scripts/start.mjs --diagnose      # 确认是否沙箱被拦 / better-sqlite3 能否加载');
  console.log('  2) node scripts/start.mjs --no-sandbox    # 沙箱被拦时的绕行（⚠ 降低隔离强度，仅本机自用）');
  console.log('  3) 关闭已安装的正式版「Steam 游戏抽选器」（单实例锁会让新实例直接退出）');
  console.log('  4) 安装 Microsoft Visual C++ Redistributable 2015-2022 (x64)');
  console.log('  5) npx @electron/rebuild -f -w better-sqlite3，或删除 node_modules 后重新 npm ci');
  console.log('');
  console.log('自动跑一次原生模块自检：');
  const probe = runProbe();
  if (probe?.info) {
    console.log(JSON.stringify(probe.info, null, 2));
    if (probe.info.betterSqlite3 === 'ok') {
      console.log('→ better-sqlite3 正常，问题更可能在显卡/运行库/单实例锁一侧。');
    } else {
      console.log(`→ better-sqlite3 加载失败：${probe.info.message ?? '(无消息)'}`);
    }
  } else {
    console.log(`（默认启动无输出，status=${probe?.status} / ${toHex(probe?.status ?? 1)}）`);
  }
  if (result.tail.length > 0) {
    console.log('\n应用输出尾部：');
    console.log(result.tail.join('').slice(-2000));
  }
} else if (result.tail.some((s) => /拒绝访问|Access is denied/i.test(s))) {
  console.log('\n注意：Electron 输出里出现「拒绝访问」，说明它无法写入 userData 目录。');
  console.log('若应用秒退，多半是拿不到单实例锁或打不开数据库——请在你自己桌面的终端里运行本脚本。');
  console.log('\n做一次写权限体检（Electron 进程视角）：');
  const userDataRoot = (process.env.STEAM_PICKER_USER_DATA ?? '').trim() ||
    path.join(process.env.APPDATA ?? os.tmpdir(), 'steam-picker');
  const probe = runProbe(['--no-sandbox'], [userDataRoot, path.join(userDataRoot, 'data'), os.tmpdir(), root]);
  if (probe?.info?.writeProbe) {
    for (const row of probe.info.writeProbe) {
      console.log(`  ${row.writable ? '可写' : '不可写'}  ${row.dir}${row.error ? `  (${row.error})` : ''}`);
    }
    const dataWritable = probe.info.writeProbe.find((r) => r.dir === path.join(userDataRoot, 'data'))?.writable;
    if (dataWritable === false) {
      console.log('\n→ 连数据库目录都不可写：这不是锁文件的问题，Electron 在该环境被整体限制写入。');
      console.log('  请确认是从「桌面上的普通终端 / 双击 .cmd」启动，而不是受限的 IDE 或沙箱终端。');
    }
  } else {
    console.log(`  （体检无结果，status=${probe?.status} / ${toHex(probe?.status ?? 1)}）`);
  }
}

process.exit(smokeFailed ? 1 : raw);
