import { mergeMetadata } from '../shared/ratings';
import type { Insight } from '../shared/types';
import type { LibraryDraw } from '../core/libraryOverview';
import { useCallback, useEffect, useState, useRef } from 'react';
import {
  Dices,
  Folders,
  FileCode2,
  Languages,
  LibraryBig,
  Loader2,
  RefreshCw,
  Settings2,
  ShieldCheck,
  TriangleAlert,
} from 'lucide-react';
import type { BootstrapData, LibraryResponse, NameQueueSummary } from '../shared/types';
import { cleanError, getApi } from './api';
import { FallbackScriptsCard } from './components/FallbackScriptsCard';
import {RatingContext,Showcase,type DetailContext} from './components/Showcase';
import { GameDetailDrawer } from './components/GameDetailDrawer';
import { UpdateCheck } from './components/UpdateCheck';
import { Modal } from './components/Modal';
import { useToast } from './components/Toast';
import { formatDateTime, maskSteamId } from './lib/format';
import { ImageProvider } from './pages/ImageSync';
import { GroupsPage, type GroupTarget } from './pages/GroupsPage';
import { LibraryPage } from './pages/LibraryPage';
import { NameFixPage } from './pages/NameFixPage';
import { Onboarding } from './pages/Onboarding';
import { PickerPage } from './pages/PickerPage';
import { SyncSettingsPage } from './pages/SyncSettingsPage';
import { resolveActiveTheme } from './fx/themeBundles';

type Page = 'picker' | 'groups' | 'library' | 'names' | 'sync';

