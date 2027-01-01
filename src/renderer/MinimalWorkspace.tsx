import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { ChevronRight, FileUp, Globe, LibraryBig, RefreshCw, Settings2 } from 'lucide-react';
import type { Personal } from '../core/batch';
import { clearFilters, eligibleForMinimal, minimalLibrary, minimalSearch, newRound, pickOne,
  showPickFirst, type MinimalFilters } from '../core/minimal';
import type { GameView } from '../shared/types';
import { getApi, cleanError } from './api';
import { DiagnosticButton } from './components/DiagnosticReport';
import { BrowserLibrary } from './components/BrowserLibrary';
import { GameCover } from './components/GameCover';
import { MinimalView } from './components/MinimalView';
import { Modal } from './components/Modal';
import { SnapshotImporter } from './components/SnapshotImporter';
import { useToast } from './components/Toast';
import { UpdateCheck } from './components/UpdateCheck';
import { formatDate, formatPlaytime, maskSteamId, ownershipLabel } from './lib/format';
import { pinyinMatch } from './lib/minimalPinyin';
import type { WorkspaceProps } from './FullWorkspace';

type Panel = 'manage' | 'import' | 'browser' | 'snapshot' | null;
const seconds = () => Math.floor(Date.now() / 1000);

function usePauses(profile: number | undefined, refreshKey: number) {
  const [personal, setPersonal] = useState<Record<number, Personal> | null>(null);
  const [error, setError] = useState(false);
  const [attempt, retry] = useState(0);
  const [now, setNow] = useState(seconds);
  useLayoutEffect(() => {
    if (!profile) return;
    let live = true;
    setPersonal(null);
    setError(false);
    void getApi().batchCommand(profile, { op: 'pauses' }).then(result => {
      if (!live) return;
      if (!result) throw Error('无法读取暂停推荐记录');
      setPersonal(result.personal);
      setNow(seconds());
    }).catch(() => { if (live) setError(true); });
    return () => { live = false; };
  }, [profile, refreshKey, attempt]);

  useEffect(() => {
    if (!personal) return;
    let earliest = Infinity;
    for (const { until } of Object.values(personal)) {
      if (until > now) earliest = Math.min(earliest, until);
    }
    if (!Number.isFinite(earliest)) return;
    const id = window.setTimeout(() => setNow(seconds()), Math.min(2_147_483_647, Math.max(5, earliest * 1000 - Date.now())));
    return () => clearTimeout(id);
  }, [personal, now]);
  return { personal, error, now, retry: () => retry(n => n + 1) };
}

function ImportOptions({ select }: { select: (panel: Panel) => void }) {
  return (
    <div className="lite-sources">
      <button type="button" data-testid="minimal-browser" onClick={() => select('browser')}>
        <Globe /><span><strong>用浏览器导入</strong><small>从 Steam 官网保存个人游戏清单</small></span><ChevronRight />
      </button>
      <button type="button" data-testid="minimal-snapshot" onClick={() => select('snapshot')}>
        <FileUp /><span><strong>导入游戏库文件</strong><small>已有个人或家庭游戏库快照，离线导入</small></span><ChevronRight />
      </button>
    </div>
  );
}

function GameSummary({ game, busy, open, close }: {
  game: GameView; busy: boolean; open: (game: GameView) => void; close: () => void;
}) {
  const tags = game.tags.slice(0, 4).map(t => t.name);
  return (
    <Modal title="游戏详情" onClose={close} size="sm">
      <div className="lite-summary" data-testid="minimal-summary">
        <GameCover appid={game.appid} name={game.name} localOnly />
        <h2>{game.name}</h2>
        {game.nameOriginal && game.nameOriginal !== game.name && <p>{game.nameOriginal}</p>}
        <p>{ownershipLabel(game)} · {game.installed ? '已安装' : '未安装'} · {formatPlaytime(game.playtimeMinutes, game.playtimeSource)}</p>
        {!!game.lastPlayed && <p>上次游玩 {formatDate(game.lastPlayed)}</p>}
        {tags.length > 0 && <p>{tags.join(' · ')}</p>}
        {game.note && <p>{game.note}</p>}
        <button className="lite-solid" type="button" disabled={!game.playable || busy}
          onClick={() => open(game)}>{!game.playable ? (game.familyOnly ? '暂不支持共享' : '暂不可玩') : game.installed ? '启动' : '安装'}</button>
      </div>
    </Modal>
  );
}

