import { Activity, lazy, Suspense, useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Loader2, RefreshCw, TriangleAlert } from 'lucide-react';
import type { BootstrapData, LibraryResponse } from '../shared/types';
import { initialMode, modeStorageKey, type UseMode } from '../core/minimal';
import { cleanError, getApi } from './api';
import { DiagnosticButton } from './components/DiagnosticReport';
import { useToast } from './components/Toast';
import { maskSteamId } from './lib/format';
import { loadFullEffects } from './lib/loadFullEffects';
import './minimalShell.css';

const ModeChoice = lazy(() => import('./components/MinimalView').then(m => ({ default: m.ModeChoice })));
const MinimalWorkspace = lazy(() => import('./MinimalWorkspace'));
const FullWorkspace = lazy(async () => {
  const [workspace] = await Promise.all([import('./FullWorkspace'), loadFullEffects()]);
  return workspace;
});

function readMode() {
  try { return localStorage.getItem(modeStorageKey); } catch { return null; }
}

function Waiting() {
  return <div className="splash" role="status"><Loader2 className="spin" size={24} />正在打开…</div>;
}

export default function App() {
  const api = getApi();
  const notify = useToast();
  const [boot, setBoot] = useState<BootstrapData | null>(null);
  const [library, setLibrary] = useState<LibraryResponse | null>(null);
  const request = useRef(0);
  const [loading, setLoading] = useState(true);
  const [fatal, setFatal] = useState('');
  const [refreshKey, setRefreshKey] = useState(0);
  const refreshAll = useCallback(async () => {
    const token = ++request.current;
    try {
      const [b, lib] = await Promise.all([api.getBootstrap(), api.getLibrary()]);
      if (token !== request.current || b.activeProfile?.id !== lib?.profile.id) return;
      setBoot(b);
      setLibrary(lib);
      setRefreshKey((k) => k + 1);
      setFatal('');
    } catch (error) {
      if (token !== request.current) return;
      setFatal(cleanError(error));
      notify(cleanError(error), 'error');
    }
  }, [api, notify]);

  const [preference, setPreference] = useState(readMode);
  const profile = boot?.activeProfileId;
  const mode = initialMode(preference, !!boot?.profiles.length);
  // Never mount an unused workspace. While away, Activity suspends effects,
  // shortcuts and timers but retains the current batch, locks or search.
  const [held, setHeld] = useState<{ mode: UseMode; profile: number }>();
  const switchMode = (next: UseMode) => {
    if (mode === next) return;
    setHeld(mode !== 'choose' && profile ? { mode, profile } : undefined);
    setPreference(next);
    try { localStorage.setItem(modeStorageKey, next); }
    catch { notify('本次已切换，下次打开时可能需要重新选择', 'info'); }
  };
  useEffect(() => {
    if (held && profile !== held.profile) setHeld(undefined);
  }, [profile, held]);

  useLayoutEffect(() => {
    const html = document.documentElement;
    html.dataset.mode = mode;
    if (mode !== 'full') {
      delete html.dataset.theme;
      delete html.dataset.perf;
      delete document.body.dataset.theme;
      delete document.body.dataset.foil;
    }
  }, [mode]);

  const initialLoad = useCallback(async () => {
    setLoading(true);
    await refreshAll();
    setLoading(false);
  }, [refreshAll]);

  useEffect(() => {
    void initialLoad();
  }, [initialLoad]);

  useEffect(() => {
    const off = api.onSteamStatus((status) => {
      setBoot((b) => (b ? { ...b, steamStatus: status } : b));
    });
    return off;
  }, [api]);

  const switchProfile = async (profileId: number) => {
    try {
      const token = ++request.current;
      const b = await api.switchProfile(profileId);
      const lib = await api.getLibrary();
      if (token !== request.current || b.activeProfile?.id !== lib?.profile.id) return;
      setBoot(b);
      setLibrary(lib);
      setRefreshKey((k) => k + 1);
      notify('已切换账号，两个账号的数据不会混在一起', 'success');
    } catch (error) {
      notify(cleanError(error), 'error');
    }
  };

  const deleteProfile = async (profileId: number) => {
    const target = boot?.profiles.find((p) => p.id === profileId);
    const label = target ? maskSteamId(target.steamid) : '该档案';
    if (
      !window.confirm(
        `确定删除账号档案 ${label} 吗？\n\n会同时删除它的别名、永久排除与已通关标记、自定义标签和备注、抽卡与游戏库历史、该档案的 API Key 和本机诊断记录，且无法恢复。\n\n不会删除 Steam 账号、登录 Cookie、旧备份或已导出的文件。共用电脑请另点「退出并清除登录数据」。`,
      )
    ) {
      return;
    }
    try {
      const token = ++request.current;
      const b = await api.deleteProfile(profileId);
      try { localStorage.removeItem('library.overview.' + profileId); } catch {}
      try { localStorage.removeItem('valuation.belowHours.' + profileId); } catch {}
      const lib = await api.getLibrary();
      if (token !== request.current || b.activeProfile?.id !== lib?.profile.id) return;
      setBoot(b);
      setLibrary(lib);
      setRefreshKey((k) => k + 1);
      if (b.diagnosticCleanupFailed) notify('档案已删除，但未能清空它的本机诊断记录。请检查数据目录权限。', 'error');
      else notify(`已删除账号档案 ${label}`, 'success');
    } catch (error) {
      notify(cleanError(error), 'error');
    }
  };

  const setTrust = async (profileId: number, trusted: boolean) => {
    try {
      const token = ++request.current;
      const b = await api.setPlaytimeTrusted(profileId, trusted);
      const lib = await api.getLibrary();
      if (token !== request.current || b.activeProfile?.id !== lib?.profile.id) return;
      setBoot(b);
      setLibrary(lib);
      setRefreshKey((k) => k + 1);
      notify(
        trusted
          ? '已开启：家庭共享游戏的时长现在也会参与筛选和推荐。'
          : '已关闭：家庭共享游戏的时长恢复为未知。',
        'success',
      );
    } catch (error) {
      notify(cleanError(error), 'error');
    }
  };

  const scanInstall = async () => {
    try {
      const token = ++request.current;
      const res = await api.scanInstall();
      if (token !== request.current || res.bootstrap.activeProfile?.id !== res.library?.profile.id) return;
      setBoot(res.bootstrap);
      setLibrary(res.library);
      setRefreshKey((k) => k + 1);
      if (res.install.ok) {
        notify(
          `安装扫描完成：找到 ${res.install.manifestCount} 个安装记录，其中 ${res.install.fullyInstalledCount} 款已完整安装，${res.install.matchedProfileGames} 款属于当前账号`,
          'success',
        );
      } else {
        notify(res.install.error ?? '安装扫描失败', 'error');
      }
    } catch (error) {
      notify(`安装扫描失败：${cleanError(error)}`, 'error');
    }
  };

  if (loading) {
    return (
      <div className="splash">
        <Loader2 size={30} className="spin text-blue" />
        <div className="splash-title">Steam 游戏抽选器</div>
        <div className="muted small">正在读取本地游戏库……</div>
      </div>
    );
  }

  if (!boot) {
    return (
      <div className="splash">
        <TriangleAlert size={30} className="text-red" />
        <div className="splash-title">启动失败</div>
        <div className="muted" style={{ maxWidth: 560, textAlign: 'center' }}>
          {fatal || '应用内部服务没有启动，请重试'}
        </div>
        <button type="button" className="btn btn-primary" onClick={() => void initialLoad()}>
          <RefreshCw size={15} /> 重试
        </button>
        <DiagnosticButton />
      </div>
    );
  }

  if (mode === 'choose') {
    return <Suspense fallback={<Waiting />}><ModeChoice onChoose={switchMode} /></Suspense>;
  }
  const shared = { boot, library, refreshKey, refreshAll, switchProfile, scanInstall };
  const preserved = held?.profile === profile ? held?.mode : undefined;
  return (
    <Suspense fallback={<Waiting />}>
      {(mode === 'full' || preserved === 'full') && (
        <Activity mode={mode === 'full' ? 'visible' : 'hidden'}>
          <FullWorkspace {...shared} setLibrary={setLibrary} deleteProfile={deleteProfile} setTrust={setTrust}
            onMinimal={() => switchMode('minimal')} />
        </Activity>
      )}
      {(mode === 'minimal' || preserved === 'minimal') && (
        <Activity mode={mode === 'minimal' ? 'visible' : 'hidden'}>
          <MinimalWorkspace key={profile ?? 'empty'} {...shared} onFull={() => switchMode('full')} />
        </Activity>
      )}
    </Suspense>
  );
}
