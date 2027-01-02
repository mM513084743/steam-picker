import { mergeMetadata } from '../shared/ratings';
import type { Insight } from '../shared/types';
import type { LibraryDraw } from '../core/libraryOverview';
import { useCallback, useEffect, useState, useLayoutEffect, useMemo, type Dispatch, type SetStateAction } from 'react';
import {
  Bot,
  Dices,
  Folders,
  FileCode2,
  Languages,
  LibraryBig,
  Toolbox,
  Settings2,
  ShieldCheck,
} from 'lucide-react';
import type { BootstrapData, LibraryResponse, NameQueueSummary } from '../shared/types';
import { getApi } from './api';
import { createSceneQuoteSession } from './lib/sceneCopy';
import { FallbackScriptsCard } from './components/FallbackScriptsCard';
import {RatingContext,Showcase,type DetailContext} from './components/Showcase';
import { GameDetailDrawer } from './components/GameDetailDrawer';
import { UpdateCheck } from './components/UpdateCheck';
import { AssistantPage } from './components/AssistantPanel';
import { Modal } from './components/Modal';
import { formatDateTime, maskSteamId } from './lib/format';
import { ImageProvider } from './pages/ImageSync';
import { GroupsPage, type GroupTarget } from './pages/GroupsPage';
import { LibraryPage } from './pages/LibraryPage';
import { ToolboxHeader } from './pages/tools/ToolboxHeader';
import { useToolNavigation } from './pages/tools/useToolNavigation';
import { NameFixPage } from './pages/NameFixPage';
import { Onboarding } from './pages/Onboarding';
import { PickerPage } from './pages/PickerPage';
import { SyncSettingsPage } from './pages/SyncSettingsPage';
import { resolveActiveTheme } from './fx/themeBundles';
import './fx/themes.css';

type Page = 'picker' | 'groups' | 'library' | 'tools' | 'assistant' | 'names' | 'sync';

export type WorkspaceProps = {
  boot: BootstrapData;
  library: LibraryResponse | null;
  refreshKey: number;
  refreshAll: () => Promise<void>;
  switchProfile: (profileId: number) => Promise<void>;
  scanInstall: () => Promise<void>;
};

