import { createContext, useContext, useEffect, useState, type ReactNode } from 'react';
import { HelpTip } from '../components/HelpTip';
import { Images } from 'lucide-react';
import type { ImageAction, ImageStatus } from '../../shared/images';
import { getApi, cleanError } from '../api';
import { Modal } from '../components/Modal';
import { formatBytes } from '../lib/format';
import { useToast } from '../components/Toast';
import { imageSpace } from '../lib/imageSpace';
import './images.css';

type Control = {
  s: ImageStatus;
  send: (a: ImageAction, value?: boolean) => Promise<ImageStatus | undefined>;
};
const Context = createContext<Control | null>(null);
function DownloadHelp() {
  return (
    <HelpTip label="图片下载隐私说明" title="图片下载与缓存">
      <p>优先复用本机 Steam 图片，所有账号共用。清理缓存不会删除 Steam 原图。</p>
      <p>下载时会向 Steam 图片服务器请求带有游戏编号的图片，可能透露你查看过哪些游戏。无需密码或 API Key。</p>
    </HelpTip>
  );
}
const labels = {
  idle: '空闲',
  paused: '已暂停',
  running: '下载中',
  space: '空间不足，请腾出至少 512 MB 后继续',
  offline: '网络异常，稍后自动重试',
  disk: '无法写入，请检查磁盘后继续',
};
const sum = (s: ImageStatus) => s.counts.reduce((a, b) => a + b, 0);

export function ImageProvider({
  library,
  picker,
  open,
  children,
}: {
  library: unknown;
  picker: boolean;
  open: () => void;
  children: ReactNode;
}) {
  const [s, set] = useState<ImageStatus>();
  const [all, choose] = useState(true);
  const [auto, toggle] = useState(true);
  const notify = useToast();
  function send(a: ImageAction, v?: boolean) {
    return getApi()
      .images(a, v)
      .then((next) => {
        set(next);
        return next;
      })
      .catch((e) => {
        notify(cleanError(e), 'error');
        return undefined;
      });
  }
  useEffect(() => {
    send('sync');
  }, [library]);
  useEffect(() => {
    const id = setInterval(() => send('status'), s?.phase === 'running' ? 1000 : 5000);
    return () => clearInterval(id);
  }, [s?.phase]);
  const later = () => send('later');
  const estimate = s && imageSpace(s.bytes, s.total * s.counts.length - sum(s));

  return (
    <Context.Provider value={s ? { s, send } : null}>
      {children}
      {s?.prompt && library != null && (
        <Modal title="让游戏图片加载得更快" onClose={later}>
          <div className="image-stack">
            <p>
              所有账号共 {s.total} 款游戏。已复用 Steam 本地图片 {s.steamFiles} 张，补齐其余图片预计还需{' '}
              {estimate?.extra}，补齐后本软件共占约 {estimate?.total}。下载时可正常抽卡。
            </p>
            <div className="small muted">图片下载与隐私<DownloadHelp /></div>
            <label>
              <input
                type="radio"
                checked={all}
                onChange={() => {
                  choose(true);
                  toggle(true);
                }}
              />{' '}
              后台下载缺失图片（推荐）
            </label>
            <label>
              <input
                type="radio"
                checked={!all}
                onChange={() => {
                  choose(false);
                  toggle(false);
                }}
              />{' '}
              仅在使用时下载
            </label>
            <label>
              <input type="checkbox" checked={auto} onChange={(e) => toggle(e.target.checked)} />{' '}
              新增游戏时自动下载图片
            </label>
            <label>
              <input
                type="checkbox"
                checked={s.autoDedupe}
                onChange={(e) => send('autoDedupe', e.target.checked)}
              />
              同步或扫描时自动清理与 Steam 完全相同的副本
            </label>
            <div className="row gap-8">
              <button className="btn btn-primary" onClick={() => send(all ? 'all' : 'demand', auto)}>
                {all ? '开始下载' : '保存选择'}
              </button>
              <button className="btn btn-ghost" data-testid="images-later" onClick={later}>
                稍后设置
              </button>
            </div>
          </div>
        </Modal>
      )}
      {s && picker && s.phase !== 'idle' && (
        <button className="image-hint" onClick={open}>
          图片{labels[s.phase]} · 剩余 {s.pending} 张
        </button>
      )}
    </Context.Provider>
  );
}

