import {execFileSync} from 'node:child_process';
import fs from 'node:fs';
import {createRequire} from 'node:module';
const git = (...args) => execFileSync('git', ['-c', 'core.quotepath=false', ...args], {encoding:'utf8'}).trim();
const expected = fs.readFileSync('.node-version', 'utf8').trim();
console.log(process.platform, process.arch, 'Node', process.versions.node, 'recommended', expected);
console.log('Local worktrees, using cached Git refs. Run git fetch origin to refresh.');
for (const block of git('worktree','list','--porcelain').split(/\r?\n\r?\n/)) {
  const folder = block.split(/\r?\n/)[0].slice(9);
  if (!fs.existsSync(folder)) {console.warn('Missing checkout:', folder); continue;}
  const run = (...args) => git('-C',folder,...args);
  const [state,...edits] = run('status','-sb').split(/\r?\n/);
  console.log(folder, state, run('rev-parse','--short','HEAD'), 'changed entries', edits.length);
  if (run('branch','--list','develop')) {
    console.log('behind develop:', run('rev-list','--count','HEAD..develop'));
  }
}
const require = createRequire(import.meta.url);
const app = require('../package.json');
for (const [name, version] of Object.entries({...app.dependencies,...app.devDependencies})) {
  const file = 'node_modules/' + name + '/package.json';
  const resolved = require('../package-lock.json').packages['node_modules/' + name].version;
  if (!fs.existsSync(file) || JSON.parse(fs.readFileSync(file,'utf8')).version !== resolved) {
    console.error('Run npm ci:',name,version);
    process.exitCode = 1;
  }
}
if (!process.exitCode) {
  // Resolve and load the native binary before slow tests. Node mode opens no window or profile.
  execFileSync(require('electron'), ['-e', 'if (!process.versions.electron) process.exit(1)'], {
    env:{ ...process.env, ELECTRON_RUN_AS_NODE:'1' }, windowsHide:true,
    stdio:['ignore','ignore','inherit'], timeout:15000,
  });
  new (require('better-sqlite3'))(':memory:').close();
}
await import('./check-project.mjs');
