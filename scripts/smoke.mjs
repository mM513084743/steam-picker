/**
 * 端到端冒烟测试（真实 Electron 应用 + 隔离的临时 userData）。
 *
 * 流程：
 *   启动应用 → 引导页 → 导入真实家庭库探针报告 → 校验预览/统计
 *   → 重新扫描本机 Steam 安装 → 在线同步标签字典/官方简中名/用户标签（可跳过）
 *   → 抽选 UI（预设、抽一款、重抽不重复、标签筛选、清空）
 *   → 通过 preload API 校验筛选/权重/完全随机/黑名单/已完成/别名增删改导入导出
 *   → 双账号档案隔离 → 游戏库页面/详情抽屉/封面缓存 → 内嵌 Steam 登录窗口 spike
 *
 * 运行：npm run build && npm run smoke
 * 环境变量：
 *   SMOKE_REPORT=路径            真实快照 JSON（默认 <项目根目录>/steam_family_probe_report.json）
 *   SMOKE_SKIP_ONLINE=1          跳过在线标签同步（离线验证其余功能）
 *   SMOKE_SKIP_STEAM_LOGIN=1     跳过内嵌登录窗口 spike
 *   SMOKE_KEEP=1                 保留临时 userData 目录
 *   SMOKE_ARTIFACTS=目录         截图与 summary.json 输出目录
 *   SMOKE_ELECTRON_ARGS=参数     追加给 Electron 的启动参数（空格分隔，如 --no-sandbox）
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const { _electron: electron } = require('playwright-core');
const electronPath = require('electron');

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const reportPath = process.env.SMOKE_REPORT
  ? path.resolve(process.env.SMOKE_REPORT)
  : path.join(root, 'steam_family_probe_report.json');
const artifactsDir = process.env.SMOKE_ARTIFACTS || path.join(os.tmpdir(), 'steam-picker-smoke');
const skipOnline = process.env.SMOKE_SKIP_ONLINE === '1';
const skipSteamLogin = process.env.SMOKE_SKIP_STEAM_LOGIN === '1';
/** 设置后测试打包后的 exe（如 release/win-unpacked/Steam 游戏抽选器.exe），而不是开发目录 */
const packagedExe = process.env.SMOKE_EXE || '';
/**
 * 追加给 Electron 的启动参数（空格分隔），例如受限环境下需要 `--no-sandbox`。
 * 注意：`--no-sandbox` 会关闭 Chromium 进程沙箱，仅建议本机自用时临时使用。
 */
const extraElectronArgs = (process.env.SMOKE_ELECTRON_ARGS ?? '')
  .split(/\s+/)
  .map((s) => s.trim())
  .filter(Boolean);

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const nowSec = () => Math.floor(Date.now() / 1000);
const mask = (id) => (id && id.length > 9 ? `${id.slice(0, 5)}…${id.slice(-4)}` : String(id ?? ''));

// ------------------------------------------------------------------ 结果记录
const checks = [];
const metrics = {};
/** 预期内的封面回退（steamcover:// 404 → 占位图），单独统计，不算渲染错误 */
const expectedCoverFallbacks = [];
/** 非预期错误之外的环境/观察告警（不影响退出码） */
const warnings = [];
/** 非预期的渲染进程错误（其它 console.error / pageerror） */
const rendererErrors = [];
let fatalError = null;
let sectionName = 'init';

function section(name) {
  sectionName = name;
  console.log(`\n── ${name} ──`);
}

function fmtDetail(detail) {
  if (detail === undefined || detail === null) return '';
  if (typeof detail === 'string') return detail;
  try {
    return JSON.stringify(detail);
  } catch {
    return String(detail);
  }
}

function check(id, ok, detail) {
  const passed = !!ok;
  checks.push({ id, ok: passed, detail, section: sectionName });
  console.log(`${passed ? 'PASS' : 'FAIL'}  ${id}${detail !== undefined ? `  ${fmtDetail(detail)}` : ''}`);
  return passed;
}

function need(id, ok, detail) {
  if (!check(id, ok, detail)) throw new Error(`前置检查失败：${id}`);
}

async function waitUntil(label, fn, { timeout = 15000, interval = 150 } = {}) {
  const start = Date.now();
  let last;
  let lastError;
  for (;;) {
    try {
      last = await fn();
      lastError = undefined;
      if (last) return last;
    } catch (error) {
      lastError = error;
    }
    if (Date.now() - start > timeout) {
      throw new Error(`等待超时（${timeout}ms）：${label}；最后值=${fmtDetail(last)}${lastError ? `；最后错误=${lastError.message}` : ''}`);
    }
    await sleep(interval);
  }
}

// ------------------------------------------------------------------ 独立口径（镜像 picker.ts 纯逻辑用于对照 IPC 结果）
function mkFilters(over = {}) {
  return {
    mode: 'and',
    tagIds: [],
    excludeTagIds: [],
    source: 'all',
    install: 'all',
    play: 'all',
    includeCompleted: false,
    ...over,
  };
}

function isGameLike(game) {
  return !game.storeType || game.storeType === 'game';
}

function evalMirror(games, filters, now) {
  const candidates = [];
  let basePool = 0;
  let familyExcludedFromPool = 0;
  let unknownPlaytimeExcluded = 0;
  for (const game of games) {
    if (game.blacklisted) continue;
    if (game.familyOnly && !game.playable) {
      if (isGameLike(game)) familyExcludedFromPool++;
      continue;
    }
    if (!(game.playable && isGameLike(game))) continue;
    basePool++;
    if (game.completed && !filters.includeCompleted) continue;
    if (filters.source === 'owned' && !game.ownedByMe) continue;
    if (filters.source === 'family' && game.ownedByMe) continue;
    if (filters.install === 'installed' && !game.installed) continue;
    if (filters.install === 'uninstalled' && game.installed) continue;
    const tagSet = new Set(game.tags.map((t) => t.tagid));
    if (filters.excludeTagIds.some((id) => tagSet.has(id))) continue;
    if (filters.tagIds.length > 0) {
      const ok =
        filters.mode === 'and'
          ? filters.tagIds.every((id) => tagSet.has(id))
          : filters.tagIds.some((id) => tagSet.has(id));
      if (!ok) continue;
    }
    if (filters.play === 'not30d') {
      if (game.lastPlayed && game.lastPlayed >= now - 30 * 86400) continue;
    } else if (filters.play !== 'all') {
      const known = game.playtimeSource !== 'unknown' && game.playtimeMinutes !== null;
      if (!known) {
        unknownPlaytimeExcluded++;
        continue;
      }
      if (filters.play === 'unplayed' && game.playtimeMinutes !== 0) continue;
      if (filters.play === 'lt2h' && !((game.playtimeMinutes ?? 0) < 120)) continue;
    }
    candidates.push(game);
  }
  return { count: candidates.length, basePool, unknownPlaytimeExcluded, familyExcludedFromPool, candidates };
}

function mirrorWeight(game, filters, options, drawnSet) {
  if (options.fullyRandom) return 1;
  let tagScore = 1;
  if (filters.mode === 'or' && filters.tagIds.length > 0) {
    const rankByTag = new Map(game.tags.map((t) => [t.tagid, t.rank]));
    let raw = 0;
    for (const id of filters.tagIds) {
      const rank = rankByTag.get(id);
      if (rank && rank > 0) raw += 1 / rank;
    }
    tagScore = 0.5 + 0.5 * Math.min(1, raw / filters.tagIds.length);
  }
  const unplayedBonus =
    options.unplayedBonus && game.playtimeSource !== 'unknown' && game.playtimeMinutes !== null && game.playtimeMinutes === 0
      ? 1.5
      : 1;
  const cooldownFactor = options.cooldown && drawnSet.has(game.appid) ? 0.2 : 1;
  return tagScore * unplayedBonus * cooldownFactor;
}

