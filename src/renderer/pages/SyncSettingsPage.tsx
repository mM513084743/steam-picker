import { AssistantPanel } from '../components/AssistantPanel';
import { DiagnosticButton } from '../components/DiagnosticReport';
import { diagnosticLimit } from '../../shared/diagnostics';
import { BrowserLibrary } from '../components/BrowserLibrary';
import { ImageSettings } from './ImageSync';
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Database,
  Download,
  EyeOff,
  FileCode2,
  FileUp,
  FolderOpen,
  Globe,
  HardDrive,
  Info,
  KeyRound,
  Languages,
  Loader2,
  RefreshCw,
  Save,
  Settings2,
  ShieldCheck,
  Sparkles,
  Tags,
  Trash2,
  Upload,
  Users,
  Wifi,
} from 'lucide-react';
import type {
  AliasExportResult,
  AliasImportPreview,
  AliasImportResult,
  BootstrapData,
  InstallSummary,
  LibraryResponse,
  LocalSteamAccount,
  NetworkDiagnosticResult,
  OneClickSyncProgress,
  OneClickSyncResult,
  OwnedSyncSummary,
  ProfileSummary,
  ProxyMode,
  TagSyncProgress,
  TagSyncSummary,
} from '../../shared/types';
import { cleanError, getApi } from '../api';
import { copyText, downloadText, formatDateTime, formatIso, maskSteamId, storeTypeLabel } from '../lib/format';
import { FallbackScriptsCard } from '../components/FallbackScriptsCard';
import { HelpTip } from '../components/HelpTip';
import { SnapshotImporter } from '../components/SnapshotImporter';
import { SteamPanel } from '../components/SteamPanel';
import { useToast } from '../components/Toast';

// ------------------------------------------------------------------ 通用外壳

function Section({
  id,
  icon,
  title,
  subtitle,
  children,
  right,
}: {
  id: string;
  icon: ReactNode;
  title: string;
  subtitle?: ReactNode;
  children: ReactNode;
  right?: ReactNode;
}) {
  return (
    <section className="card settings-section" id={id} data-testid={`section-${id}`}>
      <div className="section-head">
        <div className="section-title">
          <span className="section-icon">{icon}</span>
          <div>
            <h2>
              {title}
              {subtitle && (
                <HelpTip label={`${title}说明`} title={title}>
                  {typeof subtitle === 'string' ? <p>{subtitle}</p> : subtitle}
                </HelpTip>
              )}
            </h2>
          </div>
        </div>
        {right}
      </div>
      <div className="section-body">{children}</div>
    </section>
  );
}

// -------------------------------------------------------------- 账号档案

function sourceLabel(source: string | null): string {
  if (source === 'embedded') return '内嵌 Steam 登录同步';
  if (source === 'browser_owned') return '浏览器导入个人游戏库';
  if (source === 'import') return '导入游戏库文件';
  if (source === 'db_export') return '导入本地档案快照';
  if (source === 'web_api') return 'Steam Web API 直连';
  if (source === 'local_vdf') return '本机 Steam 免登录建库';
  return source ?? '—';
}

function OneClickHubPanel({
  boot,
  library,
  localAccounts,
  onChanged,
}: {
  boot: BootstrapData;
  library: LibraryResponse | null;
  localAccounts: LocalSteamAccount[];
  onChanged: () => Promise<void> | void;
}) {
  const api = getApi();
  const notify = useToast();
  const [running, setRunning] = useState(false);
  const [syncingHidden, setSyncingHidden] = useState(false);
  const [quickBusyId, setQuickBusyId] = useState<string | null>(null);
  const [progress, setProgress] = useState<OneClickSyncProgress | null>(null);
  const [result, setResult] = useState<OneClickSyncResult | null>(null);
  const syncHiddenEnabled = boot.settings.syncHiddenGames !== false;

  useEffect(() => {
    return api.onOneClickProgress((p) => setProgress(p));
  }, [api]);

  const runOneClick = async () => {
    if (running) return;
    setRunning(true);
    setResult(null);
    setProgress({ step: 'library', stepIndex: 1, totalSteps: 5, message: '正在启动一键同步……' });
    try {
      const res = await api.oneClickSync();
      setResult(res);
      if (res.ok) {
        notify(
          `一键同步完成：新增游戏 ${res.addedGames} 款、匹配安装 ${res.installedMatched} 款、补齐标签 ${res.tagsSucceeded} 款、本地封面复用 ${res.localCoversReused} 张`,
          'success',
        );
      } else {
        notify(res.error ?? '一键同步未完成', 'error');
      }
      await onChanged();
    } catch (err) {
      notify(cleanError(err), 'error');
    } finally {
      setRunning(false);
    }
  };

  const runQuickLocal = async (token: string) => {
    if (quickBusyId || running) return;
    setQuickBusyId(token);
    try {
      const res = await api.localQuickSync(token, syncHiddenEnabled);
      if (res.ok) {
        notify(res.message ?? '本机免登录建库完成', 'success');
        await onChanged();
      } else {
        notify(res.error ?? '本机免登录建库失败', 'error');
      }
    } catch (err) {
      notify(cleanError(err), 'error');
    } finally {
      setQuickBusyId(null);
    }
  };

  const runSyncHiddenNow = async () => {
    if (syncingHidden || !boot.activeProfile) return;
    setSyncingHidden(true);
    try {
      const res = await api.syncHiddenGames();
      if (res.ok) {
        notify(res.message ?? '隐藏游戏同步完成', 'success');
        await onChanged();
      } else {
        notify(res.error ?? '同步隐藏游戏失败', 'error');
      }
    } catch (err) {
      notify(cleanError(err), 'error');
    } finally {
      setSyncingHidden(false);
    }
  };

  const toggleSyncHidden = async (checked: boolean) => {
    try {
      await api.updateSettings({ syncHiddenGames: checked });
      await onChanged();
    } catch (err) {
      notify(cleanError(err), 'error');
    }
  };

  const stats = library?.stats;
  const stepPct = progress ? Math.round((progress.stepIndex / Math.max(1, progress.totalSteps)) * 100) : 0;

  return (
    <Section
      id="one-click"
      icon={<Sparkles size={18} />}
      title="一键同步中心"
      subtitle="会用本机保留的 Steam 登录状态或当前档案的 API Key 联网更新游戏库，扫描安装、隐藏游戏和封面，补齐标签与中文名。请先核对当前账号。"
      right={
        <button
          type="button"
          className="btn btn-primary"
          data-testid="one-click-sync-button"
          disabled={running}
          onClick={() => void runOneClick()}
        >
          {running ? <Loader2 size={15} className="spin" /> : <Sparkles size={15} />}
          {running ? '正在同步……' : '一键同步'}
        </button>
      }
    >
      <div className="info-row">
        <div className="info-pill">
          <span className="muted">当前账号档案</span>
          <strong>{boot.activeProfile ? maskSteamId(boot.activeProfile.steamid) : '尚未建立'}</strong>
        </div>
        <div className="info-pill">
          <span className="muted">可玩 / 已安装</span>
          <strong>{stats ? `${stats.playable} / ${stats.installedPlayable}` : '—'}</strong>
        </div>
        <div className="info-pill">
          <span className="muted">标签 / 中文名覆盖</span>
          <strong>{stats ? `${stats.tagsSynced}/${stats.total} · 中文 ${stats.zhName}` : '—'}</strong>
        </div>
        <div className="info-pill">
          <span className="muted">网络模式</span>
          <strong>
            {boot.settings.proxyMode === 'custom'
              ? '自定义代理'
              : boot.settings.proxyMode === 'direct'
                ? '强制直连'
                : '跟随系统代理'}
          </strong>
        </div>
      </div>

      <div className="row gap-8 wrap align-center">
        <label className="check-row" style={{ margin: 0 }}>
          <input
            type="checkbox"
            checked={syncHiddenEnabled}
            onChange={(e) => void toggleSyncHidden(e.target.checked)}
          />
          <span>自动把本机 Steam 客户端中的「隐藏游戏」同步进抽卡排除名单</span>
        </label>
        {boot.activeProfile && (
          <button
            type="button"
            className="btn btn-secondary btn-sm"
            data-testid="sync-hidden-button"
            disabled={syncingHidden || running}
            onClick={() => void runSyncHiddenNow()}
          >
            {syncingHidden ? <Loader2 size={13} className="spin" /> : <EyeOff size={13} />}
            立即同步隐藏游戏
          </button>
        )}
      </div>

      {localAccounts.length > 0 && (
        <div className="summary-box" data-testid="local-accounts-box">
          <div className="row gap-8 wrap align-center" style={{ justifyContent: 'space-between' }}>
            <div>
              <strong>本机检测到 {localAccounts.length} 个 Steam 账号，可免登录建库</strong>
              <HelpTip label="本机账号读取说明" title="免登录建库">
                <p>只读取所选账号的本机 Steam 记录，无需密码。请先核对昵称和账号尾号。</p>
              </HelpTip>
            </div>
          </div>
          <div className="row gap-8 wrap" style={{ marginTop: 8 }}>
            {localAccounts.map((acc) => (
              <button
                key={acc.token}
                type="button"
                className="btn btn-secondary btn-sm"
                data-testid={`local-quick-${acc.token}`}
                disabled={quickBusyId !== null || running}
                onClick={() => void runQuickLocal(acc.token)}
              >
                {quickBusyId === acc.token ? <Loader2 size={13} className="spin" /> : <HardDrive size={13} />}
                {acc.personaName}（{acc.steamidMasked}）
              </button>
            ))}
          </div>
        </div>
      )}

      {(running || (progress && progress.step !== 'done')) && (
        <div className="progress-box" data-testid="one-click-progress">
          <div className="progress-head">
            <span>{progress?.message ?? '正在同步……'}</span>
            <span className="muted small">{stepPct}%</span>
          </div>
          <div className="progress-track">
            <div className="progress-fill" style={{ width: `${Math.max(10, stepPct)}%` }} />
          </div>
        </div>
      )}

      {result && (
        <div className={`summary-box ${result.ok ? 'summary-ok' : 'summary-bad'}`} data-testid="one-click-summary">
          <div className="row gap-8 align-center">
            {result.ok ? <CheckCircle2 size={17} className="text-green" /> : <AlertTriangle size={17} className="text-red" />}
            <strong>{result.ok ? result.libraryMessage : result.error ?? '一键同步未完成'}</strong>
          </div>
          {result.ok && (
            <div className="summary-grid" style={{ marginTop: 8 }}>
              <div>
                <span className="muted small">新增游戏</span>
                <strong>{result.addedGames} 款</strong>
              </div>
              <div>
                <span className="muted small">本机已安装匹配</span>
                <strong>{result.installedMatched} 款</strong>
              </div>
              <div>
                <span className="muted small">新排除隐藏游戏</span>
                <strong>{result.hiddenSynced} 款</strong>
              </div>
              <div>
                <span className="muted small">本次补齐标签/中文名</span>
                <strong>
                  {result.tagsSucceeded} 款{result.tagsFailed > 0 ? `（失败 ${result.tagsFailed}）` : ''}
                </strong>
              </div>
              <div>
                <span className="muted small">复用本机 Steam 封面</span>
                <strong>{result.localCoversReused} 张</strong>
              </div>
            </div>
          )}
          {result.warnings.length > 0 && (
            <div className="muted small" style={{ marginTop: 6 }}>
              {result.warnings.join('；')}
            </div>
          )}
        </div>
      )}
    </Section>
  );
}

