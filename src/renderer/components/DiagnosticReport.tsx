import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import { HelpTip } from './HelpTip';
import { FileText, ShieldCheck } from 'lucide-react';
import { diagnosticPrivacy, type DiagnosticPreview, type DiagnosticResult } from '../../shared/diagnostics';
import { getApi } from '../api';
import { Modal } from './Modal';
import './diagnosticReport.css';

const OpenReport = createContext<() => void>(() => {});

export function reportInterfaceError(kind: 'exception' | 'promise' | 'notice') {
  // The renderer never forwards the event, displayed message, form value or URL.
  void window.steamPicker?.reportInterfaceError?.(kind).catch(() => {});
}

export function DiagnosticProvider({ children }: { children: ReactNode }) {
  const [open, setOpen] = useState(false);
  const show = useCallback(() => setOpen(true), []);
  useEffect(() => {
    const exception = () => reportInterfaceError('exception');
    const rejection = () => reportInterfaceError('promise');
    window.addEventListener('error', exception);
    window.addEventListener('unhandledrejection', rejection);
    return () => {
      window.removeEventListener('error', exception);
      window.removeEventListener('unhandledrejection', rejection);
    };
  }, []);
  return (
    <OpenReport.Provider value={show}>
      {children}
      {open && <DiagnosticReport close={() => setOpen(false)} />}
    </OpenReport.Provider>
  );
}

export function DiagnosticButton({ className = 'btn btn-secondary btn-sm', short = false }: {
  className?: string; short?: boolean;
}) {
  const show = useContext(OpenReport);
  return <button type="button" className={className} onClick={show} data-testid="open-diagnostics">
    {short ? '查看诊断' : <><FileText size={15} aria-hidden="true" />查看诊断报告</>}
  </button>;
}

const messages: Record<DiagnosticResult['status'], string> = {
  saved:'已保存预览中的报告。请先核对内容，再决定是否分享。',
  canceled:'已取消，没有导出文件。',
  cleared:'已清空本机记录。之前导出的文件仍在原处。',
  busy:'正在保存，请稍候。',
  expired:'档案或记录已变化，请刷新预览后重试。',
  exists:'同名文件已存在，请换一个文件名。',
  invalid:'请选择本机文件夹，使用新的 .txt 文件名。',
  failed:'操作未完成。请检查文件夹权限和可用空间后重试。',
};

function DiagnosticReport({ close }: { close: () => void }) {
  const [preview, setPreview] = useState<DiagnosticPreview | null>(null);
  const [status, setStatus] = useState('');
  const [busy, setBusy] = useState(true);
  const [confirm, setConfirm] = useState(false);
  const pending = useRef(false);
  const sequence = useRef(0);
  const clearButton = useRef<HTMLButtonElement>(null);
  const keepButton = useRef<HTMLButtonElement>(null);

  const load = useCallback(async (after = '') => {
    const id = ++sequence.current;
    setBusy(true);
    setConfirm(false);
    setStatus('正在读取本机记录……');
    try {
      const next = await getApi().previewDiagnostics();
      if (sequence.current !== id) return;
      setPreview(next);
      setStatus(after);
    } catch {
      if (sequence.current !== id) return;
      setPreview(null);
      setStatus('暂时读不到本机记录，请刷新预览后重试。');
    } finally {
      if (sequence.current === id) setBusy(false);
    }
  }, []);
  useEffect(() => {
    void load();
    return () => { sequence.current++; };
  }, [load]);

  const act = async (action: 'save' | 'clear') => {
    if (!preview || pending.current || busy || (action === 'clear' && !confirm)) return;
    pending.current = true;
    setBusy(true);
    setStatus(action === 'save' ? '请选择保存位置。' : '正在清空……');
    try {
      const result = action === 'save' ? await getApi().saveDiagnostics(preview.token)
        : await getApi().clearDiagnostics(preview.token);
      if (result.status === 'cleared') await load(messages.cleared);
      else {
        if (result.status === 'expired') setPreview(null);
        setStatus(messages[result.status]);
      }
    } catch { setStatus(messages.failed); }
    finally {
      pending.current = false;
      setConfirm(false);
      setBusy(false);
      if (action === 'clear') requestAnimationFrame(() => clearButton.current?.focus());
    }
  };

  const empty = preview?.count === 0 && preview.storage === 'local';
  return (
    <Modal size="lg" title="本机诊断报告" onClose={() => { if (!pending.current) close(); }}>
      <div className="diagnostics" data-testid="diagnostics">
        <div className="alert alert-info">
          <ShieldCheck size={18} aria-hidden="true" />
          <div>
            <strong id="diagnostic-privacy">请核对时间和操作。报告不含账号、密码或密钥，不会自动上传。</strong>
            <HelpTip label="诊断报告隐私说明" title="导出前请核对">
              <p>{diagnosticPrivacy.fields}</p>
              <p>另存时只写入预览的文字，不覆盖已有文件。刷新后可看新错误。记录不会自动过期，可随时清空。</p>
              <p>{diagnosticPrivacy.sharing}</p>
            </HelpTip>
          </div>
          {preview && <span className="diagnostic-count">
            {preview.scope === 'profile' ? '当前档案' : '未载入档案'} · {preview.count ? `最近 ${preview.count} 条` : '暂无记录'}
          </span>}
        </div>
        {preview && <>
          {preview.cleanupPending && <p role="alert">
            部分旧记录未能清除。请检查数据目录权限或关闭占用文件的程序，再点「刷新预览」重试。
          </p>}
          {preview.storage !== 'local' && <p role="alert">
            {preview.storage === 'unreadable' ? '旧记录无法读取。这里只显示本次记录，退出后会丢失。清空时也会删除无法读取的旧记录。' :
              '部分记录只保存在内存里，退出后可能丢失。'}
          </p>}
          <pre className="diagnostic-preview" tabIndex={0} aria-label="将要导出的完整内容"
            data-testid="diagnostic-preview">{preview.text}</pre>
        </>}
        <p role="status" className="diagnostic-status">{status}</p>
        {confirm ? <div className="row gap-8 wrap align-center">
          <strong>清空这些记录？已导出的文件不受影响。</strong>
          <button type="button" className="btn btn-secondary btn-sm" ref={keepButton} aria-disabled={busy}
            onClick={() => { if (!busy) { setConfirm(false); requestAnimationFrame(() => clearButton.current?.focus()); } }}>
            保留记录
          </button>
          <button type="button" className="btn btn-danger-ghost btn-sm" aria-disabled={busy}
            onClick={() => void act('clear')}>确认清空</button>
        </div> : <div className="row gap-8 wrap align-center">
          <button type="button" className="btn btn-primary btn-sm" aria-disabled={busy || !preview}
            aria-describedby="diagnostic-privacy" onClick={() => void act('save')}>另存为文本……</button>
          <button type="button" className="btn btn-secondary btn-sm" aria-disabled={busy}
            onClick={() => { if (!busy) void load(); }}>刷新预览</button>
          <button type="button" className="btn btn-danger-ghost btn-sm" ref={clearButton}
            aria-disabled={busy || !preview || empty} onClick={() => {
              if (busy || !preview || empty) return;
              setConfirm(true);
              requestAnimationFrame(() => keepButton.current?.focus());
            }}>清空记录</button>
        </div>}
      </div>
    </Modal>
  );
}
