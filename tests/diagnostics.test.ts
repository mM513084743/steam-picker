import fs from 'node:fs';
import os from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DiagnosticJournal } from '../src/main/diagnostics';
import { diagnosticIndex } from '../src/main/diagnosticProfiles';
import { randomUUID } from 'node:crypto';
import { exceptionCode, failedResult, stageFor, stages } from '../src/main/diagnosticCodes';
import { diagnosticLimit } from '../src/shared/diagnostics';
import { IPC } from '../src/shared/channels';

const secret = 'fixture-only-value';
const wrong = '76561197960265729';
let dir: string, file: string, log: DiagnosticJournal;
let id: number, revision: number;
const keys = [null, randomUUID(), randomUUID()];
const open = (build = '0.6.1') => new DiagnosticJournal(dir, build, {
  scope: () => ({ id, revision }),
  key: n => keys[n],
  liveKeys: () => new Set([keys[1]!, keys[2]!]),
});
const read = (name = file) => fs.readFileSync(name, 'utf8');

beforeEach(() => {
  dir = fs.mkdtempSync(join(os.tmpdir(), 'sp-diagnostics-'));
  file = join(dir, 'diagnostics-' + keys[1] + '.json');
  id = 1;
  revision = 0;
  log = open();
});
afterEach(() => {
  vi.restoreAllMocks();
  fs.rmSync(dir, { recursive:true, force:true });
});

