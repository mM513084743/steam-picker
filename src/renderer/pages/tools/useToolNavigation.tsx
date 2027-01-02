import { useLayoutEffect, useState } from 'react';
import type { Region } from '../../../core/value';
import { Modal } from '../../components/Modal';

export type Tool = 'saves' | 'value' | 'party';
type Draft = 'squad' | 'export' | 'both';
type Destination = { profile: number; go: () => void; draft: Draft };

// Keep only navigation choices in memory. Never retain a friend's list, a
// file selection, a key or a backup ticket beyond its owning panel.
export function useToolNavigation(profile?: number) {
  const [active, select] = useState<Tool>('saves');
  const [region, setRegion] = useState<Region>('CN');
  const [draft, setDraft] = useState<Draft>();
  const [pending, setPending] = useState<Destination>();
  useLayoutEffect(() => {
    select('saves');
    setRegion('CN');
    setDraft(undefined);
    setPending(undefined);
  }, [profile]);

  function leave(go: () => void, onlyExport = false) {
    const loss = onlyExport ? (draft === 'export' || draft === 'both' ? 'export' : undefined) : draft;
    if (!loss || !profile) return go();
    setPending({ profile, go, draft: loss });
  }

  const stay = () => setPending(undefined);
  const dialog = pending && pending.profile === profile && (
    <Modal title="放弃本次更改？" size="sm" onClose={stay}>
      <p>{pending.draft === 'export' ? '离开后，这次勾选的游戏会清空。' :
        pending.draft === 'squad' ? '离开后，小队里未保存的更改会丢失。' :
        '离开后，小队里未保存的更改和未导出的选择都会丢失。'}已保存的小队和文件不受影响。</p>
      <div className="row gap-10 tool-confirm-actions">
        <button className="btn btn-secondary" autoFocus onClick={stay}>继续编辑</button>
        <button className="btn btn-danger-ghost" onClick={() => { stay(); pending.go(); }}>放弃并离开</button>
      </div>
    </Modal>
  );
  return { active, select, region, setRegion, setDraft, leave, dialog };
}

export type ToolNavigation = ReturnType<typeof useToolNavigation>;
