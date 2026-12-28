import { useMemo, useState } from 'react';
import {
  groupName,
  groupFilter,
  type CollectionCommand,
  type CollectionResult,
  type Group,
} from '../../core/groups';
import type { GameView } from '../../shared/types';
import { Modal } from '../components/Modal';

export const sourceLabel = {
  plain: '普通收藏夹',
  empty: 'Steam 未设置筛选条件 · 只导入手动成员',
  unsupported: 'Steam 的筛选条件暂不支持 · 只导入手动成员',
  tags: '动态 · 本地标签匹配',
};

export function SteamCollections({
  preview,
  groups,
  games,
  close,
  save,
  busy,
}: {
  preview: NonNullable<CollectionResult['preview']>;
  groups: Group[];
  games: GameView[];
  close: () => void;
  save: (cmd: CollectionCommand) => void;
  busy: boolean;
}) {
  const [copy, setCopy] = useState(false);
  const [conflict, setConflict] = useState<'skip' | 'rename' | 'merge'>('rename');
  const rows = useMemo(
    () =>
      preview.rows.map((row) => ({
        key: row.steam.key,
        name: row.name,
        kind: row.steam.kind,
        count: games.filter(groupFilter(row)).length,
        linked: groups.some((g) => g.steam?.key === row.steam.key),
        taken: groups.some((g) => g.name.toLowerCase() === groupName(row.name).toLowerCase()),
      })),
    [preview, groups, games],
  );
  const eligible = rows.filter((r) => copy || !r.linked).map((r) => r.key);
  const [keys, setKeys] = useState<string[]>(preview.stale ? [] : eligible);
  return (
    <Modal title="导入 Steam 收藏夹" size="lg" onClose={close}>
      <div className="group-editor">
        <div className="group-line">
          <div className="view-toggle">
            {[false, true].map((value) => (
              <button
                key={String(value)}
                className={copy === value ? 'active' : ''}
                onClick={() => {
                  if (value === copy) return;
                  setCopy(value);
                  setConflict('rename');
                  setKeys(keys.filter((key) => value || !rows.find((r) => r.key === key)?.linked));
                }}
              >
                {value ? '复制为手动组' : '跟随 Steam'}
              </button>
            ))}
          </div>
          <select
            className="select"
            aria-label="同名处理"
            value={conflict}
            onChange={(e) => setConflict(e.target.value as typeof conflict)}
          >
            <option value="rename">同名时保留两组</option>
            <option value="skip">跳过同名组</option>
            {copy && <option value="merge">并入同名手动组，跳过其他同名组</option>}
          </select>
        </div>
        <div className="muted small">
          {copy
            ? '只复制当前游戏库中匹配的游戏，之后可独立编辑，不再跟随更新。'
            : '每次进入游戏库时从本机 Steam 更新所选分组。同步组只读，可另存为手动组。'}
          不会修改 Steam。
        </div>
        <div className="group-line">
          <strong>
            已选 {keys.length} / {rows.length} 组
          </strong>
          <button className="btn btn-ghost btn-sm" onClick={() => setKeys(eligible)}>
            全选可导入
          </button>
          <button className="btn btn-ghost btn-sm" onClick={() => setKeys([])}>
            清空选择
          </button>
        </div>
        <div className="group-list">
          {rows.map((r) => (
            <label key={r.key} title={r.name}>
              <input
                type="checkbox"
                disabled={!copy && r.linked}
                checked={keys.includes(r.key)}
                onChange={() =>
                  setKeys(keys.includes(r.key) ? keys.filter((k) => k !== r.key) : [...keys, r.key])
                }
              />
              <span>{r.name}</span>
              <small className="muted">
                {!copy && r.linked ? '已跟随 · ' : r.taken ? '本地同名 · ' : ''}
                {sourceLabel[r.kind]}
              </small>
              <strong>{r.count} 款</strong>
            </label>
          ))}
          {!rows.length && <p className="muted">当前 Steam 账号暂无可导入的收藏夹。</p>}
        </div>
        <div className="muted small">
          数量仅统计当前游戏库。动态标签匹配依赖本地商店数据，可能与 Steam 显示的数量不同。
        </div>
        <div className="group-actions">
          <button className="btn btn-ghost" onClick={close}>
            取消
          </button>
          <button
            className="btn btn-primary"
            disabled={busy || !keys.length}
            onClick={() =>
              save({
                op: 'import',
                mode: copy ? 'copy' : 'follow',
                keys,
                revision: preview.revision,
                conflict,
              })
            }
          >
            导入所选 ({keys.length})
          </button>
        </div>
      </div>
    </Modal>
  );
}