function ProfilePanel({
  boot,
  onSwitchProfile,
  onDeleteProfile,
  onSetTrust,
}: {
  boot: BootstrapData;
  onSwitchProfile: (id: number) => Promise<void> | void;
  onDeleteProfile: (id: number) => Promise<void> | void;
  onSetTrust: (profileId: number, trusted: boolean) => Promise<void> | void;
}) {
  const [busyId, setBusyId] = useState<number | null>(null);
  const active = boot.activeProfile;

  const run = async (id: number, fn: () => Promise<void> | void) => {
    if (busyId !== null) return;
    setBusyId(id);
    try {
      await fn();
    } finally {
      setBusyId(null);
    }
  };

  return (
    <Section
      id="profile"
      icon={<Users size={18} />}
      title="账号档案"
      subtitle="每个 Steam 账号对应独立档案：游戏、别名、永久排除、已通关和抽卡历史完全隔离，切换账号不会混在一起。"
    >
      {boot.profiles.length === 0 ? (
        <div className="muted">还没有账号档案。请在下方导入游戏库文件，或通过 Steam 登录同步。</div>
      ) : (
        <div className="profile-list">
          {boot.profiles.map((p: ProfileSummary) => (
            <div key={p.id} className={`profile-card ${p.isActive ? 'active' : ''}`} data-testid={`profile-card-${p.steamid}`}>
              <div className="profile-card-head">
                <div>
                  <div className="profile-id">
                    {maskSteamId(p.steamid)}
                    {p.isActive && <span className="badge badge-owned">当前档案</span>}
                    {p.playtimeTrusted && <span className="badge badge-ok">家庭时长算作我的</span>}
                  </div>
                  <div className="muted small">
                    Steam 家庭 {p.familyGroupId || '—'} · {p.gameCount} 款游戏 / {p.playableCount} 款可玩 · 最近同步{' '}
                    {formatDateTime(p.lastSyncedAt)}（{sourceLabel(p.lastSyncSource)}）
                  </div>
                </div>
                <div className="row gap-8">
                  {!p.isActive && (
                    <button
                      type="button"
                      className="btn btn-primary btn-sm"
                      disabled={busyId !== null}
                      onClick={() => void run(p.id, () => onSwitchProfile(p.id))}
                    >
                      切换到此档案
                    </button>
                  )}
                  <button
                    type="button"
                    className="btn btn-danger-ghost btn-sm"
                    disabled={busyId !== null}
                    title="删除档案及其别名、标记与抽卡历史（不影响 Steam 账号）"
                    onClick={() => void run(p.id, () => onDeleteProfile(p.id))}
                  >
                    <Trash2 size={13} /> 删除
                  </button>
                </div>
              </div>
              {p.isActive && (
                <div className="trust-row">
                  <label className="check-row">
                    <input
                      type="checkbox"
                      data-testid="trust-playtime-toggle"
                      checked={p.playtimeTrusted}
                      disabled={busyId !== null}
                      onChange={(event) => {
                        const checked = event.target.checked;
                        void run(p.id, () => onSetTrust(p.id, checked));
                      }}
                    />
                    <strong>把家庭共享时长算作我的</strong>
                  </label>
                  <HelpTip label="家庭共享时长说明" title="把家庭共享时长算作我的">
                    <p>把家庭共享游戏的游玩时长直接当作你本人的时长。</p>
                    <p>默认关闭，家庭共享游戏的时长视为“未知”，不参与“没玩过 / 少于 2 小时”筛选。确认这些时长就是你自己玩的再打开。</p>
                  </HelpTip>
                </div>
              )}
            </div>
          ))}
        </div>
      )}
      {active && (
        <div className="muted small">
          当前档案：{maskSteamId(active.steamid)} · 档案创建于 {formatDateTime(active.createdAt)} · 游戏库文件导出时间{' '}
          {formatIso(active.familyExportedAt)}
        </div>
      )}
    </Section>
  );
}

// ---------------------------------------------------------- 快照导入

function SnapshotPanel({
  boot,
  library,
  onChanged,
}: {
  boot: BootstrapData;
  library: LibraryResponse | null;
  onChanged: () => Promise<void> | void;
}) {
  return (
    <Section
      id="snapshot"
      icon={<FileUp size={18} />}
      title="游戏库文件导入"
      subtitle="导入前先预览差异与账号归属；同一 Steam 账号更新同一档案，不同账号新建或切换独立档案。"
    >
      {boot.activeProfile && library && (
        <div className="info-row">
          <div className="info-pill">
            <span className="muted">当前档案</span>
            <strong>{maskSteamId(boot.activeProfile.steamid)}</strong>
          </div>
          <div className="info-pill">
            <span className="muted">文件导出时间</span>
            <strong>{formatIso(boot.activeProfile.familyExportedAt)}</strong>
          </div>
          <div className="info-pill">
            <span className="muted">游戏 / 可玩</span>
            <strong>
              {library.stats.total} / {library.stats.playable}
            </strong>
          </div>
          <div className="info-pill">
            <span className="muted">Steam 家庭</span>
            <strong>{boot.activeProfile.familyGroupId || '—'}</strong>
          </div>
        </div>
      )}
      <SnapshotImporter onImported={onChanged} />
    </Section>
  );
}

// ---------------------------------------------------------- 别名批量导入导出