// ------------------------------------------------------------------ 主流程
const userData = fs.mkdtempSync(path.join(os.tmpdir(), 'sp-smoke-'));
const startedAt = new Date().toISOString();
const t0 = Date.now();
let app = null;
let win = null;
const mainStderr = [];

async function main() {
  if (!fs.existsSync(path.join(root, 'dist', 'main', 'main.js'))) {
    throw new Error('缺少构建产物 dist/main/main.js，请先运行 npm run build');
  }
  if (!fs.existsSync(reportPath)) {
    throw new Error(`找不到真实快照文件：${reportPath}（可用 SMOKE_REPORT=路径 指定）`);
  }
  fs.rmSync(artifactsDir, { recursive: true, force: true });
  fs.mkdirSync(artifactsDir, { recursive: true });

  const reportText = fs.readFileSync(reportPath, 'utf8');
  const report = JSON.parse(reportText);
  const me = report.steamid;
  const apps = report.apps;
  const expPreview = {
    total: apps.length,
    owned: apps.filter((a) => a.owner_steamids.includes(me)).length,
    familyOnly: apps.filter((a) => !a.owner_steamids.includes(me)).length,
    familyPlayable: apps.filter((a) => !a.owner_steamids.includes(me) && a.exclude_reason === 0).length,
    sharingExcluded: apps.filter((a) => !a.owner_steamids.includes(me) && a.exclude_reason !== 0).length,
  };

  const shot = async (name) => {
    try {
      await win.screenshot({ path: path.join(artifactsDir, name) });
    } catch (error) {
      console.log(`screenshot failed: ${name}: ${error.message}`);
    }
  };

  // ================================================================ 1. 启动
  section('1. 启动与引导页');
  console.log(`userData: ${userData}${packagedExe ? `  exe: ${packagedExe}` : ''}`);
  const launchEnv = { ...process.env, STEAM_PICKER_USER_DATA: userData };
  // ELECTRON_RUN_AS_NODE 会让 electron.exe 退化成纯 Node，必须清掉
  delete launchEnv.ELECTRON_RUN_AS_NODE;
  app = await electron.launch({
    executablePath: packagedExe || electronPath,
    args: [...(packagedExe ? [] : [root]), ...extraElectronArgs],
    cwd: root,
    env: launchEnv,
    timeout: 60000,
  });
  try {
    const proc = app.process();
    if (proc && proc.stderr) {
      proc.stderr.on('data', (chunk) => {
        if (mainStderr.join('').length < 20000) mainStderr.push(String(chunk));
      });
    }
  } catch {
    /* ignore */
  }
  win = await app.firstWindow({ timeout: 30000 });
  win.on('pageerror', (error) => rendererErrors.push(`pageerror: ${error.message}`));
  win.on('console', (msg) => {
    if (msg.type() !== 'error') return;
    const loc = typeof msg.location === 'function' ? msg.location() : null;
    const url = loc?.url ?? '';
    const text = msg.text();
    // 缺封面的游戏或离线时，steamcover:// 返回 404，Chromium 会记录一条资源加载失败日志；
    // 界面已回退为占位图（GameCover onError），这里单独归类，其它错误仍视为失败。
    if (/^steamcover:\/\//.test(url)) {
      expectedCoverFallbacks.push({ url, text });
      return;
    }
    rendererErrors.push(`console.error: ${text}${url ? ` @ ${url}` : ''}`);
  });
  await win.waitForLoadState('domcontentloaded');
  await win.locator('[data-testid="onboarding"]').waitFor({ state: 'visible', timeout: 25000 });
  const title = await win.title();
  need('onboarding-visible', true, title);
  await shot('01-onboarding.png');
  const boot0 = await win.evaluate(() => window.steamPicker.getBootstrap());
  need('fresh-userdata-empty', boot0.activeProfile === null && boot0.profiles.length === 0, {
    profiles: boot0.profiles.length,
    dbPathTail: String(boot0.dbPath).split(/[\\/]/).slice(-3).join('/'),
    autoScanOk: boot0.install?.ok ?? false,
    autoScannedManifests: boot0.install?.manifestCount ?? 0,
  });

  // ================================================================ 2. 导入快照
  section('2. 导入真实家庭库快照');
  await win.locator('[data-testid="snapshot-file-input"]').setInputFiles(reportPath);
  await win.locator('[data-testid="snapshot-preview"]').waitFor({ state: 'visible', timeout: 30000 });
  const statNums = (await win.locator('[data-testid="snapshot-preview"] .stat-num').allInnerTexts()).map((s) => Number(s.trim()));
  const expNums = [expPreview.total, expPreview.owned, expPreview.familyOnly, expPreview.familyPlayable, expPreview.sharingExcluded];
  need('snapshot-preview-counts', JSON.stringify(statNums) === JSON.stringify(expNums), { ui: statNums, expected: expNums });
  await shot('02-snapshot-preview.png');
  await win.locator('[data-testid="snapshot-confirm-import"]').click();
  await win.locator('[data-testid="picker-page"]').waitFor({ state: 'visible', timeout: 30000 });
  await win.locator('[data-testid="unknown-playtime-hint"]').waitFor({ state: 'visible', timeout: 10000 }).catch(() => {});

  const lib1 = await win.evaluate(() => window.steamPicker.getLibrary());
  const s1 = lib1.stats;
  metrics.importStats = {
    total: s1.total,
    owned: s1.owned,
    familyOnly: s1.familyOnly,
    both: s1.both,
    playable: s1.playable,
    familyPlayable: s1.familyPlayable,
    excludedOwned: s1.excludedOwned,
    excludedFamilyOnly: s1.excludedFamilyOnly,
    installed: s1.installed,
    installedPlayable: s1.installedPlayable,
    zhName: s1.zhName,
    familyPlaytimeUnknown: s1.familyPlaytimeUnknown,
    profileId: lib1.profile.id,
    familyGroupId: lib1.profile.familyGroupId,
    maskedSteamId: mask(lib1.profile.steamid),
  };
  need(
    'import-library-stats',
    s1.total === expPreview.total &&
      s1.owned === expPreview.owned &&
      s1.familyOnly === expPreview.familyOnly &&
      s1.familyPlayable === expPreview.familyPlayable &&
      s1.excludedFamilyOnly === expPreview.sharingExcluded &&
      s1.playable === expPreview.owned + expPreview.familyPlayable &&
      s1.excludedOwned === apps.filter((a) => a.owner_steamids.includes(me) && a.exclude_reason !== 0).length,
    metrics.importStats,
  );
  need(
    'import-playtime-semantics',
    lib1.games.filter((g) => g.ownedByMe).every((g) => g.playtimeSource === 'family' && g.playtimeMinutes !== null) &&
      lib1.games.filter((g) => g.familyOnly).every((g) => g.playtimeSource === 'unknown' && g.playtimeMinutes === null) &&
      s1.familyPlaytimeUnknown === s1.familyOnly,
    { familyPlaytimeUnknown: s1.familyPlaytimeUnknown },
  );
  need(
    'unknown-playtime-hint-visible',
    await win.locator('[data-testid="unknown-playtime-hint"]').isVisible(),
    '未启用时长可信时提示家庭时长未知',
  );

  // 抽选页初始状态
  const nowA = nowSec();
  const basePreview1 = await win.evaluate((f) => window.steamPicker.previewPicker(f), mkFilters());
  const baseMirror1 = evalMirror(lib1.games, mkFilters(), nowA);
  need(
    'picker-base-pool',
    basePreview1.count === baseMirror1.count && basePreview1.basePool === baseMirror1.basePool && basePreview1.count === s1.playable,
    { preview: basePreview1, mirror: { count: baseMirror1.count, basePool: baseMirror1.basePool } },
  );
  await waitUntil('候选数渲染', async () => Number((await win.locator('[data-testid="candidate-count"] .candidate-num').innerText()).trim()) === basePreview1.count, { timeout: 15000 });
  check('picker-candidate-count-ui', true, basePreview1.count);
  await shot('03-picker-initial.png');

  // ================================================================ 3. 安装扫描
  section('3. 本机 Steam 安装扫描');
  await win.locator('[data-testid="nav-sync"]').click();
  await win.locator('[data-testid="sync-page"]').waitFor({ state: 'visible', timeout: 10000 });
  await win.locator('[data-testid="section-install"]').scrollIntoViewIfNeeded();
  const bootBeforeScan = await win.evaluate(() => window.steamPicker.getBootstrap());
  const scannedAtBefore = bootBeforeScan.install?.scannedAt ?? 0;
  await win.locator('[data-testid="rescan-install"]').click();
  await waitUntil(
    '重新扫描完成',
    async () => {
      const enabled = await win.locator('[data-testid="rescan-install"]').isEnabled();
      const b = await win.evaluate(() => window.steamPicker.getBootstrap());
      return enabled && (b.install?.scannedAt ?? 0) > scannedAtBefore ? b : 0;
    },
    { timeout: 30000, interval: 250 },
  );
  const bootAfterScan = await win.evaluate(() => window.steamPicker.getBootstrap());
  const libAfterScan = await win.evaluate(() => window.steamPicker.getLibrary());
  const inst = bootAfterScan.install;
  metrics.install = {
    ok: inst.ok,
    steamAvailable: bootAfterScan.steamAvailable,
    libraries: inst.libraries.map((l) => ({ path: l.path, exists: l.exists, manifests: l.manifestCount })),
    manifestCount: inst.manifestCount,
    fullyInstalledCount: inst.fullyInstalledCount,
    incompleteCount: inst.incompleteCount,
    matchedProfileGames: inst.matchedProfileGames,
    manifestOnlyCount: inst.manifestOnlyCount,
    libraryInstalledStat: libAfterScan.stats.installed,
    installedPlayable: libAfterScan.stats.installedPlayable,
  };
  need(
    'install-scan-ok',
    inst.ok && inst.libraries.length >= 2 && inst.manifestCount > 0 && inst.fullyInstalledCount === inst.manifestCount && inst.incompleteCount === 0,
    { manifestCount: inst.manifestCount, libraries: inst.libraries.map((l) => `${path.basename(l.path)}=${l.manifestCount}`) },
  );
  need('install-scan-matched-profile', inst.matchedProfileGames > 0 && inst.matchedProfileGames === libAfterScan.stats.installed, metrics.install);
  const installSectionText = await win.locator('[data-testid="section-install"]').innerText();
  check('install-section-ui', installSectionText.includes(String(inst.manifestCount)) && installSectionText.includes(String(inst.matchedProfileGames)), '安装扫描信息已在页面显示');

  // ================================================================ 4. 标签同步
  section('4. 标签字典 / 官方简中名 / 用户标签同步');
  let onlineOk = false;
  let meta = await win.evaluate(() => window.steamPicker.getPickerMeta());
  let lib2 = libAfterScan;
  if (skipOnline) {
    check('tag-sync-skipped', true, 'SMOKE_SKIP_ONLINE=1');
  } else {
    try {
      await win.locator('[data-testid="section-tags"]').scrollIntoViewIfNeeded();
      const tSync = Date.now();
      await win.locator('[data-testid="sync-tags-force-button"]').click();
      await win.locator('[data-testid="tag-sync-summary"]').waitFor({ state: 'visible', timeout: 300000 });
      metrics.tagSyncDurationMs = Date.now() - tSync;
      await waitUntil('同步后界面刷新', async () => {
        const btnDisabled = await win.locator('[data-testid="sync-tags-force-button"]').isDisabled();
        return !btnDisabled;
      }, { timeout: 30000 });
      let libPass = await win.evaluate(() => window.steamPicker.getLibrary());
      metrics.tagSync = {
        firstPass: {
          durationMs: Date.now() - tSync,
          synced: libPass.stats.tagsSynced,
          missing: libPass.stats.tagsMissing,
          summary: (await win.locator('[data-testid="tag-sync-summary"]').innerText()).split('\n').slice(0, 2).join(' | ').slice(0, 140),
        },
      };
      // 部分失败时点一次“增量同步”，验证只补未同步/失败项（字典都拿不到时跳过，避免无谓等待）
      if (libPass.stats.tagsMissing > 0 && libPass.stats.tagsSynced > 0) {
        try {
          const tRetry = Date.now();
          await win.locator('[data-testid="sync-tags-button"]').click();
          await waitUntil('增量同步清空旧结果', async () => (await win.locator('[data-testid="tag-sync-summary"]').count()) === 0, { timeout: 10000 });
          await win.locator('[data-testid="tag-sync-summary"]').waitFor({ state: 'visible', timeout: 200000 });
          await waitUntil('增量同步后界面刷新', async () => !(await win.locator('[data-testid="sync-tags-button"]').isDisabled()), { timeout: 30000 });
          libPass = await win.evaluate(() => window.steamPicker.getLibrary());
          metrics.tagSync.incrementalRetry = {
            durationMs: Date.now() - tRetry,
            synced: libPass.stats.tagsSynced,
            missing: libPass.stats.tagsMissing,
            summary: (await win.locator('[data-testid="tag-sync-summary"]').innerText()).split('\n').slice(0, 2).join(' | ').slice(0, 140),
          };
        } catch (retryError) {
          metrics.tagSync.incrementalRetry = { error: retryError.message };
        }
      }
      lib2 = await win.evaluate(() => window.steamPicker.getLibrary());
      meta = await win.evaluate(() => window.steamPicker.getPickerMeta());
      const summaryText = await win.locator('[data-testid="tag-sync-summary"]').innerText();
      const s2 = lib2.stats;
      const dict = (await win.evaluate(() => window.steamPicker.getBootstrap())).tagDictionary;
      Object.assign(metrics.tagSync, {
        dictionaryCount: dict.count,
        tagsSynced: s2.tagsSynced,
        tagsMissing: s2.tagsMissing,
        gamesWithTags: s2.gamesWithTags,
        gamesWithoutTags: s2.gamesWithoutTags,
        zhNameSteam: s2.zhNameSteam,
        zhName: s2.zhName,
        missingZhName: s2.missingZhName,
        nonGame: s2.nonGame,
        unknownTagRefs: s2.unknownTagRefs,
        presetTags: meta.presets.map((p) => ({ id: p.id, name: p.label, tagIds: p.tagIds.length, missing: p.missingTags })),
      });
      onlineOk = s2.tagsSynced + s2.tagsMissing === s2.total && dict.count > 0 && s2.tagsSynced > 0;
      const dictionaryUnavailable = dict.count < 200 || s2.tagsSynced === 0;
      if (dictionaryUnavailable) {
        // 环境网络完全不可达时，标签同步失败是预期状态；验证错误提示可见后跳过标签相关校验
        warnings.push(`在线标签同步本次未完成（环境网络/Steam API 不可达），已跳过标签、预设与标签筛选校验：${summaryText.split('\n')[0]}`);
        console.log(`WARN  在线标签同步未完成（环境网络，不判失败）：${summaryText.split('\n')[0]}`);
      } else {
        need('tag-sync-summary-ok', summaryText.includes('成功') || summaryText.includes('同步'), summaryText.split('\n').slice(0, 6).join(' | '));
        need('tag-dictionary-loaded', dict.count >= 200 && dict.updatedAt !== null, { count: dict.count, hash: dict.versionHash });
        need('tag-sync-coverage', onlineOk, { synced: s2.tagsSynced, missing: s2.tagsMissing, withTags: s2.gamesWithTags, zhNameSteam: s2.zhNameSteam, nonGame: s2.nonGame });
        if (s2.tagsMissing > 0) {
          console.log(`注意：有 ${s2.tagsMissing} 个应用未同步成功（当前地区不可用或网络失败），明细见 summary.json。`);
        }
        const presetNamesOk = meta.presets.every((p) => p.missingTags.length === 0);
        check('presets-resolved', presetNamesOk && meta.presets.length === 5, metrics.tagSync.presetTags);
      }
      const uiSummaryVisible = await win.locator('[data-testid="tag-sync-summary"]').isVisible();
      await win.locator('[data-testid="tag-sync-summary"]').scrollIntoViewIfNeeded();
      await shot('06-tag-sync-summary.png');
      check('tag-sync-summary-ui', uiSummaryVisible, '已截图 06-tag-sync-summary.png');
    } catch (error) {
      check('tag-sync-step', false, error.message);
      console.log('在线标签同步未完成，后续标签相关检查将跳过，继续离线部分。');
    }
  }

  // ================================================================ 5. 别名 UI 导入（同步页）
  section('5. 别名 UI 导入 / 清理');
  try {
    const uiAlias = '半衰期2·界面导入';
    const csvPath = path.join(artifactsDir, 'alias-smoke.csv');
    fs.writeFileSync(csvPath, `appid,name_zh,source,confirmed\n220,${uiAlias},import,1\n999999999,不存在的游戏,import,1\n`, 'utf8');
    await win.locator('[data-testid="section-aliases"]').scrollIntoViewIfNeeded();
    await win.locator('[data-testid="alias-file-input"]').setInputFiles(csvPath);
    await waitUntil('别名文件已载入', async () => (await win.locator('[data-testid="alias-import-text"]').inputValue()).includes(uiAlias), { timeout: 10000 });
    await win.locator('[data-testid="alias-preview-button"]').click();
    await win.locator('[data-testid="alias-preview"]').waitFor({ state: 'visible', timeout: 10000 });
    const previewClass = await win.locator('[data-testid="alias-preview"]').getAttribute('class');
    need('alias-ui-preview-ok', previewClass && !previewClass.includes('preview-box-bad'), await win.locator('[data-testid="alias-preview"]').innerText());
    await win.locator('[data-testid="alias-import-button"]').click();
    await win.locator('[data-testid="alias-result"]').waitFor({ state: 'visible', timeout: 10000 });
    const resultClass = await win.locator('[data-testid="alias-result"]').getAttribute('class');
    await waitUntil('别名导入后界面刷新', async () => {
      const d = await win.evaluate((appid) => window.steamPicker.getGameDetail(appid), 220);
      return d?.game?.name === uiAlias ? d : 0;
    }, { timeout: 10000 });
    const d220 = await win.evaluate((appid) => window.steamPicker.getGameDetail(appid), 220);
    const importedAlias = d220.aliases.find((a) => a.nameZh === uiAlias);
    need('alias-ui-import-applied', !!importedAlias && importedAlias.source === 'import' && d220.game.name === uiAlias && !String(resultClass).includes('preview-box-bad'), d220.game.name);
    // 清理：删除别名，恢复官方名
    await win.evaluate((id) => window.steamPicker.deleteAlias(id), importedAlias.id);
    const d220After = await win.evaluate((appid) => window.steamPicker.getGameDetail(appid), 220);
    check('alias-ui-cleanup', !d220After.aliases.some((a) => a.nameZh === uiAlias) && d220After.game.name !== uiAlias, d220After.game.name);
    await shot('07-sync-aliases.png');
  } catch (error) {
    check('alias-ui-step', false, error.message);
  }

  // ================================================================ 6. 抽选页 UI
  section('6. 抽选页 UI：预设 / 抽选 / 重抽 / 标签筛选');
  await win.locator('[data-testid="nav-picker"]').click();
  await win.locator('[data-testid="picker-page"]').waitFor({ state: 'visible', timeout: 10000 });
  lib2 = await win.evaluate(() => window.steamPicker.getLibrary());
  meta = await win.evaluate(() => window.steamPicker.getPickerMeta());
  const libNow = lib2;
  const readCandidateCount = async () => Number((await win.locator('[data-testid="candidate-count"] .candidate-num').innerText()).trim());
  const waitCandidateCount = async (expected, extra = {}) =>
    waitUntil(`候选数=${expected}${extra.note ? ` (${extra.note})` : ''}`, async () => (await readCandidateCount()) === expected, { timeout: extra.timeout ?? 15000 });

  const defFilters = mkFilters();
  const defEval0 = evalMirror(libNow.games, defFilters, nowSec());
  await waitCandidateCount(defEval0.count, { note: '默认筛选' });
  await waitUntil('抽选按钮可用', () => win.locator('[data-testid="draw-button"]').isEnabled(), { timeout: 15000 });
  check('picker-default-candidates-ui', true, { count: defEval0.count });

  // 预设按钮存在且点击生效
  for (const preset of meta.presets) {
    need(`preset-button-${preset.id}`, await win.locator(`[data-testid="preset-${preset.id}"]`).count() === 1, preset.label);
  }
  const clickPresetAndVerify = async (presetId) => {
    const preset = meta.presets.find((p) => p.id === presetId);
    if (!preset) return;
    await win.locator(`[data-testid="preset-${preset.id}"]`).click();
    const f = {
      ...defFilters,
      mode: preset.mode,
      tagIds: [...preset.tagIds],
      excludeTagIds: [],
      source: preset.source,
      install: preset.install,
      play: preset.play,
      includeCompleted: false,
    };
    const ev = evalMirror(libNow.games, f, nowSec());
    await waitCandidateCount(ev.count, { note: `预设 ${preset.id}` });
    check(`preset-${preset.id}-applied`, true, { label: preset.label, candidates: ev.count, tagIds: preset.tagIds.length, play: preset.play, unknownSkipped: ev.unknownPlaytimeExcluded });
    return { preset, filters: f, expected: ev };
  };
  const backlogApplied = onlineOk ? await clickPresetAndVerify('backlog') : null;
  if (onlineOk) {
    await clickPresetAndVerify('relax');
  } else {
    check('preset-tag-dependent-skipped', true, '标签字典未就绪，跳过带标签预设的候选数校验');
  }

  // UI 抽一款 & 重抽（先回到无标签默认状态：清空筛选）
  const clearFiltersBtn = win.locator('.side-title .btn');
  if (await clearFiltersBtn.count()) {
    await clearFiltersBtn.click();
  }
  await waitCandidateCount(defEval0.count, { note: '清空筛选后' });
  const historyBefore = await win.evaluate(() => window.steamPicker.getHistory());
  const drawnSetBefore = new Set(historyBefore.map((h) => h.appid));
  await win.locator('[data-testid="draw-button"]').click();
  await win.locator('[data-testid="draw-result"]').waitFor({ state: 'visible', timeout: 15000 });
  const firstAppid = Number(await win.locator('[data-testid="draw-result"]').getAttribute('data-appid'));
  const firstName = (await win.locator('[data-testid="draw-result-name"]').innerText()).trim();
  const firstWeightText = await win.locator('[data-testid="draw-result-weight"]').innerText();
  const firstGame = libNow.games.find((g) => g.appid === firstAppid);
  need('draw-first-valid', !!firstGame && defEval0.candidates.some((g) => g.appid === firstAppid), { appid: firstAppid, name: firstName, weightText: firstWeightText.slice(0, 80) });
  check('draw-first-weight-text', firstWeightText.includes('本次权重') && firstWeightText.includes('总权重'), firstWeightText.replace(/\s+/g, ' ').slice(0, 140));
  await waitUntil('历史记录=1', async () => (await win.locator('[data-testid="draw-history"] .history-row').count()) === historyBefore.length + 1, { timeout: 10000 });
  await shot('04-picker-drawn.png');

  await win.locator('[data-testid="redraw-button"]').click();
  const secondAppid = await waitUntil(
    '重抽换一款',
    async () => {
      const a = Number(await win.locator('[data-testid="draw-result"]').getAttribute('data-appid'));
      return a && a !== firstAppid ? a : 0;
    },
    { timeout: 20000 },
  );
  const secondName = (await win.locator('[data-testid="draw-result-name"]').innerText()).trim();
  need('redraw-no-repeat', secondAppid !== firstAppid, { first: firstAppid, second: secondAppid, secondName });
  await waitUntil('历史记录=2', async () => (await win.locator('[data-testid="draw-history"] .history-row').count()) === historyBefore.length + 2, { timeout: 10000 });
  await waitUntil('冷却候选数更新', async () => {
    const p = await win.evaluate((f) => window.steamPicker.previewPicker(f), defFilters);
    return p.recentDrawn;
  }, { timeout: 10000 });
  const previewAfter2 = await win.evaluate((f) => window.steamPicker.previewPicker(f), defFilters);
  const recentExpected = [firstAppid, secondAppid].filter((a) => defEval0.candidates.some((g) => g.appid === a)).length;
  check('cooldown-recent-drawn', previewAfter2.recentDrawn === recentExpected, { recentDrawn: previewAfter2.recentDrawn, expected: recentExpected });
  await shot('05-picker-redrawn.png');

  // 标签筛选 UI：搜索并勾选标签（与「清库存未玩」预设组合）、切换排除标签、清空
  if (onlineOk && meta.tags.length >= 2) {
    const t0tag = meta.tags[0];
    const t1tag = meta.tags[1];
    if (backlogApplied) {
      await win.locator('[data-testid="preset-backlog"]').click();
      await waitCandidateCount(backlogApplied.expected.count);
    }
    const tagSearch = win.locator('.tag-search input');
    await tagSearch.fill(t0tag.name);
    const firstOption = win.locator('[data-testid="tag-picker"] .tag-option').first();
    await firstOption.waitFor({ state: 'visible', timeout: 10000 });
    await firstOption.click();
    const baseF = backlogApplied ? backlogApplied.filters : defFilters;
    const fInc = { ...baseF, mode: baseF.mode, tagIds: [t0tag.tagid], excludeTagIds: [] };
    // 注意 backlog 预设 mode=and；若走了默认分支 mode=and
    const incEval = evalMirror(libNow.games, fInc, nowSec());
    await waitCandidateCount(incEval.count, { note: `包含标签 ${t0tag.name}` });
    check('tag-ui-include', true, { tag: t0tag.name, tagid: t0tag.tagid, candidates: incEval.count });

    await win.locator('.tag-target-row .tag-target').nth(1).click();
    await tagSearch.fill(t1tag.name);
    await firstOption.waitFor({ state: 'visible', timeout: 10000 });
    await firstOption.click();
    // 点击 include 后 tagIds=[t0]；切到排除目标再点 t1 → excludeTagIds=[t1]，包含标签仍保留
    const fExReal = { ...baseF, mode: baseF.mode, tagIds: [t0tag.tagid], excludeTagIds: [t1tag.tagid] };
    const exEval = evalMirror(libNow.games, fExReal, nowSec());
    await waitCandidateCount(exEval.count, { note: `排除标签 ${t1tag.name}` });
    check('tag-ui-exclude', true, { include: t0tag.name, exclude: t1tag.name, candidates: exEval.count, unknownSkipped: exEval.unknownPlaytimeExcluded });
    await shot('05b-picker-tag-filter.png');
  } else {
    check('tag-ui-filter', true, skipOnline ? '已跳过在线同步' : onlineOk ? '标签字典不足，跳过标签筛选 UI 检查' : '在线标签字典未就绪，跳过标签筛选 UI 检查');
  }
  // 清空筛选，回到默认
  if (await win.locator('.side-title .btn').count()) {
    await win.locator('.side-title .btn').click();
    await waitCandidateCount(defEval0.count, { note: '清空筛选' });
    check('tag-ui-clear-filters', true, defEval0.count);
  }

  // ================================================================ 7. 通过 preload API 校验筛选/权重
  section('7. preload API：筛选口径 / 权重 / 完全随机');
  let apiDrawsCount = 0;
  const libB = await win.evaluate(() => window.steamPicker.getLibrary());
  const metaB = await win.evaluate(() => window.steamPicker.getPickerMeta());
  const historyB = await win.evaluate(() => window.steamPicker.getHistory());
  const drawnSet = new Set(historyB.map((h) => h.appid));
  const topTag = metaB.tags[0];
  const tag2 = metaB.tags[1];
  const battery = [defFilters, mkFilters({ source: 'owned' }), mkFilters({ source: 'family' }), mkFilters({ install: 'installed' }), mkFilters({ install: 'uninstalled' }), mkFilters({ play: 'unplayed' }), mkFilters({ play: 'lt2h' }), mkFilters({ play: 'not30d' }), mkFilters({ includeCompleted: true })];
  if (topTag) {
    battery.push(mkFilters({ mode: 'or', tagIds: [topTag.tagid] }));
    battery.push(mkFilters({ mode: 'and', tagIds: [topTag.tagid] }));
    battery.push(mkFilters({ excludeTagIds: [topTag.tagid] }));
    if (tag2) battery.push(mkFilters({ mode: 'or', tagIds: [topTag.tagid, tag2.tagid] }));
  }
  const previewsB = await win.evaluate(async (list) => {
    const out = [];
    for (const f of list) out.push(await window.steamPicker.previewPicker(f));
    return out;
  }, battery);
  let batteryOk = true;
  const batteryDetail = [];
  battery.forEach((f, idx) => {
    const got = previewsB[idx];
    const now = nowSec();
    const exp = evalMirror(libB.games, f, now);
    const expRecent = exp.candidates.filter((g) => drawnSet.has(g.appid)).length;
    const ok =
      got.count === exp.count &&
      got.basePool === exp.basePool &&
      got.unknownPlaytimeExcluded === exp.unknownPlaytimeExcluded &&
      got.familyExcludedFromPool === exp.familyExcludedFromPool &&
      got.recentDrawn === expRecent;
    if (!ok) batteryOk = false;
    batteryDetail.push({ f, got, exp: { count: exp.count, basePool: exp.basePool, unknown: exp.unknownPlaytimeExcluded, famExcluded: exp.familyExcludedFromPool, recent: expRecent }, ok });
  });
  need('filter-battery-matches-mirror', batteryOk, batteryDetail.filter((d) => !d.ok).slice(0, 3).length ? batteryDetail.filter((d) => !d.ok).slice(0, 3) : `${battery.length} 组筛选全部一致`);
  metrics.filterBattery = batteryDetail.map((d) => ({ mode: d.f.mode, tagIds: d.f.tagIds.length, exclude: d.f.excludeTagIds.length, source: d.f.source, install: d.f.install, play: d.f.play, includeCompleted: d.f.includeCompleted, count: d.got.count, unknown: d.got.unknownPlaytimeExcluded }));

  const defaultEvalB = evalMirror(libB.games, defFilters, nowSec());
  const optionsBase = { excludeAppid: null, fullyRandom: false, unplayedBonus: true, cooldown: true };
  // 默认权重（未玩加成 + 7 天冷却）对照
  const drawnSetB = new Set(historyB.map((h) => h.appid));
  const expectTotal = defaultEvalB.candidates.reduce((sum, g) => sum + mirrorWeight(g, defFilters, optionsBase, drawnSetB), 0);
  const drawDefault = await win.evaluate(({ f, o }) => window.steamPicker.draw(f, o), { f: defFilters, o: optionsBase });
  if (drawDefault.ok && drawDefault.game) apiDrawsCount++;
  need('api-draw-default-ok', drawDefault.ok === true && !!drawDefault.game, { appid: drawDefault.game?.appid, weight: drawDefault.weight, totalWeight: drawDefault.totalWeight });
  if (!drawDefault.ok || !drawDefault.game) throw new Error('默认抽选失败，无法继续校验权重');
  const expW = mirrorWeight(drawDefault.game, defFilters, optionsBase, drawnSetB);
  need(
    'api-weight-unplayed-cooldown',
    Math.abs(drawDefault.weight - expW) < 1e-9 && Math.abs(drawDefault.totalWeight - expectTotal) < 1e-6 && drawDefault.candidateCount === defaultEvalB.count,
    { weight: drawDefault.weight, expected: expW, cooldown: drawnSetB.has(drawDefault.game.appid), playtime: drawDefault.game.playtimeMinutes },
  );

  if (topTag) {
    const orFilters = mkFilters({ mode: 'or', tagIds: [topTag.tagid] });
    const orEval = evalMirror(libB.games, orFilters, nowSec());
    const orOptions = { excludeAppid: null, fullyRandom: false, unplayedBonus: false, cooldown: false };
    const drawOr = await win.evaluate(({ f, o }) => window.steamPicker.draw(f, o), { f: orFilters, o: orOptions });
    if (drawOr.ok && drawOr.game) apiDrawsCount++;
    need('api-draw-or-ok', drawOr.ok === true && !!drawOr.game, { tag: topTag.name, weight: drawOr.weight, totalWeight: drawOr.totalWeight, candidateCount: drawOr.candidateCount });
    if (drawOr.ok && drawOr.game) {
      const rank = drawOr.game.tags.find((t) => t.tagid === topTag.tagid)?.rank ?? 0;
      const expOrW = 0.5 + 0.5 * Math.min(1, 1 / rank / 1);
      const expOrTotal = orEval.candidates.reduce((sum, g) => sum + mirrorWeight(g, orFilters, orOptions, new Set()), 0);
      need(
        'api-weight-or-by-rank',
        Math.abs(drawOr.weight - expOrW) < 1e-9 && Math.abs(drawOr.totalWeight - expOrTotal) < 1e-6 && drawOr.candidateCount === orEval.count,
        { rank, weight: drawOr.weight, expected: expOrW, totalWeight: drawOr.totalWeight, expectedTotal: expOrTotal },
      );
    }
    // AND 模式下带标签权重恒为 1（关闭加成/冷却）
    const andFilters = mkFilters({ mode: 'and', tagIds: [topTag.tagid] });
    const andOptions = { excludeAppid: null, fullyRandom: false, unplayedBonus: false, cooldown: false };
    const andEval = evalMirror(libB.games, andFilters, nowSec());
    if (andEval.count > 0) {
      const drawAnd = await win.evaluate(({ f, o }) => window.steamPicker.draw(f, o), { f: andFilters, o: andOptions });
      if (drawAnd.ok) apiDrawsCount++;
      need('api-weight-and-is-1', drawAnd.ok && Math.abs(drawAnd.weight - 1) < 1e-9 && Math.abs(drawAnd.totalWeight - andEval.count) < 1e-9, { weight: drawAnd.weight, totalWeight: drawAnd.totalWeight, count: andEval.count });
    }
  }
  // 完全随机
  const randOptions = { excludeAppid: null, fullyRandom: true, unplayedBonus: true, cooldown: true };
  const drawRand = await win.evaluate(({ f, o }) => window.steamPicker.draw(f, o), { f: defFilters, o: randOptions });
  if (drawRand.ok) apiDrawsCount++;
  need('api-draw-fully-random', drawRand.ok && drawRand.weight === 1 && drawRand.totalWeight === defaultEvalB.count && drawRand.candidateCount === defaultEvalB.count, { weight: drawRand.weight, totalWeight: drawRand.totalWeight, count: defaultEvalB.count });

  // ================================================================ 8. 黑名单 / 已完成 / 别名 API
  section('8. 黑名单 / 已完成 / 别名 API');
  const libC = await win.evaluate(() => window.steamPicker.getLibrary());
  const candsC = evalMirror(libC.games, defFilters, nowSec()).candidates;
  need('enough-candidates-for-ops', candsC.length >= 4, candsC.length);
  const gX = candsC[0];
  const gY = candsC[1];
  const gZ = candsC[2];
  const previewC0 = await win.evaluate((f) => window.steamPicker.previewPicker(f), defFilters);
  await win.evaluate(({ appid, patch }) => window.steamPicker.setUserState(appid, patch), { appid: gX.appid, patch: { blacklisted: true } });
  const previewC1 = await win.evaluate((f) => window.steamPicker.previewPicker(f), defFilters);
  const detailX = await win.evaluate((appid) => window.steamPicker.getGameDetail(appid), gX.appid);
  need('blacklist-excludes-from-pool', detailX.game.blacklisted === true && previewC1.count === previewC0.count - 1 && previewC1.basePool === previewC0.basePool - 1, { before: previewC0.count, after: previewC1.count, baseBefore: previewC0.basePool, baseAfter: previewC1.basePool });
  await win.evaluate(({ appid, patch }) => window.steamPicker.setUserState(appid, patch), { appid: gX.appid, patch: { blacklisted: false } });
  const previewC2 = await win.evaluate((f) => window.steamPicker.previewPicker(f), defFilters);
  check('blacklist-restored', previewC2.count === previewC0.count && previewC2.basePool === previewC0.basePool, previewC2.count);

  await win.evaluate(({ appid, patch }) => window.steamPicker.setUserState(appid, patch), { appid: gY.appid, patch: { completed: true } });
  const previewY0 = await win.evaluate((f) => window.steamPicker.previewPicker(f), defFilters);
  const previewYInc = await win.evaluate((f) => window.steamPicker.previewPicker(f), mkFilters({ includeCompleted: true }));
  need('completed-excluded-by-default', previewY0.count === previewC0.count - 1 && previewY0.basePool === previewC0.basePool && previewYInc.count === previewC0.count, { defaultCount: previewY0.count, includeCompleted: previewYInc.count, basePool: previewY0.basePool });
  await win.evaluate(({ appid, patch }) => window.steamPicker.setUserState(appid, patch), { appid: gY.appid, patch: { completed: false } });
  const previewY1 = await win.evaluate((f) => window.steamPicker.previewPicker(f), defFilters);
  check('completed-restored', previewY1.count === previewC0.count, previewY1.count);

  // 别名：手动别名 > 官方简中名/家庭名；批量导入不覆盖手动；删除手动回退到导入别名
  const originalZ = gZ.name;
  const setA = await win.evaluate(({ appid, name }) => window.steamPicker.setAlias(appid, name), { appid: gZ.appid, name: '测试别名甲' });
  need('alias-manual-set', setA.ok && setA.detail?.game?.name === '测试别名甲' && setA.detail?.game?.displayAlias?.source === 'manual', { appid: gZ.appid, name: setA.detail?.game?.name });
  const aliasCsv = `appid,name_zh,source,confirmed\n${gZ.appid},导入别名乙,import,1\n999999999,不存在的游戏,import,1\n`;
  const aliasPreview = await win.evaluate((t) => window.steamPicker.previewAliasImport('csv', t), aliasCsv);
  need('alias-import-preview', aliasPreview.ok && aliasPreview.totalRows === 2 && aliasPreview.validRows === 1 && aliasPreview.errors.length >= 1, aliasPreview);
  const aliasImport = await win.evaluate((t) => window.steamPicker.importAliases('csv', t), aliasCsv);
  need('alias-import-result', aliasImport.ok && aliasImport.imported === 1 && aliasImport.skipped === 1 && aliasImport.updated === 0, aliasImport);
  const detailZ1 = await win.evaluate((appid) => window.steamPicker.getGameDetail(appid), gZ.appid);
  const manualRow = detailZ1.aliases.find((a) => a.nameZh === '测试别名甲');
  const importRow = detailZ1.aliases.find((a) => a.nameZh === '导入别名乙');
  need('alias-manual-priority', detailZ1.game.name === '测试别名甲' && manualRow?.isDisplay === true && importRow?.isDisplay === false, detailZ1.aliases.map((a) => `${a.nameZh}:${a.source}:${a.isDisplay}`));
  const exportCsv = await win.evaluate(() => window.steamPicker.exportAliases('csv'));
  const exportJson = await win.evaluate(() => window.steamPicker.exportAliases('json'));
  let exportJsonRows = [];
  try {
    exportJsonRows = JSON.parse(exportJson.content).aliases;
  } catch {
    exportJsonRows = [];
  }
  need(
    'alias-export-csv-json',
    exportCsv.ok && exportCsv.content.includes('导入别名乙') && exportCsv.content.includes(String(gZ.appid)) && exportJson.ok && exportJsonRows.some((r) => r.appid === gZ.appid && r.name_zh === '导入别名乙'),
    { csvCount: exportCsv.count, jsonCount: exportJsonRows.length, file: exportCsv.fileName },
  );
  const roundtrip = await win.evaluate((t) => window.steamPicker.previewAliasImport('csv', t), exportCsv.content);
  check('alias-export-roundtrip-preview', roundtrip.ok && roundtrip.validRows >= 1 && roundtrip.validRows === roundtrip.totalRows, { validRows: roundtrip.validRows, totalRows: roundtrip.totalRows });
  const delManual = await win.evaluate((id) => window.steamPicker.deleteAlias(id), manualRow.id);
  const detailZ2 = await win.evaluate((appid) => window.steamPicker.getGameDetail(appid), gZ.appid);
  need('alias-delete-manual-falls-back', delManual.ok && detailZ2.game.name === '导入别名乙' && detailZ2.aliases.some((a) => a.nameZh === '导入别名乙' && a.isDisplay), detailZ2.game.name);
  const importRow2 = detailZ2.aliases.find((a) => a.nameZh === '导入别名乙');
  const delImport = await win.evaluate((id) => window.steamPicker.deleteAlias(id), importRow2.id);
  const detailZ3 = await win.evaluate((appid) => window.steamPicker.getGameDetail(appid), gZ.appid);
  need('alias-delete-import-reverts', delImport.ok && detailZ3.aliases.length === 0 && detailZ3.game.name === originalZ, { before: originalZ, after: detailZ3.game.name, zhName: detailZ3.game.nameSchinese });

  // ================================================================ 9. 账号档案隔离
  section('9. 双账号档案隔离');
  const profile1Id = libC.profile.id;
  // 在档案 1 留下专属修改
  await win.evaluate(({ appid, patch }) => window.steamPicker.setUserState(appid, patch), { appid: gX.appid, patch: { blacklisted: true } });
  await win.evaluate(({ appid, name }) => window.steamPicker.setAlias(appid, name), { appid: gZ.appid, name: '档案一专属别名' });
  const snap2 = JSON.parse(reportText);
  snap2.steamid = '76561190000000002';
  snap2.apps = snap2.apps.slice(0, 1036);
  const snap2Text = JSON.stringify(snap2);
  const p2Preview = await win.evaluate((t) => window.steamPicker.previewSnapshot(t), snap2Text);
  need('profile2-preview', p2Preview.ok && p2Preview.targetExists === false && p2Preview.sameAsActive === false && p2Preview.appCount === 1036, { masked: p2Preview.steamidMasked, appCount: p2Preview.appCount });
  const imp2 = await win.evaluate((t) => window.steamPicker.importSnapshot(t), snap2Text);
  need('profile2-import-created-switched', imp2.ok && imp2.created === true && imp2.switchedProfile === true && imp2.profileId && imp2.profileId !== profile1Id, { profileId: imp2.profileId, created: imp2.created, switched: imp2.switchedProfile });
  const boot2 = await win.evaluate(() => window.steamPicker.getBootstrap());
  const lib2Profile = await win.evaluate(() => window.steamPicker.getLibrary());
  const meta2 = await win.evaluate(() => window.steamPicker.getPickerMeta());
  const gX2 = lib2Profile.games.find((g) => g.appid === gX.appid);
  const gZ2 = lib2Profile.games.find((g) => g.appid === gZ.appid);
  need(
    'profile2-isolated-data',
    boot2.profiles.length === 2 &&
      boot2.activeProfileId === imp2.profileId &&
      lib2Profile.stats.total === 1036 &&
      lib2Profile.stats.owned === 0 &&
      meta2.history.length === 0 &&
      gX2.blacklisted === false &&
      gZ2.name !== '档案一专属别名',
    { profiles: boot2.profiles.length, total: lib2Profile.stats.total, owned: lib2Profile.stats.owned, history: meta2.history.length, gXBlacklisted: gX2.blacklisted, gZName: gZ2.name },
  );
  await win.evaluate((id) => window.steamPicker.switchProfile(id), profile1Id);
  const libBack1 = await win.evaluate(() => window.steamPicker.getLibrary());
  const metaBack1 = await win.evaluate(() => window.steamPicker.getPickerMeta());
  const gX1 = libBack1.games.find((g) => g.appid === gX.appid);
  const gZ1 = libBack1.games.find((g) => g.appid === gZ.appid);
  need(
    'profile1-intact-after-switch-back',
    libBack1.profile.id === profile1Id && libBack1.stats.total === expPreview.total && gX1.blacklisted === true && gZ1.name === '档案一专属别名' && metaBack1.history.length === historyB.length + apiDrawsCount,
    { profileId: libBack1.profile.id, total: libBack1.stats.total, gXBlacklisted: gX1.blacklisted, gZName: gZ1.name, history: metaBack1.history.length },
  );
  const delP2 = await win.evaluate((id) => window.steamPicker.deleteProfile(id), imp2.profileId);
  const boot3 = await win.evaluate(() => window.steamPicker.getBootstrap());
  check('profile2-deleted', delP2.profiles.length === 1 && boot3.profiles.length === 1 && boot3.activeProfileId === profile1Id, { profiles: boot3.profiles.length });
  // 清理档案 1 的测试状态
  await win.evaluate(({ appid, patch }) => window.steamPicker.setUserState(appid, patch), { appid: gX.appid, patch: { blacklisted: false } });
  await win.evaluate(({ appid }) => window.steamPicker.setAlias(appid, ''), { appid: gZ.appid });
  const libRestored = await win.evaluate(() => window.steamPicker.getLibrary());
  need('profile1-cleanup', libRestored.games.find((g) => g.appid === gX.appid).blacklisted === false && libRestored.games.find((g) => g.appid === gZ.appid).name !== '档案一专属别名', '测试状态已清理');

  // ================================================================ 10. 游戏库页面 / 详情抽屉 / 封面缓存
  section('10. 游戏库页面 / 详情抽屉 / 封面缓存');
  try {
    await win.locator('[data-testid="nav-library"]').click();
    await win.locator('[data-testid="library-page"]').waitFor({ state: 'visible', timeout: 10000 });
    await win.locator('[data-testid^="game-card-"]').first().waitFor({ state: 'visible', timeout: 10000 });
    const statsText = await win.locator('[data-testid="library-stats"]').innerText();
    need('library-stats-ui', statsText.includes('总应用') && statsText.includes(String(expPreview.total)) && statsText.includes(String(expPreview.owned + expPreview.familyPlayable)), statsText.replace(/\s+/g, ' ').slice(0, 160));
    await win.locator('[data-testid="library-search"]').fill('220');
    await win.locator('[data-testid="game-card-220"]').waitFor({ state: 'visible', timeout: 10000 });
    await win.locator('[data-testid="game-card-220"]').click();
    await win.locator('.drawer').waitFor({ state: 'visible', timeout: 10000 });
    const drawerText = await win.locator('.drawer').innerText();
    need('library-detail-drawer', drawerText.length > 20 && drawerText.includes('220'), drawerText.split('\n').slice(0, 3).join(' | '));
    await sleep(1200);
    await shot('08-library-detail.png');
    await win.locator('.drawer-close').click();
    await win.locator('.drawer').waitFor({ state: 'hidden', timeout: 10000 });
    await win.locator('[data-testid="library-search"]').fill('');
    await win.locator('[data-testid^="game-card-"]').first().waitFor({ state: 'visible', timeout: 10000 });
    await sleep(2500);
    await shot('09-library.png');
    const coverStats = await win.evaluate(() => window.steamPicker.getCoverStats());
    metrics.coverCache = coverStats;
    check('cover-cache-stats-api', typeof coverStats.files === 'number' && typeof coverStats.bytes === 'number', coverStats);
  } catch (error) {
    check('library-page-step', false, error.message);
  }

  // ================================================================ 11. Steam 登录窗口 spike
  section('11. 内嵌 Steam 登录窗口 spike（不输入任何凭据）');
  if (skipSteamLogin) {
    check('steam-login-spike-skipped', true, 'SMOKE_SKIP_STEAM_LOGIN=1');
  } else {
    try {
      await win.locator('[data-testid="nav-sync"]').click();
      await win.locator('[data-testid="steam-status"]').waitFor({ state: 'visible', timeout: 10000 });
      const allowedPage = (u) => /^https:\/\/(store\.steampowered\.com|help\.steampowered\.com|steamcommunity\.com)(\/|$)/.test(u);
      let loginWin = null;
      let loginUrl = '';
      let loginTitle = '';
      let readyState = '';
      let scriptInjected = false;
      let pageOk = false;
      let lastError = '';
      let attempts = 0;
      let statusDuring = null;
      // Steam 商店在本机网络下偶发不可达：失败时重新打开一次；仍不可达则记为环境告警而非失败
      for (let attempt = 1; attempt <= 2 && !pageOk; attempt++) {
        attempts = attempt;
        if (attempt > 1) {
          await win.evaluate(() => window.steamPicker.steamLogout());
          await sleep(2000);
          lastError = '';
        }
        const winPromise = app.waitForEvent('window', { timeout: 30000 });
        const statusOpen = await win.evaluate(() => window.steamPicker.steamOpenLogin());
        if (attempt === 1) {
          need('steam-login-window-opened', statusOpen.windowOpen === true, { state: statusOpen.state });
        }
        loginWin = await winPromise.catch(() => null);
        if (!loginWin) {
          lastError = '未捕获到登录窗口';
          continue;
        }
        const deadline = Date.now() + 30000;
        while (Date.now() < deadline) {
          statusDuring = await win.evaluate(() => window.steamPicker.steamGetStatus());
          loginUrl = loginWin.url();
          try {
            readyState = await loginWin.evaluate(() => document.readyState);
          } catch {
            readyState = '';
          }
          loginTitle = await loginWin.title().catch(() => '');
          if (statusDuring.state === 'error') {
            lastError = statusDuring.message || 'Steam 页面加载失败';
            break;
          }
          if (allowedPage(loginUrl) && loginTitle && (readyState === 'interactive' || readyState === 'complete')) {
            pageOk = true;
            break;
          }
          await sleep(500);
        }
        if (!pageOk && !lastError) lastError = `等待 Steam 页面超时（url=${loginUrl}，readyState=${readyState}）`;
        if (pageOk) {
          // 主进程在 did-finish-load / 轮询时自动注入页面脚本；等它出现以验证注入链路
          const injectDeadline = Date.now() + 12000;
          while (Date.now() < injectDeadline && !scriptInjected) {
            try {
              scriptInjected = await loginWin.evaluate(
                () => typeof window.__steamPickerRunFamilySync === 'function' && typeof window.__steamPickerDetectPage === 'function',
              );
            } catch {
              scriptInjected = false;
            }
            if (!scriptInjected) await sleep(500);
          }
          await sleep(1000);
          loginUrl = loginWin.url();
          loginTitle = await loginWin.title().catch(() => '');
        } else {
          try {
            await loginWin.screenshot({ path: path.join(artifactsDir, `10-steam-login-attempt${attempt}-failed.png`) });
          } catch {
            /* ignore */
          }
        }
      }
      statusDuring = await win.evaluate(() => window.steamPicker.steamGetStatus());
      metrics.steamLoginSpike = {
        attempts,
        windowOpen: statusDuring.windowOpen,
        state: statusDuring.state,
        url: loginUrl,
        title: loginTitle,
        readyState,
        pageOk,
        scriptInjected,
        networkError: pageOk ? undefined : lastError,
      };
      if (pageOk) {
        check('steam-login-window-loaded', true, { url: loginUrl, title: loginTitle, readyState, attempts });
        check('steam-login-script-injected', scriptInjected, { scriptInjected, attempts });
        try {
          await loginWin.screenshot({ path: path.join(artifactsDir, '10-steam-login-window.png') });
        } catch {
          /* ignore */
        }
      } else {
        warnings.push(`内嵌 Steam 登录页本次未加载成功（环境网络问题，未判为代码失败；窗口创建/关闭清理仍已验证）：${lastError}`);
        console.log(`WARN  内嵌 Steam 登录页未加载成功（环境网络问题，不判失败）：${lastError}`);
      }
      const statusAfter = await win.evaluate(() => window.steamPicker.steamLogout());
      need('steam-logout-cleans', statusAfter.windowOpen === false && statusAfter.state === 'idle', statusAfter);
    } catch (error) {
      check('steam-login-spike-step', false, error.message);
      try {
        await win.evaluate(() => window.steamPicker.steamLogout());
      } catch {
        /* ignore */
      }
    }
  }

  // ================================================================ 12. 渲染进程错误
  section('12. 渲染进程日志');
  metrics.expectedCoverFallbacks = expectedCoverFallbacks.length;
  if (expectedCoverFallbacks.length > 0) {
    console.log(`预期内封面回退 ${expectedCoverFallbacks.length} 次（steamcover:// 404 → 占位图）：${expectedCoverFallbacks.map((f) => f.url).join(', ')}`);
  }
  check('renderer-no-errors', rendererErrors.length === 0, rendererErrors.length === 0 ? '无非预期 console.error / pageerror' : rendererErrors.slice(0, 6));
  check('cover-fallback-ui', true, { expectedCoverFallbacks: expectedCoverFallbacks.length });
}

