import { artworkPath } from './artworkPaths';
import { SteamArtwork, validPoster, checkArtworkFile } from './steamArtwork';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import type { FetchLike } from '../core/familyGateway';
import type { ImageStatus, ImageAction } from '../shared/images';

const kinds = ['capsule_616x353', 'library_hero', 'header', 'library_600x900'];
const cdns = [
  'shared.fastly.steamstatic.com/store_item_assets',
  'cdn.cloudflare.steamstatic.com',
  'shared.akamai.steamstatic.com/store_item_assets',
];
const keyOf = (id: number, kind: string) => (kind === 'header' ? String(id) : kind + '-' + id);
const idOf = (key: string) => Number(key.split('-').pop());
const valid = (id: number) => Number.isInteger(id) && id > 0 && id <= 3000000000;
const max = 3 * 1024 * 1024;
type State = {
  autoDedupe?: boolean;
  known: number[];
  plan: string[];
  auto: boolean;
  restart: boolean;
  asked: boolean;
  paused: boolean;
  fail: [string, number][];
  failedAssets?: Record<string, string>;
};
type Job = {
  key: string;
  priority: number;
  done: (b: Buffer | null) => void;
  promise: Promise<Buffer | null>;
};
export class CoverCache {
  private steam: SteamArtwork;
  private state: State = {
    known: [],
    plan: [],
    auto: false,
    restart: true,
    asked: false,
    paused: false,
    fail: [],
  };
  private fail = new Map<string, number>();
  private sizes = new Map<string, number>();
  private memory = new Map<string, Buffer>();
  private tasks = new Map<string, Job>();
  private queue: Job[] = [];
  private pending = new Set<string>();
  // Local reads bypass the network queue. Jobs already in the queue can be promoted.
  private preferred = cdns[0];
  private busy = 0;
  private background = 0;
  private phase: ImageStatus['phase'] = 'idle';
  private loaded = false;
  private started = 0;
  private bytes = 0;
  private processed = 0;
  private errors = 0;
  private matches = new Map<string, string>();
  private report?: ImageStatus['duplicates'];
  private serial = Promise.resolve();
  private closed = false;
  close() {
    this.closed = true;
    clearTimeout(this.retryTimer);
    this.phase = 'idle';
    if (this.loaded) {
      try {
        this.save();
      } catch {
        /* An earlier checkpoint is still usable if the disk is full. */
      }
    }
  }
  private dirty?: ReturnType<typeof setTimeout>;
  private retryTimer?: ReturnType<typeof setTimeout>;
  constructor(
    private cacheDir: string,
    private fetchImpl: FetchLike,
    private store?: {
      getMeta(k: string): string | null;
      setMeta(k: string, v: string): void;
      imageIds(): number[];
      artworkFor?(id: number): import('../shared/types').StoreMetadata['artwork'];
    },
    private space = async () => {
      const s = await fsp.statfs(cacheDir);
      return s.bavail * s.bsize;
    },
    private locateSteam: () => string | null = () => null,
  ) {
    this.steam = new SteamArtwork(locateSteam);
    fs.mkdirSync(cacheDir, { recursive: true });
    const data = store?.getMeta('images-v1');
    if (data) {
      try {
        const state: State = JSON.parse(data);
        if (Array.isArray(state.known) && Array.isArray(state.plan) && Array.isArray(state.fail)) {
          this.fail = new Map(state.fail);
          this.state = state;
        }
      } catch {
        /* Rebuild from cached files if the checkpoint is unreadable. */
      }
    }
  }
  private save() {
    clearTimeout(this.dirty);
    this.dirty = undefined;
    if (!this.loaded) return;
    this.state.fail = [...this.fail];
    this.store?.setMeta('images-v1', JSON.stringify(this.state));
  }
  private mark() {
    if (!this.closed && this.store && !this.dirty)
      this.dirty = setTimeout(() => {
        try {
          this.save();
        } catch {
          this.stop('disk');
        }
      }, 1500);
  }
  private file(k: string) {
    return path.join(this.cacheDir, k + '.jpg');
  }
  private async scan() {
    const names = (await fsp.readdir(this.cacheDir)).filter((n) =>
      /^(library_hero-|library_600x900-|capsule_616x353-)?\d+\.jpg(?:\.part)?$/.test(n),
    );
    const ownDirectory = (await fsp.lstat(this.cacheDir)).isDirectory();
    for (let i = 0; i < names.length; i += 32)
      await Promise.all(
        names.slice(i, i + 32).map(async (n) => {
          // Only our own interrupted writes in the private cache. No links,
          // directories, arbitrary .part files or Steam artwork are removed.
          if (n.endsWith('.part')) {
            const key = n.slice(0, -'.jpg.part'.length);
            const id = idOf(key);
            if (ownDirectory && valid(id) && kinds.some(kind => keyOf(id, kind) === key)) {
              const file = path.join(this.cacheDir, n);
              try {
                const stat = await fsp.lstat(file);
                if (stat.isFile() && stat.nlink === 1 && stat.size <= max) await fsp.unlink(file);
              } catch { /* Leave locked files alone and retry on the next startup. */ }
            }
            return;
          }
          const k = n.slice(0, -4);
          try {
            const s = await fsp.lstat(this.file(k));
            if (!s.isFile() || !s.size || s.size > max) return;
            if (
              k.startsWith('library_600x900-') &&
              !(await checkArtworkFile(this.file(k), s.size, false, true))
            )
              return;
            this.sizes.set(k, s.size);
          } catch {}
        }),
      );
  }
  private remember(k: string, b: Buffer) {
    this.memory.delete(k);
    this.memory.set(k, b);
    if (this.memory.size > 24) this.memory.delete(this.memory.keys().next().value!);
  }
  private available(k: string) {
    return this.sizes.has(k) || !!this.steam.source(k, false);
  }
  private async local(k: string) {
    const hit = this.memory.get(k);
    if (hit) return hit;
    await this.steam.ensure(idOf(k));
    // Prefer a dedicated capsule already on disk over a smaller Steam header.
    const capsule = k.startsWith('capsule_616x353-');
    const steam = await this.steam.read(k, capsule && (!this.loaded || this.sizes.has(k)));
    if (steam) {
      this.remember(k, steam);
      return steam;
    }
    try {
      const b = await fsp.readFile(this.file(k));
      if (b.length && b.length <= max && (!k.startsWith('library_600x900-') || validPoster(b))) {
        this.sizes.set(k, b.length);
        this.remember(k, b);
        return b;
      }
    } catch {}
    this.sizes.delete(k);
    if (capsule) {
      const fallback = await this.steam.read(k, false);
      if (fallback) this.remember(k, fallback);
      return fallback;
    }
    return null;
  }
  private asset(k: string) {
    const kind = k.split('-')[0];
    if (kind !== 'library_600x900' && kind !== 'capsule_616x353') return;
    return artworkPath(kind, this.store?.artworkFor?.(idOf(k))?.[kind]);
  }
  // A fresh GetItems result can reveal a new path during a previous 404 cooldown.
  private refreshFailure(k: string) {
    if (this.fail.has(k) && this.asset(k) !== this.state.failedAssets?.[k]) {
      this.fail.delete(k);
      if (this.state.failedAssets) delete this.state.failedAssets[k];
    }
  }
  // Network requests stay concurrent. Serialize just the space check and
  // disk commit with scans/clears so each writer sees the previous allocation.
  private async persist(k: string, b: Buffer) {
    if (this.closed) return;
    if ((await this.space()) < 512 * 1024 * 1024 + max) {
      this.stop('space');
      return;
    }
    const target = this.file(k);
    const temp = target + '.part';
    if (this.closed || !(await fsp.lstat(this.cacheDir)).isDirectory()) return;
    const handle = await fsp.open(temp, 'wx');
    try {
      try {
        await handle.writeFile(b);
      } finally {
        await handle.close();
      }
      await fsp.rename(temp, target);
    } catch (error) {
      await fsp.unlink(temp).catch(() => {});
      throw error;
    }
    this.sizes.set(k, b.length);
    if (this.phase === 'running') this.bytes += b.length;
  }
  private async download(k: string) {
    const id = idOf(k),
      kind = k.includes('-') ? k.split('-')[0] : 'header';
    const custom = this.asset(k);
    const paths = [...new Set([custom ?? kind + '.jpg', kind + '.jpg'])];
    let absent = true;
    const first = this.preferred;
    const hosts = [first, ...cdns.filter((x) => x !== first)];
    const attempts = paths.flatMap((filename) => hosts.map((host) => ({ filename, host })));
    for (const { filename, host } of attempts) {
      const controller = new AbortController();
      const t = setTimeout(() => controller.abort(), 6000);
      try {
        const r = await this.fetchImpl('https://' + host + '/steam/apps/' + id + '/' + filename, {
          signal: controller.signal,
        });
        if (r.status === 404) continue;
        absent = false;
        if (
          !r.ok ||
          !r.headers.get('content-type')?.startsWith('image/') ||
          Number(r.headers.get('content-length')) > max
        )
          continue;
        const b = Buffer.from(await r.arrayBuffer());
        if (!b.length || b.length > max || b[0] !== 255 || b[1] !== 216) continue;
        if (kind === 'library_600x900' && !validPoster(b)) continue;
        if (this.preferred === first) this.preferred = host;
        this.errors = 0;
        this.fail.delete(k);
        if (this.state.failedAssets) delete this.state.failedAssets[k];
        try {
          await this.serialize(() => this.persist(k, b));
        } catch {
          this.stop('disk');
        }
        return b;
      } catch {
        absent = false;
      } finally {
        clearTimeout(t);
      }
    }
    if (custom) (this.state.failedAssets ??= {})[k] = custom;
    else if (this.state.failedAssets) delete this.state.failedAssets[k];
    this.fail.set(k, Date.now() + (absent ? 7 * 86400000 : 60000));
    if (absent) this.errors = 0;
    else if (++this.errors >= 4 && this.phase === 'running') this.stop('offline');
    this.mark();
    return null;
  }
  private stop(reason: ImageStatus['phase']) {
    if (this.phase !== 'running') return;
    this.phase = reason;
    if (reason === 'offline') {
      clearTimeout(this.retryTimer);
      this.retryTimer = setTimeout(() => {
        if (this.phase === 'offline') void this.command('resume').catch(() => {});
      }, 65000);
    }
  }
  private request(key: string, priority: number) {
    const existing = this.tasks.get(key);
    if (existing) {
      existing.priority = Math.max(priority, existing.priority);
      this.pump();
      return existing.promise;
    }
    let done!: Job['done'];
    const promise = new Promise<Buffer | null>((resolve) => {
      done = resolve;
    });
    const j = { key, priority, promise, done };
    this.tasks.set(key, j);
    this.queue.push(j);
    this.pump();
    return promise;
  }
  private pump() {
    while (this.busy < 4 && this.queue.length) {
      this.queue.sort((a, b) => b.priority - a.priority);
      const j = this.queue.shift()!;
      this.busy++;
      void this.run(j)
        .catch(() => null)
        .then((b) => {
          this.tasks.delete(j.key);
          this.busy--;
          j.done(b);
          this.pump();
        });
    }
  }
  private async run(j: Job) {
    const k = j.key;
    let b = await this.local(k);
    if (!b) this.refreshFailure(k);
    if (!b && !this.closed && (this.fail.get(k) ?? 0) <= Date.now()) {
      if (!j.priority && this.phase !== 'running') return null;
      b = await this.download(k);
    }
    if (b && j.priority && this.sizes.has(k)) this.remember(k, b);
    return b;
  }
  async handle(req: Request) {
    const u = new URL(req.url),
      id = Number(u.pathname.slice(1));
    const kind =
      u.hostname === 'poster'
        ? kinds[3]
        : u.hostname === 'hero'
          ? kinds[1]
          : u.hostname === 'capsule'
            ? kinds[0]
            : u.hostname === 'cover'
              ? kinds[2]
              : '';
    const b =
      kind && valid(id)
        ? ((await this.local(keyOf(id, kind))) ??
          (u.searchParams.has('local') ? null : await this.request(keyOf(id, kind), u.searchParams.has('warm') ? 1 : 2)))
        : null;
    // The packaged file: renderer and its cover worker have an opaque origin.
    const headers = { 'Cache-Control': 'no-store', 'Access-Control-Allow-Origin': 'null' };
    return b
      ? new Response(new Uint8Array(b), { headers: { ...headers, 'Content-Type': 'image/jpeg' } })
      : new Response(null, { status: 404, headers });
  }
  private fill() {
    if (this.phase !== 'running') return;
    while (this.background < 4 && this.pending.size) {
      const key = this.pending.values().next().value!;
      this.pending.delete(key);
      if (this.available(key) || (this.fail.get(key) ?? 0) > Date.now()) continue;
      this.background++;
      void this.request(key, 0).then(() => {
        this.processed++;
        this.background--;
        this.fill();
      });
    }
    if (!this.pending.size && !this.background) {
      if (this.errors > 0 && this.processed > 0 && this.bytes === 0) {
        this.stop('offline');
        return;
      }
      this.phase = 'idle';
      this.state.plan = [];
      this.mark();
    }
  }

