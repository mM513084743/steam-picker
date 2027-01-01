import { useEffect, useState } from 'react';
import { HelpTip } from './HelpTip';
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
      '新建一个书签（收藏夹），名称比如「导出 Steam 游戏库」，把复制的整段 javascript: 代码粘贴到「网址 / URL」。',
      '停留在 Steam 商店页面，点击该书签，等待弹窗提示「导出完成」，浏览器会下载 steam_family_probe_report.json。',
      '回到本应用，在「同步与设置 → 游戏库文件导入」中选择下载的 JSON 文件。',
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
      '打开并登录 https://store.steampowered.com/ ，页面右下角会出现「导出 Steam 游戏库」悬浮按钮。',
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
      '等待提示「导出完成」，下载 steam_family_probe_report.json，再回到本应用导入。',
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
        切勿运行陌生人发来的脚本。
        <HelpTip label="导出脚本安全说明" title="浏览器脚本与隐私">
          <p>只在自己的浏览器登录 Steam 后使用。脚本会借用当前登录状态查询游戏库，过期时可能向 Steam 官方登录服务请求续期。</p>
          <p>无需填写密码、验证码或复制 Cookie。导出的 JSON 含账号和游戏信息，请勿作为故障日志分享。</p>
        </HelpTip>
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
            没有找到导出脚本文件，请重新安装本软件后再试。
          </div>
        )}
      </div>
    </div>
  );
}
