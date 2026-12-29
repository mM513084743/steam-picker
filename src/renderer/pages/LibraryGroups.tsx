import { useEffect, useMemo, useState } from 'react';
import { FolderPlus, Pencil, Trash2, X } from 'lucide-react';
import {
  emptyGroup, ruleNames, type LibraryRule,
  groupName,
  groupFilter,
  manualMembership,
  hasRule,
  normalizeCompany,
  type Group,
  type GroupCommand,
} from '../../core/groups';
import { searchRank } from '../../core/librarySearch';
import type { GameView, LibraryResponse } from '../../shared/types';
import { getApi, cleanError } from '../api';
import { Modal } from '../components/Modal';
import { useToast } from '../components/Toast';
import { SteamCollections, sourceLabel } from './SteamCollections';
import type { CollectionCommand, CollectionResult } from '../../core/groups';
import './groups.css';

function toggle<T>(items: T[], value: T) {
  return items.includes(value) ? items.filter((x) => x !== value) : [...items, value];
}
type Editor = { edit: Group } | { remove: Group } | { game: GameView; ids: number[]; expected: number[] };

export function useLibraryGroups(library: LibraryResponse, initial?: number, suspended = false) {
  const {
    games,
    profile: { id },
  } = library;
  const [groups, setGroups] = useState<Group[]>([]);
  const [choice, select] = useState(initial ?? 0);
  const [failed, setFailed] = useState(false);
  const [editor, show] = useState<Editor>();
  const [busy, setBusy] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const [revision, refresh] = useState(0);
  const ready = loaded && !suspended;
  const [preview, setPreview] = useState<CollectionResult['preview']>();
  const notify = useToast();
  useEffect(() => {
    // A scoped draw keeps the list mounted to preserve scroll and filters.
    // Its group editor must be invalidated before returning to that list.
    setLoaded(false);
    setFailed(false);
    show(undefined);
    setPreview(undefined);
    if (suspended) return;
    let live = true;
    getApi()
      .groups(id, { op: 'list' })
      .then(async (list) => {
        if (live && list.some((g) => g.steam)) {
          try {
            list = (await getApi().collections(id, { op: 'refresh' })).groups;
          } catch (e) {
            if (live) notify(cleanError(e) + '，已保留上次同步的分组', 'error');
          }
        }
        if (live) {
          setGroups(list);
          setLoaded(true);
        }
      })
      .catch((e) => {
        if (live) {setFailed(true); notify(cleanError(e), 'error');}
      });
    return () => {
      live = false;
    };
  }, [id, notify, suspended, revision]);
  const index = useMemo(() => {
    const maps = new Map<number, Set<number>>();
    const ungrouped = new Set(games.map((g) => g.appid));
    for (const group of groups) {
      const matches = groupFilter(group);
      const members = new Set<number>();
      for (const g of games)
        if (matches(g)) {
          members.add(g.appid);
          ungrouped.delete(g.appid);
        }
      maps.set(group.id, members);
    }
    maps.set(-1, ungrouped);
    return maps;
  }, [games, groups]);
  const active = groups.find(g => g.id === choice) ?? (initial !== undefined ? groups[0] : undefined);
  const selected = active?.id ?? (choice === -1 ? -1 : 0);
  async function commit(cmd: GroupCommand) {
    if (busy || !ready) return;
    setBusy(true);
    try {
      const next = await getApi().groups(id, cmd);
      setGroups(next);
      if (cmd.op === 'save') select(cmd.group.id || next[next.length - 1].id);
      if (cmd.op === 'delete') select(next[0]?.id ?? 0);
      show(undefined);
      notify(cmd.op === 'delete' ? '已删除分组，游戏仍保留在库中' : '分组已保存', 'success');
    } catch (e) {
      if (cmd.op === 'assign') {
        setLoaded(false);
        show(undefined);
        refresh(value => value + 1);
      }
      notify(cleanError(e), 'error');
    } finally {
      setBusy(false);
    }
  }
  async function collections(cmd: CollectionCommand) {
    if (busy || !ready) return;
    setBusy(true);
    try {
      const result = await getApi().collections(id, cmd);
      setGroups(result.groups);
      setPreview(result.preview);
      if (result.preview?.stale) {
        notify('Steam 收藏夹已变化，预览已刷新，请重新选择后导入', 'info');
        return;
      }
      if (cmd.op === 'import')
        notify('已导入 ' + result.applied + ' 组，跳过 ' + result.skipped + ' 组', 'success');
      if (cmd.op === 'refresh') {
        const missing = result.groups.filter((g) => g.steam?.missing).length;
        notify(
          '已同步 ' + result.applied + ' 组' + (missing ? '，另有 ' + missing + ' 组来源缺失，已保留' : ' '),
          missing ? 'info' : 'success',
        );
      }
    } catch (e) {
      notify(cleanError(e), 'error');
    } finally {
      setBusy(false);
    }
  }
  function assign(game: GameView) {
    if (!ready || busy) return;
    const expected = manualMembership(groups, game.appid);
    show({ game, ids: expected, expected });
  }
  const close = () => {
    if (!busy) show(undefined);
  };
  const manual = groups.filter((g) => !g.steam && g.mode === 'manual');
  const linked = groups.filter((g) => g.steam);
  const selector = (
      <select
        className="select"
        aria-label="游戏库分组"
        disabled={busy || (!ready && !failed)}
        value={selected}
        onChange={(e) => select(Number(e.target.value))}
      >
        <option value={0}>全部游戏 · {games.length}</option>
        <option value={-1}>未分组 · {index.get(-1)?.size}</option>
        {(['manual', 'auto'] as const).map((mode) => (
          <optgroup key={mode} label={mode === 'manual' ? '手动分组' : '自动分组'}>
            {groups
              .filter((g) => !g.steam && g.mode === mode)
              .map((g) => (
                <option key={g.id} value={g.id}>
                  {g.name} · {index.get(g.id)?.size}
                </option>
              ))}
          </optgroup>
        ))}
        {!!linked.length && (
          <optgroup label="Steam 收藏夹">
            {linked.map((g) => (
              <option key={g.id} value={g.id}>
                {g.name} · {index.get(g.id)?.size}
                {g.steam?.missing ? ' · 来源缺失' : ''}
              </option>
            ))}
          </optgroup>
        )}
      </select>
  );
  const create = (<>
      <button
        type="button"
        className="btn btn-secondary btn-sm"
        disabled={!ready || busy}
        onClick={() => show({ edit: emptyGroup() })}
      >
        <FolderPlus size={15} />
        新建分组
      </button>
      <button
        className="btn btn-secondary btn-sm"
        disabled={!ready || busy}
        onClick={() => collections({ op: 'preview' })}
      >
        导入 Steam 收藏夹
      </button>
      {!!linked.length && (
        <button
          className="btn btn-ghost btn-sm"
          disabled={busy}
          onClick={() => collections({ op: 'refresh' })}
        >
          同步收藏夹
        </button>
      )}
  </>);
  const actions = (<>
      {active && (
        <>
          {active.steam ? (
            <>
              <span
                className="muted small"
                title={'上次同步 ' + new Date(active.steam.updated).toLocaleString()}
              >
                {active.steam.missing ? '来源缺失 · 已保留' : sourceLabel[active.steam.kind]} · 只读
              </span>
              <button
                disabled={busy}
                className="btn btn-ghost btn-sm"
                onClick={() =>
                  show({
                    edit: {
                      ...emptyGroup(),
                      name: groupName(active.name, '（副本）'),
                      members: [...(index.get(active.id) ?? [])],
                    },
                  })
                }
              >
                复制为手动组
              </button>
            </>
          ) : (
            <button disabled={busy} className="btn btn-ghost btn-sm" onClick={() => show({ edit: active })}>
              <Pencil size={14} />
              {active.mode === 'manual' ? '编辑成员' : '编辑规则'}
            </button>
          )}
          <button
            disabled={busy}
            className="icon-btn"
            aria-label="删除分组"
            title="删除分组"
            onClick={() => show({ remove: active })}
          >
            <Trash2 size={15} />
          </button>
        </>
      )}
  </>);
  const dialogs = (<>
      {preview && (
        <SteamCollections
          key={preview.revision}
          preview={preview}
          groups={groups}
          games={games}
          busy={busy}
          close={() => {
            if (!busy) setPreview(undefined);
          }}
          save={collections}
        />
      )}

      {ready && editor && (
        <Modal
          size={'edit' in editor ? 'lg' : 'md'}
          title={
            'edit' in editor
              ? editor.edit.id
                ? '编辑分组'
                : '新建分组'
              : 'game' in editor
                ? '管理所属分组'
                : '删除分组'
          }
          onClose={close}
        >
          {'edit' in editor ? (
            <GroupEditor
              games={games}
              initial={editor.edit}
              save={(group) => commit({ op: 'save', group })}
              busy={busy}
              close={close}
            />
          ) : 'remove' in editor ? (
            <>
              <p>
                {editor.remove.steam ? '停止同步并移除本地分组' : '删除'}「{editor.remove.name}」？
                {editor.remove.steam ? 'Steam 收藏夹不会改变。' : '游戏和其他分组都会保留。'}
              </p>
              <div className="group-actions">
                <button className="btn btn-ghost" onClick={close}>
                  取消
                </button>
                <button
                  disabled={busy}
                  className="btn btn-danger"
                  onClick={() => commit({ op: 'delete', id: editor.remove.id })}
                >
                  确认删除
                </button>
              </div>
            </>
          ) : (
            <>
              <h3>{editor.game.name}</h3>
              <div className="group-list">
                {manual.map((g) => (
                  <label key={g.id}>
                    <input
                      type="checkbox"
                      checked={editor.ids.includes(g.id)}
                      onChange={() => show({ ...editor, ids: toggle(editor.ids, g.id) })}
                    />
                    {g.name}
                  </label>
                ))}
                {groups
                  .filter((g) => (g.steam || g.mode === 'auto') && index.get(g.id)?.has(editor.game.appid))
                  .map((g) => (
                    <div key={g.id} className="muted">
                      {g.name} · {g.steam ? 'Steam 同步' : '规则自动匹配'}
                    </div>
                  ))}
              </div>
              <div className="group-actions">
                <button
                  className="btn btn-secondary"
                  title="如果已改动归属，请先保存"
                  disabled={
                    busy ||
                    manual.some((g) => g.members.includes(editor.game.appid) !== editor.ids.includes(g.id))
                  }
                  onClick={() => show({ edit: { ...emptyGroup(), members: [editor.game.appid] } })}
                >
                  新建分组并加入
                </button>
                {!!manual.length && (
                  <button
                    className="btn btn-primary"
                    disabled={busy}
                    onClick={() => commit({ op: 'assign', appid: editor.game.appid, ids: editor.ids, expected: editor.expected })}
                  >
                    保存归属
                  </button>
                )}
              </div>
            </>
          )}
        </Modal>
      )}
    </>
  );
  const createRule = (rules: LibraryRule[], tag: number) => show({edit: {
    ...emptyGroup(), mode: 'auto', libraryRules: rules, tags: tag ? [tag] : [],
  }});
  return { createRule, selector, create, actions, dialogs, ready, failed, busy, groups, index, select, active, assign, selected, members: index.get(selected), reset: () => select(0) };
}