export default function App() {
  const api = getApi();
  const notify = useToast();
  const [boot, setBoot] = useState<BootstrapData | null>(null);
  const [library, setLibrary] = useState<LibraryResponse | null>(null);
  const profileId = library?.profile.id;
  const acceptRating = useCallback((id: number, data: Insight) => {
    setLibrary(prev => {
      if (!prev || prev.profile.id !== profileId) return prev;
      const game = prev.games.find(g => g.appid === id);
      if (!game) return prev;
      const metadata = mergeMetadata(game.metadata, data);
      if (metadata === game.metadata) return prev;
      return { ...prev, games: prev.games.map(g => g === game ? { ...g, metadata } : g) };
    });
  }, [profileId]);
  const [origin,setOrigin]=useState<GroupTarget>();
  const [draw, setDraw] = useState<LibraryDraw>();
  const [groupTarget, setGroupTarget] = useState<GroupTarget>();
  const [page, setPage] = useState<Page>('picker');
  const request = useRef(0);
  const scoped = page === 'picker' && draw && draw.profile === profileId ? draw : undefined;
  useEffect(() => {
    if (page !== 'picker' || profileId !== draw?.profile) setDraw(undefined);
  },[page,profileId,draw]);
  const [loading, setLoading] = useState(true);
  const [fatal, setFatal] = useState('');
  const [refreshKey, setRefreshKey] = useState(0);
  const [view,showView]=useState<DetailContext>();
  useEffect(()=>showView(undefined),[library?.profile.id]);
  const [drawerAppid, setDrawerAppid] = useState<number | null>(null);
  const [scriptsOpen, setScriptsOpen] = useState(false);
  const [nameSummary, setNameSummary] = useState<NameQueueSummary | null>(null);

  useEffect(() => {
    try {
      const cachedTheme = localStorage.getItem('steam-picker.theme.' + profileId);
      const cachedFoil = localStorage.getItem('steam-picker.foil.' + profileId);
      document.body.dataset.theme = resolveActiveTheme(cachedTheme as Parameters<typeof resolveActiveTheme>[0]);
      document.documentElement.dataset.theme = document.body.dataset.theme;
      document.documentElement.dataset.perf = localStorage.getItem('steam-picker.perf.' + profileId) === 'low' ? 'low' : 'normal';
      document.body.dataset.foil = cachedFoil === 'soft' ? 'soft' : 'vivid';
    } catch {
      document.documentElement.dataset.perf = 'normal';
      document.documentElement.dataset.theme = 'forest';
      document.body.dataset.theme = 'forest';
      document.body.dataset.foil = 'vivid';
    }
  }, [profileId]);

  const refreshAll = useCallback(async () => {
    const token = ++request.current;
    let hasActiveProfile = false;
    try {
      const [b, lib] = await Promise.all([api.getBootstrap(), api.getLibrary()]);
      if (token !== request.current || b.activeProfile?.id !== lib?.profile.id) return;
      setBoot(b);
      setLibrary(lib);
      setRefreshKey((k) => k + 1);
      setFatal('');
      hasActiveProfile = Boolean(b.activeProfile);
    } catch (error) {
      if (token !== request.current) return;
      setFatal(cleanError(error));
    }
    // 补名缺口统计是附加信息，失败不影响主流程；没有活动档案时主进程会直接拒绝，不发请求。
    try {
      if (hasActiveProfile) {
        const queue = await api.getNameQueue();
        if (token === request.current) setNameSummary(queue.summary);
      } else {
        setNameSummary(null);
      }
    } catch {
      if (token === request.current) setNameSummary(null);
    }
  }, [api]);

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
      setDrawerAppid(null);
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
        `确定删除账号档案 ${label} 吗？\n\n会同时删除它的别名、永久排除与已通关标记、自定义标签和备注、抽卡与游戏库历史，且无法恢复（不影响你的 Steam 账号）。`,
      )
    ) {
      return;
    }
    try {
      const token = ++request.current;
      const b = await api.deleteProfile(profileId);
      try { localStorage.removeItem('library.overview.' + profileId); } catch {}
      const lib = await api.getLibrary();
      if (token !== request.current || b.activeProfile?.id !== lib?.profile.id) return;
      setBoot(b);
      setLibrary(lib);
      setRefreshKey((k) => k + 1);
      setDrawerAppid(null);
      notify(`已删除账号档案 ${label}`, 'success');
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
      </div>
    );
  }

  const active = boot.activeProfile;
  const hasData = !!active && !!library;

  const navItems: { id: Page; label: string; icon: React.ReactNode; hint: string; badge?: number }[] = [
    { id: 'picker', label: '抽卡', icon: <Dices size={18} />, hint: '按标签与权重抽卡' },
    { id: 'groups', label: '分组', icon: <Folders size={18} />, hint: '浏览收藏架、管理分组与 Steam 收藏夹' },
    { id: 'library', label: '游戏库', icon: <LibraryBig size={18} />, hint: '浏览全部游戏条目与详情' },
    { id: 'names', label: '中文名补全', icon: <Languages size={18} />, hint: '查找并确认社区译名候选' },
    { id: 'sync', label: '同步与设置', icon: <Settings2 size={18} />, hint: '同步游戏库、标签和偏好设置' },
  ];

  return (
    <RatingContext.Provider value={acceptRating}>
    <div className="app-shell">
      <aside className="sidebar">
        <div className="brand">
          <div className="brand-logo">
            <img src="./pickdeck.png" width="32" height="32" alt="Steam 游戏抽选器" />
          </div>
          <div>
            <div className="brand-name">Steam 游戏抽选器</div>
            <div className="brand-sub">本地游戏库 · 标签抽卡</div>
          </div>
        </div>

        <nav className="nav" aria-label="主导航">
          {navItems.map((item) => (
            <button
              key={item.id}
              type="button"
              className={`nav-item ${page === item.id ? 'active' : ''}`}
              data-testid={`nav-${item.id}`}
              onClick={() => {setDraw(undefined);setOrigin(undefined);setGroupTarget(undefined);setPage(item.id)}}
              title={item.hint}
            >
              {item.icon}
              <span className="nav-label">{item.label}</span>
              {item.id === 'library' && library && <span className="nav-badge">{library.stats.total}</span>}
              {item.id === 'names' && nameSummary && nameSummary.gapTotal > 0 && (
                <span className="nav-badge" title={`${nameSummary.gapTotal} 款缺少中文名`}>
                  {nameSummary.gapTotal}
                </span>
              )}
            </button>
          ))}
        </nav>

        <div className="sidebar-spacer" />

        <button type="button" className="sidebar-profile" onClick={() => setPage('sync')} title={active ? `账号 ${maskSteamId(active.steamid)} · 最近同步 ${formatDateTime(active.lastSyncedAt)}` : "查看账号档案"} aria-label="查看账号档案">
          {active ? (
            <>
              <div className="sp-head">
                <ShieldCheck size={15} className="text-green" />
                <span>当前账号档案</span>
              </div>
              <div className="sp-id">{maskSteamId(active.steamid)}</div>
              <div className="sp-meta">
                {library ? `${library.stats.playable} 款可玩 / 共 ${library.stats.total} 款` : '—'}
                {active.familyGroupId ? ` · Steam 家庭 ${active.familyGroupId}` : ''}
              </div>
              <div className="sp-meta muted">最近同步 {formatDateTime(active.lastSyncedAt)}</div>
            </>
          ) : (
            <>
              <div className="sp-head">
                <ShieldCheck size={15} className="text-amber" />
                <span>尚未导入账号档案</span>
              </div>
              <div className="sp-meta">点击前往「同步与设置」导入或同步 Steam 游戏库</div>
            </>
          )}
        </button>

        <div className="sidebar-foot">
          <UpdateCheck version={boot.appVersion} />
          <a
            href="https://github.com/mM513084743/steam-picker"
            target="_blank"
            rel="noreferrer"
            className="muted"
            title="本软件完全免费开源，严禁商用与倒卖 · 点击访问官方 GitHub 仓库"
          >
            免费开源 · 严禁倒卖
          </a>
        </div>
      </aside>

      <ImageProvider library={library} picker={page==='picker'} open={()=>setPage('sync')}>
      <main className="main-area">
        {page === 'picker' &&
          (hasData ? (
            <PickerPage key={library!.profile.id+'-'+(scoped?'library':origin?.id??'home')}
              fromLibrary={scoped}
              origin={origin?.profile===library!.profile.id?origin?.id:undefined}
              back={scoped ? ()=>setPage('library') : origin?.profile===library!.profile.id?()=>{setGroupTarget(origin);setPage('groups');setOrigin(undefined)}:undefined}
              library={library!}
              refreshKey={refreshKey}
              onOpenGame={showView}
              onGoSync={() => setPage('sync')}
              onSetPlaytimeTrusted={(trusted) => setTrust(active!.id, trusted)}
              onChanged={refreshAll}
            />
          ) : (
            <Onboarding
              boot={boot}
              onChanged={refreshAll}
              onOpenScripts={() => setScriptsOpen(true)}
            />
          ))}

        {page === 'groups' && hasData && (
          <GroupsPage key={library!.profile.id} library={library!} target={groupTarget?.profile === library!.profile.id ? groupTarget : undefined}
            onDrawGroup={from => {setOrigin(from);setPage('picker')}}
            onOpenGame={id => showView({id})} />
        )}

        {(page === 'library' || !!scoped || (page === 'groups' && !hasData)) &&
          (hasData ? (
            <LibraryPage key={library!.profile.id}
              suspended={!!scoped}
              onDraw={session=>{setOrigin(undefined);setDraw(session);setPage('picker')}}
              onManageGroups={id => {setGroupTarget(id ? {profile:library!.profile.id,id} : undefined); setPage('groups')}}
              library={library!}
              refreshKey={refreshKey}
              onOpenGame={(id)=>showView({id})}
              onGoSync={() => setPage('sync')}
            />
          ) : (
            <div className="page-scroll">
              <div className="empty-state">
                <LibraryBig size={40} className="text-blue" />
                <h2>游戏库还是空的</h2>
                <p className="muted">
                  先同步或导入你的 Steam 游戏库，就能在这里浏览所有自己买的和家庭共享的游戏。
                </p>
                <div className="row gap-10">
                  <button type="button" className="btn btn-primary" onClick={() => setPage('picker')}>
                    去导入游戏库
                  </button>
                  <button type="button" className="btn btn-secondary" onClick={() => setPage('sync')}>
                    打开同步与设置
                  </button>
                </div>
              </div>
            </div>
          ))}

        {page === 'names' &&
          (hasData ? (
            <NameFixPage
              refreshKey={refreshKey}
              onOpenGame={(appid) => setDrawerAppid(appid)}
              onChanged={refreshAll}
            />
          ) : (
            <div className="page-scroll">
              <div className="empty-state">
                <Languages size={40} className="text-blue" />
                <h2>还没有游戏库</h2>
                <p className="muted">先同步或导入你的 Steam 游戏库，就能在这里补全缺少的中文名。</p>
                <button type="button" className="btn btn-primary" onClick={() => setPage('sync')}>
                  打开同步与设置
                </button>
              </div>
            </div>
          ))}

        {page === 'sync' && (
          <SyncSettingsPage
            boot={boot}
            library={library}
            refreshKey={refreshKey}
            onChanged={refreshAll}
            onSwitchProfile={switchProfile}
            onDeleteProfile={deleteProfile}
            onSetTrust={setTrust}
            onScanInstall={scanInstall}
          />
        )}
      </main>
      </ImageProvider>
    </div>

      {view&&library&&<Showcase context={view} games={library.games} close={()=>showView(undefined)} manage={id=>{showView(undefined);setDrawerAppid(id)}}/>}
      {drawerAppid !== null && library && active && (
        <GameDetailDrawer
          appid={drawerAppid}
          library={library}
          refreshKey={refreshKey}
          onClose={() => setDrawerAppid(null)}
          onChanged={refreshAll}
        />
      )}

      {scriptsOpen && (
        <Modal title="浏览器备用导出工具" onClose={() => setScriptsOpen(false)} size="lg">
          <FallbackScriptsCard />
        </Modal>
      )}
    </RatingContext.Provider>
  );
}
