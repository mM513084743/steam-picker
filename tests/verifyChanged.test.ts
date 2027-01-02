import { execFileSync, spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const tool = resolve('scripts/check-changes.mjs');
const { planChecks } = createRequire(import.meta.url)(tool);
type Step = { script:string, args:string[], env:Record<string, string> };
const steps = (...paths:string[]):Step[] => planChecks(paths.map(file => ({ file, status:' M' })));
const commands = (...paths:string[]) => steps(...paths).map(s => s.script);
const welcome = 'src/renderer/pages/Onboarding.tsx';
const common = ['doctor', 'typecheck', 'test', 'build'];

describe('日常验证的范围', () => {
  it('文档不构建。只改测试时一次传入所有目标，过滤重复路径', () => {
    expect(steps()).toEqual([]);
    expect(commands('TASKS.md', 'docs/versions/变更 说明.md')).toEqual(['docs:check']);
    const plan = steps('README.md', 'tests/picker.test.ts', 'tests/db.test.ts', 'tests/picker.test.ts');
    expect(plan.map(s => s.script)).toEqual(['docs:check', 'typecheck', 'test']);
    expect(plan[2].args).toEqual(['--maxWorkers=2', 'tests/db.test.ts', 'tests/picker.test.ts']);
  });

  it('欢迎页和对应验收脚本共用一轮构建，混合修改保留全量单测与其他桌面专项', () => {
    expect(commands(welcome, 'scripts/check-diagnostics.mjs')).toEqual([...common, 'test:diagnostics']);
    const plan = steps('tests/picker.test.ts', welcome, 'src/renderer/MinimalWorkspace.tsx', 'scripts/minimal-smoke.mjs');
    expect(plan.map(s => s.script)).toEqual([...common, 'test:diagnostics', 'test:minimal']);
    expect(plan[2].args).toEqual(['--maxWorkers=2']);
  });

  it('日课重启和海报墙分进程执行，保留抽卡关键检查，不把环境选项传给其他专项', () => {
    const plan = steps('scripts/picker-journal.mjs', 'src/renderer/components/poolBanner.css',
      'src/renderer/lib/sceneCopy.ts', 'src/renderer/pages/LibraryOverview.tsx');
    expect(plan.map(s => s.script)).toEqual([...common, 'test:picker', ...Array(4).fill('test:desktop')]);
    expect(plan.slice(-5).map(s => s.env)).toEqual([{}, { PICKER_AUDIT:'journal' }, { PICKER_AUDIT:'wall' },
      { PICKER_AUDIT:'scene' }, { PICKER_OVERVIEW_ONLY:'1' }]);
  });

  it.each(['src/main/db.ts', 'src/core/picker.ts', 'resources/manual.md', 'tests/helpers.ts',
    'tests/weird & args.test.ts', 'build/windows-installer.nsh', '.github/workflows/verify.yml',
    'package-lock.json', 'scripts/release.mjs', 'src/renderer/styles.css', 'unknown'])(
    '%s 按完整流程执行，跳过已包含的步骤，保留额外专项', file => {
      const plan = steps(welcome, 'src/renderer/components/PoolBanner.tsx', file);
      expect(plan.map(s => s.script)).toEqual(['doctor', 'verify', 'test:desktop']);
      expect(plan[2].env).toEqual({ PICKER_AUDIT:'wall' });
    });

  it('验证分流不进入完整验证与打包链', () => {
    const { scripts } = JSON.parse(readFileSync('package.json', 'utf8'));
    expect(scripts.verify).not.toContain('verify:changed');
    for (const test of ['docs:check', 'typecheck', 'build', 'test:desktop', 'test:minimal', 'test:picker', 'test:diagnostics'])
      expect(scripts.verify).toContain('npm run ' + test);
    expect(scripts.verify).toContain('npm test');
    expect(scripts['release:prepare']).toMatch(/^npm run verify && /);
  });
});

function fixture() {
  const dir = mkdtempSync(join(tmpdir(), 'picker-checks-'));
  const git = (...args:string[]) => execFileSync('git', [
    '-c', 'user.name=Fixture', '-c', 'user.email=fixture@localhost', '-c', 'commit.gpgsign=false',
    '-c', 'core.hooksPath=' + join(dir, '.git', 'no-hooks'), ...args,
  ], { cwd:dir, encoding:'utf8', windowsHide:true }).trim();
  const write = (name:string, data:string) => writeFileSync(join(dir, name), data);
  const commit = () => {
    git('add', '-A');
    git('commit', '-qm', 'fixture');
    return git('rev-parse', 'HEAD');
  };
  // Simulate a separate developer command even when this test runs inside
  // the tagged Windows build or another desktop audit.
  // Windows keeps the first case-insensitive key on spawn. Drop NPM_EXECPATH
  // before setting npm_execpath so the fixture never runs the real npm CLI.
  const inherited = Object.fromEntries(Object.entries(process.env)
    .filter(([key]) => !/^(?:PICKER_|npm_execpath$|FAIL_AT$)/i.test(key)));
  const run = (args:string[], env:NodeJS.ProcessEnv = {}) => {
    const result = spawnSync(process.execPath, [tool, ...args], {
      cwd:dir, encoding:'utf8', windowsHide:true, env:{ ...inherited, npm_execpath:join(dir,'.git','npm.cjs'), ...env },
    });
    if (result.error) throw result.error;
    return { status:result.status, text:result.stdout + result.stderr };
  };
  git('init', '-q');
  for (const folder of ['docs', 'tests', 'scripts']) mkdirSync(join(dir, folder));
  write('docs/a.md', 'old');
  write('tests/a.test.ts', 'old');
  write('scripts/check-diagnostics.mjs', 'old');
  write('.git/npm.cjs', "console.log('RAN', ...process.argv.slice(2)); if (process.argv[3] === process.env.FAIL_AT) process.exit(17);");
  return { dir, git, write, run, commit, base:commit(), clean:() => rmSync(dir, { recursive:true, force:true }) };
}

describe('临时仓库中的日常入口', () => {
  it('完整处理提交、暂存、未暂存和未跟踪的路径。预览不改现场或执行任务', () => {
    const { git, write, run, commit, base, clean } = fixture();
    try {
      expect(run([]).text).toContain('未执行测试');
      write('scripts/check-diagnostics.mjs', 'new');
      commit();
      write('tests/a.test.ts', 'staged');
      git('add', 'tests/a.test.ts');
      write('tests/a.test.ts', 'old');
      write('docs/a.md', 'old + local');
      write('docs/私有 笔记.md', 'must not be printed');
      write('scripts/minimal-smoke.mjs', 'new');
      const before = git('status', '--porcelain', '-uall');
      const plan = run(['--base', base, '--plan']);
      expect(plan.status).toBe(0);
      expect(plan.text).toContain('5 个文件');
      expect(plan.text).toContain('test:minimal');
      expect(plan.text).toContain('test:diagnostics');
      expect(plan.text).not.toMatch(/must not be printed|私有|RAN/);
      expect(git('status', '--porcelain', '-uall')).toBe(before);
      expect(run(['--plan']).text).not.toContain('test:diagnostics');
      const failed = run([], { FAIL_AT:'typecheck' });
      expect(failed.status, failed.text).toBe(17);
      expect(failed.text).toContain('RAN run typecheck');
      expect(failed.text).not.toContain('RAN run build');
      const conflict = run([], { PICKER_AUDIT:'wall' });
      expect(conflict.status).not.toBe(0);
      expect(conflict.text).toContain('PICKER_AUDIT');
      expect(conflict.text).not.toContain('RAN');
    } finally { clean(); }
  }, 15000);

  it('拒绝无效基线和拼写错误，测试文件移动、删除与新增未知代码都回到完整验证', () => {
    const { dir, git, write, run, commit, base, clean } = fixture();
    try {
      for (const args of [['--base', 'unknown'], ['--base', ''], ['--bas', 'HEAD'], ['--plan', 'extra']]) {
        const result = run(args);
        expect(result.status).not.toBe(0);
        expect(result.text).not.toContain('RAN');
      }
      write('docs/说明.md', 'local');
      const docs = run([]);
      expect(docs.status, docs.text).toBe(0);
      expect(docs.text.match(/RAN .+/g)).toEqual(['RAN run docs:check']);
      write('tests/b.test.ts', 'changed');
      expect(run([]).text).toContain('RAN run test -- --maxWorkers=2 tests/b.test.ts');
      renameSync(join(dir, 'tests/a.test.ts'), join(dir, 'tests/moved.test.ts'));
      expect(run(['--plan']).text).toContain('npm run verify');
      git('add', '-A');
      expect(run(['--plan']).text).toContain('npm run verify');
      commit();
      expect(run(['--plan', '--base', base]).text).toContain('npm run verify');
      write('new.ts', 'unknown');
      expect(run(['--plan']).text).toContain('npm run verify');
    } finally { clean(); }
  }, 15000);
});