export default function MinimalWorkspace({
  boot, library, refreshAll, refreshKey, scanInstall, switchProfile, onFull,
}: WorkspaceProps & { onFull: () => void }) {
  const notify = useToast();
  const profile = library?.profile.id;
  const [panel, show] = useState<Panel>(null);
  const [detail, setDetail] = useState<number | null>(null);
  const [filters, setFilters] = useState(clearFilters);
  const [round, setRound] = useState(newRound);
  const [busy, setBusy] = useState(false);
  const [importing, setImporting] = useState(false);
  const pending = useRef(false);
  const { personal, error, now, retry } = usePauses(profile, refreshKey);
  const games = useMemo(() => minimalLibrary(library?.games ?? []), [library?.games]);
  const results = useMemo(() => minimalSearch(games, filters, pinyinMatch), [games, filters]);
  const paused = useMemo(() => new Set(Object.entries(personal ?? {})
    .filter(([, pref]) => pref.until > now).map(([id]) => Number(id))), [personal, now]);
  const pool = useMemo(() => personal ? eligibleForMinimal(results, personal, now) : [], [results, personal, now]);
  const pickedId = round.pickedId && pool.some(g => g.appid === round.pickedId) ? round.pickedId : null;
  const ordered = useMemo(() => showPickFirst(results, pickedId), [results, pickedId]);
  const game = detail ? games.find(g => g.appid === detail) : null;
  useEffect(() => {
    if (personal && round.pickedId && !pickedId) setRound(newRound);
    if (detail && !game) setDetail(null);
  }, [personal, round.pickedId, pickedId, detail, game]);

  function change(patch: Partial<MinimalFilters>) {
    setFilters(previous => ({ ...previous, ...patch }));
    setRound(newRound);
  }

  async function perform(fn: () => Promise<void>) {
    if (pending.current) return;
    pending.current = true;
    setBusy(true);
    try { await fn(); }
    catch (err) { notify(cleanError(err), 'error'); }
    finally { pending.current = false; setBusy(false); }
  }

  function open(g: GameView) {
    if (!profile || !g.playable || !games.includes(g)) return;
    void perform(async () => {
      setDetail(null);
      const result = await getApi().launchGame(g.appid, g.installed ? 'run' : 'install', profile);
      if (!result.ok) {
        if (result.stale) await refreshAll();
        throw Error(result.error || '没有打开 Steam，请启动客户端后再试');
      }
      notify(g.installed ? '已请求 Steam 启动游戏' : '已请求 Steam 安装游戏', 'success');
    });
  }

  const imported = useCallback(async () => {
    await refreshAll();
    show(null);
  }, [refreshAll]);
  const close = () => { if (!importing && !pending.current) show(null); };
  const actions = (
    <>
      <button type="button" className="lite-button" data-testid="enter-full" disabled={busy || importing} onClick={onFull}>完整模式</button>
      <button type="button" className="lite-button lite-gear" data-testid="minimal-manage" aria-label="管理游戏库" title="管理游戏库"
        disabled={busy || importing} onClick={() => show('manage')}><Settings2 size={18} /></button>
    </>
  );

  return (
    <main className="lite-shell" data-testid="minimal-page">
      {!games.length ? (
        <div className="lite-welcome" data-testid="minimal-empty">
          <div className="lite-actions">{actions}</div>
          <section>
            <LibraryBig size={34} strokeWidth={1.6} />
            <h1>导入游戏库</h1>
            <p>无需在这里登录 Steam。导入前可以预览。</p>
            <ImportOptions select={show} />
          </section>
        </div>
      ) : (
        <MinimalView games={ordered} eligibleCount={personal ? pool.length : null} paused={paused} pickedId={pickedId}
          {...filters} onQuery={query => change({ query })} onInstalled={installed => change({ installed })}
          onUnplayed={unplayed => change({ unplayed })} onReset={() => change(clearFilters)}
          onPick={() => { if (!busy && pool.length) setRound(pickOne(pool, round)); }}
          onOpen={open} onDetails={g => setDetail(g.appid)} busy={busy} actions={actions} />
      )}
      {error && !!games.length && <div className="lite-retry" role="alert">未能读取暂停推荐记录，已暂停抽选。
        <button type="button" className="lite-button" onClick={retry}>重试</button></div>}
      {game && <GameSummary game={game} busy={busy} open={open} close={() => setDetail(null)} />}
      {panel === 'manage' && (
        <Modal title="管理游戏库" size="sm" onClose={close}>
          <div className="lite-manage">
            {!!boot.profiles.length && <label>当前账号
              <select className="input" aria-label="当前账号" data-testid="minimal-profile" value={profile ?? ''} disabled={busy}
                onChange={e => {
                  const id = Number(e.target.value);
                  void perform(() => switchProfile(id));
                }}>
                {boot.profiles.map(p => <option key={p.id} value={p.id}>{maskSteamId(p.steamid)} · {p.gameCount} 款</option>)}
              </select>
            </label>}
            <button className="lite-button" type="button" data-testid="minimal-import" disabled={busy} onClick={() => show('import')}>
              <FileUp size={16} />导入游戏库</button>
            {profile && <button className="lite-button" type="button" data-testid="minimal-rescan" disabled={busy}
              onClick={() => void perform(async () => { await scanInstall(); show(null); })}>
              <RefreshCw size={16} />重新扫描已安装游戏</button>}
            <DiagnosticButton className="lite-button" />
            <div>检查更新 <UpdateCheck version={boot.appVersion} inline /></div>
          </div>
        </Modal>
      )}
      {panel === 'import' && <Modal title="导入游戏库" size="sm" onClose={close}><ImportOptions select={show} /></Modal>}
      {panel === 'browser' && <Modal title="用浏览器导入" onClose={close}>
        <BrowserLibrary boot={boot} onChanged={imported} onCommitting={setImporting} />
      </Modal>}
      {panel === 'snapshot' && <Modal title="导入游戏库文件" onClose={close}>
        <SnapshotImporter onImported={imported} onCommitting={setImporting} />
      </Modal>}
    </main>
  );
}