function AliasPanel({ boot, onChanged }: { boot: BootstrapData; onChanged: () => Promise<void> | void }) {
  const api = getApi();
  const notify = useToast();
  const hasProfile = !!boot.activeProfile;
  const [format, setFormat] = useState<'csv' | 'json'>('csv');
  const [text, setText] = useState('');
  const [fileName, setFileName] = useState('');
  const [preview, setPreview] = useState<AliasImportPreview | null>(null);
  const [result, setResult] = useState<AliasImportResult | null>(null);
  const [importing, setImporting] = useState(false);
  const [exportResult, setExportResult] = useState<AliasExportResult | null>(null);
  const fileRef = useRef<HTMLInputElement | null>(null);

  const revision = useRef(0);
  const exportRevision = useRef(0);
  useEffect(() => () => { revision.current++; exportRevision.current++; }, []);
  const invalidate = () => {
    revision.current++;
    setPreview(null);
    setResult(null);
  };
  const resetImport = () => {
    revision.current++;
    setText('');
    setFileName('');
    setPreview(null);
    setResult(null);
    if (fileRef.current) fileRef.current.value = '';
  };

  const readFile = async (file: File | undefined | null) => {
    if (!file) return;
    if (file.size > 5 * 1024 * 1024) {
      notify('文件过大（上限 5 MB）', 'error');
      return;
    }
    invalidate();
    const reading = revision.current;
    const content = await file.text();
    if (revision.current !== reading) return;
    const guessed: 'csv' | 'json' = /\.json$/i.test(file.name) || content.trim().startsWith('[') || content.trim().startsWith('{') ? 'json' : 'csv';
    setFormat(guessed);
    setText(content);
    setFileName(file.name);
    setPreview(null);
    setResult(null);
  };

  const runPreview = async () => {
    if (!hasProfile) {
      notify('请先导入游戏库文件', 'error');
      return;
    }
    if (!text.trim()) {
      notify('请先选择文件或粘贴 CSV / JSON 内容', 'error');
      return;
    }
    try {
      const requested = ++revision.current;
      const p = await api.previewAliasImport(boot.activeProfile!.id, format, text);
      if (revision.current !== requested) return;
      setPreview(p);
      setResult(null);
    } catch (error) {
      notify(cleanError(error), 'error');
    }
  };

  const runImport = async () => {
    if (!hasProfile || importing || !preview?.ok || !preview.token) return;
    setImporting(true);
    try {
      const requested = ++revision.current;
      const res = await api.importAliases(boot.activeProfile!.id, format, text, preview.token);
      if (revision.current !== requested) return;
      setPreview(null);
      setResult(res);
      if (res.ok) {
        notify(
          `别名导入完成：新增 ${res.imported}，更新 ${res.updated}，跳过 ${res.skipped}，保留手动显示别名 ${res.keptManual}`,
          'success',
        );
        await onChanged();
      } else {
        notify(res.errors[0] ?? '没有导入任何别名', 'error');
      }
    } catch (error) {
      notify(cleanError(error), 'error');
    } finally {
      setImporting(false);
    }
  };

  const runExport = async (fmt: 'csv' | 'json') => {
    if (!hasProfile) {
      notify('请先导入游戏库文件', 'error');
      return;
    }
    try {
      const requested = ++exportRevision.current;
      const res = await api.exportAliases(boot.activeProfile!.id, fmt);
      if (exportRevision.current !== requested) return;
      if (res.ok && res.content !== undefined) {
        setExportResult(res);
        notify(`已生成 ${res.count ?? 0} 行别名（${fmt.toUpperCase()}）`, res.count ? 'success' : 'info');
      } else {
        notify(res.error ?? '导出失败', 'error');
      }
    } catch (error) {
      notify(cleanError(error), 'error');
    }
  };

  return (
    <Section
      id="aliases"
      icon={<Languages size={18} />}
      title="别名批量导入 / 导出"
      subtitle="为没有官方中文名的游戏补充常用中文译名；支持 CSV 与 JSON，手动别名永远优先且不会被批量导入覆盖。"
    >
      <div className="alias-grid">
        <div className="alias-col">
          <h3>
            <FileUp size={15} /> 批量导入
            <HelpTip label="批量导入格式说明" title="CSV / JSON 导入格式">
              <p>CSV 表头需包含 <code>appid,name_zh</code>（可选 <code>source,confirmed</code>）；也可用导出文件直接编辑后再导入。</p>
              <p>JSON 为对象数组 <code>[{'{'}"appid": 220, "name_zh": "半衰期2"{'}'}]</code> 或 <code>{'{'}"aliases": [...]{'}'}</code>。</p>
              <p>仅导入当前档案中存在的 AppID，其余行会被跳过；<code>source</code> 可为 <code>import</code>（默认）或 <code>community</code>。</p>
            </HelpTip>
          </h3>
          <input
            ref={fileRef}
            type="file"
            accept=".csv,.json,.txt,text/csv,application/json"
            className="hidden-input"
            data-testid="alias-file-input"
            onChange={(event) => {
              void readFile(event.target.files?.[0]);
              event.target.value = '';
            }}
          />
          <div className="row gap-8 wrap">
            <button type="button" className="btn btn-secondary btn-sm" onClick={() => fileRef.current?.click()}>
              <Upload size={14} /> 选择 CSV / JSON 文件
            </button>
            <div className="segmented segmented-sm" role="group" aria-label="导入格式">
              <button
                type="button"
                className={`segmented-item ${format === 'csv' ? 'active' : ''}`}
                onClick={() => { invalidate(); setFormat('csv'); }}
              >
                CSV
              </button>
              <button
                type="button"
                className={`segmented-item ${format === 'json' ? 'active' : ''}`}
                onClick={() => { invalidate(); setFormat('json'); }}
              >
                JSON
              </button>
            </div>
            {fileName && <span className="muted small">已载入：{fileName}</span>}
          </div>
          <textarea
            className="textarea alias-textarea"
            rows={5}
            data-testid="alias-import-text"
            placeholder={'appid,name_zh,source,confirmed\n220,半衰期2,import,1\n1145360,黑帝斯,import,1'}
            value={text}
            onChange={(event) => {
              invalidate();
              setText(event.target.value);
            }}
          />
          <div className="row gap-8 wrap">
            <button
              type="button"
              className="btn btn-secondary"
              data-testid="alias-preview-button"
              disabled={!text.trim() || !hasProfile}
              onClick={() => void runPreview()}
            >
              校验并预览
            </button>
            <button
              type="button"
              className="btn btn-primary"
              data-testid="alias-import-button"
              disabled={!preview?.ok || !preview.token || !hasProfile || importing}
              onClick={() => void runImport()}
            >
              {importing ? <Loader2 size={15} className="spin" /> : <FileUp size={15} />}
              导入别名
            </button>
            {text && (
              <button type="button" className="btn btn-ghost" onClick={resetImport}>
                清空
              </button>
            )}
          </div>

          {preview && (
            <div className={`preview-box ${preview.ok ? '' : 'preview-box-bad'}`} data-testid="alias-preview">
              <div className="row gap-8 align-center">
                {preview.ok ? <CheckCircle2 size={15} className="text-green" /> : <AlertTriangle size={15} className="text-amber" />}
                <strong>
                  校验结果：共解析 {preview.totalRows} 行，其中 {preview.validRows} 行可导入到当前档案
                </strong>
              </div>
              {preview.sample.length > 0 && (
                <div className="sample-list">
                  {preview.sample.map((s) => (
                    <span key={s.appid} className="sample-pill">
                      {s.appid} → {s.nameZh}
                    </span>
                  ))}
                  {preview.validRows > preview.sample.length && (
                    <span className="muted small">…等 {preview.validRows} 行</span>
                  )}
                </div>
              )}
              {preview.errors.length > 0 && (
                <ul className="error-list">
                  {preview.errors.slice(0, 8).map((err, index) => (
                    <li key={index}>{err}</li>
                  ))}
                  {preview.errors.length > 8 && <li>…以及另外 {preview.errors.length - 8} 条提示</li>}
                </ul>
              )}
            </div>
          )}

          {result && (
            <div className={`preview-box ${result.ok ? '' : 'preview-box-bad'}`} data-testid="alias-result">
              <div className="row gap-8 align-center">
                {result.ok ? <CheckCircle2 size={15} className="text-green" /> : <AlertTriangle size={15} className="text-amber" />}
                <strong>
                  {result.ok ? '导入完成' : '未导入任何别名'}：新增 {result.imported} · 更新 {result.updated} · 跳过{' '}
                  {result.skipped} · 保留手动显示别名 {result.keptManual}（共 {result.totalRows} 行有效记录）
                </strong>
              </div>
              {result.errors.length > 0 && (
                <ul className="error-list">
                  {result.errors.slice(0, 8).map((err, index) => (
                    <li key={index}>{err}</li>
                  ))}
                </ul>
              )}
            </div>
          )}
        </div>

        <div className="alias-col">
          <h3>
            <Download size={15} /> 导出全部别名
            <HelpTip label="别名导出隐私说明" title="分享前请核对">
              <p>导出的游戏编号、原名和别名可能透露库存或私人备注。请先核对预览。CSV 可用 Excel 打开。</p>
              <p>复制后请留意剪贴板历史和跨设备同步。</p>
            </HelpTip>
          </h3>
          <div className="row gap-8 wrap">
            <button
              type="button"
              className="btn btn-secondary"
              data-testid="alias-export-csv"
              disabled={!hasProfile}
              onClick={() => void runExport('csv')}
            >
              <Download size={14} /> 导出 CSV
            </button>
            <button
              type="button"
              className="btn btn-secondary"
              data-testid="alias-export-json"
              disabled={!hasProfile}
              onClick={() => void runExport('json')}
            >
              <Download size={14} /> 导出 JSON
            </button>
          </div>
          {exportResult && exportResult.ok && exportResult.content !== undefined && (
            <div className="preview-box" data-testid="alias-export-result">
              <div className="row gap-8 align-center wrap">
                <strong>
                  {exportResult.fileName} · {exportResult.count} 行
                </strong>
                <button
                  type="button"
                  className="btn btn-secondary btn-sm"
                  onClick={() => {
                    void copyText(exportResult.content ?? '').then((ok) =>
                      notify(ok ? '已复制导出内容' : '复制失败，请手动选择文本复制', ok ? 'success' : 'error'),
                    );
                  }}
                >
                  复制内容
                </button>
                <button
                  type="button"
                  className="btn btn-primary btn-sm"
                  onClick={() =>
                    downloadText(
                      exportResult.fileName ?? 'steam-aliases.csv',
                      exportResult.content ?? '',
                      exportResult.fileName?.endsWith('.json') ? 'application/json;charset=utf-8' : 'text/csv;charset=utf-8',
                    )
                  }
                >
                  <Download size={13} /> 保存文件
                </button>
              </div>
              <textarea className="textarea alias-textarea" readOnly rows={7} value={exportResult.content} onFocus={(e) => e.currentTarget.select()} />
            </div>
          )}
        </div>
      </div>
    </Section>
  );
}

