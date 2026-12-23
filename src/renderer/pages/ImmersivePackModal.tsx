import { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import type { GameView } from '../../shared/types';
import { BUNDLE_MAP, THEME_BUNDLES, type ThemeBundle } from '../fx/themeBundles';
import { soundEngine } from '../fx/soundEngine.js';

interface Props {
  initialTheme: ThemeBundle;
  games: GameView[];
  sound: boolean;
  onThemeChange: (theme: ThemeBundle) => void;
  onClose: () => void;
}

function mapGameToPrismCard(g: GameView, index: number) {
  const pos = g.metadata?.positive ?? 0;
  const rev = g.metadata?.reviews ?? 0;
  let rarity: 'secret' | 'ultra' | 'holo' | 'rare' | 'common' = 'rare';
  if (pos >= 95 && rev >= 50000) rarity = 'secret';
  else if (pos >= 90 || index === 0) rarity = 'ultra';
  else if (pos >= 80 || index === 1) rarity = 'holo';
  const accent =
    rarity === 'secret'
      ? '#f5be5b'
      : rarity === 'ultra'
        ? '#c084fc'
        : rarity === 'holo'
          ? '#67e8f9'
          : '#94a3b8';
  return {
    id: `steam-${g.appid}`,
    number: String(index + 1).padStart(2, '0'),
    rarity,
    foil: rarity === 'secret' ? 'prism' : rarity === 'ultra' ? 'gold' : 'silver',
    name: g.name,
    subtitle: g.nameOriginal !== g.name ? g.nameOriginal : `APP ${g.appid}`,
    tag: g.tags[0]?.name || (g.installed ? '已安装' : 'Steam 游戏'),
    fullArtImage: `steamcover://poster/${g.appid}`,
    accent,
    bgA: '#131922',
    bgB: '#0c1017',
    summary: g.metadata?.description || g.tags.slice(0, 3).map((t) => t.name).join(' · ') || 'Steam 精选抽选游戏',
    stats: [
      { k: '好评', v: pos ? `${pos}%` : '—' },
      { k: '状态', v: g.installed ? '已安装' : '未安装' },
    ],
  };
}

export function ImmersivePackModal({ initialTheme, games, sound, onThemeChange, onClose }: Props) {
  const [theme, setTheme] = useState<ThemeBundle>(initialTheme);
  const frameRef = useRef<HTMLIFrameElement>(null);

  const cardPayloads = useMemo(
    () => games.slice(0, 5).map((g, i) => mapGameToPrismCard(g, i)),
    [games],
  );

  const iframeSrc = useMemo(
    () => `./fx-assets/prism-holo-pack/index.html?theme=${encodeURIComponent(initialTheme)}&embed=1&sound=${sound ? '1' : '0'}`,
    [initialTheme, sound],
  );

  const pushCardsToFrame = () => {
    const win = frameRef.current?.contentWindow;
    if (!win || !cardPayloads.length) return;
    win.postMessage({ type: 'prism-set-cards', cards: cardPayloads }, '*');
    win.postMessage({ type: 'prism-set-sound', enabled: sound }, '*');
  };

  useEffect(() => {
    document.body.classList.add('is-immersive-open');
    soundEngine.stopAllChannels();
    const onMsg = (e: MessageEvent) => {
      if (!e.data || typeof e.data !== 'object') return;
      if (e.data.type === 'prism-ready') {
        pushCardsToFrame();
      } else if (e.data.type === 'prism-close') {
        onClose();
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
      }
    };
    window.addEventListener('message', onMsg);
    window.addEventListener('keydown', onKey);
    return () => {
      document.body.classList.remove('is-immersive-open');
      window.removeEventListener('message', onMsg);
      window.removeEventListener('keydown', onKey);
    };
  }, [onClose, cardPayloads, sound]);

  const handleSwitch = (next: ThemeBundle) => {
    setTheme(next);
    onThemeChange(next);
    soundEngine.playUiClick(next);
    frameRef.current?.contentWindow?.postMessage({ type: 'prism-set-theme', theme: next }, '*');
  };

  return createPortal(
    <div className="pk-immersive-overlay" role="dialog" aria-modal="true" aria-label="沉浸式物理撕包舞台">
      <iframe
        ref={frameRef}
        className="pk-immersive-frame"
        src={iframeSrc}
        title="Steam Picker 沉浸式物理撕包"
        onLoad={pushCardsToFrame}
      />
      <div className="pk-immersive-bar">
        <span className="pk-immersive-tag">沉浸撕包 · {BUNDLE_MAP[theme]?.label ?? theme}</span>
        <div className="pk-immersive-switcher" role="group" aria-label="切换沉浸撕包风格">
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
        <button type="button" className="pk-immersive-exit" onClick={onClose}>
          退出沉浸 · 返回选卡 (Esc)
        </button>
      </div>
    </div>,
    document.body,
  );
}
