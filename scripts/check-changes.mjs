/** Local feedback only. The CI and release commands always use the complete verification suite. */
import { execFileSync, spawnSync } from 'node:child_process';
import { parseArgs } from 'node:util';

// Only narrow desktop coverage for known, isolated surfaces. Keep all unit tests
// for product changes: some read source files as text and have no import edge.
const routes = [
  ['test:diagnostics', [
    'scripts/check-diagnostics.mjs', 'src/renderer/pages/Onboarding.tsx',
    'src/renderer/components/DiagnosticReport.tsx', 'src/renderer/components/diagnosticReport.css',
    'src/renderer/components/SteamPanel.tsx', 'src/renderer/components/SnapshotImporter.tsx',
    'src/renderer/MinimalWorkspace.tsx', 'src/renderer/minimalShell.css',
  ]],
  ['test:minimal', [
    'scripts/minimal-smoke.mjs', 'src/core/minimal.ts', 'src/renderer/lib/minimalPinyin.ts',
    'src/renderer/MinimalWorkspace.tsx', 'src/renderer/minimalShell.css',
    'src/renderer/components/MinimalView.tsx', 'src/renderer/components/minimalView.css',
  ]],
  ['test:picker', [
    'scripts/picker-critical.mjs', 'scripts/picker-fixture.cjs',
    'src/renderer/pages/pickerShortcuts.ts', 'src/renderer/components/PoolModals.tsx',
    'src/renderer/components/PoolBanner.tsx', 'src/renderer/components/poolBanner.css',
    'src/renderer/lib/poolBanner.ts',
  ]],
  ['journal', [
    'scripts/picker-journal.mjs', 'src/core/gameAlmanac.ts', 'src/renderer/lib/useLocalToday.ts',
    'src/renderer/components/Almanac.tsx', 'src/renderer/components/almanac.css',
    'src/renderer/pages/HistoryReport.tsx', 'src/renderer/pages/historyReport.css',
    'src/renderer/pages/HistoryCalendar.tsx', 'src/renderer/pages/historyCalendar.css',
  ]],
  ['wall', [
    'scripts/picker-wall.mjs', 'src/renderer/components/PoolBanner.tsx',
    'src/renderer/components/poolBanner.css', 'src/renderer/lib/poolBanner.ts',
  ]],
  ['scene', [
    'src/renderer/lib/sceneCopy.ts', 'src/renderer/components/SceneQuoteBanner.tsx',
    'src/renderer/components/sceneQuoteBanner.css',
  ]],
  ['overview', [
    'src/core/libraryOverview.ts', 'src/renderer/pages/LibraryOverview.tsx',
    'src/renderer/pages/libraryOverview.css',
  ]],
];

function git(...args) {
  return execFileSync('git', ['--no-optional-locks', ...args], {
    encoding:'utf8', maxBuffer:32 * 1024 * 1024, windowsHide:true,
  });
}

// Compare committed changes separately. Reverting a committed or staged change
// in the working tree must not hide it. -z keeps spaces and non-ASCII paths intact.
export function changesSince(ref) {
  if (!ref?.trim()) throw Error('--base 需要给出已验证的提交');
  const base = git('rev-parse', '--verify', '--end-of-options', ref + '^{commit}').trim();
  const head = git('rev-parse', '--verify', 'HEAD').trim();
  const changes = [];
  if (base !== head) {
    const fields = git('diff', '--no-ext-diff', '--no-renames', '--ignore-submodules=none',
      '--name-status', '-z', base, head, '--').split('\0');
    for (let i = 0; i < fields.length - 1; i += 2)
      changes.push({ status:fields[i], file:fields[i + 1] });
  }
  const rows = git('status', '--porcelain=v1', '-z', '--no-renames', '--ignore-submodules=none',
    '--untracked-files=all').split('\0');
  for (const row of rows) {
    if (!row) continue;
    const status = row.slice(0, 2);
    if (/U|AA|DD/.test(status)) throw Error('存在未解决的合并冲突，无法选择测试。');
    changes.push({ status, file:row.slice(3) });
  }
  return { base, head, changes };
}

