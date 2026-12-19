/**
 * Electron 主进程自检：确认 better-sqlite3 原生模块能在 Electron 的 ABI 下加载。
 *
 * 为什么需要：Electron 在 Windows 上是 GUI 子系统程序，主进程的 stdout/stderr
 * 不会自动接到父终端；应用启动即崩溃时往往什么日志都看不到。用这个最小入口
 * 单独跑一次，就能把「原生模块 ABI 不匹配 / 缺运行库」和「应用代码问题」区分开。
 *
 * 用法：node scripts/start.mjs --diagnose
 * 退出码：0 = 正常；1 = better-sqlite3 加载失败。
 */
console.log('[probe] booting');

const { app } = require('electron');

if (!app) {
  // 说明 electron.exe 被 ELECTRON_RUN_AS_NODE 之类的开关降级成了纯 Node
  console.log(
    `[probe] ${JSON.stringify({
      error: 'require("electron") 返回空，当前进程不是 Electron 主进程',
      node: process.versions.node,
      electronRunAsNode: process.env.ELECTRON_RUN_AS_NODE ?? null,
    })}`,
  );
  process.exit(2);
}

app.whenReady().then(() => {
  const info = {
    electron: process.versions.electron,
    chrome: process.versions.chrome,
    node: process.versions.node,
    modules: process.versions.modules,
    arch: process.arch,
    platform: process.platform,
  };

  let code = 0;
  try {
    const Database = require('better-sqlite3');
    const db = new Database(':memory:');
    db.prepare('SELECT 1 AS ok').get();
    db.close();
    info.betterSqlite3 = 'ok';
  } catch (error) {
    info.betterSqlite3 = 'error';
    info.message = error && error.message ? error.message : String(error);
    code = 1;
  }

  // 可选：写权限体检。SP_PROBE_WRITE_DIRS 用 ; 分隔，逐个尝试写入临时文件再删除。
  const dirs = (process.env.SP_PROBE_WRITE_DIRS ?? '')
    .split(';')
    .map((s) => s.trim())
    .filter(Boolean);
  if (dirs.length > 0) {
    const fs = require('node:fs');
    const path = require('node:path');
    info.writeProbe = dirs.map((dir) => {
      const file = path.join(dir, `.sp-write-probe-${process.pid}`);
      try {
        fs.writeFileSync(file, 'x');
        try {
          fs.unlinkSync(file);
        } catch {
          /* 写入成功即可，删除失败不影响结论 */
        }
        return { dir, writable: true };
      } catch (error) {
        return { dir, writable: false, error: error && error.code ? error.code : String(error) };
      }
    });
  }

  console.log(`[probe] ${JSON.stringify(info)}`);
  app.exit(code);
});
