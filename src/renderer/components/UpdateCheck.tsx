import { useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { ExternalLink, RefreshCw } from 'lucide-react';
import { latestReleaseUrl } from '../../shared/releases';
import { getApi } from '../api';
import { Modal } from './Modal';
import { useToast } from './Toast';

export function UpdateCheck({ version, inline = false }: { version: string; inline?: boolean }) {
  const notify = useToast();
  const trigger = useRef<HTMLButtonElement>(null);
  const [checking, setChecking] = useState(false);
  const [current, setCurrent] = useState(false);
  const [result, setResult] = useState<{ newer?: string } | null>(null);

  async function check() {
    if (checking) return;
    setChecking(true);
    setCurrent(false);
    try {
      const newer = await getApi().checkUpdate();
      if (newer) setResult({ newer });
      else if (inline) setCurrent(true);
      else notify('当前已是最新版本 v' + version, 'success');
    } catch {
      setResult({});
    } finally {
      setChecking(false);
    }
  }

  const label = checking ? '正在检查更新…' : '检查更新';
  return <>
    <button ref={trigger} type="button" className="version-check" title={label + ' · 访问 GitHub 的公开版本信息，不发送 Steam 账号或游戏库'} aria-label={label + '，当前版本 v' + version}
      onClick={check} aria-disabled={checking} aria-busy={checking}>
      {current && <span role="status">已是最新版本</span>}v{version} <RefreshCw size={12} className={checking ? 'spin' : undefined} />
    </button>
    {result && createPortal(
      <Modal size="sm" title={result.newer ? '发现新版本 v' + result.newer : '检查更新失败'}
        returnFocusRef={trigger} onClose={() => setResult(null)}>
        <p style={{ marginBottom: 16 }}>{result.newer
          ? '当前版本为 v' + version + '。可在发布页查看更新说明并下载新版。'
          : '暂时无法获取最新版本。请检查网络或代理设置，稍后重试，也可以直接查看 GitHub 发布页。'}</p>
        <a className="btn btn-primary" href={latestReleaseUrl} target="_blank" rel="noopener noreferrer"
          onClick={() => setResult(null)}>前往 GitHub 发布页 <ExternalLink size={15} /></a>
      </Modal>, document.body,
    )}
  </>;
}