function GroupEditor({
  games,
  initial,
  save,
  busy,
  close,
}: {
  games: GameView[];
  initial: Group;
  save: (g: Group) => void;
  busy: boolean;
  close: () => void;
}) {
  const [draft, set] = useState(initial);
  const [query, search] = useState('');
  const [only, limit] = useState(false);
  const manual = draft.mode === 'manual';
  const ids = useMemo(() => new Set(draft.members), [draft.members]);
  const preview = useMemo(() => games.filter(groupFilter(draft)), [games, draft]);
  const filtered = useMemo(
    () =>
      games.filter(
        (g) =>
          (!only || ids.has(g.appid)) && (!query.trim() || searchRank(g, query.trim().toLowerCase()) > 0),
      ),
    [games, ids, only, query],
  );
  const [max, expand] = useState(100);
  return (
    <div className="group-editor">
      <div className="group-line">
        <input
          className="group-input grow"
          autoFocus
          aria-label="分组名称"
          placeholder="分组名称，例如 周末想玩"
          value={draft.name}
          maxLength={48}
          onChange={(e) => set({ ...draft, name: e.target.value })}
        />
        {!initial.id ? (
          <div className="view-toggle">
            {(['manual', 'auto'] as const).map((mode) => (
              <button
                key={mode}
                className={mode === draft.mode ? 'active' : ''}
                onClick={() => {
                  set({ ...draft, mode });
                  expand(100);
                }}
              >
                {mode === 'manual' ? '手动选择' : '自动归类'}
              </button>
            ))}
          </div>
        ) : (
          <span className="muted">{manual ? '手动组' : '自动组'}</span>
        )}
      </div>
      {manual ? (
        <>
          <div className="group-line">
            <input
              className="group-input grow"
              aria-label="搜索组内候选"
              placeholder="搜索游戏名称、AppID 或标签"
              value={query}
              onChange={(e) => {
                search(e.target.value);
                expand(100);
              }}
            />
            <label>
              <input type="checkbox" checked={only} onChange={() => limit(!only)} />
              只看已选
            </label>
            <button
              className="btn btn-secondary btn-sm"
              onClick={() =>
                set({ ...draft, members: [...new Set([...draft.members, ...filtered.map((g) => g.appid)])] })
              }
            >
              全选结果 ({filtered.length})
            </button>
            <button
              className="btn btn-ghost btn-sm"
              onClick={() => {
                const remove = new Set(filtered.map((g) => g.appid));
                set({ ...draft, members: draft.members.filter((id) => !remove.has(id)) });
              }}
            >
              移除结果
            </button>
          </div>
        </>
      ) : (
        <RulePicker games={games} group={draft} set={set} />
      )}
      <strong>
        {manual ? '已选' : '匹配预览'} · {preview.length} 款
      </strong>
      <div className="group-list group-games">
        {(manual ? filtered : preview).slice(0, max).map((g) => (
          <label key={g.appid} title={g.name}>
            {manual && (
              <input
                type="checkbox"
                checked={ids.has(g.appid)}
                onChange={() => set({ ...draft, members: toggle(draft.members, g.appid) })}
              />
            )}
            <span>{g.name}</span>
            <small className="muted">{g.appid}</small>
          </label>
        ))}
        {!(manual ? filtered : preview).length && (
          <p className="muted">{manual ? '没有符合条件的游戏' : '暂无匹配，保存后将随游戏库和商店数据更新'}</p>
        )}
        {(manual ? filtered : preview).length > max && (
          <button className="btn btn-ghost" onClick={() => expand(max + 100)}>
            显示更多
          </button>
        )}
      </div>
      <div className="group-actions">
        <button className="btn btn-ghost" onClick={close}>
          取消
        </button>
        <button
          className="btn btn-primary"
          disabled={busy || !draft.name.trim() || (!manual && !hasRule(draft))}
          onClick={() => save(draft)}
        >
          保存分组
        </button>
      </div>
    </div>
  );
}