// ---------------------------------------------------------- 标签同步

function TagSyncPanel({
  boot,
  library,
  onChanged,
}: {
  boot: BootstrapData;
  library: LibraryResponse | null;
  onChanged: () => Promise<void> | void;
}) {
  const api = getApi();
  const notify = useToast();
  const [syncing, setSyncing] = useState<'incremental' | 'force' | null>(null);
  const [progress, setProgress] = useState<TagSyncProgress | null>(null);
  const [summary, setSummary] = useState<TagSyncSummary | null>(null);
  const hasProfile = !!boot.activeProfile;

  useEffect(() => {
    const unsubscribe = api.onTagSyncProgress((p) => {
      setProgress(p);
    });
    return unsubscribe;
  }, [api]);

  const runSync = async (force: boolean) => {
    if (syncing) return;
    setSyncing(force ? 'force' : 'incremental');
    setSummary(null);
    setProgress(null);
    try {
      const res = await api.syncTags(force);
      setSummary(res);
      if (res.ok) {
        notify(res.message ?? (force ? '全部重新同步完成' : '标签同步完成'), res.partial ? 'info' : 'success');
      } else {
        notify(res.error ?? '标签同步失败', 'error');
      }
      await onChanged();
    } catch (error) {
      notify(cleanError(error), 'error');
    } finally {
      setSyncing(null);
    }
  };

  const stats = library?.stats;
  const dict = boot.tagDictionary;
  const percent =
    progress && progress.total > 0 ? Math.min(100, Math.round((progress.done / progress.total) * 100)) : 0;

  return (
    <Section
      id="tags"
      icon={<Tags size={18} />}
      title="标签与官方中文名同步"
      subtitle="通过 Steam 商店公开接口获取标签字典、商店官方中文名、商店类型与每款游戏的前 20 个用户标签。"
    >
      <div className="info-row">
        <div className="info-pill">
          <span className="muted">标签字典（简体中文）</span>
          <strong data-testid="tag-dict-count">{dict.count} 条</strong>
        </div>
        <div className="info-pill">
          <span className="muted">版本哈希</span>
          <strong>{dict.versionHash || '—'}</strong>
        </div>
        <div className="info-pill">
          <span className="muted">字典更新时间</span>
          <strong>{formatDateTime(dict.updatedAt)}</strong>
        </div>
        <div className="info-pill">
          <span className="muted">商店地区</span>
          <strong>{boot.settings.storeCountry}</strong>
        </div>
      </div>

      {stats && (
        <div className="coverage-grid" data-testid="coverage-grid">
          <div className="coverage-item">
            <span className="muted small">标签已同步</span>
            <strong>
              {stats.tagsSynced} / {stats.total}
            </strong>
          </div>
          <div className="coverage-item">
            <span className="muted small">有用户标签</span>
            <strong>
              {stats.gamesWithTags} · 无标签 {stats.gamesWithoutTags}
            </strong>
          </div>
          <div className="coverage-item">
            <span className="muted small">Steam 官方中文名</span>
            <strong>
              {stats.zhNameSteam} / {stats.total}
            </strong>
          </div>
          <div className="coverage-item">
            <span className="muted small">中文名覆盖（含别名）</span>
            <strong>
              {stats.zhName} / {stats.total}（缺 {stats.missingZhName}）
            </strong>
          </div>
          <div className="coverage-item">
            <span className="muted small">非游戏条目</span>
            <strong>{stats.nonGame}</strong>
          </div>
          <div className="coverage-item">
            <span className="muted small">引用了字典中不存在的标签</span>
            <strong>{stats.unknownTagRefs}</strong>
          </div>
        </div>
      )}

      <div className="row gap-8 wrap align-center">
        <button
          type="button"
          className="btn btn-primary"
          data-testid="sync-tags-button"
          disabled={!hasProfile || syncing !== null}
          onClick={() => void runSync(false)}
        >
          {syncing === 'incremental' ? <Loader2 size={15} className="spin" /> : <RefreshCw size={15} />}
          {stats && stats.tagsMissing > 0
            ? `只补缺失和未完成项（待补 ${stats.tagsMissing} 款）`
            : '只同步缺失或过期的（推荐）'}
        </button>
        <button
          type="button"
          className="btn btn-secondary"
          data-testid="sync-tags-force-button"
          disabled={!hasProfile || syncing !== null}
          onClick={() => void runSync(true)}
        >
          {syncing === 'force' ? <Loader2 size={15} className="spin" /> : <RefreshCw size={15} />}
          全部重新同步
        </button>
        <HelpTip label="标签同步策略说明" title="标签与商店数据同步说明">
          <p>
            从 Steam 商店同步游戏标签、官方中文名、开发商、发行商、好评率、手柄、创意工坊和云存档等信息（当前地区{' '}
            {boot.settings.storeCountry}）。
          </p>
          <p>遇到网络波动会自动重试，部分失败也会保留已同步好的数据；日常只需点「只同步缺失或过期的」补齐缺少或超过 7 天的条目。</p>
        </HelpTip>
        {!hasProfile && <span className="muted small">导入账号档案后可同步。</span>}
      </div>

      {(syncing || progress) && (
        <div className="progress-box" data-testid="tag-sync-progress">
          <div className="progress-head">
            <span>{progress?.message ?? '正在准备同步……'}</span>
            <span className="muted small">
              {progress && progress.total > 0 ? `${progress.done} / ${progress.total}（${percent}%）` : ''}
            </span>
          </div>
          <div className="progress-track">
            <div
              className={`progress-fill ${progress && progress.total === 0 && syncing ? 'progress-indeterminate' : ''}`}
              style={{ width: `${progress && progress.total > 0 ? percent : 30}%` }}
            />
          </div>
          {progress && progress.failed > 0 && (
            <div className="muted small">
              已成功 {progress.ok} · 已失败 {progress.failed}
            </div>
          )}
        </div>
      )}

      {summary && (
        <div className={`summary-box ${summary.ok ? (summary.partial ? 'summary-warn' : 'summary-ok') : 'summary-bad'}`} data-testid="tag-sync-summary">
          <div className="row gap-8 align-center">
            {summary.ok ? (
              summary.partial ? (
                <AlertTriangle size={17} className="text-amber" />
              ) : (
                <CheckCircle2 size={17} className="text-green" />
              )
            ) : (
              <AlertTriangle size={17} className="text-red" />
            )}
            <strong>{summary.message ?? (summary.ok ? '同步完成' : summary.error ?? '同步失败')}</strong>
          </div>
          {summary.ok && (
            <>
              <div className="summary-grid">
                <div>
                  <span className="muted small">本档案游戏</span>
                  <strong>{summary.totalGames}</strong>
                </div>
                <div>
                  <span className="muted small">本次处理</span>
                  <strong>{summary.processed}</strong>
                </div>
                <div>
                  <span className="muted small">成功</span>
                  <strong className="text-green">{summary.succeeded}</strong>
                </div>
                <div>
                  <span className="muted small">失败</span>
                  <strong className={summary.failed > 0 ? 'text-amber' : ''}>{summary.failed}</strong>
                </div>
                {summary.unavailable > 0 && (
                  <div>
                    <span className="muted small">当前地区不可用</span>
                    <strong className="text-amber">{summary.unavailable}</strong>
                  </div>
                )}
                <div>
                  <span className="muted small">耗时</span>
                  <strong>{(summary.durationMs / 1000).toFixed(1)} 秒</strong>
                </div>
                <div>
                  <span className="muted small">标签字典</span>
                  <strong>
                    {summary.dictionaryCount} 条（英文回退 {summary.dictionaryFallbackCount}）
                  </strong>
                </div>
                <div>
                  <span className="muted small">同步后：有标签 / 缺标签</span>
                  <strong>
                    {summary.withTags} / {summary.withoutTags}
                  </strong>
                </div>
                <div>
                  <span className="muted small">同步后：官方中文名 / 缺失</span>
                  <strong>
                    {summary.zhNameAvailable} / {summary.missingZhName}
                  </strong>
                </div>
              </div>
              {Object.keys(summary.storeTypes).length > 0 && (
                <div className="muted small">
                  商店类型分布（本次返回）：
                  {Object.entries(summary.storeTypes)
                    .sort((a, b) => b[1] - a[1])
                    .map(([type, count]) => `${type === 'game' ? '游戏' : storeTypeLabel(type)} × ${count}`)
                    .join('，')}
                  。非游戏条目不会参与抽卡。
                </div>
              )}
              {summary.unknownTagIds.length > 0 && (
                <div className="muted small">
                  有 {summary.unknownTagIds.length} 个标签暂未收录（界面以 #编号 显示）：{summary.unknownTagIds.slice(0, 8).join('、')}
                  {summary.unknownTagIds.length > 8 ? '……' : ''}
                </div>
              )}
              {summary.failedAppids.length > 0 && (
                <div className="muted small">
                  失败的 AppID（网络或接口异常，下次同步会重试）：{summary.failedAppids.slice(0, 12).join('、')}
                  {summary.failedAppids.length > 12 ? ` 等 ${summary.failedAppids.length} 个` : ''}
                </div>
              )}
              {summary.unavailableAppids.length > 0 && (
                <div className="muted small">
                  当前商店地区不可用（测试版、地区限制或已下架，没有标签和中文名；切换「商店地区」后可重试）：
                  {summary.unavailableAppids.slice(0, 12).join('、')}
                  {summary.unavailableAppids.length > 12 ? ` 等 ${summary.unavailableAppids.length} 个` : ''}
                </div>
              )}
            </>
          )}
        </div>
      )}
    </Section>
  );
}