export function ImageSettings() {
  const ctx = useContext(Context);
  const [confirm, ask] = useState<'clean' | 'clear' | 'dedupe'>();
  const [scanning, setScanning] = useState(false);
  const notify = useToast();
  if (!ctx) return null;
  const { s, send } = ctx;
  const n = sum(s),
    total = s.total * s.counts.length;
  const busy = s.phase !== 'idle',
    running = s.phase === 'running';
  const eta = Math.ceil(s.eta);
  const space = imageSpace(s.bytes, total - n);
  return (
    <section className="card settings-section" data-testid="image-settings">
      <header className="section-head">
        <div className="section-title">
          <span className="section-icon">
            <Images size={18} />
          </span>
          <div>
            <h2>游戏图片缓存<DownloadHelp /></h2>
            <span className="muted small">仅统计抽选器占用的空间，清理不会删除 Steam 原图。</span>
          </div>
        </div>
        <strong data-testid="steam-reuse-stats">
          {s.steamFound ? `已复用 Steam 图片 ${s.steamFiles} 张` : '未找到 Steam 图片目录'}
        </strong>
      </header>
      <div className="image-stack">
        <div className="image-line">
          <strong>
            已集齐 {s.complete} / {s.total} 款
          </strong>
          <span>
            {busy ? labels[s.phase] : n === total && total ? '已全部缓存' : '还缺 ' + (total - n) + ' 张'}{' · '}
            {total ? Math.floor((n / total) * 100) : 0}%
          </span>
        </div>
        <progress aria-label="已缓存图片" value={n} max={total || 1} />
        <div className="image-line muted small">
          {['横版封面', '游戏背景', '游戏库横图', '竖版海报'].map((t, i) => (
            <span key={t}>
              {t} · {s.counts[i]} / {s.total}
            </span>
          ))}
        </div>
        <div className="image-sources">
          <div>
            <strong data-testid="cover-cache-stats">当前占用 · {formatBytes(s.bytes)}</strong>
            <span>本软件已缓存 {s.files} 张，所有账号共用</span>
          </div>
          <div>
            <strong>预计新增 · {space.extra}</strong>
            <span>可下载 {Math.max(0, total - n - s.missing)} 张 · 官方暂缺 {s.missing} 张</span>
          </div>
          <div>
            <strong>补齐后预计共占 · {space.total}</strong>
            <span>按每张 0.12–0.45 MB 估算，含暂缺图片</span>
          </div>
        </div>
        {running && (
          <div>
            剩余 {s.pending} 张 · {formatBytes(Math.round(s.speed))}/s ·{' '}
            {eta ? '预计 ' + Math.floor(eta / 60) + ' 分 ' + (eta % 60) + ' 秒' : '正在估算时间'}
          </div>
        )}
        {s.failed + s.missing > 0 && (
          <div className="small muted">
            下载失败 {s.failed} 张 · 官方暂缺 {s.missing} 张，7 天后再次请求时会再检查，也可以手动重试。
          </div>
        )}
        <div className="row gap-8 wrap">
          {!busy ? (
            <>
              <button
                className="btn btn-secondary"
                disabled={scanning}
                onClick={async () => {
                  setScanning(true);
                  const result = await send('scan');
                  setScanning(false);
                  if (result)
                    notify(
                      '扫描完成，复用 ' +
                        result.steamFiles +
                        ' 张 Steam 图片，用于 ' +
                        result.steamSlots +
                        ' 个图片位置',
                      'success',
                    );
                }}
              >
                {scanning ? '正在扫描……' : '扫描本地图片'}
              </button>
              <button
                className="btn btn-primary"
                disabled={scanning || n + s.missing === total}
                onClick={() => send('all')}
              >
                下载缺失图片
              </button>
              <button
                className="btn btn-secondary"
                disabled={!s.failed && !s.missing}
                onClick={() => send('retry')}
              >
                重试失败
              </button>
            </>
          ) : (
            <>
              <button className="btn btn-primary" onClick={() => send(running ? 'pause' : 'resume')}>
                {running ? '暂停下载' : '继续下载'}
              </button>
              <button className="btn btn-secondary" onClick={() => send('cancel')}>
                取消下载
              </button>
            </>
          )}
          <button
            className="btn btn-ghost"
            disabled={busy || scanning || !s.files}
            onClick={async () => {
              setScanning(true);
              try {
                await send('duplicates');
              } finally {
                setScanning(false);
              }
            }}
          >
            检查重复图片
          </button>
          {!!s.duplicates?.count && (
            <button className="btn btn-secondary" disabled={busy || scanning} onClick={() => ask('dedupe')}>
              清理重复图片
            </button>
          )}
          <button className="btn btn-ghost" disabled={busy || !s.unused} onClick={() => ask('clean')}>
            清理不再使用的图片 ({s.unused})
          </button>
          <button className="btn btn-danger-ghost" disabled={busy || !s.files} onClick={() => ask('clear')}>
            清空缓存
          </button>
        </div>
        <div className="image-line">
          <label>
            <input type="checkbox" checked={s.auto} onChange={(e) => send('auto', e.target.checked)} />{' '}
            新增游戏时自动下载图片
          </label>
          <label>
            <input type="checkbox" checked={s.restart} onChange={(e) => send('restart', e.target.checked)} />{' '}
            启动后继续未完成的下载
          </label>
        </div>
      </div>
      {s.duplicates && (
        <p role="status">
          重复 {s.duplicates.count} 张，可释放 {formatBytes(s.duplicates.bytes)}。已清理{' '}
          {s.duplicates.removed} 张，释放 {formatBytes(s.duplicates.freed)}。保留 {s.duplicates.kept}{' '}
          张（类型或内容不同、无法核验或正在使用）。
        </p>
      )}
      {confirm && (
        <Modal title="确认清理图片" onClose={() => ask(undefined)}>
          <p>
            {confirm === 'dedupe'
              ? '重新核对并删除本软件中与 Steam 完全相同的图片副本？Steam 原文件会保留。'
              : confirm === 'clear'
                ? '删除本软件的全部图片缓存？Steam 原文件会保留。'
                : '删除所有账号都不再使用的 ' + s.unused + ' 张图片？'}{' '}
            游戏记录和偏好将保留。
          </p>
          <button
            className="btn btn-danger"
            onClick={() => {
              send(confirm);
              ask(undefined);
            }}
          >
            确认删除
          </button>{' '}
          <button className="btn btn-ghost" onClick={() => ask(undefined)}>
            返回
          </button>
        </Modal>
      )}
    </section>
  );
}
