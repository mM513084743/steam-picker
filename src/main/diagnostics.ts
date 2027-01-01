import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { diagnosticLimit, type DiagnosticPreview, type DiagnosticResult } from '../shared/diagnostics';
import { stages, reasons, type Stage, type Reason } from './diagnosticCodes';
import { validKey, type DiagnosticIndex } from './diagnosticProfiles';

type Entry = { minute: number; stage: Stage; code: Reason; version: string };
type Scope = ReturnType<DiagnosticIndex['scope']>;
type Bucket = { rows: Entry[]; storage: DiagnosticPreview['storage']; lastSpecific?: number };
const validVersion = (s: unknown): s is string => typeof s === 'string' && /^\d{1,4}\.\d{1,4}\.\d{1,4}$/.test(s);
const validCodes = (stage: Stage, code: Reason) =>
  typeof stage === 'string' && Object.hasOwn(stages, stage) && reasons.includes(code);

function parse(input: string): Entry[] {
  const data = JSON.parse(input);
  if (!Array.isArray(data) || data.length > diagnosticLimit) throw Error('Invalid journal');
  return data.map(({ minute, stage, code, version }) => {
    if (!Number.isSafeInteger(minute) || minute < 0 || minute > 4_300_000_000 ||
        !validCodes(stage, code) || !validVersion(version)) throw Error('Invalid event');
    // Ignore all other keys, even when the local file was edited outside the app.
    return { minute, stage, code, version };
  });
}

function localTime(minute: number) {
  const d = new Date(minute * 60_000);
  const two = (n: number) => String(n).padStart(2, '0');
  return d.getFullYear() + '-' + two(d.getMonth() + 1) + '-' + two(d.getDate()) + ' ' +
    two(d.getHours()) + ':' + two(d.getMinutes());
}

function formatReport(rows: Entry[], version: string) {
  const platform = process.platform === 'win32' ? 'Windows' : process.platform === 'linux' ? 'Linux' : '其他';
  return [
    'Steam 游戏抽选器 · 诊断报告',
    '当前版本 v' + version + ' · ' + platform + ' ' + process.arch,
    '本机时间（最近在前） · 发生版本 · 出错环节 · 错误码',
    ...rows.slice().reverse().map(r =>
      [localTime(r.minute), 'v' + r.version, stages[r.stage], r.stage + '/' + r.code].join('  ')),
    ...(rows.length ? [] : ['暂无错误记录']),
  ].join('\n') + '\n';
}

function writeReport(file: string, text: string): DiagnosticResult {
  // Never overwrite an existing file, including a saved database, hard link or symlink.
  if (!path.isAbsolute(file) || path.extname(file).toLowerCase() !== '.txt' ||
      (process.platform === 'win32' && (!/^[a-z]:\\/i.test(file) || file.slice(2).includes(':') ||
        /^(?:con|nul|prn|aux|com\d|lpt\d)(?:\.|$)/i.test(path.basename(file))))) return { status:'invalid' };
  try {
    fs.writeFileSync(file, text, { encoding:'utf8', flag:'wx', mode:0o600 });
    return { status:'saved' };
  } catch (error) {
    return { status:(error as NodeJS.ErrnoException).code === 'EEXIST' ? 'exists' : 'failed' };
  }
}

// Numeric IDs select in-memory buckets only. On disk each profile has a random file key.
// Zero is reserved for pre-login events. Profile lookup failures stay in memory.
export class DiagnosticJournal {
  private readonly buckets = new Map<number, Bucket>();
  private previewed?: Scope & { token: string; text: string; bucket: Bucket; rows: Entry[] };
  private saving = false;
  private readonly version: string;

  constructor(private readonly root: string, version: string, private readonly index: DiagnosticIndex) {
    this.version = validVersion(version) ? version : '0.0.0';
  }

  private file(id: number, create = false) {
    const key = id === 0 ? '0' : this.index.key(id, create);
    if (!key || (key !== '0' && !validKey(key))) return null;
    return path.join(this.root, 'diagnostics-' + key + '.json');
  }

  // Retry interrupted deletions and writes on startup and on explicit preview. Never recurse
  // or follow links, and never guess what to remove if reading the database failed.
  cleanup(only?: string): boolean {
    try {
      const live = only === undefined ? this.index.liveKeys() : null;
      if (only === undefined && !live) return true;
      let complete = true;
      for (const name of fs.readdirSync(this.root)) {
        const match = /^diagnostics-([a-f0-9-]+)\.json(?:\.([a-f0-9-]+)\.tmp)?$/.exec(name);
        if (!match) continue;
        const [, key, temp] = match;
        if ((key !== '0' && !validKey(key)) || (temp && !validKey(temp))) continue;
        if (only === undefined ? !temp && (key === '0' || live?.has(key)) : only !== key) continue;
        try {
          const file = path.join(this.root, name);
          const info = fs.lstatSync(file, { throwIfNoEntry:false });
          if (!info) continue;
          if (!info.isFile() || info.nlink !== 1) { complete = false; continue; }
          fs.unlinkSync(file);
        } catch { complete = false; }
      }
      return complete;
    } catch { return false; }
  }

