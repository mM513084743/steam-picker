import { useLayoutEffect, useRef } from 'react';
import type { GameView } from '../../shared/types';

export function EndfieldPassCanvas({ game, index }: { game: GameView; index: number }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const firstTag = game.tags[0]?.name;
  const division = game.tags.slice(0, 2).map((tag) => tag.name).join(' / ');

  useLayoutEffect(() => {
    const canvas = ref.current;
    if (!canvas) return;
    const showPoster = () => { delete canvas.dataset.rendered; };
    showPoster();
    const renderer = window.HKR_RENDERER;
    if (typeof renderer?.renderArknightsPass !== 'function') return;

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

    const statusLine = [
      game.installed ? '已安装' : '未安装',
      game.ownedByMe ? '自己拥有' : '家庭共享',
    ]
      .filter(Boolean)
      .join(' · ');
    const hasDistinctOrig = Boolean(game.nameOriginal && game.nameOriginal !== game.name);
    const passState = {
      theme,
      custom: {},
      steamMode: true,
      brandVertical: 'STEAM',
      charName: hasDistinctOrig ? game.name : firstTag || (game.installed ? '已安装' : '未安装'),
      codename: (hasDistinctOrig ? game.nameOriginal : game.name) || `APP ${game.appid}`,
      division: division || `APP ${game.appid}`,
      serial: String(index + 1).padStart(3, '0'),
      quote: statusLine,
      qrText: `https://store.steampowered.com/app/${game.appid}/`,
      emblem: 'steam',
      showContour: true,
      portrait: { zoom: 1, x: 0, y: 0 },
    };

    const img = new Image();
    let alive = true;
    const draw = () => {
      if (!alive || !img.complete || !img.naturalWidth) return;
      try {
        const ctx = canvas.getContext('2d');
        if (!ctx || ctx.isContextLost()) return;
        // A previous draw may have failed with a clip or transform still active.
        ctx.reset();
        renderer.renderArknightsPass(ctx, canvas.width, canvas.height, passState, img, {
          isPrint: false,
          showGuides: false,
        });
        if (!ctx.isContextLost()) canvas.dataset.rendered = 'true';
      } catch {
        showPoster();
      }
    };

    canvas.addEventListener('contextlost', showPoster);
    canvas.addEventListener('contextrestored', draw);
    img.crossOrigin = 'anonymous';
    let triedCapsule = false;
    img.onload = draw;
    img.onerror = () => {
      if (!alive || triedCapsule) return;
      triedCapsule = true;
      img.src = `steamcover://capsule/${game.appid}`;
    };
    img.src = `steamcover://poster/${game.appid}`;

    return () => {
      alive = false;
      img.onload = null;
      img.onerror = null;
      canvas.removeEventListener('contextlost', showPoster);
      canvas.removeEventListener('contextrestored', draw);
      showPoster();
    };
  }, [game.appid, game.name, game.nameOriginal, game.installed, game.ownedByMe, firstTag, division, index]);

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
