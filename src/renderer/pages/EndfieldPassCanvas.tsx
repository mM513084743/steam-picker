import { useEffect, useRef } from 'react';
import type { GameView } from '../../shared/types';

export function EndfieldPassCanvas({ game, index }: { game: GameView; index: number }) {
  const ref = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const canvas = ref.current;
    if (!canvas || typeof window.HKR_RENDERER?.renderArknightsPass !== 'function') return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const passThemes = window.HKR_PRESETS?.PASS_THEMES ?? [];
    const theme =
      passThemes.find((t) => t.id === 'tactical_yellow') ||
      passThemes[0] || {
        id: 'tactical_yellow',
        accent: '#EAB308',
        gradStart: '#18181B',
        gradEnd: '#FACC15',
        sheen: '#FEF08A',
        bg: '#F4F4F2',
        dark: '#0E1014',
        ink: '#111827',
      };

    const passState = {
      theme,
      custom: {},
      steamMode: true,
      brandVertical: 'STEAM',
      charName: ' ',
      codename: ' ',
      division: ' ',
      serial: String(index + 1).padStart(3, '0'),
      quote: '',
      qrText: `https://store.steampowered.com/app/${game.appid}/`,
      emblem: 'steam',
      showContour: true,
      portrait: { zoom: 1, x: 0, y: 0 },
    };

    let alive = true;
    const drawWith = (img: HTMLImageElement | null) => {
      if (!alive || !ctx) return;
      try {
        window.HKR_RENDERER!.renderArknightsPass(ctx, 590, 1180, passState, img, {
          isPrint: false,
          showGuides: false,
        });
      } catch {
        /* Fallback cleanly to PosterArt underneath */
      }
    };

    const img = new Image();
    img.crossOrigin = 'anonymous';
    let triedCapsule = false;
    img.onload = () => drawWith(img);
    img.onerror = () => {
      if (!triedCapsule) {
        triedCapsule = true;
        img.src = `steamcover://capsule/${game.appid}`;
      } else {
        drawWith(null);
      }
    };
    img.src = `steamcover://poster/${game.appid}`;

    return () => {
      alive = false;
      img.onload = null;
      img.onerror = null;
    };
  }, [game.appid, game.name, game.nameOriginal, index]);

  return (
    <canvas
      ref={ref}
      className="pk-endfield-pass"
      width={590}
      height={1180}
      aria-hidden="true"
    />
  );
}