  private bucket(id: number) {
    const known = this.buckets.get(id);
    if (known) return known;
    const bucket: Bucket = { rows:[], storage:'local' };
    try {
      const file = this.file(id);
      const info = file && fs.lstatSync(file, { throwIfNoEntry:false });
      if (file && info) {
        if (!info.isFile() || info.nlink !== 1 || info.size > 16_384) throw Error('Invalid journal');
        bucket.rows = parse(fs.readFileSync(file, 'utf8'));
      }
    } catch { bucket.storage = 'unreadable'; }
    this.buckets.set(id, bucket);
    return bucket;
  }

  record(stage: Stage, code: Reason = 'FAILED') {
    // Never let a recording failure change a user's operation or cause another exception.
    try {
      if (!validCodes(stage, code)) return;
      const { id } = this.index.scope();
      const bucket = this.bucket(id);
      const now = Date.now();
      // A failure returned by IPC often produces an immediate error toast. Keep the specific code.
      if (stage === 'UI' && code === 'NOTICE') {
        if (bucket.lastSpecific !== undefined && now >= bucket.lastSpecific && now - bucket.lastSpecific < 1000) return;
      } else bucket.lastSpecific = now;
      const minute = Math.floor(now / 60_000);
      const previous = bucket.rows.at(-1);
      if (previous?.minute === minute && previous.stage === stage && previous.code === code &&
          previous.version === this.version) return;
      bucket.rows = [...bucket.rows, { minute, stage, code, version:this.version }].slice(-diagnosticLimit);
      if (bucket.storage === 'unreadable') return;
      bucket.storage = 'memory';
      const file = this.file(id, true);
      if (!file) return;
      const temp = file + '.' + randomUUID() + '.tmp';
      let created = false;
      try {
        const info = fs.lstatSync(file, { throwIfNoEntry:false });
        if (info && (!info.isFile() || info.nlink !== 1)) throw Error('Unsafe journal');
        const fd = fs.openSync(temp, 'wx', 0o600);
        created = true;
        try { fs.writeFileSync(fd, JSON.stringify(bucket.rows)); } finally { fs.closeSync(fd); }
        fs.renameSync(temp, file);
        bucket.storage = 'local';
      } catch {
        bucket.storage = 'memory';
        if (created) fs.unlinkSync(temp);
      }
    } catch { /* Diagnostics are best-effort even if the application cannot open its data folder. */ }
  }

  preview(latestOnly = false): DiagnosticPreview {
    if (this.saving) throw Error('Save in progress');
    const scope = this.index.scope();
    const cleanupPending = !latestOnly && !this.cleanup();
    const bucket = this.bucket(scope.id);
    const rows = latestOnly ? bucket.rows.slice(-1) : bucket.rows;
    const text = formatReport(rows, this.version);
    const token = randomUUID();
    this.previewed = { ...scope, token, text, bucket, rows };
    return { token, text, count:rows.length, scope:scope.id > 0 ? 'profile' : 'device',
      storage:bucket.storage, cleanupPending };
  }

  private current(token: unknown) {
    const active = this.previewed;
    if (!active || active.token !== token) return;
    const scope = this.index.scope();
    return active.id === scope.id && active.revision === scope.revision ? active : undefined;
  }

  async save(token: unknown, choose: () => Promise<string | null>): Promise<DiagnosticResult> {
    if (this.saving) return { status:'busy' };
    this.saving = true;
    try {
      const approved = this.current(token);
      if (!approved) return { status:'expired' };
      const file = await choose();
      if (!file) return { status:'canceled' };
      if (this.current(token) !== approved) return { status:'expired' };
      return writeReport(file, approved.text);
    } catch { return { status:'failed' }; }
    finally { this.saving = false; }
  }

  clear(token: unknown): DiagnosticResult {
    if (this.saving) return { status:'busy' };
    const active = this.current(token);
    if (!active || active.rows !== active.bucket.rows) return { status:'expired' };
    return this.forget(active.id) ? { status:'cleared' } : { status:'failed' };
  }

  forget(id: number, deletedKey?: string | null) {
    try {
      const key = deletedKey === undefined ? (id === 0 ? '0' : this.index.key(id, false)) : deletedKey;
      const complete = !key || this.cleanup(key);
      if (complete || deletedKey !== undefined) {
        if (this.previewed?.id === id) this.previewed = undefined;
        this.buckets.delete(id);
      }
      return complete;
    } catch { return false; }
  }
}
