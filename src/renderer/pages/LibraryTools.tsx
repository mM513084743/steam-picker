import { useMemo, useState } from 'react';
import { ChartColumn, Archive, Users } from 'lucide-react';
import type { LibraryResponse } from '../../shared/types';
import { isGameLike } from '../../core/picker';
import { PartyPanel, type PartyDraw } from './tools/PartyPanel';
import type { PickState } from '../../core/batch';
import { ValuePanel } from './tools/ValuePanel';
import { SavePanel } from './tools/SavePanel';
import './tools/tools.css';

const toolTabs = [['saves','存档备份',Archive],['value','库存估值',ChartColumn],['party','联机抽选',Users]] as const;
type Tab = typeof toolTabs[number][0];

// Full-mode tools share one working area. Keep one primary action per step,
// safety text adjacent to it, and longer explanations in the existing help popover.
export default function LibraryTools({ library, onOpen, onDraw, pick, now, drawError }: {
  pick:PickState|null; now:number; onDraw:PartyDraw; drawError:string;
  library: LibraryResponse; onOpen: (id: number) => void;
}) {
  const [active,setActive] = useState<Tab>('saves');
  const games = useMemo(() => library.games.filter(g => g.appid !== 480 && isGameLike(g)),[library.games]);
  return <div className="library-tools" data-testid="library-tools">
    <div className="tool-switch" role="group" aria-label="游戏库工具">
      {toolTabs.map(([tab,title,Icon]) => <button key={tab} className="tool-switch-item"
        aria-pressed={tab === active} onClick={() => setActive(tab)} data-testid={'tools-' + tab}>
        <Icon size={16} aria-hidden="true" />{title}
      </button>)}
    </div>
    <div className="tool-body" key={active}>
      {active === 'party' && <PartyPanel key={library.profile.id} profile={library.profile.id} games={games}
        scanned={!!library.install?.ok} pick={pick} now={now} drawError={drawError} onOpen={onOpen} onDraw={onDraw} />}
      {active === 'value' && <ValuePanel profile={library.profile.id} games={games} onOpen={onOpen} />}
      {active === 'saves' && <SavePanel profile={library.profile.id} games={games} onOpen={onOpen} />}
    </div>
  </div>;
}
