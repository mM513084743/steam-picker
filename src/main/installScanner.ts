/** 本机 Steam 安装目录发现、库目录解析与 appmanifest 扫描。 */
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { parseAppManifest, parseLibraryFolders } from '../core/vdf';
import type { InstallSummary } from '../shared/types';

export interface ManifestEntry {
  appid: number;
  name: string;
  stateFlags: number;
  fullyInstalled: boolean;
  libraryPath: string;
  installDir: string;
  installPath: string;
  sizeOnDisk: number;
  lastUpdated: number;
  bytesDownloaded: number;
  bytesToDownload: number;
}

export interface InstallScanResult {
  summary: InstallSummary;
  entries: ManifestEntry[];
}

export interface SteamRootResult {
  root: string | null;
  error?: string;
  source: 'override' | 'registry' | 'fallback' | 'none';
}

function normalizeDir(input: string): string {
  let p = input.trim().replace(/^"+|"+$/g, '');
  if (!p) return '';
  p = p.replace(/\//g, path.sep);
  try {
    p = path.normalize(p);
  } catch {
    /* ignore */
  }
  return p;
}

function queryRegistryValue(key: string, valueName: string): string | null {
  if (process.platform !== 'win32') return null;
  try {
    const buffer = execFileSync('reg.exe', ['query', key, '/v', valueName], {
      encoding: 'buffer',
      windowsHide: true,
      timeout: 5000,
    });
    let text: string;
    try {
      text = new TextDecoder('gbk').decode(buffer);
    } catch {
      text = buffer.toString('utf8');
    }
    const escaped = valueName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const match = text.match(new RegExp(`^\\s*${escaped}\\s+REG_\\w+\\s+(.+?)\\s*$`, 'mi'));
    return match ? match[1].trim() : null;
  } catch {
    return null;
  }
}

export function linuxSteamRoots(home: string, dataHome?: string): string[] {
  const flatpak = path.join(home, '.var/app/com.valvesoftware.Steam');
  const roots = [
    path.join(home, '.steam/steam'),
    ...(dataHome && path.isAbsolute(dataHome) ? [path.join(dataHome, 'Steam')] : []),
    path.join(home, '.local/share/Steam'),
    path.join(home, '.steam/root'),
    path.join(home, '.steam/debian-installation'),
    path.join(flatpak, '.local/share/Steam'),
    path.join(flatpak, 'data/Steam'),
    path.join(flatpak, '.steam/steam'),
    path.join(home,'snap/steam/common/.local/share/Steam'),
  ];
  return [...new Set(roots)];
}

function isDirectory(dir: string) {
  try { return fs.statSync(dir).isDirectory(); } catch { return false; }
}

export function steamClientAvailable(file: string | null, platform: NodeJS.Platform = process.platform): boolean {
  if (!file) return false;
  try {
    if (!fs.statSync(file).isFile()) return false;
    if (platform === 'linux') fs.accessSync(file, fs.constants.X_OK);
    return true;
  } catch {
    return false;
  }
}

export function findSteamClient(root: string, platform: NodeJS.Platform = process.platform): string | null {
  const names = platform === 'linux' ? ['steam.sh', 'ubuntu12_32/steam'] : ['steam.exe'];
  for (const name of names) {
    const file = path.join(root, name);
    if (steamClientAvailable(file, platform)) return file;
  }
  return null;
}

/** 查找 Steam 根目录：手动覆盖 > 注册表 > 常见默认路径。 */
export function findSteamRoot(override?: string | null): SteamRootResult {
  const trimmed = (override ?? '').trim();
  if (trimmed) {
    let dir = normalizeDir(trimmed);
    if (process.platform === 'linux') {
      if (dir.startsWith('~/') && process.env.HOME && path.isAbsolute(process.env.HOME))
        dir = path.resolve(process.env.HOME,dir.slice(2));
      if (!path.isAbsolute(dir)) return {root:null,source:'override',error:'请输入以 / 或 ~/ 开头的 Steam 目录'};
    }
    if (isDirectory(dir)) {
      return { root: dir, source: 'override' };
    }
    return {
      root: null,
      source: 'override',
      error: `手动指定的 Steam 目录不存在：${trimmed}`,
    };
  }

  if (process.platform === 'win32') {
    const registryCandidates: [string, string][] = [
      ['HKCU\\Software\\Valve\\Steam', 'SteamPath'],
      ['HKLM\\SOFTWARE\\WOW6432Node\\Valve\\Steam', 'InstallPath'],
      ['HKLM\\SOFTWARE\\Valve\\Steam', 'InstallPath'],
    ];
    for (const [key, value] of registryCandidates) {
      const raw = queryRegistryValue(key, value);
      if (!raw) continue;
      const dir = normalizeDir(raw);
      if (dir && isDirectory(dir)) {
        return { root: dir, source: 'registry' };
      }
    }
  }

  const env = process.env;
  const fallbackCandidates: string[] = [];
  if (process.platform === 'win32') {
    if (env['ProgramFiles(x86)']) fallbackCandidates.push(path.join(env['ProgramFiles(x86)'], 'Steam'));
    if (env.ProgramFiles) fallbackCandidates.push(path.join(env.ProgramFiles, 'Steam'));
  } else if (process.platform === 'darwin') {
    fallbackCandidates.push(path.join(env.HOME ?? '', 'Library/Application Support/Steam'));
  } else {
    if (env.HOME) fallbackCandidates.push(...linuxSteamRoots(env.HOME, env.XDG_DATA_HOME));
    const active = chooseLinuxRoot(fallbackCandidates);
    if (active) return { root: normalizeDir(active), source: 'fallback' };
  }
  for (const candidate of fallbackCandidates) {
    if (candidate && isDirectory(candidate)) {
      return { root: normalizeDir(candidate), source: 'fallback' };
    }
  }
  return {
    root: null,
    source: 'none',
    error: '没有找到 Steam 安装目录。可在下方手动指定 Steam 目录，或先安装 Steam 客户端。',
  };
}

/** 解析 Steam 根目录 + libraryfolders.vdf 得到全部库目录（含不存在的路径，供界面提示）。 */
export function resolveLibraryFolders(steamRoot: string): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  const add = (raw: string) => {
    const dir = normalizeDir(raw);
    if (!dir) return;
    let key = process.platform === 'linux' ? dir : dir.toLowerCase();
    if (process.platform === 'linux') {
      // ~/.steam/steam and the library path in the VDF often point to the same disk.
      try { key = fs.realpathSync(dir); } catch { /* keep disconnected libraries visible */ }
    }
    if (seen.has(key)) return;
    seen.add(key);
    out.push(dir);
  };
  add(steamRoot);
  for (const relative of ['steamapps/libraryfolders.vdf', 'config/libraryfolders.vdf']) {
    const file = path.join(steamRoot, relative);
    try {
      if (!fs.existsSync(file)) continue;
      const text = fs.readFileSync(file, 'utf8');
      for (const p of parseLibraryFolders(text)) {
        if (path.isAbsolute(p) && !p.includes('\0')) add(p);
      }
    } catch {
      // 单个 VDF 读取失败不影响其它库
    }
  }
  return out;
}

