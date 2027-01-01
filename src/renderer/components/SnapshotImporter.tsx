import { useRef, useState, type DragEvent } from 'react';
import { HelpTip } from './HelpTip';
import { AlertTriangle, CheckCircle2, FileJson, Upload, X } from 'lucide-react';
import type { SnapshotPreview } from '../../shared/types';
import { cleanError, getApi } from '../api';
import { formatIso } from '../lib/format';
import { useToast } from './Toast';

const MAX_FILE_BYTES = 40 * 1024 * 1024;
const fileHint = '支持浏览器导出工具生成的清单，或本应用导出的 steam_family_probe_report.json';

export function SnapshotImporter({ onImported, onCommitting, welcome = false }: {
  welcome?: boolean;
  onImported: () => void | Promise<void>;
  onCommitting?: (active: boolean) => void;
}) {
  const api = getApi();
  const notify = useToast();
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [rawText, setRawText] = useState('');
  const [fileName, setFileName] = useState('');
  const [preview, setPreview] = useState<SnapshotPreview | null>(null);
  const [parseError, setParseError] = useState('');
  const [importErrors, setImportErrors] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [importing, setImporting] = useState(false);
  const [dragging, setDragging] = useState(false);
  const [pasteMode, setPasteMode] = useState(false);
  const [pasteText, setPasteText] = useState('');

  const reset = () => {
    setRawText('');
    setFileName('');
    setPreview(null);
    setParseError('');
    setImportErrors([]);
    setBusy(false);
    setDragging(false);
    if (fileInputRef.current) fileInputRef.current.value = '';
  };

  const inspectText = async (text: string, name: string) => {
    setParseError('');
    setImportErrors([]);
    setBusy(true);
    try {
      const result = await api.previewSnapshot(text);
      setRawText(text);
      setFileName(name);
      setPreview(result);
      if (!result.ok) setParseError('');
    } catch (error) {
      reset();
      setParseError(cleanError(error));
    } finally {
      setBusy(false);
    }
  };

  const handleFile = async (file: File | undefined | null) => {
    if (!file) return;
    if (file.size > MAX_FILE_BYTES) {
      setParseError(`文件过大（${(file.size / 1024 / 1024).toFixed(1)} MB），上限 40 MB`);
      return;
    }
    try {
      const text = await file.text();
      await inspectText(text, file.name);
    } catch (error) {
      setParseError(`读取文件失败：${cleanError(error)}`);
    }
  };

  const onDrop = (event: DragEvent<HTMLDivElement>) => {
    event.preventDefault();
    setDragging(false);
    const file = event.dataTransfer.files?.[0];
    if (file) void handleFile(file);
  };

  const confirmImport = async () => {
    if (!rawText || importing) return;
    setImporting(true);
    onCommitting?.(true);
    setImportErrors([]);
    try {
      const result = await api.importSnapshot(rawText);
      if (result.ok && result.profileId) {
        const d = result.diff;
        const parts = [
          result.created ? '已新建账号档案' : '已更新已有账号档案',
          d ? `新增 ${d.added}、移除 ${d.removed}、所有者变化 ${d.ownersChanged}、排除状态变化 ${d.excludedChanged}` : '',
          d ? `当前共 ${d.totalAfter} 款游戏（自己拥有 ${d.ownedAfter}，家庭共享可玩 ${d.familyPlayableAfter}）` : '',
        ].filter(Boolean);
        notify(parts.join('；'), 'success');
        reset();
        setPasteMode(false);
        setPasteText('');
        await onImported();
      } else {
        const errors = result.errors && result.errors.length > 0 ? result.errors : ['导入失败'];
        setImportErrors(errors);
        notify(errors[0], 'error');
      }
    } catch (error) {
      const message = cleanError(error);
      setImportErrors([message]);
      notify(message, 'error');
    } finally {
      setImporting(false);
      onCommitting?.(false);
    }
  };

  const activeErrors = preview && !preview.ok ? preview.errors : [];

  return (
    <div className="snapshot-importer">
      <div className={welcome ? 'welcome-safety' : 'small muted'}>
        {pasteMode ? '只粘贴游戏库 JSON，请勿粘贴密码或验证码。' : '仅导入自己的游戏库文件，请勿分享。'}
        <HelpTip label="游戏库文件隐私说明" title="导入游戏库文件">
          <p>文件可能含 SteamID、游戏清单和家庭成员编号。抽选器在本机预览，确认后才更新档案。</p>
          <p>请勿粘贴密码、验证码、Cookie 或 API Key。</p>
          {welcome && <>
            <p>{fileHint}。</p>
            <p>粘贴时请留意剪贴板历史和跨设备同步。</p>
          </>}
        </HelpTip>
      </div>
      <input
        ref={fileInputRef}
        type="file"
        accept=".json,application/json"
        className="hidden-input"
        data-testid="snapshot-file-input"
        onChange={(event) => {
          void handleFile(event.target.files?.[0]);
          event.target.value = '';
        }}
      />

      {!preview && (
        <>
          <div
            className={`drop-zone ${dragging ? 'drop-zone-active' : ''}`}
            onDragOver={(event) => {
              event.preventDefault();
              setDragging(true);
            }}
            onDragLeave={() => setDragging(false)}
            onDrop={onDrop}
            role="group"
            aria-label="拖放或选择游戏库 JSON 文件"
          >
            <FileJson size={welcome ? 36 : 30} className="drop-icon" />
            <div className="drop-title">{welcome ? '把 JSON 文件拖到这里' : '把游戏库文件（JSON）拖到这里'}</div>
            {!welcome && <div className="drop-sub">{fileHint}</div>}
            <div className="drop-actions">
              <button
                type="button"
                className={welcome ? 'btn btn-secondary btn-lg' : 'btn btn-primary'}
                disabled={busy}
                onClick={() => fileInputRef.current?.click()}
              >
                <Upload size={15} /> {busy ? '正在检查……' : '选择 JSON 文件'}
              </button>
              <button type="button" className="btn btn-ghost" onClick={() => setPasteMode((v) => !v)}>
                {pasteMode ? '收起文本框' : '或粘贴 JSON 内容'}
              </button>
            </div>
          </div>
          {pasteMode && (
            <div className="paste-box">
              <textarea
                className="textarea"
                rows={4}
                placeholder="在此粘贴游戏库 JSON 文本……"
                value={pasteText}
                onChange={(event) => setPasteText(event.target.value)}
              />
              <div className="row gap-8">
                <button
                  type="button"
                  className="btn btn-secondary"
                  disabled={!pasteText.trim() || busy}
                  onClick={() => void inspectText(pasteText, '粘贴的 JSON')}
                >
                  校验并预览
                </button>
                <button type="button" className="btn btn-ghost" onClick={() => setPasteText('')}>
                  清空
                </button>
              </div>
            </div>
          )}
          {(parseError || activeErrors.length > 0) && (
            <div className="alert alert-error">
              <AlertTriangle size={16} />
              <div>
                {(parseError ? [parseError] : activeErrors).map((err, index) => (
                  <div key={index}>{err}</div>
                ))}
              </div>
            </div>
          )}
        </>
      )}

      {preview && preview.ok && (
        <div className="snapshot-preview" data-testid="snapshot-preview">
          <div className="snapshot-head">
            <div>
              <div className="snapshot-title">
                <CheckCircle2 size={17} className="text-green" /> 文件校验通过
                {fileName ? <span className="muted"> · {fileName}</span> : null}
              </div>
              <div className="muted small">
                账号 {preview.steamidMasked}
                {preview.familyGroupId ? ` · Steam 家庭 ${preview.familyGroupId}` : ''} · 导出时间{' '}
                {formatIso(preview.generatedAt)}
              </div>
            </div>
            <button type="button" className="icon-btn" onClick={reset} disabled={importing} aria-label="取消预览">
              <X size={17} />
            </button>
          </div>

          <div className="stat-grid stat-grid-5">
            <div className="stat-box">
              <div className="stat-num">{preview.appCount ?? 0}</div>
              <div className="stat-label">游戏总数</div>
            </div>
            <div className="stat-box">
              <div className="stat-num text-blue">{preview.ownedByMe ?? 0}</div>
              <div className="stat-label">自己拥有</div>
            </div>
            <div className="stat-box">
              <div className="stat-num text-violet">{preview.familyOnly ?? 0}</div>
              <div className="stat-label">家庭共享（他人拥有）</div>
            </div>
            <div className="stat-box">
              <div className="stat-num text-green">{preview.familyPlayable ?? 0}</div>
              <div className="stat-label">家庭共享且可玩</div>
            </div>
            <div className="stat-box">
              <div className="stat-num text-amber">{preview.sharingExcluded ?? 0}</div>
              <div className="stat-label">暂不支持共享（家庭共享）</div>
            </div>
          </div>

          {!!preview.ownerUnknown && (
            <p>另有 {preview.ownerUnknown} 款归属未知，已计入总数。</p>
          )}
          {preview.sameAsActive ? (
            <div className="alert alert-info">
              该文件属于当前账号档案（{preview.steamidMasked}）：导入会用新文件更新该档案，不会与其他账号合并。
            </div>
          ) : preview.activeSteamidMasked ? (
            <div className="alert alert-warn">
              当前档案属于 {preview.activeSteamidMasked}，该文件属于 {preview.steamidMasked}。
              确认导入后会把 {preview.steamidMasked} 设为当前档案
              {preview.targetExists ? '（更新其已有档案）' : '（新建档案）'}；两个账号的数据完全隔离，不会合并。
            </div>
          ) : (
            <div className="alert alert-info">
              {preview.targetExists ? '将更新已有账号档案' : '将新建账号档案'}：{preview.steamidMasked}
              {preview.familyGroupId ? ` · Steam 家庭 ${preview.familyGroupId}` : ''}
            </div>
          )}

          {preview.changes && (
            <div className={preview.changes.removed ? 'alert alert-error' : 'alert'}>
              <div>
                原有 {preview.changes.before} 款，新增 {preview.changes.added} 款，将移除 {preview.changes.removed} 款。
                {preview.changes.removed > 0 && '请检查文件是否完整。移除前会再次确认。'}
                更新前会自动备份数据库。
              </div>
            </div>
          )}

          {importErrors.length > 0 && (
            <div className="alert alert-error">
              <AlertTriangle size={16} />
              <div>
                {importErrors.map((err, index) => (
                  <div key={index}>{err}</div>
                ))}
              </div>
            </div>
          )}

          <div className="row gap-10">
            <button
              type="button"
              className="btn btn-primary btn-lg"
              data-testid="snapshot-confirm-import"
              disabled={importing}
              onClick={() => void confirmImport()}
            >
              {importing ? '正在导入……' : `确认导入 ${preview.appCount ?? 0} 款游戏`}
            </button>
            <button type="button" className="btn btn-ghost" disabled={importing} onClick={reset}>
              取消
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
