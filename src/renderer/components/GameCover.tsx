import { useState } from 'react';

/**
 * 游戏封面：通过自定义 steamcover:// 协议读取本地缓存（离线时显示占位图）。
 */
export function GameCover({
  appid,
  name,
  className = '',
  eager = false,
  localOnly = false,
}: {
  appid: number;
  name: string;
  className?: string;
  eager?: boolean;
  localOnly?: boolean;
}) {
  const [failedFor, setFailedFor] = useState<number | null>(null);
  const failed = failedFor === appid;
  const initial = (name || '?').trim().charAt(0).toUpperCase() || '?';
  return (
    <div className={`cover ${className}`} data-appid={appid}>
      {failed ? (
        <div className="cover-fallback" aria-label={`${name} 暂无封面`}>
          <span className="cover-fallback-letter">{initial}</span>
          <span className="cover-fallback-id">APP {appid}</span>
        </div>
      ) : (
        <img
          src={`steamcover://cover/${appid}${localOnly ? '?local' : ''}`}
          alt=""
          loading={eager ? 'eager' : 'lazy'}
          decoding="async"
          draggable={false}
          onError={() => setFailedFor(appid)}
        />
      )}
    </div>
  );
}
