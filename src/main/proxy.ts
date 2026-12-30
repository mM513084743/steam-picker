import type Database from 'better-sqlite3';

// Chromium 固定代理只接受单一代理端点。凭据、查询参数和代理规则都不得进入设置或备份。
export function normalizeProxy(raw: string): string {
  const value = raw.trim();
  if (!value) return '';
  const invalid = '请使用不含账号、密码和路径的代理地址，例如 http://127.0.0.1:7890。';
  if (value.length > 260 || !/^(https?|socks5h?|socks4):\/\/(?:[a-z\d.-]+|\[[a-f\d:]+\])(?::\d{1,5})?$/i.test(value)) {
    throw Error(invalid);
  }
  try {
    const url = new URL(value);
    if (!url.hostname || url.port === '0' || url.username || url.password) throw Error(invalid);
    return value.replace(/^socks5h:/i, 'socks5:');
  } catch { throw Error(invalid); }
}

// 在旧设置进入渲染层或新备份前清理。仅删除逻辑行会在 SQLite 的空闲区域留下原文。
export function removeUnsafeProxy(db: Database.Database): void {
  if (!db.prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name='meta'").get()) return;
  const row = db.prepare("SELECT value FROM meta WHERE key='proxyUrl'").get() as {value:string} | undefined;
  if (!row) return;
  try { normalizeProxy(row.value); }
  catch {
    const previous = db.pragma('secure_delete', {simple:true}) as number;
    db.pragma('secure_delete = ON');
    try { db.prepare("DELETE FROM meta WHERE key='proxyUrl'").run(); }
    finally { db.pragma('secure_delete = ' + (previous === 2 ? 'FAST' : previous ? 'ON' : 'OFF')); }
  }
}