const MANIFEST_RE = /^appmanifest_(\d+)\.acf$/i;

function isManifest(entry: fs.Dirent) {
  return entry.isFile() && MANIFEST_RE.test(entry.name);
}

function listManifests(steamapps: string) {
  try {
    return fs.readdirSync(steamapps, { withFileTypes: true })
      .filter(isManifest)
      .map(entry => entry.name);
  } catch {
    return [];
  }
}

function readManifest(steamapps: string, fileName: string) {
  try {
    const fields = parseAppManifest(fs.readFileSync(path.join(steamapps, fileName), 'utf8'));
    return fields && Number(MANIFEST_RE.exec(fileName)?.[1]) === fields.appid ? fields : null;
  } catch {
    return null;
  }
}

// Recheck just the scanned game's manifest before handing a remote request
// to Steam. A cached database row can outlive an uninstall or a detached disk.
export function stillInstalled(library:string|null,appid:number) {
  return !!installedManifest(library,appid);
}

export function installedManifest(library:string|null,appid:number) {
  if (!library || !path.isAbsolute(library) || !Number.isInteger(appid) || appid<=0 || appid>0xffffffff) return false;
  const steamapps = path.join(library,'steamapps');
  const file = 'appmanifest_'+appid+'.acf';
  try {
    const stat = fs.lstatSync(path.join(steamapps,file));
    if (!stat.isFile() || stat.size>2*1024*1024) return false;
    const manifest = readManifest(steamapps,file);
    return manifest && (manifest.stateFlags & 4)===4 ? manifest : false;
  } catch { return false; }
}

