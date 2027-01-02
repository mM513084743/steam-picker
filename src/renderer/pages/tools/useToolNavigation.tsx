import { useLayoutEffect, useRef, useState } from 'react';
import type { PriceSource, PriceScope } from '../../../shared/value';
import { validValueHours, type Region } from '../../../core/value';
import { useToast } from '../../components/Toast';
import { ToolConfirmation } from './ToolConfirmation';

export type Tool = 'saves' | 'value' | 'party';
export type PriceOptions = {region: Region; mode: PriceSource; scope: PriceScope; belowHours: number};
function initialPriceOptions(profile?:number): PriceOptions {
  const defaults: PriceOptions = {region:'CN',mode:'steam',scope:'owned',belowHours:0};
  if (!profile) return defaults;
  try {
    const hours = Number(localStorage.getItem('valuation.belowHours.' + profile));
    if (validValueHours(hours)) defaults.belowHours = hours;
  } catch { /* Keep the zero-minute rule when local storage is unavailable. */ }
  return defaults;
}
type Draft = 'squad' | 'export' | 'both';
type Destination = { profile: number; go: () => void; draft: Draft };

// Only the valuation threshold persists. Never retain a friend's list, a
// file selection, a key or a backup ticket beyond its owning panel.
export function useToolNavigation(profile?: number) {
  const [active, select] = useState<Tool>('saves');
  const notify = useToast();
  const [priceOptions, updatePrices] = useState(()=>initialPriceOptions(profile));
  const setPriceOptions = (options:PriceOptions) => {
    updatePrices(options);
    if (!profile || priceOptions.belowHours === options.belowHours) return;
    try {
      const key = 'valuation.belowHours.' + profile;
      if (options.belowHours) localStorage.setItem(key,String(options.belowHours));
      else localStorage.removeItem(key);
    } catch { notify('已临时应用估值范围，下次打开时可能需要重新设置。'); }
  };
  const [squadRevision, setSquadRevision] = useState(0);
  const lastProfile = useRef(profile);
  const [draft, setDraft] = useState<Draft>();
  const [pending, setPending] = useState<Destination>();
  useLayoutEffect(() => {
    // Activity runs effects again on return from minimal mode, even if
    // the profile is unchanged. Preserve this profile's navigation.
    if (lastProfile.current === profile) return;
    lastProfile.current = profile;
    select('saves');
    updatePrices(initialPriceOptions(profile));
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
    <ToolConfirmation title="放弃本次更改？" cancel="继续编辑" confirm="放弃并离开"
      onClose={stay} onConfirm={() => {
        // A mode switch hides the full workspace, so unmounting alone is
        // insufficient. A discarded export must still keep the squad intact.
        if (pending.draft !== 'export') setSquadRevision(value => value+1);
        stay();
        pending.go();
      }}>
      {pending.draft === 'export' ? '离开后，这次勾选的游戏会清空。' :
        pending.draft === 'squad' ? '离开后，小队里未保存的更改会丢失。' :
        '离开后，小队里未保存的更改和未导出的选择都会丢失。'}已保存的小队和文件不受影响。
    </ToolConfirmation>
  );
  return { active, select, priceOptions, setPriceOptions, squadRevision, setDraft, leave, dialog };
}

export type ToolNavigation = ReturnType<typeof useToolNavigation>;
