import { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Download, Play, X } from 'lucide-react';
import type { GameView } from '../../shared/types';
import { BUNDLE_MAP, THEME_BUNDLES, type ThemeBundle } from '../fx/themeBundles';
import { soundEngine } from '../fx/soundEngine.js';

import type { Rarity } from '../../core/cardRarity';

interface Props {
  paintStage: (stage: Document) => void;
  grades: Rarity[];
  initialTheme: ThemeBundle;
  batchKey: string;
  games: GameView[];
  sound: boolean;
  lowPerf: boolean;
  canDrawAgain: boolean;
  drawSize: number;
  onDrawAgain: () => void;
  onLaunchGame?: (appid: number) => void;
  onOpenDetail?: (appid: number) => void;
  onClose: () => void;
}

function mapGameToPrismCard(g: GameView, index: number, grade: Rarity) {
  const [rarity, rarityMark] = ({
    N: ['common', '◆'], R: ['rare', '◆◆'], SR: ['holo', '◆◆◆'],
    SSR: ['ultra', '★★★'], UR: ['secret', '✦✦✦'],
  } as const)[grade];
  return {
    id: `steam-${g.appid}`,
    appid: g.appid,
    installed: g.installed,
    serial: String(index + 1).padStart(2, '0'),
    rarity,
    rarityLabel: grade,
    rarityMark,
    name: g.name,
    tag: g.tags[0]?.name || (g.installed ? '已安装' : 'Steam 游戏'),
    fullArtImage: `steamcover://poster/${g.appid}`,
    trait: [g.installed ? '已安装' : '未安装', ...g.tags.slice(0, 2).map((t) => t.name)].join(' · '),
  };
}