const fields = { tags: '包含标签', exclude: '排除标签', developers: '开发商', publishers: '发行商' };
type Field = keyof typeof fields;
function RulePicker({ games, group, set }: { games: GameView[]; group: Group; set: (g: Group) => void }) {
  const [field, choose] = useState<Field>('tags');
  const [query, search] = useState('');
  const options = useMemo(() => {
    const tags = new Map<number, string>(),
      developers = new Map<string, string>(),
      publishers = new Map<string, string>();
    for (const game of games) {
      for (const tag of game.tags) tags.set(tag.tagid, tag.name);
      for (const company of game.metadata?.developers ?? [])
        developers.set(normalizeCompany(company), company);
      for (const company of game.metadata?.publishers ?? [])
        publishers.set(normalizeCompany(company), company);
    }
    return { tags, exclude: tags, developers, publishers };
  }, [games]);
  const isTag = field === 'tags' || field === 'exclude';
  const values: (number | string)[] = isTag ? [...options.tags.keys()] : [...options[field].values()];
  const label = (_k: Field, x: number | string) =>
    typeof x === 'string' ? x : (options.tags.get(x) ?? '标签 #' + x);
  const selected = (k: Field, x: number | string) =>
    group[k].some((y) =>
      typeof y === 'string' && typeof x === 'string' ? normalizeCompany(y) === normalizeCompany(x) : y === x,
    );
  const change = (k: Field, x: number | string) => {
    if (k === 'tags' || k === 'exclude') {
      const other = k === 'tags' ? 'exclude' : 'tags';
      set({ ...group, [k]: toggle(group[k], Number(x)), [other]: group[other].filter((t) => t !== x) });
    } else
      set({
        ...group,
        [k]: selected(k, x)
          ? group[k].filter((n) => normalizeCompany(n) !== normalizeCompany(String(x)))
          : [...group[k], String(x)],
      });
  };
  const collator = new Intl.Collator('zh-CN');
  const matches = values
    .filter((x) => !selected(field, x) && label(field, x).toLowerCase().includes(query.trim().toLowerCase()))
    .sort((a, b) => collator.compare(label(field, a), label(field, b)));
  const [max, expand] = useState(30);
  return (
    <>
      <div className="group-line" style={{flexWrap:'wrap'}}>
        {(Object.keys(ruleNames) as LibraryRule[]).map(k => (
          <label key={k}><input type="checkbox" checked={group.libraryRules?.includes(k) ?? false}
            onChange={()=>set({...group, libraryRules: toggle(group.libraryRules ?? [], k)})} />
            {ruleNames[k]}</label>
        ))}
      </div>
      <div className="group-line">
        <select
          className="select"
          aria-label="规则类型"
          value={field}
          onChange={(e) => {
            choose(e.target.value as Field);
            search('');
            expand(30);
          }}
        >
          {Object.entries(fields).map(([k, v]) => (
            <option key={k} value={k}>
              {v}
            </option>
          ))}
        </select>
        <input
          className="group-input grow"
          aria-label="搜索规则"
          placeholder={'搜索' + fields[field]}
          value={query}
          onChange={(e) => {
            search(e.target.value);
            expand(30);
          }}
        />
        <select
          className="select"
          aria-label="标签组合方式"
          value={group.match}
          onChange={(e) => set({ ...group, match: e.target.value as Group['match'] })}
        >
          <option value="all">包含全部标签</option>
          <option value="any">包含任一标签</option>
        </select>
      </div>
      <div className="group-chips group-options">
        {matches.slice(0, max).map((x) => (
          <button key={x} onClick={() => change(field, x)}>
            ＋ {label(field, x)}
          </button>
        ))}
        {matches.length > max && <button onClick={() => expand(max + 50)}>更多……</button>}
        {!matches.length && (
          <span className="muted">暂无可选项，请更换关键词或在「同步与设置」中增量同步商店数据。</span>
        )}
      </div>
      <div className="group-chips">
        {(Object.keys(fields) as Field[]).flatMap((k) =>
          group[k].map((x) => (
            <button key={k + x} onClick={() => change(k, x)}>
              {fields[k]} · {label(k, x)} <X size={13} />
            </button>
          )),
        )}
      </div>
      <div className="muted small">
        至少选一个游戏库条件、包含标签或厂商。不同条件要同时满足，同类厂商满足任一即可。命中任一排除标签就会被移出。
      </div>
    </>
  );
}