// Keep only identity stamps for incomplete installs from the previous lookup.
// No manifest contents or final root decisions are cached. The inventory scan
// always reads the actual files. Bound memory even for very large libraries.
const maxPartialStamps = 8192;
let partialStamps = new Map<string, string>();

function probeLibrary(steamapps: string, previous: ReadonlyMap<string, string>) {
  let result: 'none' | 'partial' | 'full' = 'none';
  let directory: fs.Dir | undefined;
  try {
    // A root lookup can stop at the first full install without sorting or
    // allocating the directory listing used by the inventory scanner.
    directory = fs.opendirSync(steamapps);
    for (let entry = directory.readSync(); entry; entry = directory.readSync()) {
      if (!isManifest(entry)) continue;
      const file = path.join(steamapps, entry.name);
      let stat;
      try {
        stat = fs.lstatSync(file, { bigint: true });
      } catch {
        continue;
      }
      if (!stat.isFile()) continue;
      const stamp = [stat.dev, stat.ino, stat.size, stat.mtimeNs, stat.ctimeNs].join('/');
      if (previous.get(file) !== stamp) {
        const fields = readManifest(steamapps, entry.name);
        if (!fields) continue;
        if (fields.stateFlags & 4) return 'full';
      }
      result = 'partial';
      if (partialStamps.size < maxPartialStamps) partialStamps.set(file, stamp);
    }
  } catch {
    // An unavailable library should not hide the next candidate.
  } finally {
    try { directory?.closeSync(); } catch { /* removable volume disconnected */ }
  }
  return result;
}

// Native Steam and Flatpak often leave the same folders behind after a
// switch. Probe only when there are competing installations, never for an
// explicit override or when all paths are aliases of one physical directory.
function chooseLinuxRoot(candidates: string[]) {
  const roots = new Map<string, string>();
  for (const dir of candidates) {
    if (!isDirectory(dir)) continue;
    let key = dir;
    try { key = fs.realpathSync(dir); } catch { /* keep the original path */ }
    if (!roots.has(key)) roots.set(key, dir);
  }
  const previous = partialStamps;
  partialStamps = new Map();
  if (roots.size < 2) return roots.values().next().value;

  let best: string | undefined;
  let bestRank = -1;
  for (const dir of roots.values()) {
    const libraries = resolveLibraryFolders(dir);
    let hasPartial = false;
    for (const library of libraries) {
      const status = probeLibrary(path.join(library, 'steamapps'), previous);
      if (status === 'full') return dir;
      if (status === 'partial') hasPartial = true;
    }
    // Preserve original path order on ties. A partial download still
    // provides stronger evidence than a launcher or empty directories.
    const hasFolders = isDirectory(path.join(dir, 'steamapps')) || isDirectory(path.join(dir, 'userdata'));
    const rank = hasPartial ? 4 : findSteamClient(dir) ? 3 : libraries.length > 1 ? 2 : hasFolders ? 1 : 0;
    if (rank > bestRank) {
      bestRank = rank;
      best = dir;
    }
  }
  return best;
}

