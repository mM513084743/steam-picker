/** Read-only preflight: compare native checkouts, even when Git objects are not shared. */
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { parseArgs } from 'node:util';

const { values: args } = parseArgs({ options: {
  json: { type:'boolean' }, compare: { type:'boolean' }, ref: { type:'string' }, repo: { type:'string' },
} });
if ([args.json, args.compare, args.ref !== undefined].filter(Boolean).length > 1) {
  throw Error('请单独使用 --json、--compare 或 --ref <提交>');
}

function git(...argv) {
  return execFileSync('git', ['--no-optional-locks', '-C', args.repo ?? '.', ...argv], {
    encoding:'utf8', maxBuffer:32 * 1024 * 1024, stdio:['ignore', 'pipe', 'pipe'],
  }).trimEnd();
}

// Count build inputs and unfamiliar paths as product. A README inside a shipped
// directory is a product file too. Never use checkout line endings as identity.
function kind(path) {
  if (/^(?:docs\/.*|[^/]+)\.md$/.test(path)) return 'docs';
  if (/^(?:tests\/|\.github\/|scripts\/(?:check-|picker-|minimal-smoke|upgrade-(?:smoke|desktop|journal)\.mjs$|smoke\.|doctor\.|handoff\.|acceptance\.))/.test(path)) return 'checks';
  return 'product';
}

function snapshot(ref) {
  const head = git('rev-parse', '--verify', '--end-of-options', (ref ?? 'HEAD') + '^{commit}');
  const hashes = { product:createHash('sha256'), checks:createHash('sha256') };
  const entries = git('ls-tree', '-rz', '--full-tree', head).split('\0');
  for (const entry of entries) {
    if (!entry) continue;
    const category = kind(entry.slice(entry.indexOf('\t') + 1));
    if (category !== 'docs') hashes[category].update(entry).update('\0');
  }
  const dirty = ref === undefined
    ? git('status', '--porcelain=v1', '-z', '--no-renames', '--untracked-files=all').split('\0').filter(Boolean)
    : [];
  return {
    format:1, head, version:JSON.parse(git('show', head + ':package.json')).version,
    branch:ref ?? (git('branch', '--show-current') || 'detached HEAD'),
    product:hashes.product.digest('hex'), checks:hashes.checks.digest('hex'), dirty,
  };
}

function fromStdin() {
  const data = JSON.parse(readFileSync(0, 'utf8').replace(/^\uFEFF/, ''));
  if (data?.format !== 1 || typeof data.branch !== 'string' || typeof data.version !== 'string' || typeof data.head !== 'string' ||
      !/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(data.head) ||
      ![data.product, data.checks].every(v => typeof v === 'string' && /^[a-f0-9]{64}$/.test(v)) ||
      !Array.isArray(data.dirty) || !data.dirty.every(s => typeof s === 'string' && s.length > 3 && s[2] === ' ')) {
    throw Error('无法核对输入，请使用 npm run --silent acceptance -- --json 生成开发基线');
  }
  return data;
}

function describe(label, report) {
  console.log(label, JSON.stringify(report.branch), 'v' + report.version, report.head);
  console.log('未提交文件', report.dirty.length);
  for (const row of report.dirty) console.log(' ', row.slice(0, 2), JSON.stringify(row.slice(3)));
}

function compare(base, local) {
  describe('开发基线', base);
  describe('验收检出', local);
  if (base.head === local.head) console.log('提交相同');
  else {
    try {
      const counts = git('rev-list', '--left-right', '--count', base.head + '...' + local.head).split(/\s+/);
      console.log('提交不同。开发端独有', counts[0], '验收端独有', counts[1]);
    } catch {
      console.log('提交不同。当前检出缺少共同历史，无法计算提交数，以下按文件树核对。');
    }
  }
  for (const [category, label] of [['product','产品及构建输入'], ['checks','测试及验收脚本']]) {
    const dirty = [...base.dirty, ...local.dirty].some(row => kind(row.slice(3)) === category);
    const same = base[category] === local[category];
    console.log(label, same ? '已提交内容一致' : '已提交内容不同', dirty ? '有未提交改动' : '');
    if (!same || dirty) process.exitCode = 1;
  }
  if (process.exitCode) console.error('请先核对差异，不能把两端当作同一验收基线。');
  else console.log('可按同一代码基线验收。文档另用 npm run docs:check 核对。');
}

const local = snapshot();
if (args.json) {
  // Keep Windows PowerShell 5 pipelines lossless even with non-ASCII filenames.
  console.log(JSON.stringify(local).replace(/[^\x20-\x7e]/g, c => '\\u' + c.charCodeAt(0).toString(16).padStart(4, '0')));
} else if (args.compare || args.ref !== undefined) {
  compare(args.compare ? fromStdin() : snapshot(args.ref), local);
} else {
  describe('当前检出', local);
  console.log('用 --ref <提交> 核对本地版本。跨端时将 --json 的输出通过管道传给 --compare。');
}