export default function FullWorkspace({
  boot, library, refreshKey, refreshAll, switchProfile, scanInstall,
  setLibrary, deleteProfile, setTrust, onMinimal,
}: WorkspaceProps & {
  setLibrary: Dispatch<SetStateAction<LibraryResponse | null>>;
  deleteProfile: (profileId: number) => Promise<void>;
  setTrust: (profileId: number, trusted: boolean) => Promise<void>;
  onMinimal: () => void;
}) {
  const api = getApi();
  const profileId = library?.profile.id;
  // Keep the batch captions across navigation, but never across account changes.
  const sceneQuotes = useMemo(() => createSceneQuoteSession(), [profileId]);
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
  const tools = useToolNavigation(profileId);
  const navigate = (next: Page) => {
    const go = () => {
      setDraw(undefined);
      setOrigin(undefined);
      setGroupTarget(undefined);
      setPage(next);
    };
    // A party draw covers the live toolbox. Returning to it preserves the
    // draft, whereas going to the library now leaves the toolbox.
    if (next === 'tools') go();
    else tools.leave(go);
  };
  const scoped = page === 'picker' && draw && draw.profile === profileId ? draw : undefined;
  useEffect(() => {
    if (page !== 'picker' || profileId !== draw?.profile) setDraw(undefined);
  },[page,profileId,draw]);
  const [view,showView]=useState<DetailContext>();
  const [drawerAppid, setDrawerAppid] = useState<number | null>(null);
  const [scriptsOpen, setScriptsOpen] = useState(false);
  const [nameSummary, setNameSummary] = useState<NameQueueSummary | null>(null);

  useLayoutEffect(() => {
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

  useEffect(() => {
    showView(undefined);
    setDrawerAppid(null);
  }, [profileId]);

  useEffect(() => {
    let active = true;
    setNameSummary(null);
    if (profileId) void api.getNameQueue().then(queue => {
      if (active) setNameSummary(queue.summary);
    }).catch(() => {}); // Missing-name statistics must never block the library.
    return () => { active = false; };
  }, [api, profileId, refreshKey]);

  const active = boot.activeProfile;
  const hasData = !!active && !!library;

  // Keep tools and library as peer destinations on the fixed rail. The active
  // marker and label lead, 18px Lucide icons support them. Use the existing
  // --blue / --text-2 theme styles and reserve primary emphasis for the task.
  const navItems: { id: Page; label: string; icon: React.ReactNode; hint: string; badge?: number }[] = [
    { id: 'picker', label: '抽卡', icon: <Dices size={18} />, hint: '按标签与权重抽卡' },
    { id: 'groups', label: '分组', icon: <Folders size={18} />, hint: '浏览收藏架、管理分组与 Steam 收藏夹' },
    { id: 'library', label: '游戏库', icon: <LibraryBig size={18} />, hint: '游戏列表、概览和探索报告' },
    { id: 'tools', label: '工具箱', icon: <Toolbox size={18} />, hint: '存档备份、库存估值和联机抽选' },
    { id: 'assistant', label: 'AI 助手', icon: <Bot size={18} />, hint: 'AI 助手（实验性） · 授权本机 MCP 客户端' },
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
              aria-current={page === item.id ? 'page' : undefined}
              onClick={() => navigate(item.id)}
              title={item.hint}
            >
              {item.icon}
              <span className={item.id==='assistant' ? 'nav-label assistant-nav-label' : 'nav-label'}>{item.label}{item.id==='assistant' &&
                <span className="assistant-experimental">（实验性）</span>}</span>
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

        <button type="button" className="sidebar-profile" onClick={() => navigate('sync')} title={active ? `账号 ${maskSteamId(active.steamid)} · 最近同步 ${formatDateTime(active.lastSyncedAt)}` : "查看账号档案"} aria-label="查看账号档案">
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

      <ImageProvider library={library} picker={page==='picker'} open={()=>navigate('sync')}>
      <main className="main-area">
        {page === 'picker' &&
          (hasData ? (
            <PickerPage key={library!.profile.id+'-'+(scoped?'library':origin?.id??'home')}
              onMinimal={() => tools.leave(onMinimal)}
              sceneQuotes={sceneQuotes}
              fromLibrary={scoped}
              origin={origin?.profile===library!.profile.id?origin?.id:undefined}
              back={scoped ? ()=>navigate(scoped.returnTo) : origin?.profile===library!.profile.id?()=>{setGroupTarget(origin);setPage('groups');setOrigin(undefined)}:undefined}
              library={library!}
              refreshKey={refreshKey}
              onOpenGame={showView}
              onGoSync={() => navigate('sync')}
              onSetPlaytimeTrusted={(trusted) => setTrust(active!.id, trusted)}
              onChanged={refreshAll}
            />
          ) : (
            <Onboarding
              onMinimal={onMinimal}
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

        {(page === 'library' || page === 'tools' || (!!scoped && scoped.returnTo!=='assistant') || (page === 'groups' && !hasData)) &&
          (hasData ? (
            <LibraryPage key={library!.profile.id}
              tools={page === 'tools' || scoped?.returnTo === 'tools' ? tools : undefined}
              suspended={!!scoped}
              onDraw={session=>{setOrigin(undefined);setDraw(session);setPage('picker')}}
              onManageGroups={id => {setGroupTarget(id ? {profile:library!.profile.id,id} : undefined); setPage('groups')}}
              library={library!}
              refreshKey={refreshKey}
              onOpenGame={(id)=>showView({id})}
              onGoSync={() => navigate('sync')}
            />
          ) : (
            <div className="page-scroll">
              {page === 'tools' && <ToolboxHeader />}
              <div className="empty-state">
                {page === 'tools' ? <>
                  <Toolbox size={40} className="text-blue" aria-hidden="true" />
                  <h2>还没有游戏库</h2>
                  <p className="muted">导入游戏库后，就能备份存档、估算库存价值，或与好友一起抽选游戏。</p>
                </> : <>
                  <LibraryBig size={40} className="text-blue" />
                  <h2>游戏库还是空的</h2>
                  <p className="muted">先同步或导入你的 Steam 游戏库，就能在这里浏览所有自己买的和家庭共享的游戏。</p>
                </>}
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

        {page === 'assistant' && <AssistantPage key={profileId} library={hasData ? library : null}
          onDraw={session=>{setOrigin(undefined);setDraw(session);setPage('picker')}}
          onImport={()=>navigate('picker')} />}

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

      {tools.dialog}
      {scriptsOpen && (
        <Modal title="浏览器备用导出工具" onClose={() => setScriptsOpen(false)} size="lg">
          <FallbackScriptsCard />
        </Modal>
      )}
    </RatingContext.Provider>
  );
}