export function scanSteamLibraries(steamRoot: string): { entries: ManifestEntry[]; libraries: InstallSummary['libraries'] } {
  const libraries = resolveLibraryFolders(steamRoot);
  const byAppId = new Map<number, ManifestEntry>();
  const librarySummaries: InstallSummary['libraries'] = [];

  for (const library of libraries) {
    const exists = isDirectory(library);
    const steamapps = path.join(library, 'steamapps');
    const manifestFiles = exists ? listManifests(steamapps) : [];
    librarySummaries.push({ path: library, exists, manifestCount: manifestFiles.length });

    for (const fileName of manifestFiles) {
      const fields = readManifest(steamapps, fileName);
      if (!fields) continue;
      const fullyInstalled = (fields.stateFlags & 4) === 4;
      const entry: ManifestEntry = {
        appid: fields.appid,
        name: fields.name,
        stateFlags: fields.stateFlags,
        fullyInstalled,
        libraryPath: library,
        installDir: fields.installDir,
        installPath: fields.installDir ? path.join(steamapps, 'common', fields.installDir) : '',
        sizeOnDisk: fields.sizeOnDisk,
        lastUpdated: fields.lastUpdated,
        bytesDownloaded: fields.bytesDownloaded,
        bytesToDownload: fields.bytesToDownload,
      };
      const existing = byAppId.get(entry.appid);
      // 同一 AppID 出现在多个库时优先保留完整安装的那份
      if (!existing || (entry.fullyInstalled && !existing.fullyInstalled) ||
          (entry.fullyInstalled === existing.fullyInstalled && !existing.sizeOnDisk && entry.sizeOnDisk > 0)) {
        byAppId.set(entry.appid, entry);
      }
    }
  }

  return { entries: [...byAppId.values()], libraries: librarySummaries };
}

export interface ScanOptions {
  steamRootOverride?: string | null;
  profileAppids?: Set<number>;
}

export function scanInstalledGames(options: ScanOptions = {}): InstallScanResult {
  const scannedAt = Math.floor(Date.now() / 1000);
  const rootResult = findSteamRoot(options.steamRootOverride);
  const emptySummary: InstallSummary = {
    ok: false,
    error: rootResult.error,
    steamRoot: null,
    steamExe: null,
    libraries: [],
    manifestCount: 0,
    fullyInstalledCount: 0,
    incompleteCount: 0,
    matchedProfileGames: 0,
    manifestOnlyCount: 0,
    scannedAt,
  };
  if (!rootResult.root) return { summary: emptySummary, entries: [] };

  const steamRoot = rootResult.root;
  const steamExe = findSteamClient(steamRoot);

  try {
    const { entries, libraries } = scanSteamLibraries(steamRoot);
    const fullyInstalledCount = entries.filter((e) => e.fullyInstalled).length;
    const matched = options.profileAppids
      ? entries.filter((e) => options.profileAppids!.has(e.appid)).length
      : 0;
    const summary: InstallSummary = {
      ok: true,
      steamRoot,
      steamExe,
      libraries,
      manifestCount: entries.length,
      fullyInstalledCount,
      incompleteCount: entries.length - fullyInstalledCount,
      matchedProfileGames: matched,
      manifestOnlyCount: options.profileAppids ? entries.length - matched : 0,
      scannedAt,
    };
    return { summary, entries };
  } catch (error) {
    return {
      summary: {
        ...emptySummary,
        steamRoot,
        steamExe,
        error: `扫描 Steam 库目录失败：${error instanceof Error ? error.message : String(error)}`,
      },
      entries: [],
    };
  }
}

export function buildSteamLaunchUrl(appid: number, mode: 'run' | 'install'): string {
  return mode === 'run' ? `steam://rungameid/${appid}` : `steam://install/${appid}`;
}
