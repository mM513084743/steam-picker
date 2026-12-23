/**
 * Apple Fluid · iOS 26 "Liquid Lens & Dynamic Capsule" Reveal
 * Reimagined from scratch for pure Apple Keynote restraint & optical polish:
 * - Zero clunky vertical split sleeve colliding with bottom CTA buttons!
 * - Floating translucent Liquid Glass capsule with prismatic RGB chromatic rim
 * - Slow-drifting cyan / violet / pearl caustic fluid orbs behind the lens
 * - Smooth slide-to-reveal shimmer track (1:1 responsive to drag pullProgress)
 * - Opening blooms into two crisp chromatic glass ripple rings while real 2:3 cards float out
 * - Same unified lifecycle interface: { ptr, pull, frame, dispose, durationAfterDelay, emergeAt }
 */

const clamp = (v, lo = 0, hi = 1) => (v < lo ? lo : v > hi ? hi : v);
const ramp = (x, a, b) => clamp((x - a) / (b - a));
const easeOutQuart = (t) => 1 - Math.pow(1 - clamp(t), 4);
const smoothDamp = (t) => {
  const x = clamp(t);
  return 1 - (1 + 5.2 * x) * Math.exp(-5.2 * x);
};

export function createAppleReveal(canvas, overlay) {
  const fx = overlay.getContext('2d');
  const ptr = { x: 0, y: 0 };
  const smoothPtr = { x: 0, y: 0 };

  let lastW = 0;
  let lastH = 0;
  let W = 1280;
  let H = 800;
  let pullProgress = 0;

  function syncSize() {
    const w = Math.max(1, overlay.clientWidth || window.innerWidth);
    const h = Math.max(1, overlay.clientHeight || window.innerHeight);
    if (w === lastW && h === lastH) return;
    lastW = w;
    lastH = h;
    W = w;
    H = h;
    const d = Math.min(window.devicePixelRatio || 1, 1.5);
    canvas.width = 1;
    canvas.height = 1;
    overlay.width = Math.round(w * d);
    overlay.height = Math.round(h * d);
    fx.setTransform(d, 0, 0, d, 0, 0);
  }

  function pillPath(x, y, w, h, r) {
    const rad = Math.min(r, w / 2, h / 2);
    fx.beginPath();
    fx.moveTo(x + rad, y);
    fx.arcTo(x + w, y, x + w, y + h, rad);
    fx.arcTo(x + w, y + h, x, y + h, rad);
    fx.arcTo(x, y + h, x, y, rad);
    fx.arcTo(x, y, x + w, y, rad);
    fx.closePath();
  }

  function drawOrb(x, y, r, color, alpha) {
    const g = fx.createRadialGradient(x, y, r * 0.05, x, y, r);
    g.addColorStop(0, color.replace('A', String(alpha)));
    g.addColorStop(0.52, color.replace('A', String(alpha * 0.36)));
    g.addColorStop(1, color.replace('A', '0'));
    fx.fillStyle = g;
    fx.beginPath();
    fx.arc(x, y, r, 0, Math.PI * 2);
    fx.fill();
  }

  function frame(time, delay) {
    syncSize();
    smoothPtr.x += (ptr.x - smoothPtr.x) * 0.12;
    smoothPtr.y += (ptr.y - smoothPtr.y) * 0.12;

    const t = time - delay;
    const enter = easeOutQuart(ramp(time, 0, 0.58));
    const openT = smoothDamp(Math.max(pullProgress * 0.9, ramp(t, 0, 0.78)));
    const fadeOut = easeOutQuart(ramp(t, 0.45, 1.05));
    const masterAlpha = 1 - fadeOut;

    fx.clearRect(0, 0, W, H);
    if (masterAlpha <= 0.01) return;

    const enterSlideX = (1 - enter) * W * 0.48;
    const cx = W * 0.5 + enterSlideX + smoothPtr.x * 18;
    const cy = H * 0.5 + smoothPtr.y * 12;

    fx.save();
    fx.globalAlpha = masterAlpha;

    // 1) Slow-drifting iOS 26 caustic fluid orbs
    const drift = time * 0.55;
    const spread = 1 + openT * 1.45;
    drawOrb(cx - 115 * spread + Math.cos(drift) * 32, cy - 70 * spread + Math.sin(drift * 0.8) * 24, 290 * (0.9 + openT * 0.3), 'rgba(56, 189, 248, A)', 0.34 * enter);
    drawOrb(cx + 125 * spread + Math.sin(drift * 0.9) * 30, cy + 55 * spread + Math.cos(drift * 0.7) * 22, 310 * (0.9 + openT * 0.25), 'rgba(168, 85, 247, A)', 0.30 * enter);
    drawOrb(cx + Math.cos(drift * 1.1) * 22, cy - 10 * spread, 230 * (0.85 + openT * 0.4), 'rgba(240, 249, 255, A)', 0.18 * enter);

    // 2) Concentric Liquid Glass Chromatic Shockwave Rings during reveal
    if (t > -0.05) {
      const r1 = smoothDamp(ramp(t, 0, 0.88));
      const r2 = smoothDamp(ramp(t, 0.1, 0.95));
      [
        { p: r1, maxR: Math.min(W, H) * 0.54, col: 'rgba(125, 211, 252, ' },
        { p: r2, maxR: Math.min(W, H) * 0.42, col: 'rgba(192, 132, 252, ' },
      ].forEach(({ p, maxR, col }) => {
        if (p <= 0 || p >= 1) return;
        const ringAlpha = (1 - p) * 0.62;
        const radius = 58 + p * maxR;
        fx.save();
        fx.beginPath();
        fx.arc(cx, cy, radius, 0, Math.PI * 2);
        fx.strokeStyle = `${col}${ringAlpha})`;
        fx.lineWidth = 2.4 * (1 - p * 0.6);
        fx.stroke();
        // Subtle specular inner edge
        fx.beginPath();
        fx.arc(cx, cy, radius - 3, 0, Math.PI * 2);
        fx.strokeStyle = `rgba(255, 255, 255, ${ringAlpha * 0.65})`;
        fx.lineWidth = 1;
        fx.stroke();
        fx.restore();
      });
    }

    // 3) Floating Dynamic Liquid Glass Capsule (expands softly & dissolves cleanly)
    const capAlpha = clamp(1 - ramp(t, 0.08, 0.52));
    if (capAlpha > 0.01) {
      const baseW = Math.min(340, W * 0.34);
      const baseH = 92;
      const expand = 1 + openT * 0.42;
      const cw = baseW * (0.9 + 0.1 * enter) * expand;
      const ch = baseH * (0.9 + 0.1 * enter) * (1 + openT * 0.18);
      const x = cx - cw / 2;
      const y = cy - ch / 2;
      const r = ch / 2;

      fx.save();
      fx.globalAlpha = masterAlpha * capAlpha;

      // Soft diffused shadow beneath capsule
      pillPath(x, y + 18, cw, ch, r);
      fx.fillStyle = 'rgba(0, 0, 0, 0.38)';
      fx.fill();

      // Frosted liquid glass body fill
      pillPath(x, y, cw, ch, r);
      const bodyGrad = fx.createLinearGradient(x, y, x, y + ch);
      bodyGrad.addColorStop(0, 'rgba(255, 255, 255, 0.24)');
      bodyGrad.addColorStop(0.45, 'rgba(255, 255, 255, 0.09)');
      bodyGrad.addColorStop(1, 'rgba(186, 230, 253, 0.14)');
      fx.fillStyle = bodyGrad;
      fx.fill();

      // Chromatic RGB refraction rim gradient (signature iOS 26 Liquid Glass look!)
      const rimGrad = fx.createLinearGradient(x, y, x + cw, y + ch);
      rimGrad.addColorStop(0, 'rgba(255, 255, 255, 0.92)');
      rimGrad.addColorStop(0.32, 'rgba(103, 232, 249, 0.72)');
      rimGrad.addColorStop(0.68, 'rgba(192, 132, 252, 0.68)');
      rimGrad.addColorStop(1, 'rgba(255, 255, 255, 0.84)');
      fx.strokeStyle = rimGrad;
      fx.lineWidth = 1.8;
      fx.stroke();

      // Crisp specular highlight sweep across the top arc
      fx.save();
      pillPath(x + 2, y + 2, cw - 4, ch - 4, r - 2);
      fx.clip();
      const sweepX = x + ((time * 130) % (cw + 180)) - 90;
      const sweep = fx.createLinearGradient(sweepX - 55, y, sweepX + 55, y + ch);
      sweep.addColorStop(0, 'rgba(255,255,255,0)');
      sweep.addColorStop(0.5, 'rgba(255,255,255,0.22)');
      sweep.addColorStop(1, 'rgba(255,255,255,0)');
      fx.fillStyle = sweep;
      fx.fillRect(x, y, cw, ch);
      fx.restore();

      // Minimalist Typography + 1:1 Slide-to-Reveal Track
      fx.textAlign = 'center';
      fx.fillStyle = 'rgba(248, 250, 252, 0.95)';
      fx.font = '600 14px system-ui, -apple-system, "Segoe UI", sans-serif';
      fx.fillText('STEAM PICKER', cx, cy - 8);

      // Sleek progress pill track
      const tw = cw * 0.56;
      const th = 6;
      const tx = cx - tw / 2;
      const ty = cy + 12;
      pillPath(tx, ty, tw, th, 3);
      fx.fillStyle = 'rgba(255, 255, 255, 0.22)';
      fx.fill();

      const fillW = Math.max(20, tw * Math.max(pullProgress, openT * 0.95));
      pillPath(tx, ty, fillW, th, 3);
      const barGrad = fx.createLinearGradient(tx, ty, tx + tw, ty);
      barGrad.addColorStop(0, '#67e8f9');
      barGrad.addColorStop(1, '#c084fc');
      fx.fillStyle = barGrad;
      fx.fill();

      fx.restore();
    }

    fx.restore();
  }

  function dispose() {
    fx.clearRect(0, 0, W, H);
  }

  syncSize();
  return {
    ptr,
    emergeAt: 0.22,
    durationAfterDelay: 1.08,
    pull(p) {
      pullProgress = clamp(p);
    },
    frame,
    dispose,
  };
}
