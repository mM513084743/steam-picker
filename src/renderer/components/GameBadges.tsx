import type { GameView } from '../../shared/types';
import { ownershipLabel } from '../lib/format';

export function OwnershipBadge({ game }: { game: GameView }) {
  const style = game.ownedByMe ? 'badge-owned' : game.familyOnly ? 'badge-family' : 'badge-warn';
  return <span className={'badge ' + style}>{ownershipLabel(game)}</span>;
}

export function OwnerBadges({ game }: { game: GameView }) {
  return (
    <>
      <OwnershipBadge game={game} />
      {game.both && (
        <span className="badge badge-both" title={`${game.ownerCount} 位家庭成员拥有`}>
          多人共有
        </span>
      )}
      {game.ownedByMe && game.sharingExcluded && (
        <span className="badge badge-warn" title="自己拥有，但该游戏不参与家庭共享；自己仍可游玩">
          不参与共享
        </span>
      )}
      {game.familyOnly && !game.playable && (
        <span className="badge badge-danger" title="只有家庭成员拥有，且该游戏暂不支持家庭共享">
          暂不支持共享
        </span>
      )}
    </>
  );
}

export function InstalledBadge({ game }: { game: GameView }) {
  return game.installed ? (
    <span className="badge badge-installed">已安装</span>
  ) : (
    <span className="badge badge-dim">未安装</span>
  );
}

export function UserBadges({ game }: { game: GameView }) {
  return (
    <>
      {game.blacklisted && <span className="badge badge-danger">永久排除</span>}
      {game.completed && <span className="badge badge-ok">已通关</span>}
      {!game.steamNameHasCjk && game.hasChineseName && <span className="badge badge-alias">别名中文名</span>}
    </>
  );
}
