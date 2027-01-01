/** Native x64 development build. Never publishes, signs or installs anything. */
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const root = path.resolve(fileURLToPath(new URL('../',import.meta.url)));
process.chdir(root);
if (process.platform !== 'linux' || process.arch !== 'x64' || !process.report.getReport().header.glibcVersionRuntime)
  throw Error('请在使用 glibc 的 Linux x64 环境内安装依赖和打包');
const flags = process.argv.slice(2);
if (flags.length && !(flags.length===1 && flags[0]==='--verify')) throw Error('只支持 --verify');
const {build,Arch,Platform} = require('electron-builder');
const manifest = require('../package.json');
const electronDist = path.dirname(require('electron'));
assert.equal(fs.readFileSync(path.join(electronDist,'version'),'utf8').trim(),manifest.devDependencies.electron);
const version = manifest.version;
assert.match(version,/^\d+\.\d+\.\d+$/);
const base = 'Steam-Picker-'+version+'-linux-x64-dev';
const temporary = fs.mkdtempSync(path.join(os.tmpdir(),'sp-linux-stage-'));
const release = path.join(root,'release-linux');
fs.mkdirSync(release,{recursive:true});
if (fs.realpathSync(release) !== release) throw Error('开发包输出路径不能使用链接');
const output = fs.mkdtempSync(path.join(release,'build-'));
const tarball = path.join(output,base+'.tar.gz');
try {
  for (const dir of ['dist','resources']) {
    for (const item of fs.readdirSync(dir,{recursive:true,withFileTypes:true})) {
      if ((!item.isFile() && !item.isDirectory()) || /\.(db|sqlite|log|map|pem|key|env|zip|bak)$/i.test(item.name))
        throw Error('构建目录含非交付文件，请检查 '+dir);
    }
  }
  await build({
    targets:Platform.LINUX.createTarget('dir',Arch.x64),
    publish:'never',
    config:{
      electronDist,
      directories:{output:temporary},
      linux:{executableName:'steam-picker',category:'Game'},
      extraMetadata:{desktopName:'steam-picker.desktop'},
    },
  });
  const unpacked = path.join(temporary,'linux-unpacked');
  const folder = path.join(temporary,base);
  fs.renameSync(unpacked,folder);
  const resources = path.join(folder,'resources');
  assert.ok(fs.readFileSync(path.join(resources,'mcp-stdio.cjs')).equals(fs.readFileSync('scripts/mcp-stdio.cjs')),
    'Unexpected desktop MCP adapter');
  const runtime = path.join(resources,'app.asar.unpacked','node_modules','better-sqlite3','prebuilds');
  fs.accessSync(path.join(runtime,'linux-x64.node'));
  // The local Electron distribution includes its sample app. Do not ship
  // the sample, any implied updater settings, or native addons for other OSes.
  for (const entry of ['default_app.asar','app-update.yml']) fs.rmSync(path.join(resources,entry),{force:true});
  for (const file of fs.readdirSync(runtime)) {
    if (file.endsWith('.node') && file!=='linux-x64.node') fs.unlinkSync(path.join(runtime,file));
  }
  for (const file of ['steam-picker','chrome-sandbox']) {
    const mode = fs.statSync(path.join(folder,file)).mode;
    assert.equal(mode & 0o6000,0,'Unexpected privileged binary');
    assert.ok(mode & 0o100);
  }
  fs.copyFileSync(path.join(root,'docs','LINUX_DESKTOP.md'),path.join(folder,'README-Linux.md'));
  const notices = ['LICENSE','THIRD-PARTY-NOTICES.txt'];
  for (const file of notices) fs.copyFileSync(path.join(root,file),path.join(folder,file),fs.constants.COPYFILE_EXCL);
  function checkNotices(dir) {
    for (const file of [...notices,'LICENSE.electron.txt','LICENSES.chromium.html']) {
      const info = fs.lstatSync(path.join(dir,file));
      assert.ok(info.isFile() && info.size>0,'Missing license or notice: '+file);
    }
    for (const file of notices)
      assert.ok(fs.readFileSync(path.join(dir,file)).equals(fs.readFileSync(path.join(root,file))),file);
  }
  checkNotices(folder);
  execFileSync('tar',['--sort=name','--owner=0','--group=0','--numeric-owner','-czf',tarball,'-C',temporary,base]);
  const hash = createHash('sha256');
  for await (const chunk of fs.createReadStream(tarball)) hash.update(chunk);
  const digest = hash.digest('hex');
  fs.writeFileSync(path.join(output,'SHA256SUMS.txt'),digest+'  '+path.basename(tarball)+'\n',{flag:'wx'});
  if (flags.includes('--verify')) {
    const dest = path.join(temporary,'解压测试 沙盒');
    fs.mkdirSync(dest);
    execFileSync('sha256sum',['--check','SHA256SUMS.txt'],{cwd:output,stdio:'inherit'});
    // Only unpack the archive produced in this process. Never run a supplied download.
    execFileSync('tar',['-xzf',tarball,'-C',dest]);
    checkNotices(path.join(dest,base));
    execFileSync(process.execPath,['scripts/linux-smoke.mjs',path.join(dest,base,'steam-picker')],{stdio:'inherit'});
  }
  console.log('Linux development archive',tarball);
  console.log('SHA-256',digest);
} finally {
  fs.rmSync(temporary,{recursive:true,force:true});
}