// ------------------------------------------------------------------ 收尾
let exitCode = 0;
try {
  await main();
} catch (error) {
  fatalError = error instanceof Error ? error.stack || error.message : String(error);
  console.error('\nFATAL:', fatalError);
  check('fatal', false, error instanceof Error ? error.message : String(error));
} finally {
  try {
    if (app) {
      await Promise.race([app.close(), sleep(8000)]);
      const proc = app.process();
      if (proc && proc.exitCode === null) proc.kill();
    }
  } catch {
    /* ignore */
  }
  try {
    if (process.env.SMOKE_KEEP !== '1') fs.rmSync(userData, { recursive: true, force: true });
  } catch {
    /* ignore */
  }
  const failed = checks.filter((c) => !c.ok);
  const passed = checks.length - failed.length;
  exitCode = failed.length === 0 && !fatalError ? 0 : 1;
  const summary = {
    startedAt,
    durationMs: Date.now() - t0,
    ok: exitCode === 0,
    passed,
    failed: failed.length,
    checks,
    metrics,
    warnings,
    rendererErrors,
    expectedCoverFallbacks,
    fatalError,
    artifactsDir,
    mainStderrTail: mainStderr.join('').slice(-2000),
  };
  fs.mkdirSync(artifactsDir, { recursive: true });
  fs.writeFileSync(path.join(artifactsDir, 'summary.json'), JSON.stringify(summary, null, 2), 'utf8');
  console.log('\n================ SMOKE SUMMARY ================');
  console.log(`${exitCode === 0 ? 'OK' : 'FAILED'}  passed=${passed} failed=${failed.length}  duration=${((Date.now() - t0) / 1000).toFixed(1)}s`);
  if (failed.length > 0) {
    for (const f of failed) console.log(`  FAIL [${f.section}] ${f.id}: ${fmtDetail(f.detail)}`);
  }
  if (warnings.length > 0) {
    for (const w of warnings) console.log(`  WARN ${w}`);
  }
  console.log(`artifacts: ${artifactsDir}`);
  console.log(`userData kept: ${process.env.SMOKE_KEEP === '1' ? userData : '(已删除)'}`);
  console.log(JSON.stringify({ metrics, rendererErrors }, null, 2));
  process.exit(exitCode);
}
