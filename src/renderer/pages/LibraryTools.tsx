import { useLayoutEffect, useMemo, useState } from 'react';
import { getApi } from '../api';
import { ChartColumn, Archive, Users } from 'lucide-react';
import type { LibraryResponse } from '../../shared/types';
import { isGameLike } from '../../core/picker';
import type { ToolNavigation } from './tools/useToolNavigation';
import { PartyNotice, PartyPanel, type PartyDraw } from './tools/PartyPanel';
import type { PickState } from '../../core/batch';
import { ValueNotice, ValuePanel } from './tools/ValuePanel';
import { SaveNotice, SavePanel } from './tools/SavePanel';
import './tools/tools.css';

const toolTabs = [['saves','存档备份',Archive],['value','库存估值',ChartColumn],['party','联机抽选',Users]] as const;

// Full-mode tools share one working area. Keep one primary action per step,
// safety text adjacent to it, and longer explanations in the existing help popover.
export default function LibraryTools({ library, onOpen, onDraw, pick, now, drawError, tools }: {
  tools: ToolNavigation;
  pick:PickState|null; now:number; onDraw:PartyDraw; drawError:string;
  library: LibraryResponse; onOpen: (id: number) => void;
}) {
  const {active} = tools;
  // A same-profile rebuild invalidates prices, keys and save previews.
  // Keep the current tab, non-sensitive options and the unsaved squad draft.
  const [revision, reset] = useState(0);
  useLayoutEffect(() => getApi().onProfileReset(() => reset(n => n+1)), []);
  const games = useMemo(() => library.games.filter(g => g.appid !== 480 && isGameLike(g)),[library.games]);
  return <div className="library-tools" data-testid="library-tools">
    <div className="tool-head">
      <div className="tool-switch" role="group" aria-label="工具箱">
        {toolTabs.map(([tab,title,Icon]) => <button key={tab} className="tool-switch-item"
          aria-pressed={tab === active} onClick={() => {
            if (tab !== active) tools.leave(() => tools.select(tab));
          }} data-testid={'tools-' + tab}>
          <Icon size={16} aria-hidden="true" />{title}
        </button>)}
      </div>
      {active === 'saves' ? <SaveNotice /> : active === 'value' ? <ValueNotice /> : <PartyNotice />}
    </div>
    <div className="tool-body" key={active === 'party' ? active : active + revision}>
      {active === 'party' && <PartyPanel tools={tools} key={tools.squadRevision} profile={library.profile.id} games={games}
        scanned={!!library.install?.ok} pick={pick} now={now} drawError={drawError} onOpen={onOpen} onDraw={onDraw} />}
      {active === 'value' && <ValuePanel options={tools.priceOptions} setOptions={tools.setPriceOptions}
        profile={library.profile.id} games={games} onOpen={onOpen} />}
      {active === 'saves' && <SavePanel profile={library.profile.id} games={games} onOpen={onOpen} />}
    </div>
  </div>;
}
