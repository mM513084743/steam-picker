import { useEffect, useRef, useState, type ReactNode } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Database,
  Download,
  FileCode2,
  FileUp,
  FolderOpen,
  HardDrive,
  Info,
  KeyRound,
  Languages,
  Loader2,
  RefreshCw,
  Save,
  Settings2,
  ShieldCheck,
  Tags,
  Trash2,
  Upload,
  Users,
} from 'lucide-react';
import type {
  AliasExportResult,
  AliasImportPreview,
  AliasImportResult,
  BootstrapData,
  CoverCacheStats,
  InstallSummary,
  LibraryResponse,
  OwnedSyncSummary,
  ProfileSummary,
  TagSyncProgress,
  TagSyncSummary,
} from '../../shared/types';
import { cleanError, getApi } from '../api';
import { copyText, downloadText, formatBytes, formatDateTime, formatIso, maskSteamId } from '../lib/format';
import { FallbackScriptsCard } from '../components/FallbackScriptsCard';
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
  subtitle?: string;
  children: ReactNode;
  right?: ReactNode;
}) {
  return (
    <section className="card settings-section" id={id} data-testid={`section-${id}`}>
      <div className="section-head">
        <div className="section-title">
          <span className="section-icon">{icon}</span>
          <div>
            <h2>{title}</h2>
            {subtitle && <div className="muted small">{subtitle}</div>}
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
  if (source === 'import') return '导入快照文件';
  return source ?? '—';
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
      subtitle="每个 SteamID 对应独立档案：游戏、别名、黑名单/已完成、抽选历史完全隔离，切换账号绝不混合。"
    >
      {boot.profiles.length === 0 ? (
        <div className="muted">还没有账号档案。请在下方导入家庭库快照，或通过 Steam 登录同步。</div>
      ) : (
        <div className="profile-list">
          {boot.profiles.map((p: ProfileSummary) => (
            <div key={p.id} className={`profile-card ${p.isActive ? 'active' : ''}`} data-testid={`profile-card-${p.steamid}`}>
              <div className="profile-card-head">
                <div>
                  <div className="profile-id">
                    {maskSteamId(p.steamid)}
                    {p.isActive && <span className="badge badge-owned">当前档案</span>}
                    {p.playtimeTrusted && <span className="badge badge-ok">家庭时长可信</span>}
                  </div>
                  <div className="muted small">
                    家庭组 {p.familyGroupId || '—'} · {p.gameCount} 个应用 / {p.playableCount} 个可玩 · 最近同步{' '}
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
                    title="删除档案及其别名、标记与抽选历史（不影响 Steam 账号）"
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
                    <span>
                      <strong>家庭共享时长可信</strong>：把家庭独有游戏的 <code>rt_playtime_raw</code> 直接视为“我的游玩时长”
                    </span>
                  </label>
                  <div className="muted small">
                    关闭时（默认），家庭独有游戏的时长视为“未知”：不能按“未玩过 / 少于 2 小时”筛选，不享受未玩过加成。
                    开启后它们会按网关返回值参与时长筛选与未玩过加成。可选 Web API 同步若交叉验证通过会自动开启；验证不通过会自动关闭。关闭不会清除已由 API 写入的自有游戏时长。
                  </div>
                </div>
              )}
            </div>
          ))}
        </div>
      )}
      {active && (
        <div className="muted small">
          当前档案：{maskSteamId(active.steamid)} · 档案创建于 {formatDateTime(active.createdAt)} · 快照导出时间{' '}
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
      title="家庭库快照导入"
      subtitle="导入前先预览差异与账号归属；同一 SteamID 更新同一档案，不同 SteamID 新建/切换独立档案。"
    >
      {boot.activeProfile && library && (
        <div className="info-row">
          <div className="info-pill">
            <span className="muted">当前档案</span>
            <strong>{maskSteamId(boot.activeProfile.steamid)}</strong>
          </div>
          <div className="info-pill">
            <span className="muted">快照导出时间</span>
            <strong>{formatIso(boot.activeProfile.familyExportedAt)}</strong>
          </div>
          <div className="info-pill">
            <span className="muted">应用 / 可玩</span>
            <strong>
              {library.stats.total} / {library.stats.playable}
            </strong>
          </div>
          <div className="info-pill">
            <span className="muted">家庭组</span>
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

  const resetImport = () => {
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
    const content = await file.text();
    const guessed: 'csv' | 'json' = /\.json$/i.test(file.name) || content.trim().startsWith('[') || content.trim().startsWith('{') ? 'json' : 'csv';
    setFormat(guessed);
    setText(content);
    setFileName(file.name);
    setPreview(null);
    setResult(null);
  };

  const runPreview = async () => {
    if (!hasProfile) {
      notify('请先导入家庭库快照', 'error');
      return;
    }
    if (!text.trim()) {
      notify('请先选择文件或粘贴 CSV / JSON 内容', 'error');
      return;
    }
    try {
      const p = await api.previewAliasImport(format, text);
      setPreview(p);
      setResult(null);
    } catch (error) {
      notify(cleanError(error), 'error');
    }
  };

  const runImport = async () => {
    if (!hasProfile || importing) return;
    setImporting(true);
    try {
      const res = await api.importAliases(format, text);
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
      notify('请先导入家庭库快照', 'error');
      return;
    }
    try {
      const res = await api.exportAliases(fmt);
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
      subtitle="为没有官方简中名的游戏补充常用中文译名；支持 CSV 与 JSON，手动别名永远优先且不会被批量导入覆盖。"
    >
      <div className="alias-grid">
        <div className="alias-col">
          <h3>
            <FileUp size={15} /> 批量导入
          </h3>
          <div className="muted small">
            CSV 表头需包含 <code>appid,name_zh</code>（可选 <code>source,confirmed</code>）；也可用导出文件直接编辑后再导入。
            JSON 为对象数组 <code>[{'{'}"appid": 220, "name_zh": "半衰期2"{'}'}]</code> 或 <code>{'{'}"aliases": [...]{'}'}</code>。
            仅导入当前档案中存在的 AppID，其余行会被跳过；<code>source</code> 可为 <code>import</code>（默认）或 <code>community</code>。
          </div>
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
                onClick={() => setFormat('csv')}
              >
                CSV
              </button>
              <button
                type="button"
                className={`segmented-item ${format === 'json' ? 'active' : ''}`}
                onClick={() => setFormat('json')}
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
              setText(event.target.value);
              setPreview(null);
              setResult(null);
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
              disabled={!text.trim() || !hasProfile || importing}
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
          </h3>
          <div className="muted small">
            导出当前档案的全部中文别名（含来源、是否确认、是否为当前显示别名）。CSV 带 UTF-8 BOM，可直接用 Excel 打开。
          </div>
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
        notify(res.message ?? (force ? '全量刷新完成' : '标签同步完成'), res.partial ? 'info' : 'success');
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
      title="标签与官方简中名同步"
      subtitle="通过 Steam 商店公开接口获取标签字典、商店官方简中名、商店类型与每个应用的前 20 个用户标签。"
    >
      <div className="info-row">
        <div className="info-pill">
          <span className="muted">标签字典（简中）</span>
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
          <span className="muted">商店地区（用于 GetItems）</span>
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
            <span className="muted small">Steam 官方简中名</span>
            <strong>
              {stats.zhNameSteam} / {stats.total}
            </strong>
          </div>
          <div className="coverage-item">
            <span className="muted small">中文显示名覆盖（含别名）</span>
            <strong>
              {stats.zhName} / {stats.total}（缺 {stats.missingZhName}）
            </strong>
          </div>
          <div className="coverage-item">
            <span className="muted small">非游戏条目（type ≠ game）</span>
            <strong>{stats.nonGame}</strong>
          </div>
          <div className="coverage-item">
            <span className="muted small">引用了字典中不存在的标签</span>
            <strong>{stats.unknownTagRefs}</strong>
          </div>
        </div>
      )}

      <div className="muted small">
        同步策略：<code>IStoreService/GetTagList</code> 获取简中与英文标签字典（中文名缺失时用英文回退，绝不把英文当官方简中名）；
        <code>IStoreBrowseService/GetItems</code> 按每批 50 个应用、3 并发请求（<code>include_tag_count=20</code>，语言 schinese，商店地区{' '}
        {boot.settings.storeCountry}），1000 款约 20 批。Steam 接口偶发超时/失败会自动重试，部分失败时保留已成功数据，下次“增量同步”只补未同步项。
      </div>

      <div className="row gap-8 wrap">
        <button
          type="button"
          className="btn btn-primary"
          data-testid="sync-tags-button"
          disabled={!hasProfile || syncing !== null}
          onClick={() => void runSync(false)}
        >
          {syncing === 'incremental' ? <Loader2 size={15} className="spin" /> : <RefreshCw size={15} />}
          增量同步（未同步 / 失败项）
        </button>
        <button
          type="button"
          className="btn btn-secondary"
          data-testid="sync-tags-force-button"
          disabled={!hasProfile || syncing !== null}
          onClick={() => void runSync(true)}
        >
          {syncing === 'force' ? <Loader2 size={15} className="spin" /> : <RefreshCw size={15} />}
          全量刷新全部游戏
        </button>
        {!hasProfile && <span className="muted small">导入账号档案后可同步。</span>}
      </div>

      {(syncing || progress) && (
        <div className="progress-box" data-testid="tag-sync-progress">
          <div className="progress-head">
            <span>{progress?.message ?? '正在准备同步…'}</span>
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
                  <span className="muted small">本档案应用</span>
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
                  <span className="muted small">同步后：官方简中名 / 缺失</span>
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
                    .map(([type, count]) => `${type} × ${count}`)
                    .join('，')}
                  。type 不为 game 的条目在抽选中会被排除。
                </div>
              )}
              {summary.unknownTagIds.length > 0 && (
                <div className="muted small">
                  有 {summary.unknownTagIds.length} 个标签 ID 不在本次字典中（界面以 #tagid 显示）：{summary.unknownTagIds.slice(0, 8).join('、')}
                  {summary.unknownTagIds.length > 8 ? '…' : ''}
                </div>
              )}
              {summary.failedAppids.length > 0 && (
                <div className="muted small">
                  失败 AppID（网络/接口异常，下次增量同步会重试）：{summary.failedAppids.slice(0, 12).join('、')}
                  {summary.failedAppids.length > 12 ? ` 等 ${summary.failedAppids.length} 个` : ''}
                </div>
              )}
              {summary.unavailableAppids.length > 0 && (
                <div className="muted small">
                  当前商店地区不可用（测试服、地区限制或已下架，无标签/简中名；切换“商店地区”后可增量重试）：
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

function ApiKeyPanel({ boot, onChanged }: { boot: BootstrapData; onChanged: () => Promise<void> | void }) {
  const api = getApi();
  const notify = useToast();
  const [apiKey, setApiKey] = useState('');
  const [remember, setRemember] = useState(false);
  const [syncing, setSyncing] = useState(false);
  const [summary, setSummary] = useState<OwnedSyncSummary | null>(null);
  const [clearing, setClearing] = useState(false);
  const hasProfile = !!boot.activeProfile;

  const runSync = async () => {
    if (syncing || !hasProfile) return;
    if (!apiKey.trim() && !boot.settings.hasApiKey) {
      notify('请先填写 Steam Web API Key（或先保存一个）。', 'error');
      return;
    }
    setSyncing(true);
    try {
      const res = await api.syncOwned({ apiKey: apiKey.trim(), remember });
      setSummary(res);
      if (res.ok) {
        notify(res.message ?? '自有游戏时长同步完成', res.trustVerified ? 'success' : 'info');
        if (apiKey.trim()) setApiKey('');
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

  const clearKey = async () => {
    if (clearing) return;
    setClearing(true);
    try {
      await api.clearApiKey();
      setApiKey('');
      notify('已清除保存的 API Key', 'success');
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
      title="可选：Steam Web API 补充时长"
      subtitle="仅用于补充自有游戏时长，并交叉验证 rt_playtime_raw 是否代表“我的时长”；不填也能使用全部抽选功能。"
    >
      <div className="info-row">
        <div className="info-pill">
          <span className="muted">API Key 状态</span>
          <strong className={boot.settings.hasApiKey ? 'text-green' : ''}>
            {boot.settings.hasApiKey ? '已保存（safeStorage 加密）' : '未保存'}
          </strong>
        </div>
        <div className="info-pill">
          <span className="muted">当前档案家庭时长</span>
          <strong className={boot.playtimeTrusted ? 'text-green' : 'text-amber'}>
            {boot.playtimeTrusted ? '可信（已启用）' : '未知（未启用）'}
          </strong>
        </div>
      </div>

      <div className="api-key-row">
        <input
          type="password"
          className="input grow mono"
          data-testid="api-key-input"
          placeholder={
            boot.settings.hasApiKey
              ? '已保存 API Key；留空直接同步，或输入新 Key 覆盖'
              : '粘贴 32 位十六进制 Steam Web API Key'
          }
          value={apiKey}
          autoComplete="off"
          spellCheck={false}
          onChange={(event) => setApiKey(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === 'Enter') void runSync();
          }}
        />
        <button
          type="button"
          className="btn btn-primary"
          data-testid="sync-owned-button"
          disabled={syncing || !hasProfile}
          onClick={() => void runSync()}
        >
          {syncing ? <Loader2 size={15} className="spin" /> : <RefreshCw size={15} />}
          同步时长并验证
        </button>
        {boot.settings.hasApiKey && (
          <button type="button" className="btn btn-danger-ghost" disabled={clearing} onClick={() => void clearKey()}>
            清除已保存 Key
          </button>
        )}
      </div>
      <label className="check-row">
        <input type="checkbox" checked={remember} onChange={(event) => setRemember(event.target.checked)} />
        <span>
          记住 API Key（使用系统安全存储加密后保存在本机；不勾选时仅在本次运行期间留在内存，退出即失效）
        </span>
      </label>
      <div className="muted small">
        Key 在 <a href="https://steamcommunity.com/dev/apikey" target="_blank" rel="noreferrer">Steam 社区开发者页面</a> 免费获取，必须与当前档案的 SteamID 属于同一账号。
        同步会调用 <code>IPlayerService/GetOwnedGames</code>（先不带、再带 <code>include_family_licenses=1</code>）：
        额外返回的共享游戏若全部能与本机快照中的 <code>rt_playtime_raw</code> 对上，则自动启用“家庭共享时长可信”；对不上则自动关闭（自有游戏仍使用 API 时长）。
        若 API 返回的自有游戏大多不在当前快照中，会判定为账号不匹配并拒绝写入，避免混入其它账号的数据。
      </div>

      {summary && (
        <div className={`summary-box ${summary.ok ? 'summary-ok' : 'summary-bad'}`} data-testid="owned-sync-summary">
          <div className="row gap-8 align-center">
            {summary.ok ? <CheckCircle2 size={17} className="text-green" /> : <AlertTriangle size={17} className="text-red" />}
            <strong>{summary.ok ? summary.message ?? '同步完成' : summary.error ?? '同步失败'}</strong>
          </div>
          {summary.ok && (
            <div className="summary-grid">
              <div>
                <span className="muted small">标准 GetOwnedGames 返回</span>
                <strong>{summary.standardReturned} 个</strong>
              </div>
              <div>
                <span className="muted small">含家庭许可返回</span>
                <strong>{summary.familyReturned} 个</strong>
              </div>
              <div>
                <span className="muted small">额外返回的共享游戏</span>
                <strong>{summary.extraCount} 个</strong>
              </div>
              <div>
                <span className="muted small">时长与网关吻合</span>
                <strong>
                  {summary.extraPlaytimeMatched} / {summary.extraPlaytimeChecked}
                </strong>
              </div>
              <div>
                <span className="muted small">更新自有游戏时长</span>
                <strong>{summary.updatedOwn}</strong>
              </div>
              <div>
                <span className="muted small">更新共享游戏时长</span>
                <strong>{summary.updatedShared}</strong>
              </div>
              <div>
                <span className="muted small">交叉验证</span>
                <strong className={summary.trustVerified ? 'text-green' : ''}>
                  {summary.trustVerified ? '通过' : summary.extraCount > 0 ? '未通过' : '无法判定（无额外游戏）'}
                </strong>
              </div>
              <div>
                <span className="muted small">家庭共享时长可信</span>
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
      notify(value.trim() ? '已保存手动 Steam 目录，正在重新扫描…' : '已恢复自动检测 Steam 目录，正在重新扫描…', 'info');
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
      subtitle="只读取本机 Steam 的 libraryfolders.vdf 与 appmanifest_*.acf（StateFlags & 4 视为完整安装），不修改 Steam 文件。"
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
              <span className="muted">steam.exe</span>
              <strong>{boot.steamAvailable ? '可用' : '未找到'}</strong>
            </div>
            <div className="info-pill">
              <span className="muted">清单 / 完整安装 / 未完成</span>
              <strong>
                {install.manifestCount} / {install.fullyInstalledCount} / {install.incompleteCount}
              </strong>
            </div>
            <div className="info-pill">
              <span className="muted">匹配当前档案</span>
              <strong>
                {install.matchedProfileGames} 个（清单中其它 {install.manifestOnlyCount} 个）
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
                <span className="muted small">{lib.manifestCount} 个清单</span>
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

      <div className="field-label">手动指定 Steam 目录（留空 = 自动：注册表 HKCU\Software\Valve\Steam\SteamPath → 常见安装路径）</div>
      <div className="row gap-8 wrap">
        <input
          type="text"
          className="input grow mono"
          placeholder="例如 D:\\Steam 或 C:\\Program Files (x86)\\Steam"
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
  const [limit, setLimit] = useState(String(boot.settings.coverCacheLimitMb));
  const [stats, setStats] = useState<CoverCacheStats | null>(null);
  const [savingCountry, setSavingCountry] = useState(false);
  const [savingLimit, setSavingLimit] = useState(false);
  const [clearing, setClearing] = useState(false);
  const [backingUp, setBackingUp] = useState(false);

  useEffect(() => {
    setCountry(boot.settings.storeCountry);
    setLimit(String(boot.settings.coverCacheLimitMb));
  }, [boot.settings.storeCountry, boot.settings.coverCacheLimitMb]);

  const loadStats = async () => {
    try {
      setStats(await api.getCoverStats());
    } catch {
      /* ignore */
    }
  };

  useEffect(() => {
    void loadStats();
  }, []);

  const saveCountry = async (value: string) => {
    if (savingCountry) return;
    if (value === boot.settings.storeCountry) return;
    setSavingCountry(true);
    try {
      await api.updateSettings({ storeCountry: value });
      notify(`商店地区已设为 ${value}（下次同步标签与简中名时生效）`, 'success');
      await onChanged();
    } catch (error) {
      notify(cleanError(error), 'error');
    } finally {
      setSavingCountry(false);
    }
  };

  const saveLimit = async () => {
    const parsed = Number(limit);
    if (!Number.isFinite(parsed) || parsed < 20 || parsed > 1000) {
      notify('封面缓存上限应在 20–1000 MB 之间', 'error');
      return;
    }
    setSavingLimit(true);
    try {
      await api.updateSettings({ coverCacheLimitMb: parsed });
      notify(`封面缓存上限已设为 ${Math.round(parsed)} MB（超出后自动按最久未使用清理）`, 'success');
      await onChanged();
    } catch (error) {
      notify(cleanError(error), 'error');
    } finally {
      setSavingLimit(false);
    }
  };

  const clearCovers = async () => {
    if (clearing) return;
    setClearing(true);
    try {
      const next = await api.clearCoverCache();
      setStats(next);
      notify('已清空本机封面缓存（离线时会显示占位图，联网后自动重新缓存）', 'success');
    } catch (error) {
      notify(cleanError(error), 'error');
    } finally {
      setClearing(false);
    }
  };

  const backup = async () => {
    if (backingUp) return;
    setBackingUp(true);
    try {
      const res = await api.backupDatabase();
      if (res.ok && res.path) notify(`数据库已备份到：${res.path}`, 'success');
      else if (res.error) notify(res.error, 'error');
    } catch (error) {
      notify(cleanError(error), 'error');
    } finally {
      setBackingUp(false);
    }
  };

  const countryKnown = COUNTRIES.some(([code]) => code === boot.settings.storeCountry);

  return (
    <Section id="settings" icon={<Settings2 size={18} />} title="设置与数据" subtitle="商店地区、封面缓存与本地数据库。">
      <div className="settings-grid">
        <div className="setting-block">
          <h3>商店地区（Store Country）</h3>
          <div className="muted small">
            用于 GetItems 返回官方简中名、商店类型与标签（同一游戏在不同地区的商店数据可能不同）。
            默认 US；通过内嵌登录同步成功时会自动记录登录页检测到的 steamCountry。手动修改后立即用于下一次同步（不会自动重新同步已有数据）。
          </div>
          <div className="row gap-8 wrap">
            <select className="select" value={country} onChange={(event) => setCountry(event.target.value)} aria-label="商店地区">
              {!countryKnown && <option value={boot.settings.storeCountry}>{boot.settings.storeCountry}（当前）</option>}
              {COUNTRIES.map(([code, label]) => (
                <option key={code} value={code}>
                  {label}
                </option>
              ))}
            </select>
            <button
              type="button"
              className="btn btn-secondary"
              disabled={savingCountry || country === boot.settings.storeCountry}
              onClick={() => void saveCountry(country)}
            >
              <Save size={14} /> 保存地区
            </button>
          </div>
        </div>

        <div className="setting-block">
          <h3>封面缓存（steamcover:// 协议）</h3>
          <div className="muted small">
            封面从 Steam 官方图片 CDN 获取并缓存在本机用户目录，离线或失败时显示占位图；超出上限时自动删除最久未使用的封面。
          </div>
          <div className="row gap-8 wrap align-center">
            <span className="muted small">当前缓存：</span>
            <strong data-testid="cover-cache-stats">
              {stats ? `${stats.files} 个文件 · ${formatBytes(stats.bytes)}` : '读取中…'}
            </strong>
          </div>
          <div className="row gap-8 wrap">
            <label className="inline-label">
              上限
              <input
                type="number"
                className="input input-sm"
                min={20}
                max={1000}
                step={10}
                value={limit}
                onChange={(event) => setLimit(event.target.value)}
                style={{ width: 84 }}
              />
              MB
            </label>
            <button type="button" className="btn btn-secondary btn-sm" disabled={savingLimit} onClick={() => void saveLimit()}>
              保存上限
            </button>
            <button type="button" className="btn btn-ghost btn-sm" disabled={clearing} onClick={() => void clearCovers()}>
              {clearing ? '清空中…' : '清空缓存'}
            </button>
          </div>
        </div>

        <div className="setting-block">
          <h3>本地数据库</h3>
          <div className="muted small">
            所有账号档案、游戏、别名、标记与抽选历史都在本机 SQLite 文件中，不包含 Steam 密码、Cookie 或 API Key 明文。
          </div>
          <div className="mono small db-path">{boot.dbPath}</div>
          <div className="row gap-8 wrap wrap-anywhere">
            <button type="button" className="btn btn-secondary btn-sm" disabled={backingUp} onClick={() => void backup()}>
              <Database size={14} /> {backingUp ? '正在备份…' : '备份数据库…'}
            </button>
            <span className="muted small">应用版本 v{boot.appVersion}</span>
          </div>
        </div>
      </div>
    </Section>
  );
}

// ---------------------------------------------------------- 页面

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
  void refreshKey;
  return (
    <div className="page-scroll sync-page" data-testid="sync-page">
      <header className="page-head">
        <div>
          <h1>
            <Settings2 size={24} className="text-blue" /> 同步与设置
          </h1>
          <p className="page-sub">
            管理账号档案、家庭库快照、Steam 登录同步（实验性）、兜底导出脚本、标签与简中名、可选 Web API、安装扫描与本地数据。
          </p>
        </div>
      </header>

      {!boot.activeProfile && (
        <div className="alert alert-info">
          <Info size={16} />
          <div>还没有账号档案：可以在下方“家庭库快照导入”中导入文件，或用内嵌 Steam 登录同步；两者完成前其余同步按钮不可用。</div>
        </div>
      )}

      <div className="settings-stack">
        <ProfilePanel boot={boot} onSwitchProfile={onSwitchProfile} onDeleteProfile={onDeleteProfile} onSetTrust={onSetTrust} />
        <SnapshotPanel boot={boot} library={library} onChanged={onChanged} />

        <Section
          id="steam"
          icon={<ShieldCheck size={18} />}
          title="内嵌 Steam 登录同步（实验性）"
          subtitle="在独立窗口中手动登录 Steam 商店并读取家庭组与共享库；账号不一致时必须由你确认后才切换档案。"
        >
          <SteamPanel boot={boot} onChanged={onChanged} />
        </Section>

        <Section
          id="scripts"
          icon={<FileCode2 size={18} />}
          title="兜底导出脚本（普通浏览器）"
          subtitle="书签脚本 / 油猴脚本 / 控制台脚本：无需本应用登录，在浏览器登录 Steam 商店后一键导出同样的快照 JSON。"
        >
          <FallbackScriptsCard />
        </Section>

        <TagSyncPanel boot={boot} library={library} onChanged={onChanged} />
        <AliasPanel boot={boot} onChanged={onChanged} />
        <ApiKeyPanel boot={boot} onChanged={onChanged} />
        <InstallPanel boot={boot} onScanInstall={onScanInstall} onChanged={onChanged} />
        <SettingsPanel boot={boot} onChanged={onChanged} />
      </div>
    </div>
  );
}

// 保留给可能出现的 Profile 类型引用（避免未使用告警）
export type { ProfileSummary };
