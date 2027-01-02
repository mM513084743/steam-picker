import { useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  ExternalLink,
  Eye,
  Gamepad2,
  Loader2,
  LogIn,
  LogOut,
  RefreshCw,
  UserCheck,
} from 'lucide-react';
import type { BootstrapData, SteamSyncResult } from '../../shared/types';
import { cleanError, getApi } from '../api';
import { HelpTip } from './HelpTip';
import { useToast } from './Toast';

const STATE_LABEL: Record<string, string> = {
  idle: '未打开登录窗口',
  window_open: '登录窗口已打开，等待登录',
  logged_in: '已登录 Steam 商店',
  syncing: '正在同步游戏库……',
  error: '登录窗口加载失败',
  clearing: '正在清除登录数据…',
  clear_failed: '登录数据未清除完整',
};

type Action = 'open' | 'sync' | 'silent' | 'logout' | 'apply' | 'discard';

export function SteamPanel({ boot, onChanged, welcome = false }: { welcome?: boolean; boot: BootstrapData; onChanged: () => Promise<void> | void }) {
  const api = getApi();
  const notify = useToast();
  const status = boot.steamStatus;
  const [busy, setBusy] = useState<Action | null>(null);
  const [result, setResult] = useState<SteamSyncResult | null>(null);
  const [error, setError] = useState('');

  const pending = status.pendingAccount ?? result?.pendingAccount ?? null;

  const run = async (action: Action, fn: () => Promise<void>) => {
    if (busy) return;
    setBusy(action);
    setError('');
    try {
      await fn();
    } catch (err) {
      const message = cleanError(err);
      setError(message);
      notify(message, 'error');
    } finally {
      setBusy(null);
      try {
        await onChanged();
      } catch {
        /* ignore */
      }
    }
  };

  const openLogin = () =>
    run('open', async () => {
      setResult(null);
      await api.steamOpenLogin();
    });

  const sync = () =>
    run('sync', async () => {
      const res = await api.steamSync();
      setResult(res);
      if (res.ok) {
        const d = res.diff;
        notify(
          `Steam 同步成功：${d ? `新增 ${d.added} 款、移除 ${d.removed} 款、拥有者变化 ${d.ownersChanged} 款、当前共 ${d.totalAfter} 款游戏` : '游戏库已更新'}`,
          'success',
        );
      } else if (res.code === 'account_mismatch') {
        notify('检测到与当前档案不同的 Steam 账号，请在下方确认是否切换。', 'info');
      } else {
        setError(res.message ?? '同步失败');
      }
    });

  const syncSilent = () =>
    run('silent', async () => {
      const res = await api.steamSyncSilent();
      setResult(res);
      if (res.ok) {
        const d = res.diff;
        notify(
          `后台自动同步成功：${d ? `新增 ${d.added} 款、移除 ${d.removed} 款、当前共 ${d.totalAfter} 款游戏` : '游戏库已更新'}`,
          'success',
        );
      } else if (res.code === 'account_mismatch') {
        notify('后台会话与当前档案不是同一个 Steam 账号，请在下方确认是否切换。', 'info');
      } else {
        setError(res.message ?? '后台同步未完成，请先打开登录窗口完成一次登录。');
      }
    });

  const applyPending = () =>
    run('apply', async () => {
      const res = await api.steamApplyPending();
      if (res.ok) {
        setResult(res);
        notify(
          `已切换到 ${res.steamidMasked ?? '检测到的账号'} 并导入游戏库（${res.diff?.totalAfter ?? 0} 款游戏）`,
          'success',
        );
      } else {
        setError(res.message ?? '导入失败');
      }
    });

  const discardPending = () =>
    run('discard', async () => {
      setResult(null);
      await api.steamDiscardPending();
      notify('已放弃本次同步结果，当前档案未改变', 'info');
    });

  const logout = () =>
    run('logout', async () => {
      setResult(null);
      const cleared = await api.steamLogout();
      if (cleared.state !== 'idle') throw Error(cleared.message || '登录数据未能全部清除，请重试。');
      notify('已退出并清除内嵌登录窗口的 Cookie 与缓存', 'success');
    });

  const needsCleanup = status.state === 'clearing' || status.state === 'clear_failed';
  const canSync = status.windowOpen || status.state === 'logged_in';

  // A closed window does not imply that the saved Steam session was cleared.
  const welcomeIdle = welcome && status.state === 'idle' && !status.windowOpen &&
    !status.steamidMasked && !status.message && !pending && !error && !result;
  const highlightSync = welcome && status.windowOpen && status.state !== 'error' && !needsCleanup;
  const refreshStyle = welcomeIdle ? 'btn-ghost' : highlightSync ? 'btn-secondary' : 'btn-primary';
  const privacy = (
    <HelpTip label="内嵌 Steam 登录说明" title="Steam 登录与隐私">
      <p>密码和验证码只在 Steam 官方登录页输入，抽选器不会读取或保存。</p>
      <p>可同步个人和家庭共享游戏库。读取家庭库、续期登录状态会用到 Steam 未公开的网页接口。Steam 改版后可能需要重新登录，或暂时无法同步。</p>
      <p>{boot.settings.temporaryLogin ? '系统密钥环不可用，本次登录 Cookie 只存在内存中，退出抽选器后不保留。' :
        '登录 Cookie 保存在这台电脑上，供后台刷新使用。'}共用电脑请在用完后点「退出并清除登录数据」。</p>
      {welcome && <p>
        <a href="https://store.steampowered.com/" target="_blank" rel="noreferrer">打开 Steam 商店 <ExternalLink size={14} /></a>
        会使用系统浏览器，与这里的登录状态互不影响。
      </p>}
    </HelpTip>
  );
  const openButton = (
    <button type="button" className={welcomeIdle ? 'btn btn-primary btn-lg' : 'btn btn-secondary'}
      aria-describedby="steam-login-privacy" disabled={busy !== null || needsCleanup} onClick={() => void openLogin()}>
      {busy === 'open' ? <Loader2 size={15} className="spin" /> : <LogIn size={15} />}
      {status.windowOpen ? '聚焦 Steam 登录窗口' : status.state === 'error' ? '重新打开登录窗口' : '打开 Steam 登录窗口'}
    </button>
  );

  const actions = (
    <div className={welcomeIdle ? 'welcome-login-actions' : 'row gap-8 wrap'}>
      <button type="button" className={`btn ${refreshStyle}`}
        data-testid="steam-silent-sync" disabled={busy !== null || needsCleanup} onClick={() => void syncSilent()}>
        {busy === 'silent' ? <Loader2 size={15} className="spin" /> : <RefreshCw size={15} />}
        {welcomeIdle ? '后台刷新' : '后台自动刷新（免弹窗）'}
      </button>
      {!welcomeIdle && openButton}
      {!welcomeIdle && (
        <button type="button" className={highlightSync ? 'btn btn-primary' : 'btn btn-secondary'}
          disabled={busy !== null || !canSync} onClick={() => void sync()}>
          {busy === 'sync' ? <Loader2 size={15} className="spin" /> : <RefreshCw size={15} />}
          从已打开窗口同步
        </button>
      )}
      <button
        type="button"
        className="btn btn-ghost"
        disabled={busy !== null || status.state === 'clearing'}
        onClick={() => void logout()}
      >
        {busy === 'logout' ? <Loader2 size={15} className="spin" /> : <LogOut size={15} />}
        {status.state === 'clear_failed' ? '重试清除登录数据' : '退出并清除登录数据'}
      </button>
    </div>
  );

  return (
    <div className="steam-panel">
      {welcome && <div className="welcome-safety" id="steam-login-privacy">
        密码和验证码只在 Steam 官方登录页输入。{boot.settings.temporaryLogin && '本次登录仅在运行时有效。'}{privacy}
      </div>}

      {welcomeIdle ? (
        <div className="welcome-login" data-testid="steam-status" data-state={status.state}>
          <Gamepad2 size={36} />
          <div className="drop-title">同步个人和家庭共享游戏</div>
          {openButton}
          {actions}
        </div>
      ) : (
        <>
          <div className={`steam-status steam-status-${status.state}`} data-testid="steam-status" data-state={status.state}>
            <span className={`status-dot status-dot-${status.state}`} />
            <div className="steam-status-main">
              <div className="steam-status-title">
                {STATE_LABEL[status.state] ?? status.state}
                {status.steamidMasked && (
                  <span className="badge badge-owned" title="已隐藏部分号码的 SteamID">
                    当前登录 {status.steamidMasked}
                  </span>
                )}
                {!welcome && privacy}
              </div>
              <div className="muted small" id={welcome ? undefined : 'steam-login-privacy'}>
                {status.message || (status.windowOpen ? '请在 Steam 官方页面完成登录，保持窗口打开。' :
                  !welcome && '密码和验证码只在 Steam 官方登录页输入。')}
              </div>
            </div>
          </div>
          {actions}
        </>
      )}

      {pending && (
        <div className="pending-account" data-testid="steam-pending">
          <div className="pending-head">
            <UserCheck size={17} />
            <strong>检测到另一个 Steam 账号：{pending.steamidMasked ?? '未知'}</strong>
          </div>
          <div className="muted small">
            本次同步的游戏库属于 {pending.steamidMasked}，与当前档案
            {boot.activeProfile ? `（${boot.activeProfile.steamid.slice(0, 5)}…${boot.activeProfile.steamid.slice(-4)}）` : ''}
            不同。账号档案彼此隔离：确认后只会切换到该账号自己的档案（已有则更新，没有则新建），不会把两个账号的数据合并。
          </div>
          <div className="row gap-8 wrap">
            <button
              type="button"
              className="btn btn-primary"
              data-testid="steam-apply-pending"
              disabled={busy !== null}
              onClick={() => void applyPending()}
            >
              {busy === 'apply' ? <Loader2 size={15} className="spin" /> : <CheckCircle2 size={15} />}
              切换到该账号并导入本次同步
            </button>
            <button
              type="button"
              className="btn btn-ghost"
              data-testid="steam-discard-pending"
              disabled={busy !== null}
              onClick={() => void discardPending()}
            >
              放弃本次同步
            </button>
          </div>
        </div>
      )}

      {error && (
        <div className="alert alert-error" data-testid="steam-error">
          <AlertTriangle size={16} />
          <div>{error}</div>
        </div>
      )}

      {result && result.ok && (
        <div className="alert alert-success" data-testid="steam-sync-success">
          <CheckCircle2 size={16} />
          <div>
            <div>
              同步成功：账号 {result.steamidMasked}
              {result.created ? '（新建档案）' : '（更新已有档案）'}
              {result.switchedProfile ? '，已自动切换到该账号档案' : ''}。
            </div>
            {result.diff && (
              <div className="small">
                新增 {result.diff.added} · 移除 {result.diff.removed} · 所有者变化 {result.diff.ownersChanged} · 排除状态变化{' '}
                {result.diff.excludedChanged} · 当前共 {result.diff.totalAfter} 款游戏（自己拥有 {result.diff.ownedAfter}，家庭共享可玩{' '}
                {result.diff.familyPlayableAfter}）
              </div>
            )}
            {result.detectedCountry && (
              <div className="small">
                <Eye size={12} style={{ verticalAlign: '-2px' }} /> 已从登录页检测商店地区：{result.detectedCountry}（用于标签与中文名同步）
              </div>
            )}
          </div>
        </div>
      )}

      {!welcome && <div className="muted small">
        需要帮助？<a href="https://store.steampowered.com/" target="_blank" rel="noreferrer">打开 Steam 商店 <ExternalLink size={11} style={{ verticalAlign: '-1px' }} /></a>
        （会在系统浏览器中打开，内嵌登录窗口与系统浏览器的登录状态互不影响）。
      </div>}
    </div>
  );
}
