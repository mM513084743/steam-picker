import { useEffect, useState } from 'react';
import {
  Ban,
  CheckCircle2,
  Download,
  ExternalLink,
  HardDrive,
  Play,
  Plus,
  Save,
  Tag,
  Trash2,
  X,
} from 'lucide-react';
import type { GameDetail, GameView, LibraryResponse } from '../../shared/types';
import { cleanError, getApi } from '../api';
import {
  aliasSourceLabel,
  formatDate,
  formatDateTime,
  formatPlaytime,
  isNonGame,
  maskSteamId,
  playtimeSourceLabel,
  storeTypeLabel,
} from '../lib/format';
import {DetailPreference} from '../pages/PickerPanels';
import { GameCover } from './GameCover';
import { CloudPanel } from './CloudSupport';
import { HelpTip } from './HelpTip';
import { InstalledBadge, OwnerBadges, UserBadges } from './GameBadges';
import { useToast } from './Toast';

export function GameDetailDrawer({
  appid,
  library,
  refreshKey,
  onClose,
  onChanged,
}: {
  appid: number;
  library: LibraryResponse;
  refreshKey: number;
  onClose: () => void;
  onChanged: () => Promise<void> | void;
}) {
  const api = getApi();
  const notify = useToast();
  const fallback = library.games.find((g) => g.appid === appid) ?? null;
  const [detail, setDetail] = useState<GameDetail | null>(null);
  const [rev, setRev] = useState(0);
  const [aliasInput, setAliasInput] = useState('');
  const [customTags, setCustomTags] = useState('');
  const [note, setNote] = useState('');
  const [savingAlias, setSavingAlias] = useState(false);
  const [savingMeta, setSavingMeta] = useState(false);

  const game: GameView | null = detail?.game ?? fallback;

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !document.querySelector('.ht-popover:popover-open')) onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  useEffect(() => {
    let alive = true;
    api
      .getGameDetail(appid)
      .then((d) => {
        if (alive) setDetail(d);
      })
      .catch((error) => {
        if (alive) notify(cleanError(error), 'error');
      });
    return () => {
      alive = false;
    };
  }, [appid, rev, refreshKey]);

  const manualAlias = detail?.aliases.find((a) => a.source === 'manual') ?? null;

  useEffect(() => {
    setAliasInput(manualAlias?.nameZh ?? '');
  }, [appid, manualAlias?.id, manualAlias?.nameZh, rev]);

  useEffect(() => {
    setCustomTags(detail?.game.customTags ?? fallback?.customTags ?? '');
    setNote(detail?.game.note ?? fallback?.note ?? '');
  }, [appid, rev, refreshKey]);

  const refreshDetail = async () => {
    await onChanged();
    setRev((r) => r + 1);
  };

  const saveAlias = async () => {
    if (savingAlias) return;
    setSavingAlias(true);
    try {
      const res = await api.setAlias(appid, aliasInput);
      if (res.ok) {
        notify(aliasInput.trim() ? `已保存别名：${aliasInput.trim()}` : '已清除手动别名', 'success');
        await refreshDetail();
      } else {
        notify(res.error ?? '保存别名失败', 'error');
      }
    } catch (error) {
      notify(cleanError(error), 'error');
    } finally {
      setSavingAlias(false);
    }
  };

  const removeAlias = async (aliasId: number) => {
    try {
      const res = await api.deleteAlias(aliasId);
      if (res.ok) {
        notify('已删除别名', 'success');
        await refreshDetail();
      } else {
        notify(res.error ?? '删除失败', 'error');
      }
    } catch (error) {
      notify(cleanError(error), 'error');
    }
  };

  const toggleState = async (key: 'blacklisted' | 'completed') => {
    if (!game) return;
    try {
      const updated = await api.setUserState(appid, { [key]: !game[key] });
      if (updated) setDetail(updated);
      notify(
        key === 'blacklisted'
          ? updated?.game.blacklisted
            ? '已永久排除：不再参与抽卡'
            : '已取消永久排除'
          : updated?.game.completed
            ? '已标记为已通关（默认不参与抽卡，可勾选「包含已通关」）'
            : '已取消通关标记',
        'success',
      );
      await onChanged();
      setRev((r) => r + 1);
    } catch (error) {
      notify(cleanError(error), 'error');
    }
  };

  const saveMeta = async () => {
    if (!game || savingMeta) return;
    setSavingMeta(true);
    try {
      const updated = await api.setUserState(appid, { customTags, note });
      if (updated) setDetail(updated);
      notify('已保存自定义标签与备注', 'success');
      await onChanged();
      setRev((r) => r + 1);
    } catch (error) {
      notify(cleanError(error), 'error');
    } finally {
      setSavingMeta(false);
    }
  };

  const launch = async () => {
    if (!game) return;
    try {
      const res = await api.launchGame(appid, game.installed ? 'run' : 'install');
      if(res.ok&&game.installed){
        await api.batchCommand(library.profile.id,{op:'started',id:appid});
        await onChanged();
      }
      if (res.ok) notify(game.installed ? `已请求 Steam 启动：${game.name}` : `已请求 Steam 安装：${game.name}`, 'success');
      else notify(res.error ?? '调用 Steam 失败', 'error');
    } catch (error) {
      notify(cleanError(error), 'error');
    }
  };

  const metaDirty = !!game && (customTags !== game.customTags || note !== game.note);
  const aliasDirty = aliasInput.trim() !== (manualAlias?.nameZh ?? '');

  return (
    <div className="drawer-overlay" role="presentation" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <aside className="drawer" role="dialog" aria-modal="true" aria-label={game ? `游戏详情：${game.name}` : '游戏详情'}>
        {!game ? (
          <div className="drawer-empty">
            <p>未找到该游戏（可能已从游戏库中移除）。</p>
            <button type="button" className="btn btn-secondary" onClick={onClose}>
              关闭
            </button>
          </div>
        ) : (
          <>
            <div className="drawer-hero">
              <GameCover appid={game.appid} name={game.name} className="cover-hero" eager />
              <button type="button" className="drawer-close icon-btn" onClick={onClose} aria-label="关闭详情">
                <X size={18} />
              </button>
            </div>
            <div className="drawer-scroll">
              <div className="drawer-head">
                <h2>{game.name}</h2>
                {game.metadata && <div className="small">
                  {!!game.metadata.developers?.length && <div>开发商 · {game.metadata.developers.join("、")}</div>}
                  {!!game.metadata.publishers?.length && <div>发行商 · {game.metadata.publishers.join("、")}</div>}
                  {game.metadata.positive != null && <div>Steam 好评率 {game.metadata.positive}% · {game.metadata.label}（{game.metadata.reviews?.toLocaleString()} 条评测）</div>}
                  {game.metadata.features?.some(x => x !== '云存档') && <div>{game.metadata.features.filter(x => x !== '云存档').join(' · ')}</div>}
                  {!!game.metadata.updated && <div className="muted">商店数据更新于 {formatDate(game.metadata.updated)}</div>}
                </div>}
                {game.nameOriginal && game.nameOriginal !== game.name && (
                  <div className="muted small">原名 / 商店名：{game.nameOriginal}</div>
                )}
                <div className="badge-row">
                  <OwnerBadges game={game} />
                  <InstalledBadge game={game} />
                  <UserBadges game={game} />
                  {isNonGame(game.storeType) && <span className="badge badge-dim">非游戏（{storeTypeLabel(game.storeType)}）</span>}
                  {game.storeVisible === 0 && <span className="badge badge-dim">商店不可见</span>}
                </div>
              </div>

              <CloudPanel key={library.profile.id + '-' + game.appid} game={game}
                profile={library.profile.id} onChanged={refreshDetail} />
              <div className="drawer-actions">
                <button type="button" className="btn btn-primary" onClick={() => void launch()}>
                  {game.installed ? <Play size={15} /> : <Download size={15} />}
                  {game.installed ? '启动游戏' : '在 Steam 中安装'}
                </button>
                <button
                  type="button"
                  className={`btn ${game.completed ? 'btn-green' : 'btn-secondary'}`}
                  onClick={() => void toggleState('completed')}
                >
                  <CheckCircle2 size={15} /> {game.completed ? '已通关 ✓' : '标记已通关'}
                </button>
                <button
                  type="button"
                  className={`btn ${game.blacklisted ? 'btn-danger' : 'btn-secondary'}`}
                  onClick={() => void toggleState('blacklisted')}
                >
                  <Ban size={15} /> {game.blacklisted ? '取消永久排除' : '永久排除'}
                </button>
                <a
                  className="btn btn-ghost"
                  href={`https://store.steampowered.com/app/${game.appid}/`}
                  target="_blank"
                  rel="noreferrer"
                >
                  <ExternalLink size={14} /> 商店页面
                </a>
                <a className="btn btn-ghost" href={'https://steamdb.info/app/' + game.appid + '/'}
                  target="_blank" rel="noreferrer">
                  <ExternalLink size={14} /> SteamDB 价格记录
                </a>
                <a
                  className="btn btn-ghost"
                  href={`https://www.protondb.com/app/${game.appid}`}
                  target="_blank"
                  rel="noreferrer"
                  title="查看玩家实测的 Steam Deck / Linux 兼容情况（社区参考，非官方原生支持）"
                >
                  <ExternalLink size={14} /> ProtonDB（社区兼容）
                </a>
              </div>

              <section className="detail-section">
                <h4>基础信息</h4>
                <div className="kv-grid">
                  <div className="kv">
                    <span className="kv-key">AppID</span>
                    <span className="kv-val mono">{game.appid}</span>
                  </div>
                  <div className="kv">
                    <span className="kv-key">游玩时长</span>
                    <span className="kv-val">
                      {formatPlaytime(game.playtimeMinutes, game.playtimeSource)}
                      <span className="muted small"> · 来源：{playtimeSourceLabel(game.playtimeSource)}</span>
                      {game.playtimeSource === 'unknown' && game.familyOnly && game.ownerCount > 0 && (
                        <HelpTip label="家庭共享时长说明" title="为什么显示时长未知？">
                          <p>无法确认这款游戏的共享时长是否属于你，默认不参与「没玩过」和「少于 2 小时」筛选。</p>
                          <p>如果确认是你自己的时长，可在「同步与设置」中开启「把家庭共享时长算作我的」。</p>
                        </HelpTip>
                      )}
                    </span>
                  </div>
                  <div className="kv">
                    <span className="kv-key">最近游玩</span>
                    <span className="kv-val">{game.lastPlayed ? formatDate(game.lastPlayed) : '从未 / 未知'}</span>
                  </div>
                  <div className="kv">
                    <span className="kv-key">入库时间</span>
                    <span className="kv-val">{game.rtTimeAcquired ? formatDate(game.rtTimeAcquired) : '—'}</span>
                  </div>
                  <div className="kv">
                    <span className="kv-key">安装状态</span>
                    <span className="kv-val">
                      {game.installed ? '已完整安装' : game.stateFlags !== null ? '已扫描但未完整安装' : '未检测到安装'}
                      {game.libraryPath && <span className="muted small"> · {game.libraryPath}</span>}
                    </span>
                  </div>
                  <div className="kv">
                    <span className="kv-key">商店类型</span>
                    <span className="kv-val">
                      {game.storeType ? storeTypeLabel(game.storeType) : '尚未同步（商店数据未知）'}
                      {game.storeVisible !== null && (
                        <span className="muted small"> · 可见性 {game.storeVisible === 1 ? '可见' : '不可见'}</span>
                      )}
                    </span>
                  </div>
                  <div className="kv">
                    <span className="kv-key">家庭共享</span>
                    <span className="kv-val">
                      {!game.ownedByMe && !game.familyOnly
                        ? '归属未知，能否游玩请以 Steam 为准'
                        : game.familyOnly
                          ? game.excludeReason === 0
                            ? '家庭共享，可正常游玩'
                            : '只有家庭成员拥有，且该游戏暂不支持家庭共享'
                          : game.excludeReason === 0
                            ? '自己拥有，可参与家庭共享'
                            : '自己拥有（不参与家庭共享，自己可正常玩）'}
                    </span>
                  </div>
                  <div className="kv">
                    <span className="kv-key">商店名 / 中文名</span>
                    <span className="kv-val">
                      {game.nameSchinese || '（尚无中文名）'}
                      <span className="muted small"> · 标签同步 {formatDateTime(game.tagsSyncedAt)}</span>
                    </span>
                  </div>
                </div>
              </section>

              <section className="detail-section">
                <h4>
                  <Tag size={15} /> 中文别名
                  <HelpTip label="名称显示优先顺序" title="名称显示优先顺序">
                    <p>手动改名 &gt; 导入译名 &gt; Steam 官方中文名 &gt; 原始名称。</p>
                    <p>留空保存即可删除手动别名并恢复默认名称。</p>
                  </HelpTip>
                </h4>
                <div className="row gap-8">
                  <input
                    type="text"
                    className="input grow"
                    placeholder="输入手动中文别名 / 常见译名（最多 80 字）"
                    value={aliasInput}
                    maxLength={80}
                    onChange={(e) => setAliasInput(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' && aliasDirty) void saveAlias();
                    }}
                  />
                  <button
                    type="button"
                    className="btn btn-primary"
                    disabled={!aliasDirty || savingAlias}
                    onClick={() => void saveAlias()}
                  >
                    <Save size={14} /> {manualAlias ? '更新手动别名' : '保存别名'}
                  </button>
                </div>
                {detail && detail.aliases.length > 0 ? (
                  <div className="alias-list">
                    {detail.aliases.map((alias) => (
                      <div key={alias.id} className={`alias-row ${alias.isDisplay ? 'alias-display' : ''}`}>
                        <span className="alias-name">{alias.nameZh}</span>
                        <span className={`badge badge-src-${alias.source}`}>{aliasSourceLabel(alias.source)}</span>
                        {!alias.confirmed && <span className="badge badge-dim">未确认</span>}
                        {alias.isDisplay && <span className="badge badge-owned">当前显示</span>}
                        <button
                          type="button"
                          className="icon-btn icon-btn-sm"
                          title="删除该别名"
                          aria-label={`删除别名 ${alias.nameZh}`}
                          onClick={() => void removeAlias(alias.id)}
                        >
                          <Trash2 size={14} />
                        </button>
                      </div>
                    ))}
                  </div>
                ) : (
                  <div className="muted small">尚无已保存的别名。可在「同步与设置 → 别名批量导入/导出」中一次导入多款游戏的中文名。</div>
                )}
              </section>

              <section className="detail-section">
                <h4>Steam 用户标签（按商店排名）</h4>
                {game.tags.length > 0 ? (
                  <div className="tag-cloud">
                    {game.tags.map((tag) => (
                      <span key={tag.tagid} className="tag-pill" title={`排名 ${tag.rank}，权重 ${tag.weight}`}>
                        {tag.name}
                        <em>#{tag.rank}</em>
                      </span>
                    ))}
                  </div>
                ) : (
                  <div className="muted small">
                    {game.tagsSyncedAt
                      ? '这款游戏在 Steam 商店没有返回用户标签。'
                      : '尚未同步标签与中文名。请到「同步与设置 → 标签与中文名同步」执行同步。'}
                  </div>
                )}
              </section>

              <section className="detail-section">
                <h4>我的标记</h4>
                <DetailPreference key={appid} profile={library.profile.id} appid={appid} changed={onChanged}/>
                <label className="field-label" htmlFor="detail-custom-tags">
                  自定义标签（逗号分隔，仅用于本地筛选）
                </label>
                <input
                  id="detail-custom-tags"
                  type="text"
                  className="input"
                  placeholder="例如：周末、手柄、和朋友"
                  value={customTags}
                  maxLength={200}
                  onChange={(e) => setCustomTags(e.target.value)}
                />
                <label className="field-label" htmlFor="detail-note">
                  备注（最多 500 字）
                </label>
                <textarea
                  id="detail-note"
                  className="textarea"
                  rows={3}
                  placeholder="记录值得回忆的瞬间、通关目标、联机安排……"
                  value={note}
                  maxLength={500}
                  onChange={(e) => setNote(e.target.value)}
                />
                <div className="row gap-8">
                  <button
                    type="button"
                    className="btn btn-primary"
                    disabled={!metaDirty || savingMeta}
                    onClick={() => void saveMeta()}
                  >
                    <Save size={14} /> 保存标签与备注
                  </button>
                  {metaDirty && (
                    <button
                      type="button"
                      className="btn btn-ghost"
                      onClick={() => {
                        setCustomTags(game.customTags);
                        setNote(game.note);
                      }}
                    >
                      撤销修改
                    </button>
                  )}
                </div>
              </section>

              <section className="detail-section">
                <h4>
                  <HardDrive size={15} /> 拥有该游戏的账号（已隐藏部分号码）
                </h4>
                {detail ? (
                  <div className="owner-list">
                    {!detail.ownership.length && <span className="muted small">暂无拥有者信息</span>}
                    {detail.ownership.map((owner) => (
                      <span key={owner.ownerSteamid} className={`owner-chip ${owner.isMe ? 'owner-me' : ''}`}>
                        {maskSteamId(owner.ownerSteamid)}
                        {owner.isMe ? '（我）' : ''}
                      </span>
                    ))}
                  </div>
                ) : (
                  <div className="muted small">正在读取拥有者……</div>
                )}
                {game.both && (
                  <div className="muted small">
                    <Plus size={12} style={{ verticalAlign: '-2px' }} /> 该游戏同时被你和其他家庭成员拥有，共 {game.ownerCount} 位所有者。
                  </div>
                )}
              </section>
            </div>
          </>
        )}
      </aside>
    </div>
  );
}