// ---------------------------------------------------------- 可选 Web API

function ApiKeyPanel({
  boot,
  localAccounts,
  onChanged,
}: {
  boot: BootstrapData;
  localAccounts: LocalSteamAccount[];
  onChanged: () => Promise<void> | void;
}) {
  const api = getApi();
  const notify = useToast();
  const keyInput = useRef<HTMLInputElement>(null);
  const [steamidInput, setSteamidInput] = useState(
    boot.activeProfile?.steamid ?? '',
  );
  const [createProfile, setCreateProfile] = useState(!boot.activeProfile);
  const [remember, setRemember] = useState(false);
  const [syncing, setSyncing] = useState(false);
  const [summary, setSummary] = useState<OwnedSyncSummary | null>(null);
  useLayoutEffect(() => {
    const input = keyInput.current;
    const clear = () => { if (input) input.value = ''; };
    const off = api.onProfileReset(() => {
      clear();
      setRemember(false);
      setSummary(null);
    });
    return () => { off(); clear(); };
  }, [api]);

  const chooseLocal = async (token: string) => {
    setSyncing(true);
    try { changeTarget(await api.resolveLocalAccount(token)); }
    catch (err) { notify(cleanError(err), 'error'); }
    finally { setSyncing(false); }
  };

  const keyState = boot.settings.apiKeyState;
  const canRemember = boot.settings.canRememberKey !== false;
  const keyLabel = {
    none: '未设置',
    session: '本次运行可用',
    stored: '已加密保存在本机',
    other: '其他档案的授权，当前不可用',
    legacy: '旧版授权未绑定账号，请重新填写',
    unavailable: '已保存的授权无法读取，请重新填写',
  }[keyState];
  const canReuse = boot.settings.hasApiKey && steamidInput.trim() === boot.activeProfile?.steamid;
  const changeTarget = (id: string) => {
    if (id !== steamidInput) {
      if (keyInput.current) keyInput.current.value = '';
      setRemember(false);
      setSummary(null);
    }
    setSteamidInput(id);
  };

  const runSync = async () => {
    if (syncing || clearing) return;
    const targetId = steamidInput.trim() || boot.activeProfile?.steamid || '';
    if (!targetId) {
      notify('请填写 17 位 SteamID64（或点选上方本机账号）。', 'error');
      return;
    }
    const apiKey = keyInput.current?.value.trim() ?? '';
    if (!apiKey && !canReuse) {
      notify('请填写这个 Steam 账号的 API Key。', 'error');
      return;
    }
    if (keyInput.current) keyInput.current.value = '';
    setSyncing(true);
    try {
      const res = await api.syncOwned({
        expectedProfileId: boot.activeProfileId,
        apiKey,
        remember:canRemember && remember,
        steamid: targetId,
        createProfile: createProfile || !boot.activeProfile,
      });
      setSummary(res);
      if (res.ok) {
        notify(res.message ?? 'Steam Web API 同步完成', 'success');
        await onChanged();
      } else {
        notify(res.error ?? '同步失败', 'error');
      }
    } catch (error) {
      notify(cleanError(error), 'error');
    } finally {
      setSyncing(false);
    }
  };

  const [clearing, setClearing] = useState(false);
  const clearKey = async () => {
    if (clearing) return;
    setClearing(true);
    try {
      if (keyInput.current) keyInput.current.value = '';
      setRemember(false);
      await api.clearApiKey();
      setSummary(null);
      notify('已清除临时和本机保存的 API Key', 'success');
      await onChanged();
    } catch (error) {
      notify(cleanError(error), 'error');
    } finally {
      setClearing(false);
    }
  };

  return (
    <Section
      id="api"
      icon={<KeyRound size={18} />}
      title="Steam Web API 直连建库与精确时长"
      subtitle={<>
        <p>用同一账号的 SteamID64 和 API Key 建立或更新游戏库，也能同步单人账号的时长。同步时会把这两项发送到 Steam 官方接口。不要把 Key 发给别人，截图前请遮住这两项。</p>
        <p>每个 Key 只用于授权时选择的账号。如果返回的游戏大多不在当前游戏库中，抽选器会拒绝写入。</p>
        <p>同步时会核对已保存的家庭库时长。样本不足时保留原设置，时长不符时关闭共享时长信任。</p>
      </>}
    >
      <div className="info-row">
        <div className="info-pill">
          <span className="muted">API Key 状态</span>
          <strong className={boot.settings.hasApiKey ? 'text-green' : ''}>
            {canReuse || !boot.settings.hasApiKey ? keyLabel : '目标账号已变更，请重新填写'}
          </strong>
        </div>
        <div className="info-pill">
          <span className="muted">家庭共享时长</span>
          <strong className={boot.playtimeTrusted ? 'text-green' : 'text-amber'}>
            {boot.playtimeTrusted ? '算作我的（已开启）' : '未知（未开启）'}
          </strong>
        </div>
      </div>

      <div className="row gap-8 wrap" style={{ marginBottom: 8 }}>
        <input
          type="text"
          className="input mono"
          style={{ minWidth: 240 }}
          aria-label="SteamID64"
          aria-describedby="api-key-privacy"
          data-testid="api-steamid-input"
          placeholder="17 位 SteamID64（如 76561198...）"
          value={steamidInput}
          disabled={syncing || clearing}
          onChange={(e) => changeTarget(e.target.value)}
        />
        {localAccounts.map((acc) => (
          <button
            key={acc.token}
            type="button"
            className="btn btn-ghost btn-sm"
            disabled={syncing || clearing}
            onClick={() => void chooseLocal(acc.token)}
          >
            填入 {acc.personaName}（{acc.steamidMasked}）
          </button>
        ))}
      </div>

      <div className="small muted row gap-8 wrap align-center" style={{ marginBottom: 6 }}>
        <span id="api-key-privacy">只填自己的 API Key，切勿填密码或验证码。</span>
        <a href="https://steamcommunity.com/dev/apikey" target="_blank" rel="noreferrer">获取 API Key</a>
      </div>
      <div className="api-key-row">
        <input
          type="password"
          className="input grow mono"
          data-testid="api-key-input"
          aria-label="Steam Web API Key"
          aria-describedby="api-key-privacy api-key-storage"
          placeholder={
            canReuse
              ? '留空使用当前档案的授权，或输入新的 API Key'
              : '粘贴 32 位十六进制 Steam Web API Key'
          }
          ref={keyInput}
          disabled={syncing || clearing}
          autoComplete="off"
          spellCheck={false}
          onKeyDown={(event) => {
            if (event.key === 'Enter') void runSync();
          }}
        />
        <button
          type="button"
          className="btn btn-primary"
          data-testid="sync-owned-button"
          aria-describedby="api-key-privacy api-key-storage"
          disabled={syncing || clearing}
          onClick={() => void runSync()}
        >
          {syncing ? <Loader2 size={15} className="spin" /> : <RefreshCw size={15} />}
          {!boot.activeProfile || createProfile ? '直接同步自己的游戏库与时长' : '同步时长并验证'}
        </button>
        {keyState !== 'none' && (
          <button type="button" className="btn btn-danger-ghost" disabled={clearing} onClick={() => void clearKey()}>
            清除所有 API Key
          </button>
        )}
      </div>
      <label className="check-row">
        <input
          type="checkbox"
          checked={createProfile || !boot.activeProfile}
          disabled={!boot.activeProfile}
          onChange={(e) => setCreateProfile(e.target.checked)}
        />
        <span>将新增游戏写入档案</span>
      </label>
      <div className="row align-center">
        <label className="check-row">
          <input type="checkbox" disabled={!canRemember} checked={canRemember && remember} onChange={(event) => setRemember(event.target.checked)} />
          <span id="api-key-storage">{canRemember ? '记住 API Key（本机加密）' :
            '系统安全存储不可用，API Key 仅本次使用'}</span>
        </label>
        <HelpTip label="API Key 保存与清除说明" title="记住 API Key">
          <p>{canRemember ? '勾选后用系统加密功能保存在本机。共用电脑建议不要勾选。不勾选时，新填的 Key 只在本次运行中使用。' :
            '系统安全存储不可用。新填的 Key 只在本次运行中使用，退出抽选器后不保留。'}</p>
          <p>{canRemember ? '取消勾选不会删除以前保存的 Key。' : '以前保存的 Key 不会自动删除。'}要移除本机授权，请点「清除所有 API Key」。如需让密钥失效，请到 Steam 官网撤销。</p>
        </HelpTip>
      </div>
      {(!canRemember || !remember) && boot.settings.hasStoredApiKey && (
        <div className="muted small" role="status">本机仍保留以前的 Key。如需移除，请点「清除所有 API Key」。</div>
      )}

      {summary && (
        <div className={`summary-box ${summary.ok ? 'summary-ok' : 'summary-bad'}`} data-testid="owned-sync-summary">
          <div className="row gap-8 align-center">
            {summary.ok ? <CheckCircle2 size={17} className="text-green" /> : <AlertTriangle size={17} className="text-red" />}
            <strong>{summary.ok ? summary.message ?? '同步完成' : summary.error ?? '同步失败'}</strong>
          </div>
          {summary.ok && (
            <div className="summary-grid">
              <div>
                <span className="muted small">不带家庭许可返回</span>
                <strong>{summary.standardReturned} 个</strong>
              </div>
              <div>
                <span className="muted small">含家庭许可返回</span>
                <strong>{summary.familyReturned} 个</strong>
              </div>
              <div>
                <span className="muted small">额外返回的游戏</span>
                <strong>{summary.extraCount} 个</strong>
              </div>
              <div>
                <span className="muted small">时长与家庭共享记录吻合</span>
                <strong>
                  {summary.extraPlaytimeMatched} / {summary.extraPlaytimeChecked}
                </strong>
              </div>
              <div>
                <span className="muted small">更新自己游戏的时长</span>
                <strong>{summary.updatedOwn}</strong>
              </div>
              <div>
                <span className="muted small">更新额外返回的游戏时长</span>
                <strong>{summary.updatedShared}</strong>
              </div>
              <div>
                <span className="muted small">交叉验证</span>
                <strong className={summary.trustVerified ? 'text-green' : ''}>
                  {summary.trustVerified ? '通过' : summary.extraPlaytimeMatched < summary.extraPlaytimeChecked ? '未通过' : '无法判定（样本不足）'}
                </strong>
              </div>
              <div>
                <span className="muted small">把家庭共享时长算作我的</span>
                <strong className={summary.playtimeTrusted ? 'text-green' : 'text-amber'}>
                  {summary.playtimeTrusted ? '已启用' : '未启用'}
                </strong>
              </div>
            </div>
          )}
        </div>
      )}
    </Section>
  );
}

