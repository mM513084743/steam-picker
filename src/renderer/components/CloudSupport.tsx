import { useState } from 'react';
import { Cloud, CloudOff } from 'lucide-react';
import { cloudInfo, type CloudSupport } from '../../core/cloud';
import type { GameView } from '../../shared/types';
import { getApi, cleanError } from '../api';
import { HelpTip } from './HelpTip';
import { useToast } from './Toast';
import './cloudSupport.css';

// A single status icon across the library and cards. Edit only in details.
export function CloudBadge({ game, card = false }: { game: GameView; card?: boolean }) {
  if (game.storeType && game.storeType !== 'game') return null;
  const { support, title } = cloudInfo(game);
  const Icon = support === 'no' ? CloudOff : Cloud;
  return <span className={'cloud-icon' + (card ? ' pk-sup-icon' : '')} data-cloud={support}
    role="img" aria-label={title} title={title}>
    <Icon size={card ? 14 : 16} aria-hidden="true" />
  </span>;
}

export function CloudPanel({ game, profile, onChanged }: {
  game: GameView; profile: number; onChanged: () => Promise<void>;
}) {
  const [busy, setBusy] = useState(false);
  const notify = useToast();
  const { support, label, source, store } = cloudInfo(game);
  async function save(value: CloudSupport) {
    if (busy) return;
    setBusy(true);
    try {
      await getApi().setCloudCheck(profile, game.appid, value);
      await onChanged();
    } catch (e) {
      notify(cleanError(e), 'error');
    } finally { setBusy(false); }
  }
  if (game.storeType && game.storeType !== 'game') return null;
  return <div className="cloud-panel" data-testid="cloud-panel">
    <div><CloudBadge game={game} /><strong>{label}</strong>
      <HelpTip label="云存档和同步状态" title="Steam 云存档">
        商店没写云存档时，先记作未知。核实后可在这里标记，只对当前档案生效，随时可改回未知。
        商店明确标注支持时，以商店为准。这里不会更改 Steam 设置，也不会上传存档。
        启用情况和同步结果请在 Steam 客户端里确认。
      </HelpTip>
    </div>
    <span>{source} · 本机同步状态请在 Steam 中查看</span>
    {!store && <label>手动核实
      <select className="select" disabled={busy} aria-label="手动确认 Steam 云存档支持情况" value={support}
        onChange={e => void save(e.target.value as CloudSupport)}>
        <option value="unknown">未知</option><option value="yes">确认支持</option><option value="no">确认不支持</option>
      </select>
    </label>}
  </div>;
}