describe('本机诊断记录', () => {
  it('白名单之外的事件、异常全文、路径、账号和自定义版本绝不成为报告字段', () => {
    const error = Object.assign(Error(secret + ' Cookie=' + wrong), {
      code: 'ENOSPC', stack: 'C:\\Users\\' + secret, detail: 'key=' + 'a'.repeat(32),
    });
    expect(exceptionCode(error)).toBe('ENOSPC');
    expect(exceptionCode({ code: 'toString' })).toBe('EXCEPTION');
    expect(exceptionCode({ get code() { throw error; } })).toBe('EXCEPTION');
    expect(stageFor('not-a-channel:' + wrong)).toBeUndefined();
    expect(stageFor(IPC.testNetwork)).toBe('NETWORK');
    expect(stageFor(IPC.previewDiagnostics)).toBeUndefined();
    expect(Object.values(stages).join('')).not.toContain(secret);
    log = open('0.6.1-' + secret);
    log.record('NETWORK', exceptionCode(error));
    log.record(secret as never, 'NOTICE');
    log.record('constructor' as never);
    log.record('UI', wrong as never);
    expect(log.preview().count).toBe(1);
    expect(log.preview().text).toContain('NETWORK/ENOSPC');
    for (const text of [read(), log.preview().text]) {
      for (const value of [secret, wrong, 'Cookie=', 'a'.repeat(32), 'Users', dir]) expect(text).not.toContain(value);
    }
    expect(Object.keys(JSON.parse(read())[0]).sort()).toEqual(['code','minute','stage','version']);
  });

  it('按账号隔离，重新启动只恢复本地预设字段，删除档案时清理对应文件', () => {
    log.record('SYNC');
    const prev = log.preview();
    id = 0;
    revision++;
    expect(log.preview()).toMatchObject({ count:0, scope:'device' });
    log.record('START');
    id = 2;
    revision++;
    log.record('DRAW');
    expect(log.preview().text).not.toContain('SYNC');
    id = 1;
    revision++;
    expect(log.clear(prev.token).status).toBe('expired');
    const rows = JSON.parse(read());
    fs.writeFileSync(file, JSON.stringify([{ ...rows[0], message:secret, account:wrong }]));
    log = open('0.6.2');
    const again = log.preview();
    expect(again).toMatchObject({ count:1, scope:'profile', storage:'local' });
    expect(again.text).toContain('v0.6.1');
    expect(again.text).toContain('v0.6.2');
    expect(again.text).toContain('SYNC/FAILED');
    expect(again.text).not.toMatch(/START|DRAW|fixture-only|765611/);
    log.record('BACKUP');
    expect(read()).not.toContain(secret);
    expect(log.forget(1)).toBe(true);
    expect(fs.existsSync(file)).toBe(false);
    expect(log.preview().count).toBe(0);
    id = 2;
    expect(open().preview().text).toContain('DRAW');
    id = 0;
    expect(open().preview().text).toContain('START');
  });

  it('操作失败后立即弹出的错误提示不重复计数，保留其他单独的界面提示', () => {
    const clock = vi.spyOn(Date, 'now').mockReturnValue(1_800_000_000_000);
    log.record('NETWORK');
    log.record('UI', 'NOTICE');
    expect(log.preview().count).toBe(1);
    id = 2;
    log.record('UI', 'NOTICE');
    expect(log.preview().text).toContain('UI/NOTICE');
    id = 1;
    clock.mockReturnValue(1_800_000_002_000);
    log.record('UI', 'NOTICE');
    expect(log.preview().count).toBe(2);
    expect(failedResult({ ok:false, code:'cancelled' })).toBe(false);
  });

  it('同一分钟相邻同类错误合并，重启后仍只保留最近 30 条', () => {
    const now = vi.spyOn(Date, 'now').mockReturnValue(1_800_000_000_000);
    log.record('LAUNCH');
    log.record('LAUNCH');
    expect(log.preview().count).toBe(1);
    for (let n = 1; n <= diagnosticLimit; n++) {
      now.mockReturnValue(1_800_000_000_000 + n * 60_000);
      log.record('NETWORK', 'ETIMEDOUT');
    }
    expect(open().preview().count).toBe(30);
    expect(log.preview().text).not.toContain('LAUNCH');
    expect(JSON.parse(read())).toHaveLength(diagnosticLimit);
    expect(fs.readdirSync(dir)).toEqual(['diagnostics-' + keys[1] + '.json']);
  });

  it.each([secret, '[]'.repeat(10_000), '{"bad":"data"}',
    '[{"stage":"__proto__","code":"FAILED","minute":1,"version":"0.6.1"}]',
    '[{"stage":"MAIN","code":"FAILED","minute":1,"version":"0.6.1\\nprivate"}]',
  ])('损坏或越界的记录不会直接展示或覆盖', malformed => {
    fs.writeFileSync(file, malformed);
    log.record('LOCAL');
    const preview = log.preview();
    expect(preview).toMatchObject({ count:1, storage:'unreadable' });
    expect(preview.text).not.toContain('private');
    expect(preview.text).not.toContain(secret);
    expect(read()).toBe(malformed);
    expect(log.clear(preview.token).status).toBe('cleared');
    expect(open().preview()).toMatchObject({ count:0, storage:'local' });
  });

  it('不跟随有多个硬链接的文件，不将记录作废当成清除成功', () => {
    fs.writeFileSync(file, secret);
    fs.linkSync(file, join(dir, 'other'));
    log.record('NETWORK');
    const preview = log.preview();
    expect(preview.storage).toBe('unreadable');
    expect(log.clear(preview.token).status).toBe('failed');
    expect(read()).toBe(secret);
    expect(read(join(dir, 'other'))).toBe(secret);
  });

  it('清理中断的临时文件，仅移除格式匹配的孤立记录，不触碰其他文件或有效档案', () => {
    log.record('DRAW');
    const temp = file + '.' + randomUUID() + '.tmp';
    const orphan = join(dir, 'diagnostics-' + randomUUID() + '.json');
    const unrelated = [
      file + '.private.tmp', join(dir, 'diagnostics-other.json'),
      join(dir, 'diagnostics-1.json'), join(dir, 'report.txt'),
    ];
    for (const name of [temp, orphan, ...unrelated]) fs.writeFileSync(name, '[]');
    expect(log.cleanup()).toBe(true);
    expect(fs.existsSync(temp) || fs.existsSync(orphan)).toBe(false);
    expect(read()).toContain('DRAW');
    for (const name of unrelated) expect(read(name)).toBe('[]');
    fs.writeFileSync(temp, '[]');
    expect(log.forget(1, keys[1])).toBe(true);
    expect(fs.existsSync(temp) || fs.existsSync(file)).toBe(false);
  });

  it('数据库尚未打开时保留磁盘上的档案记录和暂存文件', () => {
    const temp = file + '.' + randomUUID() + '.tmp';
    for (const name of [file, temp]) fs.writeFileSync(name, secret);
    const starting = new DiagnosticJournal(dir, '0.6.1', diagnosticIndex(() => null));
    expect(starting.cleanup()).toBe(true);
    expect(starting.preview()).toMatchObject({ scope:'device', count:0, cleanupPending:false });
    for (const name of [file, temp]) expect(read(name)).toBe(secret);
  });

  it('无法确认档案时不清理磁盘，不复用登录前记录，出错信息只在内存中可见', () => {
    fs.writeFileSync(file, secret);
    const disconnected = new DiagnosticJournal(dir, '0.6.1', {
      scope: () => ({ id:-1, revision:-1 }),
      key: () => null,
      liveKeys: () => { throw Error('unavailable'); },
    });
    disconnected.record('LIBRARY');
    expect(disconnected.preview()).toMatchObject({ storage:'memory', cleanupPending:true, count:1 });
    expect(read()).toBe(secret);
    expect(fs.readdirSync(dir)).toHaveLength(1);
  });

  it('磁盘不可写时仍能预览，不让诊断失败覆盖操作结果', () => {
    fs.rmdirSync(dir);
    log.record('UI', 'REJECTION');
    expect(log.preview()).toMatchObject({ storage:'memory', count:1 });
    expect(log.preview().text).toContain('UI/REJECTION');
    expect(failedResult({ ok:false, cancelled:true })).toBe(false);
    expect(failedResult({ ok:false, canceled:true })).toBe(false);
    expect(failedResult({ ok:false, stale:true })).toBe(false);
    expect(failedResult({ ok:false, error:secret })).toBe(true);
    expect(failedResult({ state:'clear_failed' })).toBe(true);
    expect(failedResult({ ok:true })).toBe(false);
  });
});

