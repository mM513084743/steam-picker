import { useEffect, useState } from 'react';
import { Check, Copy, Download, FileCode2, Link2, RefreshCw } from 'lucide-react';
import type { FallbackScripts } from '../../shared/types';
import { cleanError, getApi } from '../api';
import { copyText, downloadText, formatDateTime } from '../lib/format';
import { useToast } from './Toast';

type ScriptKind = 'bookmarklet' | 'userscript' | 'consoleScript';

const TABS: { kind: ScriptKind; label: string; file: string; mime: string; steps: string[] }[] = [
  {
    kind: 'bookmarklet',
    label: '书签脚本',
    file: 'family-bookmarklet.txt',
    mime: 'text/plain;charset=utf-8',
    steps: [
      '在浏览器中打开并登录 https://store.steampowered.com/ ，确认右上角是自己的账号。',
      '新建一个书签（收藏夹），名称比如“Steam 家庭库导出”，把复制的整段 javascript: 代码粘贴到“网址 / URL”。',
      '停留在 Steam 商店页面，点击该书签，等待弹窗提示“导出完成”，浏览器会下载 steam_family_probe_report.json。',
      '回到本应用，在“家庭库快照导入”中选择下载的 JSON 文件。',
    ],
  },
  {
    kind: 'userscript',
    label: '油猴脚本',
    file: 'family-userscript.user.js',
    mime: 'text/javascript;charset=utf-8',
    steps: [
      '先安装浏览器扩展 Tampermonkey（油猴）或 Violentmonkey。',
      '打开扩展管理面板 → 添加新脚本，用本脚本内容替换编辑器中的全部内容并保存。',
      '打开并登录 https://store.steampowered.com/ ，页面右下角会出现“导出 Steam 家庭库”悬浮按钮。',
      '点击按钮，等待提示完成并下载 steam_family_probe_report.json，再回到本应用导入。',
    ],
  },
  {
    kind: 'consoleScript',
    label: '控制台脚本',
    file: 'family-console.js',
    mime: 'text/javascript;charset=utf-8',
    steps: [
      '在浏览器中打开并登录 https://store.steampowered.com/ 。',
      '按 F12 打开开发者工具，切换到 Console（控制台）标签。',
      '粘贴本脚本全部内容并回车（首次粘贴可能需要在控制台输入 allow pasting 确认）。',
      '等待提示“导出完成”，下载 steam_family_probe_report.json，再回到本应用导入。',
    ],
  },
];

export function FallbackScriptsCard() {
  const api = getApi();
  const notify = useToast();
  const [scripts, setScripts] = useState<FallbackScripts | null>(null);
  const [error, setError] = useState('');
  const [kind, setKind] = useState<ScriptKind>('bookmarklet');
  const [copied, setCopied] = useState(false);

  const load = async () => {
    setError('');
    try {
      setScripts(await api.getFallbackScripts());
    } catch (err) {
      setError(cleanError(err));
    }
  };

  useEffect(() => {
    void load();
  }, []);

  const tab = TABS.find((t) => t.kind === kind)!;
  const content = scripts ? scripts[kind] : '';

  const handleCopy = async () => {
    if (!content) return;
    const ok = await copyText(content);
    if (ok) {
      setCopied(true);
      notify(`已复制${tab.label}`, 'success');
      window.setTimeout(() => setCopied(false), 1800);
    } else {
      notify('复制失败，请手动全选文本框内容复制', 'error');
    }
  };

  const handleDownload = () => {
    if (!content) return;
    downloadText(tab.file, content, tab.mime);
  };

  return (
    <div className="scripts-card">
      <div className="muted small">
        如果内嵌登录窗口无法使用（Steam 要求验证码、人机验证或网络受限），可以在普通浏览器登录 Steam 商店后，用下列任意一种方式导出快照，再回到这里导入。
        脚本只向 <code>store.steampowered.com</code> 发送只读的家庭组查询，不读取密码、令牌或 Cookie，也不上传到任何第三方。
      </div>

      {error && <div className="alert alert-error">{error}</div>}

      <div className="script-tabs" role="tablist">
        {TABS.map((t) => (
          <button
            key={t.kind}
            type="button"
            role="tab"
            aria-selected={kind === t.kind}
            className={`script-tab ${kind === t.kind ? 'active' : ''}`}
            onClick={() => setKind(t.kind)}
          >
            {t.kind === 'bookmarklet' ? <Link2 size={15} /> : <FileCode2 size={15} />}
            {t.label}
          </button>
        ))}
        <button type="button" className="btn btn-ghost btn-sm" onClick={() => void load()} title="重新读取脚本文件">
          <RefreshCw size={13} /> 刷新
        </button>
      </div>

      <div className="script-body">
        <ol className="script-steps">
          {tab.steps.map((step, index) => (
            <li key={index}>{step}</li>
          ))}
        </ol>

        {content ? (
          <>
            <textarea
              className="textarea script-preview"
              readOnly
              value={content}
              rows={kind === 'bookmarklet' ? 4 : 9}
              data-testid={`script-preview-${kind}`}
              onFocus={(event) => event.currentTarget.select()}
            />
            <div className="row gap-8 wrap">
              <button type="button" className="btn btn-primary" onClick={() => void handleCopy()}>
                {copied ? <Check size={15} /> : <Copy size={15} />}
                {copied ? '已复制' : kind === 'bookmarklet' ? '复制书签脚本代码' : `复制${tab.label}`}
              </button>
              <button type="button" className="btn btn-secondary" onClick={handleDownload}>
                <Download size={15} /> 下载 {tab.file}
              </button>
              {kind === 'bookmarklet' && (
                <a
                  className="btn btn-ghost"
                  href={content}
                  draggable
                  onClick={(event) => {
                    event.preventDefault();
                    void handleCopy();
                  }}
                  title="也可以把此链接拖到浏览器书签栏"
                >
                  拖到书签栏（或点击复制）
                </a>
              )}
              <span className="muted small">
                大小 {(new Blob([content]).size / 1024).toFixed(1)} KB · 生成于{' '}
                {scripts ? formatDateTime(Math.floor(new Date(scripts.generatedAt).getTime() / 1000)) : '—'}
              </span>
            </div>
          </>
        ) : (
          <div className="alert alert-warn">
            未找到脚本文件（resources/family-bookmarklet.txt 等）。请先执行 <code>npm run build</code> 生成页面脚本。
          </div>
        )}
      </div>
    </div>
  );
}