// ---------------------------------------------------------- 安装扫描

function InstallPanel({
  boot,
  onScanInstall,
  onChanged,
}: {
  boot: BootstrapData;
  onScanInstall: () => Promise<void> | void;
  onChanged: () => Promise<void> | void;
}) {
  const api = getApi();
  const notify = useToast();
  const [scanning, setScanning] = useState(false);
  const [rootInput, setRootInput] = useState(boot.settings.steamRootOverride);
  const [savingRoot, setSavingRoot] = useState(false);
  const install: InstallSummary | null = boot.install;

  useEffect(() => {
    setRootInput(boot.settings.steamRootOverride);
  }, [boot.settings.steamRootOverride]);

  const rescan = async () => {
    if (scanning) return;
    setScanning(true);
    try {
      await onScanInstall();
    } finally {
      setScanning(false);
    }
  };

  const saveRoot = async (value: string) => {
    if (savingRoot) return;
    setSavingRoot(true);
    try {
      await api.updateSettings({ steamRootOverride: value.trim() });
      notify(value.trim() ? '已保存手动 Steam 目录，正在重新扫描……' : '已恢复自动检测 Steam 目录，正在重新扫描……', 'info');
      await onScanInstall();
      await onChanged();
    } catch (error) {
      notify(cleanError(error), 'error');
    } finally {
      setSavingRoot(false);
    }
  };

  return (
    <Section
      id="install"
      icon={<HardDrive size={18} />}
      title="本机 Steam 安装扫描"
      subtitle="只读取本机 Steam 客户端的安装记录来判断哪些游戏已完整安装，不会修改 Steam 文件。"
      right={
        <button type="button" className="btn btn-secondary btn-sm" data-testid="rescan-install" disabled={scanning} onClick={() => void rescan()}>
          {scanning ? <Loader2 size={14} className="spin" /> : <RefreshCw size={14} />} 重新扫描
        </button>
      }
    >
      {install && install.ok ? (
        <>
          <div className="info-row">
            <div className="info-pill">
              <span className="muted">Steam 目录</span>
              <strong className="mono">{install.steamRoot}</strong>
            </div>
            <div className="info-pill">
              <span className="muted">Steam 客户端</span>
              <strong>{boot.steamAvailable ? '可用' : '未找到'}</strong>
            </div>
            <div className="info-pill">
              <span className="muted">安装记录 / 完整安装 / 未完成</span>
              <strong>
                {install.manifestCount} / {install.fullyInstalledCount} / {install.incompleteCount}
              </strong>
            </div>
            <div className="info-pill">
              <span className="muted">匹配当前档案</span>
              <strong>
                {install.matchedProfileGames} 款（另有 {install.manifestOnlyCount} 款不在当前档案中）
              </strong>
            </div>
            <div className="info-pill">
              <span className="muted">扫描时间</span>
              <strong>{formatDateTime(install.scannedAt)}</strong>
            </div>
          </div>
          <div className="library-table">
            {install.libraries.map((lib) => (
              <div key={lib.path} className="library-tr">
                <FolderOpen size={14} className="muted" />
                <span className="mono grow">{lib.path}</span>
                <span className={`badge ${lib.exists ? 'badge-ok' : 'badge-danger'}`}>{lib.exists ? '存在' : '不存在'}</span>
                <span className="muted small">{lib.manifestCount} 个安装记录</span>
              </div>
            ))}
          </div>
        </>
      ) : (
        <div className="alert alert-warn">
          <AlertTriangle size={16} />
          <div>
            {install?.error ?? '尚未扫描，或没有找到 Steam 安装目录。'}
            {install?.steamRoot && <div className="small">已尝试：{install.steamRoot}</div>}
          </div>
        </div>
      )}

      <div className="field-label">手动指定 Steam 目录（留空则自动检测常见安装位置）
        {api.isLinux && <HelpTip title="Linux 桌面" label="Linux 路径说明">
          选择含 steamapps 的根目录。Flatpak 常见于 ~/.var/app/com.valvesoftware.Steam/.local/share/Steam，
          Snap 常见于 ~/snap/steam/common/.local/share/Steam。目录区分大小写。启动游戏需要系统能打开 Steam 链接。
        </HelpTip>}
      </div>
      <div className="row gap-8 wrap">
        <input
          type="text"
          className="input grow mono"
          aria-label="Steam 目录"
          placeholder={api.isLinux ? '例如 ~/.local/share/Steam 或 ~/.steam/steam' :
            '例如 D:\\Steam 或 C:\\Program Files (x86)\\Steam'}
          value={rootInput}
          onChange={(event) => setRootInput(event.target.value)}
        />
        <button
          type="button"
          className="btn btn-secondary"
          disabled={savingRoot || scanning}
          onClick={() => void saveRoot(rootInput)}
        >
          <Save size={14} /> 保存并扫描
        </button>
        {boot.settings.steamRootOverride && (
          <button type="button" className="btn btn-ghost" disabled={savingRoot || scanning} onClick={() => void saveRoot('')}>
            恢复自动检测
          </button>
        )}
      </div>
    </Section>
  );
}

// ---------------------------------------------------------- 设置

