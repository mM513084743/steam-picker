import { execFileSync, spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const tool = resolve('scripts/acceptance.mjs');

function checkout() {
  const dir = mkdtempSync(join(tmpdir(), 'picker-acceptance-'));
  const git = (...args: string[]) => execFileSync('git', [
    '-c', 'user.name=Fixture', '-c', 'user.email=fixture@localhost', '-c', 'commit.gpgsign=false',
    '-c', 'core.hooksPath=' + join(dir, '.git', 'no-hooks'), '-C', dir, ...args,
  ], { encoding:'utf8', windowsHide:true }).trim();
  const write = (name: string, text: string) => writeFileSync(join(dir, name), text);
  const commit = () => {
    git('add', '--all');
    git('commit', '-qm', 'fixture');
    return git('rev-parse', 'HEAD');
  };
  const run = (args: string[], input = '') => {
    const result = spawnSync(process.execPath, [tool, '--repo', dir, ...args], {
      encoding:'utf8', input, windowsHide:true,
    });
    if (result.error) throw result.error;
    return { status:result.status, out:result.stdout + result.stderr };
  };
  git('init', '-q', '--initial-branch=develop');
  for (const folder of ['src', 'tests', 'docs', 'scripts']) mkdirSync(join(dir, folder));
  write('package.json', '{"version":"1.2.3"}');
  write('src/entry.ts', 'export const value = 1;');
  write('tests/guard.ts', 'guard()');
  const first = commit();
  return { git, write, run, commit, first, clean:() => rmSync(dir, { recursive:true, force:true }) };
}

describe('跨端验收基线', () => {
  it('只读列出双方改动，接受单独的文档，拦截已暂存、未暂存及未跟踪的代码和测试', () => {
    const { git, write, run, commit, first, clean } = checkout();
    try {
      write('docs/本地 备注.md', 'private body must not be read');
      const report = run(['--json']);
      expect(report.status).toBe(0);
      expect(JSON.parse(report.out)).toMatchObject({ version:'1.2.3', head:first, dirty:['?? docs/本地 备注.md'] });
      expect(report.out).not.toContain('private body');
      commit();
      const local = run(['--compare'], report.out);
      expect(local.status).toBe(0);
      expect(local.out).toContain('提交不同');
      expect(local.out).toContain('本地 备注.md');
      expect(run(['--ref', first]).status).toBe(0);

      write('tests/guard.ts', 'updated()');
      git('add', 'tests/guard.ts');
      write('src/entry.ts', 'changed');
      write('scripts/picker-extra.mjs', 'extra');
      const before = git('status', '--porcelain');
      const changed = run(['--compare'], report.out);
      expect(changed.status).toBe(1);
      expect(changed.out).toContain('产品及构建输入 已提交内容一致 有未提交改动');
      expect(changed.out).toContain('测试及验收脚本 已提交内容一致 有未提交改动');
      expect(changed.out).toContain('scripts/picker-extra.mjs');
      expect(git('status', '--porcelain')).toBe(before);

      const dirtySource = run(['--json']);
      git('add', 'scripts/picker-extra.mjs');
      git('restore', '--staged', '--worktree', '--', 'src/entry.ts', 'tests/guard.ts', 'scripts/picker-extra.mjs');
      expect(run(['--compare'], dirtySource.out).status).toBe(1);
    } finally {
      clean();
    }
  }, 45000);

  it('同版号也比较文件树，独立历史可比较，不接受残缺的外部报告', () => {
    const { write, run, commit, first, clean } = checkout();
    try {
      const original = JSON.parse(run(['--json']).out);
      write('tests/guard.ts', 'guardTwo()');
      write('scripts/upgrade-smoke.mjs', 'checkLegacy()');
      write('scripts/upgrade-desktop.mjs', 'checkDesktop()');
      write('scripts/upgrade-journal.mjs', 'checkJournalUpgrade()');
      commit();
      const tests = run(['--ref', first]);
      expect(tests.status).toBe(1);
      expect(tests.out).toContain('测试及验收脚本 已提交内容不同');
      expect(tests.out).toContain('产品及构建输入 已提交内容一致');
      write('src/entry.ts', 'second product');
      commit();
      const other = run(['--compare'], JSON.stringify({ ...original, head:'f'.repeat(40) }));
      expect(other.status).toBe(1);
      expect(other.out).toContain('无法计算提交数');
      expect(other.out).toContain('产品及构建输入 已提交内容不同');
      expect(run(['--compare'], '{"format":1}').status).not.toBe(0);
    } finally {
      clean();
    }
  }, 45000);
});