export function ImmersivePackModal({
  paintStage,
  grades,
  initialTheme,
  batchKey,
  games,
  sound,
  lowPerf,
  canDrawAgain,
  drawSize,
  onDrawAgain,
  onLaunchGame,
  onOpenDetail,
  onClose,
}: Props) {
  const [theme, setTheme] = useState<ThemeBundle>(initialTheme);
  const [zoomedAppid, setZoomedAppid] = useState<number | null>(null);
  const frameRef = useRef<HTMLIFrameElement>(null);

  const cardPayloads = useMemo(() => games.map((g,i) => mapGameToPrismCard(g,i,grades[i])), [games, grades]);
  const zoomedGame = useMemo(
    () => (zoomedAppid ? games.find((g) => g.appid === zoomedAppid) ?? null : null),
    [games, zoomedAppid],
  );

  const iframeSrc = useMemo(
    () => `./fx-assets/prism-holo-pack/index.html?theme=${encodeURIComponent(initialTheme)}&embed=1&perf=${lowPerf ? 'low' : 'normal'}&sound=${sound ? '1' : '0'}`,
    [initialTheme, sound, lowPerf],
  );

  useEffect(() => setZoomedAppid(null), [batchKey]);

  const pack = useMemo(() => ({
    type: 'prism-set-cards', batchKey, cards: cardPayloads, canDrawAgain, drawSize,
  }), [batchKey, cardPayloads, canDrawAgain, drawSize]);
  useEffect(() => {
    frameRef.current?.contentWindow?.postMessage(pack, '*');
  }, [pack]);

  useEffect(() => {
    soundEngine.stopAllChannels();
    document.body.classList.add('is-immersive-open');
    return () => {
      document.body.classList.remove('is-immersive-open');
      soundEngine.setTheme(initialTheme);
    };
  }, [initialTheme]);

  useEffect(() => {
    const onMsg = (e: MessageEvent) => {
      if (e.source !== frameRef.current?.contentWindow || !e.data || typeof e.data !== 'object') return;
      if (e.data.type === 'prism-ready') {
        const stage = frameRef.current?.contentDocument;
        if (stage) paintStage(stage);
        frameRef.current?.contentWindow?.postMessage({ type: 'prism-set-theme', theme }, '*');
        frameRef.current?.contentWindow?.postMessage(pack, '*');
        frameRef.current?.contentWindow?.postMessage({ type: 'prism-set-sound', enabled: sound }, '*');
      } else if (e.data.type === 'prism-close') {
        onClose();
      } else if (e.data.type === 'prism-draw-again' && e.data.batchKey === batchKey && canDrawAgain) {
        onDrawAgain();
      } else if (e.data.type === 'prism-zoom-change' && e.data.batchKey === batchKey) {
        const nextId = typeof e.data.appid === 'number' ? e.data.appid : null;
        setZoomedAppid(nextId);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (document.querySelector('dialog[open], .drawer-overlay, .modal-overlay')) return;
        e.preventDefault();
        if (zoomedAppid) {
          setZoomedAppid(null);
          frameRef.current?.contentWindow?.postMessage({ type: 'prism-clear-zoom' }, '*');
        } else {
          onClose();
        }
      }
    };
    window.addEventListener('message', onMsg);
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('message', onMsg);
      window.removeEventListener('keydown', onKey);
    };
  }, [onClose, onDrawAgain, batchKey, pack, canDrawAgain, sound, theme, zoomedAppid, paintStage]);

  const handleSwitch = (next: ThemeBundle) => {
    if (next === theme) return;
    setTheme(next);
    setZoomedAppid(null);
    soundEngine.playUiClick(next, 'immersive');
    frameRef.current?.contentWindow?.postMessage({ type: 'prism-set-theme', theme: next }, '*');
  };

  const handleClearZoom = () => {
    setZoomedAppid(null);
    frameRef.current?.contentWindow?.postMessage({ type: 'prism-clear-zoom' }, '*');
  };

  return createPortal(
    <div className="pk-immersive-overlay" role="dialog" aria-modal="true" aria-label="沉浸开包舞台">
      <iframe
        ref={frameRef}
        className="pk-immersive-frame"
        src={iframeSrc}
        title="Steam 游戏抽选器 · 沉浸开包"
      />
      <div className="pk-immersive-bar">
        <span className="pk-immersive-tag">
          沉浸开包 · {BUNDLE_MAP[theme]?.label ?? theme} · <span id="pk-return-hint">返回选卡后可锁卡或点「就玩这款」</span>
        </span>
        <div className="pk-immersive-switcher" role="group" aria-label="切换沉浸开包风格">
          {THEME_BUNDLES.map((b) => (
            <button
              key={b.key}
              type="button"
              aria-pressed={theme === b.key}
              onClick={() => handleSwitch(b.key)}
            >
              {b.shortLabel}
            </button>
          ))}
        </div>
        <button type="button" className="pk-immersive-exit" aria-describedby="pk-return-hint" onClick={onClose}>
          退出沉浸 · 返回选卡（Esc）
        </button>
      </div>
      {zoomedGame && (
        <div className="pk-immersive-zoom-bar" role="region" aria-label="当前检视游戏操作">
          <span className="pk-immersive-zoom-title" title={zoomedGame.name}>
            {zoomedGame.name}
          </span>
          {onLaunchGame && (
            <button
              type="button"
              className="pk-immersive-launch-btn"
              onClick={() => onLaunchGame(zoomedGame.appid)}
            >
              {zoomedGame.installed ? <Play size={14} /> : <Download size={14} />}
              {zoomedGame.installed ? '启动游戏' : '安装游戏'}
            </button>
          )}
          {onOpenDetail && (
            <button
              type="button"
              className="pk-immersive-sec-btn"
              onClick={() => {
                onOpenDetail(zoomedGame.appid);
              }}
            >
              详情
            </button>
          )}
          <button
            type="button"
            className="pk-immersive-dismiss-btn"
            aria-label="收回检视"
            onClick={handleClearZoom}
          >
            <X size={14} />
          </button>
        </div>
      )}
    </div>,
    document.body,
  );
}