const COUNTRIES: [string, string][] = [
  ['US', '美国 (US)'],
  ['HK', '中国香港 (HK)'],
  ['TW', '中国台湾 (TW)'],
  ['CN', '中国大陆 (CN)'],
  ['JP', '日本 (JP)'],
  ['KR', '韩国 (KR)'],
  ['SG', '新加坡 (SG)'],
  ['GB', '英国 (GB)'],
  ['DE', '德国 (DE)'],
  ['FR', '法国 (FR)'],
  ['CA', '加拿大 (CA)'],
  ['AU', '澳大利亚 (AU)'],
  ['RU', '俄罗斯 (RU)'],
  ['BR', '巴西 (BR)'],
];

function SettingsPanel({ boot, onChanged }: { boot: BootstrapData; onChanged: () => Promise<void> | void }) {
  const api = getApi();
  const notify = useToast();
  const [country, setCountry] = useState(boot.settings.storeCountry);
  const [savingCountry, setSavingCountry] = useState(false);
  const [backingUp, setBackingUp] = useState(false);

  useEffect(() => {
    setCountry(boot.settings.storeCountry);
  }, [boot.settings.storeCountry]);

  const saveCountry = async (value: string) => {
    if (savingCountry) return;
    if (value === boot.settings.storeCountry) return;
    setSavingCountry(true);
    try {
      await api.updateSettings({ storeCountry: value });
      notify(`商店地区已设为 ${value}（下次同步标签与中文名时生效）`, 'success');
      await onChanged();
    } catch (error) {
      notify(cleanError(error), 'error');
    } finally {
      setSavingCountry(false);
    }
  };

  const backup = async () => {
    if (backingUp) return;
    setBackingUp(true);
    try {
      const res = await api.backupDatabase();
      if (res.ok && res.path) notify('已在所选位置备份数据库，请妥善保管。', 'success');
      else if (res.error) notify(res.error, 'error');
    } catch (error) {
      notify(cleanError(error), 'error');
    } finally {
      setBackingUp(false);
    }
  };

  const countryKnown = COUNTRIES.some(([code]) => code === boot.settings.storeCountry);

  return (
    <Section id="settings" icon={<Settings2 size={18} />} title="设置与数据">
      <div className="settings-grid">
        <div className="setting-block">
          <h3>商店地区
            <HelpTip label="商店地区说明" title="商店地区">
              <p>Steam 返回的官方中文名、商店类型和标签可能随地区变化。默认使用美国区。内嵌登录同步成功后会记住检测到的地区。</p>
              <p>手动修改不会自动重新同步已有数据。</p>
            </HelpTip>
          </h3>
          <div className="muted small">保存后在下次同步时使用。</div>
          <div className="row gap-8 wrap">
            <select className="select" style={{ minWidth: 0 }} value={country} onChange={(event) => setCountry(event.target.value)} aria-label="商店地区">
              {!countryKnown && <option value={boot.settings.storeCountry}>{boot.settings.storeCountry}（当前）</option>}
              {COUNTRIES.map(([code, label]) => (
                <option key={code} value={code}>
                  {label}
                </option>
              ))}
            </select>
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              disabled={savingCountry || country === boot.settings.storeCountry}
              onClick={() => void saveCountry(country)}
            >
              <Save size={14} /> 保存地区
            </button>
          </div>
        </div>

        <div className="setting-block">
          <h3>本地数据库
            <HelpTip label="数据库备份与位置说明" title="数据库备份与隐私">
              <p>备份含所有档案的 SteamID、游戏库、备注、抽卡历史、已保存的联机小队和同步摘要，也可能包含加密保存的 API Key。不含 Steam 登录密码或登录 Cookie。</p>
              <p>请保存到私人文件夹，网盘可能自动同步。反馈故障请用诊断报告。</p>
              <div>本机路径可能含系统用户名，请勿截图分享。</div>
              <div className="mono small db-path" style={{ color:'var(--text-2)', background:'var(--bg-2)', userSelect:'text' }}>{boot.dbPath}</div>
            </HelpTip>
          </h3>
          <div className="muted small">备份含所有档案，请勿分享。</div>
          <div className="row gap-8 wrap wrap-anywhere">
            <button type="button" className="btn btn-secondary btn-sm" disabled={backingUp} onClick={() => void backup()}>
              <Database size={14} /> {backingUp ? '正在备份……' : '备份数据库……'}
            </button>
            <span className="muted small">应用版本 v{boot.appVersion}</span>
          </div>
        </div>
        <div className="setting-block" data-testid="diagnostic-settings">
          <h3>本机诊断报告
            <HelpTip label="本机诊断记录说明" title="诊断记录">
              <p>按档案保留最近 {diagnosticLimit} 条错误。尚未载入档案时单独记录。重启后可查看，也可手动清空。</p>
              <p>只记录时间、版本、环节和错误码。报告不含账号、密码、密钥或游戏库。抽选器不会自动上传。</p>
            </HelpTip>
          </h3>
          <div className="muted small">先预览，再决定是否导出。</div>
          <div className="row gap-8 wrap"><DiagnosticButton /></div>
        </div>
      </div>
    </Section>
  );
}

// ---------------------------------------------------------- 页面

function NetworkProxyPanel({ boot, onChanged }: { boot: BootstrapData; onChanged: () => Promise<void> | void }) {
  const api = getApi();
  const notify = useToast();
  const [proxyMode, setProxyMode] = useState<ProxyMode>(boot.settings.proxyMode ?? 'system');
  const [proxyUrl, setProxyUrl] = useState(boot.settings.proxyUrl ?? '');
  const [saving, setSaving] = useState(false);
  const [testing, setTesting] = useState(false);
  const [diag, setDiag] = useState<NetworkDiagnosticResult | null>(null);

  useEffect(() => {
    setProxyMode(boot.settings.proxyMode ?? 'system');
    setProxyUrl(boot.settings.proxyUrl ?? '');
  }, [boot.settings.proxyMode, boot.settings.proxyUrl]);

  const saveProxy = async () => {
    if (saving) return;
    setSaving(true);
    try {
      await api.updateSettings({ proxyMode, proxyUrl: proxyUrl.trim() });
      notify('网络代理设置已生效', 'success');
      await onChanged();
    } catch (err) {
      notify(cleanError(err), 'error');
    } finally {
      setSaving(false);
    }
  };

  const runDiagnostic = async () => {
    if (testing) return;
    setTesting(true);
    try {
      const res = await api.testNetwork();
      setDiag(res);
      if (res.ok) {
        notify(`连通性正常：Steam 商店 ${res.storeMs}ms · Web API ${res.apiMs}ms`, 'success');
      } else {
        notify('部分 Steam 接口连接失败，请查看下方诊断详情或配置本地代理端口', 'error');
      }
    } catch (err) {
      notify(cleanError(err), 'error');
    } finally {
      setTesting(false);
    }
  };

  return (
    <Section
      id="network"
      icon={<Globe size={18} />}
      title="国内网络与代理设置"
      subtitle="默认使用系统代理。只使用可信代理，地址中请勿填写账号或密码。连通性测试会访问 Steam 商店和官方接口，无需 API Key。"
      right={
        <button
          type="button"
          className="btn btn-secondary btn-sm"
          data-testid="test-network-button"
          disabled={testing}
          onClick={() => void runDiagnostic()}
        >
          {testing ? <Loader2 size={14} className="spin" /> : <Wifi size={14} />}
          测试 Steam 连通性
        </button>
      }
    >
      {boot.settings.proxyError && <div className="alert alert-error" role="alert">{boot.settings.proxyError}</div>}
      <div className="row gap-8 wrap align-center">
        <select
          className="select"
          aria-label="代理模式"
          data-testid="proxy-mode-select"
          value={proxyMode}
          onChange={(e) => setProxyMode(e.target.value as ProxyMode)}
        >
          <option value="system">跟随系统代理（推荐）</option>
          <option value="custom">手动指定代理端口（HTTP / SOCKS5）</option>
          <option value="direct">强制直连（不使用任何代理）</option>
        </select>
        {proxyMode === 'custom' && (
          <input
            type="text"
            className="input grow mono"
            data-testid="proxy-url-input"
            autoComplete="off" spellCheck={false}
            placeholder="如 http://127.0.0.1:7890 或 socks5://127.0.0.1:10808"
            value={proxyUrl}
            onChange={(e) => {
              if (e.target.value.includes('@')) {
                setProxyUrl('');
                notify('代理地址不能包含账号或密码。', 'error');
              } else setProxyUrl(e.target.value);
            }}
          />
        )}
        <button type="button" className="btn btn-primary" disabled={saving} onClick={() => void saveProxy()}>
          <Save size={14} /> 保存网络设置
        </button>
      </div>

      {diag && (
        <div className={`summary-box ${diag.ok ? 'summary-ok' : 'summary-warn'}`} data-testid="network-diag-box">
          <div className="summary-grid">
            <div>
              <span className="muted small">Steam 商店 (store.steampowered.com)</span>
              <strong className={diag.storeOk ? 'text-green' : 'text-red'}>
                {diag.storeOk ? `连通 (${diag.storeMs} ms)` : `不可达 (${diag.storeError ?? '失败'})`}
              </strong>
            </div>
            <div>
              <span className="muted small">Steam Web API (api.steampowered.com)</span>
              <strong className={diag.apiOk ? 'text-green' : 'text-red'}>
                {diag.apiOk ? `连通 (${diag.apiMs} ms)` : `不可达 (${diag.apiError ?? '失败'})`}
              </strong>
            </div>
          </div>
        </div>
      )}
    </Section>
  );
}