export function planChecks(changes) {
  const tests = new Set(), desktop = new Set();
  let full = false;
  for (const { status, file } of changes) {
    // Git reports moves as a deletion and an addition. Never pass a deleted
    // or arbitrary filename to Vitest, which accepts substring filters.
    if (!/^(?:[AM ]{1,2}|\?\?)$/.test(status)) full = true;
    if (/^(?:docs\/.*|[^/]+)\.md$/.test(file)) continue;
    if (/^tests\/[\w-]+\.test\.ts$/.test(file)) {
      tests.add(file);
      continue;
    }
    const matches = routes.filter(([, files]) => files.includes(file));
    if (!matches.length) full = true;
    for (const [task] of matches) desktop.add(task);
  }

  const steps = [];
  const add = (script, args = [], env = {}) => steps.push({ script, args, env });
  if (full) {
    add('doctor');
    add('verify');
  } else if (changes.length) {
    // doctor also runs docs:check. Build once, then share that output between
    // separate, disposable desktop profiles. Never trust a previous dist/.
    add(desktop.size ? 'doctor' : 'docs:check');
    if (tests.size || desktop.size) {
      add('typecheck');
      add('test', ['--maxWorkers=2', ...(desktop.size ? [] : [...tests].sort())]);
    }
    if (desktop.size) add('build');
  }
  for (const [task] of routes) {
    if (!desktop.has(task)) continue;
    if (task.startsWith('test:')) {
      if (!full) add(task);
    } else {
      // The regular suite does not exercise journal restart or the separate
      // wall fixture. Mixing them in one PICKER_AUDIT silently loses coverage.
      add('test:desktop', [], task === 'overview' ? { PICKER_OVERVIEW_ONLY:'1' } : { PICKER_AUDIT:task });
    }
  }
  return steps;
}

function label({ script, args, env }) {
  return [...Object.entries(env).map(([k, v]) => k + '=' + v),
    'npm run', script, ...(args.length ? ['--', ...args] : [])].join(' ');
}

function main() {
  const { values } = parseArgs({ options:{ base:{ type:'string', default:'HEAD' }, plan:{ type:'boolean' } } });
  const { base, head, changes } = changesSince(values.base);
  const steps = planChecks(changes);
  console.log('日常验证', base === head ? '仅工作区，基于 ' + head.slice(0, 10) :
    base.slice(0, 10) + ' → ' + head.slice(0, 10) + ' 及工作区',
    new Set(changes.map(c => c.file)).size, '个文件');
  if (!steps.length) {
    console.log('没有差异，未执行测试。已提交的改动请用 --base <上次验证的提交>。');
    return;
  }
  console.log(steps.some(s => s.script === 'verify') ? '含未分流、删除或改名的文件，执行完整验证。'
    : '仅验证本次变化，提交前的完整检查仍用 npm run verify。');
  for (const step of steps) console.log('  ' + label(step));
  if (values.plan) {
    console.log('仅预览，未执行测试。');
    return;
  }
  // A stale audit/fixture variable can switch picker-smoke into a different
  // branch that succeeds without ever running the requested checks.
  if (steps.some(s => s.script === 'doctor')) {
    const override = Object.keys(process.env).find(k => /^PICKER_/i.test(k) && process.env[k] &&
      !/^PICKER_(HEADLESS|LOW_MEMORY|NO_GPU|SWIFTSHADER|OUTPUT)$/.test(k));
    if (override) throw Error('环境变量 ' + override + ' 会改变验收范围。请在干净环境运行，或直接执行专项命令。');
  }
  const npm = process.env.npm_execpath;
  if (!npm) throw Error('请通过 npm run verify:changed 执行。');
  const start = performance.now();
  const elapsed = t => ((performance.now() - t) / 1000).toFixed(1) + ' 秒';
  for (const step of steps) {
    const t = performance.now();
    const result = spawnSync(process.execPath, [npm, 'run', step.script, ...(step.args.length ? ['--', ...step.args] : [])],
      { stdio:'inherit', env:{ ...process.env, ...step.env }, windowsHide:true });
    if (result.error) throw result.error;
    if (result.status !== 0) {
      console.error('失败', label(step), elapsed(t), result.signal ?? result.status);
      process.exitCode = result.status ?? 1;
      return;
    }
    console.log('通过', label(step), elapsed(t));
  }
  console.log('本轮日常验证完成，共', elapsed(start));
}

if (import.meta.main) main();