describe('用户预览后主动另存', () => {
  it('没有有效的本次预览时不会弹出文件框，取消选择不写文件', async () => {
    const choose = vi.fn(async () => null);
    expect((await log.save('bogus', choose)).status).toBe('expired');
    const first = log.preview(), second = log.preview();
    expect((await log.save(first.token, choose)).status).toBe('expired');
    expect(choose).not.toHaveBeenCalled();
    expect((await log.save(second.token, choose)).status).toBe('canceled');
    expect(fs.readdirSync(dir)).toEqual([]);
  });

  it('另存期间只导出已确认的原文，新错误留待刷新，重入和清空均受保护', async () => {
    log.record('NETWORK');
    const approved = log.preview();
    const dest = join(dir, '我的报告.txt');
    let resolve!: (file: string) => void;
    const saved = log.save(approved.token, () => new Promise<string>(finish => { resolve = finish; }));
    log.record('LAUNCH');
    expect(log.clear(approved.token).status).toBe('busy');
    expect((await log.save(approved.token, async () => dest)).status).toBe('busy');
    resolve(dest);
    expect((await saved).status).toBe('saved');
    expect(read(dest)).toBe(approved.text);
    expect(read(dest)).not.toContain('LAUNCH');
    expect(log.clear(approved.token).status).toBe('expired');
    const fresh = log.preview();
    expect(fresh.text).toContain('LAUNCH');
    expect(log.clear(fresh.token).status).toBe('cleared');
    expect((await log.save(fresh.token, async () => dest)).status).toBe('expired');
    expect(read(dest)).toBe(approved.text);
    expect(open().preview().count).toBe(0);
  });

  it('保存窗口打开时切换档案，即使切回原档案也不能写文件', async () => {
    const dest = join(dir, 'no.txt');
    const start = log.preview();
    expect((await log.save(start.token, async () => { revision += 2; return dest; })).status).toBe('expired');
    expect(fs.existsSync(dest)).toBe(false);
    expect(log.clear(start.token).status).toBe('expired');
  });

  it('不接受任意内容或路径，拒绝非文本、相对路径和已有文件，错误不回传目录名', async () => {
    const dest = join(dir, secret + '.txt');
    fs.writeFileSync(dest, 'preserve');
    const { token } = log.preview();
    expect(await log.save({ token, text:secret }, async () => dest)).toEqual({ status:'expired' });
    expect(await log.save(token, async () => dest)).toEqual({ status:'exists' });
    expect(read(dest)).toBe('preserve');
    expect(await log.save(token, async () => 'relative.txt')).toEqual({ status:'invalid' });
    expect(await log.save(token, async () => join(dir, 'export.db'))).toEqual({ status:'invalid' });
    expect(await log.save(token, async () => join(dir, 'missing', secret + '.txt'))).toEqual({ status:'failed' });
    expect(await log.save(token, async () => { throw Error(secret); })).toEqual({ status:'failed' });
    if (process.platform === 'win32') {
      for (const bad of ['CON.txt', 'nul.txt', 'AUX.txt', 'COM1.txt', 'LPT9.txt', 'x:other.txt']) {
        expect((await log.save(token, async () => join(dir, bad))).status).toBe('invalid');
      }
      expect((await log.save(token, async () => '\\\\invalid\\share\\report.txt')).status).toBe('invalid');
    }
    expect(fs.readdirSync(dir)).toEqual([secret + '.txt']);
  });
});