type SyncCategoryTab = 'hub' | 'data' | 'advanced' | 'all';
type SourceMethodTab = 'browser' | 'steam' | 'api' | 'snapshot';

export function SyncSettingsPage({
  boot,
  library,
  refreshKey,
  onChanged,
  onSwitchProfile,
  onDeleteProfile,
  onSetTrust,
  onScanInstall,
}: {
  boot: BootstrapData;
  library: LibraryResponse | null;
  refreshKey: number;
  onChanged: () => Promise<void> | void;
  onSwitchProfile: (id: number) => Promise<void> | void;
  onDeleteProfile: (id: number) => Promise<void> | void;
  onSetTrust: (profileId: number, trusted: boolean) => Promise<void> | void;
  onScanInstall: () => Promise<void> | void;
}) {
  const api = getApi();
  const [category, setCategory] = useState<SyncCategoryTab>('hub');
  const [sourceMethod, setSourceMethod] = useState<SourceMethodTab>('steam');
  const [localAccounts, setLocalAccounts] = useState<LocalSteamAccount[]>([]);

  useEffect(() => {
    let cancelled = false;
    void api
      .listLocalAccounts()
      .then((list) => {
        if (!cancelled) setLocalAccounts(list);
      })
      .catch(() => {
        /* ignore */
      });
    return () => {
      cancelled = true;
    };
  }, [api, refreshKey, boot.settings.steamRootOverride, boot.profiles.length]);

  return (
    <div className="page-scroll sync-page" data-testid="sync-page">
      <header className="page-head">
        <div>
          <h1>
            <Settings2 size={24} className="text-blue" /> 同步与设置
          </h1>
          <p className="page-sub">
            支持一键同步、本机免登录建库、后台自动更新、单人或家庭账号登录、Web API 直接建库以及代理设置。
          </p>
        </div>
      </header>

      <div className="row gap-8 wrap" role="tablist" aria-label="同步与设置分区" style={{ marginBottom: 14 }}>
        {(
          [
            ['hub', '同步中心（常用）'],
            ['data', '数据与标签缓存'],
            ['advanced', '网络代理与高级排障'],
            ['all', '显示全部'],
          ] as [SyncCategoryTab, string][]
        ).map(([key, label]) => (
          <button
            key={key}
            type="button"
            role="tab"
            aria-selected={category === key}
            data-testid={`sync-tab-${key}`}
            className={`btn ${category === key ? 'btn-primary' : 'btn-secondary'} btn-sm`}
            onClick={() => setCategory(key)}
          >
            {label}
          </button>
        ))}
      </div>

      {!boot.activeProfile && (
        <div className="alert alert-info">
          <Info size={16} />
          <div>
            还没有账号档案：可直接点击下方检测到的<strong>「本机 Steam 账号免登录建库」</strong>，或任选「浏览器导入 / 内嵌登录 / Web API 直连 / 游戏库文件导入」建立档案。
          </div>
        </div>
      )}

      <div className="settings-stack">
        {(category === 'hub' || category === 'all') && (
          <>
            <OneClickHubPanel boot={boot} library={library} localAccounts={localAccounts} onChanged={onChanged} />
            <ProfilePanel
              boot={boot}
              onSwitchProfile={onSwitchProfile}
              onDeleteProfile={onDeleteProfile}
              onSetTrust={onSetTrust}
            />

            {category === 'hub' ? (
              <div className="settings-stack" style={{ gap: 10 }}>
                <div className="row gap-8 wrap align-center">
                  <span className="muted small">选择建立游戏库的方式：</span>
                  {(
                    [
                      ['browser', '浏览器导入个人游戏库'],
                      ['steam', '内嵌 Steam 登录（支持后台自动刷新与单人库）'],
                      ['api', 'Steam Web API 直连建库'],
                      ['snapshot', '导入游戏库 JSON 文件'],
                    ] as [SourceMethodTab, string][]
                  ).map(([mKey, mLabel]) => (
                    <button
                      key={mKey}
                      type="button"
                      data-testid={`source-method-${mKey}`}
                      className={`btn ${sourceMethod === mKey ? 'btn-primary' : 'btn-ghost'} btn-sm`}
                      onClick={() => setSourceMethod(mKey)}
                    >
                      {mLabel}
                    </button>
                  ))}
                </div>

                {sourceMethod === 'browser' && <Section id="browser" title="浏览器导入个人游戏库" icon={<FileUp size={18}/>}>
                  <BrowserLibrary boot={boot} onChanged={onChanged} />
                </Section>}
                {sourceMethod === 'steam' && (
                  <Section
                    id="steam"
                    icon={<ShieldCheck size={18} />}
                    title="内嵌 Steam 登录同步（支持家庭共享库与个人游戏库）"
                  >
                    <SteamPanel boot={boot} onChanged={onChanged} />
                  </Section>
                )}
                {sourceMethod === 'api' && (
                  <ApiKeyPanel key={boot.activeProfileId} boot={boot} localAccounts={localAccounts} onChanged={onChanged} />
                )}
                {sourceMethod === 'snapshot' && (
                  <SnapshotPanel boot={boot} library={library} onChanged={onChanged} />
                )}
              </div>
            ) : (
              <>
                <Section id="browser" title="浏览器导入个人游戏库" icon={<FileUp size={18}/>}>
                  <BrowserLibrary boot={boot} onChanged={onChanged} />
                </Section>
                <Section
                  id="steam"
                  icon={<ShieldCheck size={18} />}
                  title="内嵌 Steam 登录同步（支持家庭共享库与个人游戏库）"
                >
                  <SteamPanel boot={boot} onChanged={onChanged} />
                </Section>
                <ApiKeyPanel key={boot.activeProfileId} boot={boot} localAccounts={localAccounts} onChanged={onChanged} />
                <SnapshotPanel boot={boot} library={library} onChanged={onChanged} />
              </>
            )}

            <ImageSettings />
          </>
        )}

        {(category === 'data' || category === 'all') && (
          <>
            <TagSyncPanel boot={boot} library={library} onChanged={onChanged} />
            <InstallPanel boot={boot} onScanInstall={onScanInstall} onChanged={onChanged} />
            <AliasPanel key={boot.activeProfileId} boot={boot} onChanged={onChanged} />
          </>
        )}

        {(category === 'advanced' || category === 'all') && (
          <>
            <NetworkProxyPanel boot={boot} onChanged={onChanged} />
            <SettingsPanel boot={boot} onChanged={onChanged} />
            <Section id="assistant" icon={<ShieldCheck size={18} />} title="本机只读助手（MCP）"
              subtitle={<>
                <p>给每个可信客户端单独授权，再复制配置，粘贴到该客户端本机的 MCP 服务器设置中。请勿发给聊天机器人。请保持抽选器开启。</p>
                <p>同一配置只能同时连接一个程序。称呼方便本人识别，不验证软件身份。任何持有配置的程序都可以使用该权限。要更新快照，请撤销后重新授权。</p>
              </>}>
              {boot.activeProfileId ? <AssistantPanel key={boot.activeProfileId} profile={boot.activeProfileId}/> :
                <p className="muted small">已关闭。添加游戏库后可按档案授权。</p>}
            </Section>
            <Section
              id="scripts"
              icon={<FileCode2 size={18} />}
              title="浏览器备用导出工具（支持家庭库与个人库）"
            >
              <FallbackScriptsCard />
            </Section>
          </>
        )}

        <Section
          id="about-license"
          icon={<Info size={18} />}
          title="免费开源与非商用声明"
          subtitle="PolyForm Noncommercial 1.0.0 · 仅限个人免费使用，严禁任何形式的商业售卖与倒卖"
        >
          <p className="small muted" style={{ lineHeight: 1.7 }}>
            Steam 游戏抽选器是完全免费的开源软件。如果你是在闲鱼、淘宝或其他渠道花钱购买的，请立即申请退款并举报卖家。
            官方唯一免费发布与更新地址：{' '}
            <a href="https://github.com/mM513084743/steam-picker" target="_blank" rel="noreferrer">
              https://github.com/mM513084743/steam-picker
            </a>
          </p>
        </Section>
      </div>
    </div>
  );
}

// 保留给可能出现的 Profile 类型引用（避免未使用告警）
export type { ProfileSummary };