  private begin() {
    clearTimeout(this.retryTimer);
    // The persisted plan survives exit. Files already committed on disk are the checkpoint.
    this.pending = new Set(
      this.state.plan.filter((k) => !this.available(k) && (this.fail.get(k) ?? 0) <= Date.now()),
    );
    this.state.paused = false;
    this.phase = 'running';
    this.bytes = this.errors = this.processed = 0;
    this.started = Date.now();
    this.fill();
  }
  command(action: ImageAction, value?: boolean) {
    return this.serialize(() => this.execute(action, value));
  }
  private serialize<T>(work: () => Promise<T>) {
    const result = this.serial.then(work);
    this.serial = result.then(
      () => {},
      () => {},
    );
    return result;
  }
  // NTFS file IDs can exceed Number.MAX_SAFE_INTEGER. Use one exact stamp
  // for preview, confirmation and the final check immediately before unlink.
  private async copyStamp(file: string, steamFile: string, size: number) {
    if (!(await fsp.lstat(this.cacheDir)).isDirectory()) return;
    const source = await fsp.lstat(steamFile, { bigint: true });
    const copy = await fsp.lstat(file, { bigint: true });
    if (
      !source.isFile() ||
      !copy.isFile() ||
      copy.nlink !== 1n ||
      copy.size !== BigInt(size) ||
      source.size !== copy.size ||
      (source.dev === copy.dev && source.ino === copy.ino)
    ) return;
    return [copy, source]
      .map((f) => [f.dev, f.ino, f.nlink, f.size, f.mtimeNs, f.ctimeNs].join('/'))
      .join('|');
  }
  private async compareCopies(remove: boolean, manual: boolean) {
    const previous = this.matches;
    const matches = new Map<string, string>();
    const report = { count: 0, bytes: 0, kept: 0, removed: 0, freed: 0 };
    const ids = new Set(this.state.known);
    for (const [key, size] of [...this.sizes]) {
      if (this.closed) return;
      if (!ids.has(idOf(key)) || (manual && !previous.has(key))) continue;
      const file = this.file(key);
      const source = this.steam.source(key, true);
      if (!source || source.size !== size || this.tasks.has(key)) {
        report.kept++;
        continue;
      }
      try {
        const stamp = await this.copyStamp(file, source.file, size);
        if (!stamp || (manual && previous.get(key) !== stamp)) {
          report.kept++;
          continue;
        }
        const steam = await this.steam.read(key, true);
        if (!steam || !steam.equals(await fsp.readFile(file))) {
          report.kept++;
          continue;
        }
        if (remove) {
          if (
            !(await this.steam.canRescan(source)) ||
            (await this.copyStamp(file, source.file, size)) !== stamp ||
            this.closed ||
            this.tasks.has(key) ||
            this.steam.source(key, true) !== source
          ) {
            report.kept++;
            continue;
          }
          await fsp.unlink(file);
          this.memory.delete(key);
          this.sizes.delete(key);
          this.pending.delete(key);
          this.fail.delete(key);
          report.removed++;
          report.freed += size;
        } else {
          matches.set(key, stamp);
          report.count++;
          report.bytes += size;
        }
      } catch {
        report.kept++;
      }
    }
    this.matches = matches;
    this.report = report;
  }
  private async execute(action: ImageAction, value?: boolean) {
    if (this.closed) return this.status();
    const s = this.state;
    if (!this.loaded || action === 'sync' || action === 'scan' || action === 'all' || action === 'retry') {
      const first = !this.loaded;
      if (first) await this.scan();
      if (this.closed) return this.status();
      const old = new Set(s.known);
      s.known = this.store?.imageIds().filter(valid) ?? [];
      const added = s.known.filter((id) => !old.has(id));
      if (
        !first &&
        ((action === 'sync' && s.autoDedupe) || added.length || ['scan', 'all', 'retry'].includes(action))
      ) {
        this.steam = new SteamArtwork(this.locateSteam);
        this.memory.clear();
      }
      await this.steam.scan(s.known);
      if (this.closed) return this.status();
      const current = new Set(s.known);
      s.plan = s.plan.filter((k) => current.has(idOf(k)));
      for (const k of this.pending) if (!current.has(idOf(k))) this.pending.delete(k);
      const due =
        s.auto && action !== 'scan'
          ? [...this.fail]
              .filter(([k, ts]) => ts <= Date.now() && current.has(idOf(k)) && !this.available(k))
              .map(([k]) => k)
          : [];
      if (s.auto && action !== 'scan')
        s.plan = [...new Set([...s.plan, ...due, ...added.flatMap((id) => kinds.map((t) => keyOf(id, t)))])];
      this.loaded = true;
      if (!s.plan.length && this.phase !== 'running') {
        this.phase = 'idle';
        s.paused = false;
      }
      if (first && !s.restart && s.plan.length) s.paused = true;
      if (first && s.restart && !s.paused)
        for (const k of s.plan) if ((this.fail.get(k) ?? 0) <= Date.now() + 60000) this.fail.delete(k);
      if (
        action !== 'scan' &&
        action !== 'all' &&
        action !== 'retry' &&
        s.plan.length &&
        (first || due.length || (added.length && s.auto))
      ) {
        if (s.paused) this.phase = 'paused';
        else this.begin();
      }
      this.save();
    }
    if (action === 'duplicates' && this.loaded) {
      this.steam = new SteamArtwork(this.locateSteam);
      await this.steam.scan(s.known);
      this.memory.clear();
    }
    if (action === 'autoDedupe') s.autoDedupe = value === true;
    if (
      action === 'duplicates' ||
      action === 'dedupe' ||
      (s.autoDedupe && (action === 'sync' || action === 'scan'))
    ) {
      await this.compareCopies(action !== 'duplicates', action === 'dedupe');
    }
    if (action === 'clear' || action === 'clean') {
      this.matches.clear();
      this.report = undefined;
    }
    if (action === 'auto') s.auto = !!value;
    if (action === 'restart') s.restart = !!value;
    if (action === 'later' || action === 'demand' || action === 'all') s.asked = true;
    if (action === 'demand' || action === 'all') s.auto = value ?? s.auto;
    if (action === 'pause') {
      s.paused = true;
      this.phase = 'paused';
    }
    if (['cancel', 'clean', 'clear'].includes(action)) {
      if (action !== 'clean') {
        this.phase = 'idle';
        s.plan = [];
        this.pending.clear();
        s.paused = false;
      }
      if (action !== 'cancel') {
        const keep = new Set(this.store?.imageIds() ?? s.known);
        if (action === 'clear') {
          this.fail.clear();
          this.state.failedAssets = {};
          this.memory.clear();
        }
        for (const k of [...this.sizes.keys()]) {
          if (action === 'clean' && keep.has(idOf(k))) continue;
          await fsp.unlink(this.file(k)).catch((e) => {
            if (e.code !== 'ENOENT') throw e;
          });
          this.memory.delete(k);
          this.sizes.delete(k);
        }
      }
    }
    if (action === 'all' || action === 'retry') {
      for (const key of this.fail.keys()) this.refreshFailure(key);
      const all = s.known.flatMap((id) => kinds.map((t) => keyOf(id, t)));
      s.plan = all.filter((k) => !this.available(k) && (action === 'all' || this.fail.has(k)));
      for (const k of s.plan)
        if (action === 'retry' || (this.fail.get(k) ?? 0) <= Date.now() + 60000) this.fail.delete(k);
      this.begin();
    }
    if (action === 'resume') {
      for (const k of s.plan) if ((this.fail.get(k) ?? 0) <= Date.now() + 60000) this.fail.delete(k);
      this.begin();
    }
    if (action !== 'status' && action !== 'sync') this.save();
    return this.status();
  }
  private status(): ImageStatus {
    const s = this.state,
      counts = kinds.map(() => 0),
      keep = new Set(s.known);
    let complete = 0,
      failed = 0,
      missing = 0,
      unused = 0,
      bytes = 0;
    for (const [k, n] of this.sizes) {
      bytes += n;
      if (!keep.has(idOf(k))) unused++;
    }
    const sources = new Map<string, number>();
    let steamSlots = 0,
      appSlots = 0;
    for (const id of s.known) {
      let n = 0;
      kinds.forEach((t, i) => {
        const k = keyOf(id, t);
        const entry = this.steam.source(k, this.sizes.has(k));
        if (entry || this.sizes.has(k)) {
          if (entry) {
            steamSlots++;
            sources.set(entry.file, entry.size);
          } else appSlots++;
          counts[i]++;
          n++;
        } else if (this.fail.has(k)) {
          if (this.fail.get(k)! - Date.now() > 60000) missing++;
          else failed++;
        }
      });
      if (n === kinds.length) complete++;
    }
    const elapsed = Math.max(1, (Date.now() - this.started) / 1000);
    // Resume retries transient errors immediately, but respects the longer
    // cooldown on images that all official sources reported as absent.
    const retryBefore = Date.now() + 60000;
    const pending =
      this.phase === 'running'
        ? this.pending.size + this.background
        : s.plan.filter((k) => !this.available(k) && (this.fail.get(k) ?? 0) <= retryBefore).length;
    return {
      counts,
      complete,
      failed,
      missing,
      unused,
      bytes,
      files: this.sizes.size,
      steamSlots,
      appSlots,
      steamFiles: sources.size,
      steamBytes: [...sources.values()].reduce((a, b) => a + b, 0),
      autoDedupe: !!s.autoDedupe,
      duplicates: this.report,
      steamFound: this.steam.available,
      total: s.known.length,
      phase: this.phase,
      pending,
      speed: this.bytes / elapsed,
      eta: this.processed ? (pending * elapsed) / this.processed : 0,
      auto: s.auto,
      restart: s.restart,
      prompt: !s.asked && complete < s.known.length,
    };
  }
  async clear() {
    await this.command('clear');
  }
  async stats() {
    const { files, bytes } = await this.command('status');
    return { files, bytes };
  }
}
