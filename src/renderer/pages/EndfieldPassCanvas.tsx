import { useLayoutEffect, useRef } from 'react';
import type { GameView } from '../../shared/types';
import { ownershipLabel } from '../lib/format';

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
      ownershipLabel(game),
    ]
      .filter(Boolean)
      .join(' · ');
    const hasDistinctOrig = Boolean(game.nameOriginal && game.nameOriginal !== game.name);
    const passState = {
      theme,
      custom: {},
      steamMode: true,
      screenCompact: true,
      displayWidth: 590,
      actionInset: 0,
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
    const options = { isPrint: false, showGuides: false, screenMode: true };
    let alive = true;
    const draw = () => {
      if (!alive || !img.complete || !img.naturalWidth) return;
      try {
        const ctx = canvas.getContext('2d');
        if (!ctx || ctx.isContextLost()) return showPoster();
        // A previous draw may have failed with a clip or transform still active.
        ctx.reset();
        renderer.renderArknightsPass(ctx, canvas.width, canvas.height, passState, img, options);
        if (ctx.isContextLost()) return showPoster();
        canvas.dataset.rendered = 'true';
      } catch {
        showPoster();
      }
    };

    // The pass fills the button, but the canvas itself is hidden until its first successful draw.
    // Observe the layout box so the flip/hover transforms never change the backing resolution.
    const frame = canvas.parentElement ?? canvas;
    const card = canvas.closest?.('article');
    const actions = card?.querySelector<HTMLElement>('.pk-foot');
    let rect = frame.getBoundingClientRect?.();
    const resize = () => {
      if (!alive) return;
      const cssWidth = rect?.width && rect.height ? rect.width : 0;
      const ratio = window.devicePixelRatio >= 1.5 ? window.devicePixelRatio : 2;
      const width = cssWidth ? Math.max(200, Math.min(1180, Math.round(cssWidth * ratio))) : 590;
      // Round each axis independently at fractional DPR, preserving the 1:2 layout when clamped.
      const pixelsY = Math.round((rect?.height || 0) * ratio);
      const height = cssWidth && Math.abs(pixelsY - width * 2) <= 1 ? pixelsY : width * 2;
      const displayWidth = Math.round(cssWidth) || 590;
      const actionInset = cssWidth && actions && card?.matches(':hover, :focus-within')
        ? Math.ceil(actions.offsetHeight * 590 / cssWidth) : 0;
      const resized = canvas.width !== width || canvas.height !== height;
      if (!resized && passState.displayWidth === displayWidth && passState.actionInset === actionInset) return;
      passState.displayWidth = displayWidth;
      passState.actionInset = actionInset;
      if (resized) {
        canvas.width = width;
        canvas.height = height;
      }
      draw();
    };
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(([entry]) => {
      rect = entry.contentRect;
      resize();
    });
    // Moving the window between monitors can change only the device pixel ratio.
    let resolution: MediaQueryList | undefined;
    const watchResolution = () => {
      resolution = window.matchMedia?.(`(resolution: ${window.devicePixelRatio}dppx)`);
      resolution?.addEventListener('change', watchResolution, { once: true });
      resize();
    };
    watchResolution();
    observer?.observe(frame);
    const actionEvents = ['pointerenter', 'pointerleave', 'focusin', 'focusout'];
    actionEvents.forEach(event => card?.addEventListener(event, resize));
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
      observer?.disconnect();
      actionEvents.forEach(event => card?.removeEventListener(event, resize));
      resolution?.removeEventListener('change', watchResolution);
      img.onload = null;
      img.onerror = null;
      canvas.removeEventListener('contextlost', showPoster);
      canvas.removeEventListener('contextrestored', draw);
      showPoster();
    };
  }, [game.appid, game.name, game.nameOriginal, game.installed, game.ownedByMe, game.familyOnly, firstTag, division, index]);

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
