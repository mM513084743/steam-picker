import type { GameView } from '../../shared/types';

export function OwnerBadges({ game }: { game: GameView }) {
  return (
    <>
      {game.ownedByMe && <span className="badge badge-owned">自有</span>}
      {game.familyOnly && <span className="badge badge-family">家庭共享</span>}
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
        <span className="badge badge-danger" title={`exclude_reason = ${game.excludeReason}，家庭共享不可用`}>
          共享排除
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
      {game.blacklisted && <span className="badge badge-danger">黑名单</span>}
      {game.completed && <span className="badge badge-ok">已完成</span>}
      {!game.steamNameHasCjk && game.hasChineseName && <span className="badge badge-alias">别名中文名</span>}
    </>
  );
}
