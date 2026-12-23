import * as T from 'three';

/**
 * Steam Picker · G001 Refined Booster Pack Renderer
 * Inspired by Lone3m-tech/prism-holo-pack (MIT) & lokicorvus/crosspet.
 *
 * Drop-in compatible with src/renderer/pages/packScene.d.ts:
 *   createPack(canvas, overlay, skin: 'forest' | 'prism')
 *     => { frame(time, delay), ptr: { x, y }, pull(progress), dispose() }
 *
 * Signature visual architecture:
 * - Authentic Mylar foil booster silhouette: 28-tooth triangular sawtooth crimp edges,
 *   laser V-notches on both sides at the tear line, pinched pillow-to-crimp waist,
 *   and thick thermal-pressed vertical crimp ribs with crisp inner crease lines.
 * - Paired procedural Albedo + Material(R=foilMask, G=embossHeight, B=holoZone, A=AO)
 *   textures + organic top/bottom foil fold streaks for true view-dependent metallic sheen.
 * - Realistic torn aluminum foil lip (`foil-lip`), bright brushed-silver inner lining
 *   (`foil-lining`) with curl-fold shading, and volumetric skin-matched light jet.
 * - Two cohesive collector skins sharing identical geometry, timeline, and interaction:
 *     1. forest (暮色森林): Satin obsidian-pine Mylar, antique champagne-gold foil,
 *        twilight mountain medallion, warm amber interior light jet.
 *     2. prism  (棱镜极光): Optical obsidian-cobalt Mylar, silver-titanium crimp,
 *        faceted prism crystal, controlled cyan-violet polarization with highlight rolloff.
 */
export function createPack(canvas, overlay, skin = 'forest') {
  const pi = Math.PI;
  const tau = 2 * pi;
  const { sin, cos, pow, exp, min, max, abs } = Math;

  const clamp = (x) => min(1, max(0, x));
  const ramp = (x, a, b) => clamp((x - a) / (b - a));
  const ss = (x) => x * x * (3 - 2 * x);
  const S = (x, a, b) => ss(ramp(x, a, b));
  const mix = (a, b, k) => a + (b - a) * k;
  const out = (x) => 1 - (1 - x) ** 3;

  let seed = 2026;
  function rand() {
    seed = (Math.imul(1664525, seed) + 1013904223) >>> 0;
    return seed / 4294967296;
  }

  function makeCanvas(w, h) {
    const el = document.createElement('canvas');
    el.width = w;
    el.height = h;
    return el.getContext('2d');
  }

  function stops(g, cols) {
    cols.forEach((v, i) => g.addColorStop(i / (cols.length - 1), v));
    return g;
  }

  const grad = (ctx, x1, y1, x2, y2, ...cols) =>
    stops(ctx.createLinearGradient(x1, y1, x2, y2), cols);

  function rect(ctx, x, y, w, h, c, r = 0) {
    ctx.fillStyle = c;
    if (r) {
      ctx.beginPath();
      ctx.roundRect(x, y, w, h, r);
      ctx.fill();
    } else {
      ctx.fillRect(x, y, w, h);
    }
  }

  function strokeRoundRect(ctx, x, y, w, h, r, c, lw = 1) {
    ctx.beginPath();
    ctx.roundRect(x, y, w, h, r);
    ctx.strokeStyle = c;
    ctx.lineWidth = lw;
    ctx.stroke();
  }

  function circle(ctx, x, y, r, c, lw = 0, start = 0, end = tau) {
    if (r <= 0) return;
    ctx.beginPath();
    ctx.arc(x, y, r, start, end);
    if (lw) {
      ctx.lineWidth = lw;
      ctx.strokeStyle = c;
      ctx.stroke();
    } else {
      ctx.fillStyle = c;
      ctx.fill();
    }
  }

  function line(ctx, x1, y1, x2, y2, c, lw = 1) {
    ctx.beginPath();
    ctx.moveTo(x1, y1);
    ctx.lineTo(x2, y2);
    ctx.strokeStyle = c;
    ctx.lineWidth = lw;
    ctx.stroke();
  }

  function glow(ctx, x, y, r, color, opacity = 1, sy = 1) {
    if (r <= 0 || opacity <= 0) return;
    ctx.save();
    ctx.translate(x, y);
    ctx.scale(1, sy);
    ctx.globalAlpha *= clamp(opacity);
    const g = ctx.createRadialGradient(0, 0, 0, 0, 0, r);
    g.addColorStop(0, color);
    g.addColorStop(0.26, color + '88');
    g.addColorStop(0.6, color + '24');
    g.addColorStop(1, color + '00');
    rect(ctx, -r, -r, 2 * r, 2 * r, g);
    ctx.restore();
  }

  function star4(ctx, x, y, r, col = '#fff2c4', a = 1) {
    if (r < 0.25 || a <= 0) return;
    ctx.save();
    ctx.globalAlpha *= clamp(a);
    ctx.translate(x, y);
    ctx.beginPath();
    ctx.moveTo(0, -r * 1.35);
    for (let j = 0; j < 4; j++) {
      ctx.quadraticCurveTo(0, 0, r * 1.35, 0);
      ctx.rotate(pi / 2);
    }
    ctx.fillStyle = col;
    ctx.fill();
    ctx.restore();
  }

  function star8(ctx, x, y, r, col = '#fff3c4', a = 1) {
    if (r < 0.25 || a <= 0) return;
    ctx.save();
    ctx.globalAlpha *= clamp(a);
    ctx.translate(x, y);
    ctx.beginPath();
    for (let i = 0; i < 8; i++) {
      const ang = (i * pi) / 4;
      const rr = i % 2 ? r * 0.34 : r * 1.65;
      if (i === 0) ctx.moveTo(cos(ang) * rr, sin(ang) * rr);
      else ctx.lineTo(cos(ang) * rr, sin(ang) * rr);
    }
    ctx.closePath();
    ctx.fillStyle = col;
    ctx.fill();
    ctx.restore();
  }

  function txt(ctx, str, x, y, size, color, font = 'system-ui, sans-serif', weight = 600, spacing = 0, align = 'center') {
    ctx.save();
    ctx.font = `${weight} ${size}px ${font}`;
    ctx.fillStyle = color;
    ctx.textAlign = align;
    ctx.textBaseline = 'middle';
    if ('letterSpacing' in ctx) ctx.letterSpacing = `${spacing}px`;
    const offset = align === 'center' ? spacing / 2 : 0;
    ctx.fillText(str, x + offset, y);
    ctx.restore();
  }

  function pine(ctx, x, y, h, c) {
    ctx.save();
    ctx.translate(x, y);
    ctx.fillStyle = c;
    ctx.beginPath();
    for (let i = 0; i < 9; i++) {
      const u = i * 0.106;
      const dy = h * (-1 + u);
      const r = h * (0.025 + 0.125 * u) * (0.85 + 0.28 * rand());
      ctx.moveTo(0, dy - h * 0.07);
      ctx.lineTo(-r, dy + h * 0.15);
      ctx.lineTo(-r * 0.48, dy + h * 0.13);
      ctx.lineTo(-r * 0.72, dy + h * 0.175);
      ctx.lineTo(0, dy + h * 0.14);
      ctx.lineTo(r * 0.9, dy + h * 0.18);
      ctx.lineTo(r * 0.6, dy + h * 0.125);
      ctx.lineTo(r, dy + h * 0.145);
      ctx.closePath();
    }
    ctx.fill();
    rect(ctx, -h * 0.024, -h * 0.2, h * 0.048, h * 0.25, c);
    ctx.restore();
  }

  function compassRose(ctx, x, y, r, color, shadowCol, N = 8) {
    ctx.save();
    ctx.translate(x, y);
    for (let i = 0; i < N; i++) {
      const l = r * (i % 2 ? 0.52 : 1);
      ctx.rotate(tau / N);
      ctx.beginPath();
      ctx.moveTo(0, 0);
      ctx.lineTo(-0.095 * r, -0.18 * r);
      ctx.lineTo(0, -l);
      ctx.lineTo(0.095 * r, -0.18 * r);
      ctx.fillStyle = color;
      ctx.fill();
      if (shadowCol) {
        ctx.beginPath();
        ctx.moveTo(0, 0);
        ctx.lineTo(0.095 * r, -0.18 * r);
        ctx.lineTo(0, -l);
        ctx.fillStyle = shadowCol;
        ctx.fill();
      }
    }
    circle(ctx, 0, 0, r * 0.1, color);
    ctx.restore();
  }

  function createCanvasTexture(ctx, isColor) {
    const t = new T.CanvasTexture(ctx.canvas);
    t.colorSpace = isColor ? T.SRGBColorSpace : T.NoColorSpace;
    t.anisotropy = 8;
    t.needsUpdate = true;
    tex.push(t);
    return t;
  }

  /**
   * Build paired 1024x1536 Albedo + Material(R=foil, G=embossHeight, B=holoZone, A=AO)
   * inspired by prism-holo-pack's industrial Mylar foil booster aesthetic.
   */
  function buildTextures() {
    seed = 2026;
    const w = 1024;
    const h = 1536;
    const a = makeCanvas(w, h);
    const m = makeCanvas(w, h);

    // Base material: matte/satin foil body
    m.fillStyle = ice ? 'rgba(28, 96, 150, 1)' : 'rgba(12, 92, 34, 1)';
    m.fillRect(0, 0, w, h);

    const stamp = (metal = 1, height = 232, holo = 120) =>
      `rgba(${Math.round(255 * metal)}, ${height}, ${holo}, 1)`;

    const foilG = ice
      ? grad(a, 120, 260, 900, 1340, '#85b2e8', '#d9f4ff', '#9aa8f5', '#d5c2ff', '#7ec8f2')
      : grad(a, 120, 260, 900, 1340, '#9a6427', '#f4d389', '#c98837', '#fae19c', '#a86b28');

    // 1. Pillow Mylar metallic radial base (prism-holo-pack's signature domed gradient!)
    if (ice) {
      const bgRad = a.createRadialGradient(w * 0.44, h * 0.46, 30, w * 0.5, h * 0.5, h * 0.62);
      bgRad.addColorStop(0, '#2a4182');
      bgRad.addColorStop(0.36, '#172554');
      bgRad.addColorStop(0.72, '#0e1634');
      bgRad.addColorStop(1, '#070b1a');
      rect(a, 0, 0, w, h, bgRad);
    } else {
      const bgRad = a.createRadialGradient(w * 0.45, h * 0.45, 30, w * 0.5, h * 0.5, h * 0.62);
      bgRad.addColorStop(0, '#2a2623');
      bgRad.addColorStop(0.38, '#1a1b20');
      bgRad.addColorStop(0.74, '#111419');
      bgRad.addColorStop(1, '#090b0f');
      rect(a, 0, 0, w, h, bgRad);
    }

    // Fine vertical brushed-aluminum Mylar micro-streaks across entire pouch
    for (let x = 0; x < w; x += 4) {
      rect(a, x, 0, 1.2, h, ice ? 'rgba(200, 232, 255, 0.032)' : 'rgba(255, 224, 168, 0.024)');
    }

    // Side cylindrical curvature shading + rim specular catchlight (prism-holo-pack style)
    const sideCyl = a.createLinearGradient(0, 0, w, 0);
    sideCyl.addColorStop(0, 'rgba(0,0,0,0.46)');
    sideCyl.addColorStop(0.036, ice ? 'rgba(186,230,253,0.22)' : 'rgba(255,224,162,0.20)');
    sideCyl.addColorStop(0.11, 'rgba(0,0,0,0)');
    sideCyl.addColorStop(0.88, 'rgba(0,0,0,0)');
    sideCyl.addColorStop(0.955, ice ? 'rgba(196,181,253,0.16)' : 'rgba(255,214,142,0.14)');
    sideCyl.addColorStop(1, 'rgba(0,0,0,0.52)');
    rect(a, 0, 108, w, h - 216, sideCyl);

    // 2. Heat-sealed top & bottom crimp bands (precision metallic ribs + inner bevel crease)
    const crimpH = 104;
    for (const y0 of [0, h - crimpH]) {
      const isTop = y0 === 0;
      const bandBase = ice
        ? grad(a, 0, y0, w, y0 + crimpH, '#2f3f60', '#7999c4', '#4a5f86', '#85a6cf', '#334466')
        : grad(a, 0, y0, w, y0 + crimpH, '#5b3413', '#c89a4d', '#865321', '#d2a556', '#5e3614');
      rect(a, 0, y0, w, crimpH, bandBase);

      // Precision vertical heat-crimp grooves (1px dark + 1px light highlight + recessed groove)
      const step = 12;
      for (let x = 0; x < w; x += step) {
        rect(a, x, y0, 3.2, crimpH, ice ? 'rgba(10, 18, 34, 0.56)' : 'rgba(28, 12, 3, 0.58)');
        rect(a, x + 3.2, y0, 2.8, crimpH, ice ? 'rgba(224, 242, 254, 0.30)' : 'rgba(255, 236, 178, 0.30)');
        rect(m, x, y0, 4, crimpH, 'rgba(155, 48, 70, 0.72)');
        rect(m, x + 4, y0, step - 4, crimpH, ice ? 'rgba(240, 244, 195, 1)' : 'rgba(255, 246, 95, 1)');
      }

      // Inner thermal-seal transition line (1px dark shadow + 1px crisp metallic bevel highlight)
      const edgeY = isTop ? crimpH : y0;
      line(a, 0, edgeY - (isTop ? 2 : -2), w, edgeY - (isTop ? 2 : -2), 'rgba(0,0,0,0.62)', 3);
      line(
        a,
        0,
        edgeY + (isTop ? 2 : -2),
        w,
        edgeY + (isTop ? 2 : -2),
        ice ? 'rgba(210,238,255,0.42)' : 'rgba(255,226,158,0.42)',
        2,
      );
      line(m, 0, edgeY + (isTop ? 2 : -2), w, edgeY + (isTop ? 2 : -2), stamp(1, 250, 180), 4);

      // Organic foil-press reflection streaks below top crimp / fold shadows above bottom crimp
      if (isTop) {
        for (let sx = 18; sx < w - 18; ) {
          const sw = 8 + rand() * 24;
          const sh = 42 + rand() * 78;
          const sg = grad(
            a,
            sx,
            crimpH + 2,
            sx,
            crimpH + sh,
            ice ? 'rgba(206,238,255,0.22)' : 'rgba(255,226,162,0.18)',
            'rgba(255,255,255,0)',
          );
          rect(a, sx, crimpH + 2, sw, sh, sg);
          sx += sw + 6 + rand() * 22;
        }
      } else {
        for (let sx = 16; sx < w - 16; ) {
          const sw = 24 + rand() * 54;
          const sh = 24 + rand() * 44;
          const fg = grad(a, sx, y0 - sh, sx, y0, 'rgba(0,0,0,0)', 'rgba(0,0,0,0.34)');
          rect(a, sx, y0 - sh, sw, sh, fg);
          sx += sw + 8 + rand() * 18;
        }
      }
    }

    // 3. Tear Zone Strip (between top crimp y=104 and tear line y=210)
    txt(
      a,
      '◀   T E A R   S E A L   ⟶',
      w / 2,
      154,
      27,
      ice ? 'rgba(214, 240, 255, 0.86)' : 'rgba(246, 214, 146, 0.88)',
      'system-ui, "Segoe UI", sans-serif',
      700,
      5,
    );
    txt(
      m,
      '◀   T E A R   S E A L   ⟶',
      w / 2,
      154,
      27,
      stamp(0.9, 224, ice ? 120 : 65),
      'system-ui, "Segoe UI", sans-serif',
      700,
      5,
    );

    // Crisp laser perforation line aligned to y=210 (v = 0.863)
    const tearY = 210;
    a.setLineDash([14, 10]);
    line(a, 54, tearY, w - 54, tearY, 'rgba(0,0,0,0.45)', 5);
    line(a, 54, tearY, w - 54, tearY, ice ? 'rgba(186, 234, 255, 0.85)' : 'rgba(248, 212, 134, 0.85)', 2.5);
    a.setLineDash([]);

    // Small V-notch highlight pointers at edges
    for (const [nx, dirN] of [[32, 1], [w - 32, -1]]) {
      a.fillStyle = ice ? '#bae6fd' : '#f5cf82';
      a.beginPath();
      a.moveTo(nx, tearY - 14);
      a.lineTo(nx + dirN * 24, tearY);
      a.lineTo(nx, tearY + 14);
      a.closePath();
      a.fill();
    }

    // 4. Industrial-Grade Inner Foil Frame (y=268..1396, safely below dynamic tear band!)
    const fx = 72;
    const fy = 268;
    const fw = w - fx * 2;
    const fh = 1124;
    const fr = 30;

    // Subtle glass-foil inner backdrop tint
    rect(
      a,
      fx,
      fy,
      fw,
      fh,
      grad(
        a,
        fx,
        fy,
        fx,
        fy + fh,
        ice ? 'rgba(186,230,253,0.06)' : 'rgba(255,220,148,0.05)',
        'rgba(0,0,0,0.02)',
        'rgba(0,0,0,0.22)',
      ),
      fr,
    );
    strokeRoundRect(a, fx, fy, fw, fh, fr, foilG, 4);
    strokeRoundRect(a, fx + 10, fy + 10, fw - 20, fh - 20, fr - 8, ice ? 'rgba(186,230,253,0.25)' : 'rgba(244,205,126,0.25)', 1.6);
    strokeRoundRect(m, fx, fy, fw, fh, fr, stamp(1, 246, ice ? 210 : 105), 5.5);

    // Header row inside frame: STEAM PICKER + Edition pill badge (prism-holo-pack layout!)
    txt(
      a,
      'STEAM PICKER',
      fx + 44,
      fy + 62,
      36,
      ice ? '#e6f5ff' : '#f5d792',
      'system-ui, "Segoe UI", sans-serif',
      800,
      4,
      'left',
    );
    txt(
      m,
      'STEAM PICKER',
      fx + 44,
      fy + 62,
      36,
      stamp(0.95, 238, ice ? 130 : 75),
      'system-ui, "Segoe UI", sans-serif',
      800,
      4,
      'left',
    );

    // Pill badge on right
    const badgeW = 212;
    const badgeH = 44;
    const badgeX = fx + fw - 44 - badgeW;
    const badgeY = fy + 40;
    rect(a, badgeX, badgeY, badgeW, badgeH, ice ? 'rgba(10, 18, 42, 0.52)' : 'rgba(26, 18, 10, 0.56)', 22);
    strokeRoundRect(a, badgeX, badgeY, badgeW, badgeH, 22, ice ? 'rgba(165, 228, 255, 0.48)' : 'rgba(245, 206, 122, 0.52)', 2);
    txt(
      a,
      ice ? 'AURORA · S01' : 'DUSK · S01',
      badgeX + badgeW / 2,
      badgeY + badgeH / 2 + 1,
      21,
      ice ? '#cfefff' : '#f7d996',
      'system-ui, "Segoe UI", sans-serif',
      700,
      3,
    );

    // 5. Center Hero Medallion (Circular Orbital Foil Ring — unified geometry across both skins!)
    const cx = w / 2;
    const cy = 760;
    const medR = 326;

    // Outer precision orbital rings (like prism-holo-pack's halo ring)
    circle(a, cx, cy, medR + 28, ice ? 'rgba(125,211,252,0.16)' : 'rgba(244,198,110,0.14)', 2);
    circle(a, cx, cy, medR + 12, foilG, 2);
    circle(m, cx, cy, medR + 12, stamp(0.95, 232, ice ? 215 : 105), 3);

    a.save();
    a.beginPath();
    a.arc(cx, cy, medR, 0, tau);
    a.clip();

    if (!ice) {
      // === 暮色森林 (TWILIGHT FOREST MEDALLION) ===
      rect(
        a,
        cx - medR,
        cy - medR,
        medR * 2,
        medR * 2,
        grad(a, cx, cy - medR, cx, cy + medR, '#0a1220', '#2b202c', '#984c2e', '#de863c', '#3b1c17'),
      );

      // Fine radiating gold sunbeams
      for (let j = 0; j < 96; j++) {
        const ang = (j * tau) / 96;
        const lw = j % 3 === 0 ? 2.2 : 1;
        line(
          a,
          cx + 150 * cos(ang),
          cy + 150 * sin(ang),
          cx + medR * cos(ang),
          cy + medR * sin(ang),
          'rgba(248, 204, 114, 0.34)',
          lw,
        );
        if (j % 3 === 0) {
          line(
            m,
            cx + 150 * cos(ang),
            cy + 150 * sin(ang),
            cx + medR * cos(ang),
            cy + medR * sin(ang),
            stamp(0.82, 200, 90),
            2,
          );
        }
      }

      // Luminous dusk sun
      circle(a, cx, cy - 12, 166, '#f4c56a', 3.5);
      circle(m, cx, cy - 12, 166, stamp(1, 238, 115), 4.5);
      circle(a, cx, cy - 12, 148, grad(a, cx, cy - 160, cx, cy + 136, '#fff4c8', '#f7b44e', '#b94f26'));
      circle(m, cx, cy - 12, 148, 'rgba(135, 178, 125, 1)');

      // Layered dusk ridges with fine embossed gold crests
      for (let j = 0; j < 3; j++) {
        const baseRidge = cy + 32 + j * 74;
        a.beginPath();
        a.moveTo(cx - medR - 10, cy + medR + 10);
        const pts = [];
        for (let x = cx - medR - 10; x <= cx + medR + 10; x += 5) {
          const y =
            baseRidge -
            abs(x - cx) * 0.28 +
            sin(x * 0.025 + j * 2.4) * 28 +
            cos(x * 0.08 + j) * 6 +
            (rand() - 0.5) * 6;
          a.lineTo(x, y);
          pts.push([x, y]);
        }
        a.lineTo(cx + medR + 10, cy + medR + 10);
        a.closePath();
        a.fillStyle = ['#8e4526', '#552922', '#211820'][j];
        a.fill();
        a.strokeStyle = '#f2bf5e';
        a.lineWidth = 2.6;
        a.stroke();

        m.beginPath();
        m.moveTo(cx - medR - 10, cy + medR + 10);
        for (const [px, py] of pts) m.lineTo(px, py);
        m.lineTo(cx + medR + 10, cy + medR + 10);
        m.closePath();
        m.fillStyle = `rgba(0, ${95 + j * 12}, 15, 1)`;
        m.fill();
        m.strokeStyle = stamp(0.95, 224, 95);
        m.lineWidth = 3;
        m.stroke();
      }

      // Winding gold river path
      a.beginPath();
      a.moveTo(cx + 10, cy + 112);
      a.bezierCurveTo(cx - 120, cy + 178, cx + 185, cy + 170, cx - 72, cy + medR + 4);
      a.lineTo(cx + 76, cy + medR + 4);
      a.bezierCurveTo(cx + 152, cy + 166, cx - 64, cy + 176, cx + 10, cy + 112);
      a.fillStyle = foilG;
      a.fill();

      // Crisp silhouette pine treeline (pure matte dark ink)
      for (let i = 0; i < 140; i++) {
        const px = cx - medR + rand() * medR * 2;
        const dCenter = abs(px - cx) / medR;
        const hTree = (65 + rand() * 260) * (0.28 + 0.9 * dCenter);
        pine(a, px, cy + medR + 26, hTree, '#0d1016');
        pine(m, px, cy + medR + 26, hTree, 'rgba(0, 74, 8, 1)');
      }

      // Subtle dusk stars in upper sky
      for (let i = 0; i < 36; i++) {
        const sx = cx - medR + rand() * medR * 2;
        const sy = cy - medR + rand() * 230;
        star4(a, sx, sy, 2 + rand() * 5, '#fae09e', 0.72);
      }
    } else {
      // === 棱镜极光 (PRISM AURORA OPTICAL MEDALLION) ===
      const mRad = a.createRadialGradient(cx, cy - 40, 20, cx, cy, medR);
      mRad.addColorStop(0, '#1e3264');
      mRad.addColorStop(0.55, '#101a3c');
      mRad.addColorStop(1, '#070c1e');
      rect(a, cx - medR, cy - medR, medR * 2, medR * 2, mRad);

      // Soft diagonal optical aurora ribbons inside medallion
      a.save();
      for (let b = 0; b < 3; b++) {
        const bx = cx - 190 + b * 190;
        const ag = grad(
          a,
          bx - 90,
          cy - medR,
          bx + 110,
          cy + medR,
          'rgba(0,0,0,0)',
          b === 0 ? 'rgba(34,211,238,0.28)' : b === 1 ? 'rgba(129,140,248,0.30)' : 'rgba(192,132,252,0.28)',
          'rgba(56,189,248,0.14)',
          'rgba(0,0,0,0)',
        );
        rect(a, bx - 140, cy - medR, 280, medR * 2, ag);
      }
      a.restore();

      // Precision optical diffraction hexagons (clean, jewel-like, zero blowout)
      const prismG = grad(a, cx - 260, cy - 260, cx + 260, cy + 260, '#38bdf8', '#a5f3fc', '#818cf8', '#c084fc', '#67e8f9');
      a.save();
      a.translate(cx, cy);
      m.save();
      m.translate(cx, cy);
      for (let j = 0; j < 44; j++) {
        const rot = 0.095;
        a.rotate(rot);
        m.rotate(rot);
        const rad = 92 + j * 5.0;
        a.beginPath();
        m.beginPath();
        for (let l = 0; l <= 6; l++) {
          const px = rad * cos((l * pi) / 3);
          const py = rad * sin((l * pi) / 3);
          if (l === 0) {
            a.moveTo(px, py);
            m.moveTo(px, py);
          } else {
            a.lineTo(px, py);
            m.lineTo(px, py);
          }
        }
        const hue = 190 + (j / 43) * 86; // curated cyan -> indigo -> violet
        a.strokeStyle = `hsla(${hue.toFixed(1)}, 88%, 72%, 0.48)`;
        a.lineWidth = 1.65;
        a.stroke();
        if (j % 2 === 0) {
          m.strokeStyle = 'rgba(220, 212, 245, 1)';
          m.lineWidth = 1.8;
          m.stroke();
        }
      }
      a.restore();
      m.restore();

      // Central faceted crystal & 8-point prism star
      circle(a, cx, cy, 198, 'rgba(165, 243, 252, 0.35)', 1.8);
      compassRose(a, cx, cy, 182, prismG, 'rgba(12, 20, 48, 0.62)', 8);
      compassRose(m, cx, cy, 182, stamp(1, 250, 250), null, 8);

      // Subtle diamond sparkles
      for (const [sx, sy, sr] of [
        [-210, -165, 22],
        [215, -155, 18],
        [-205, 170, 18],
        [210, 165, 24],
      ]) {
        star4(a, cx + sx, cy + sy, sr, '#cffafe', 0.9);
        star4(m, cx + sx, cy + sy, sr, stamp(1, 240, 245));
      }
    }
    a.restore();

    // Main embossed medallion rim ring
    circle(a, cx, cy, medR, foilG, 6);
    circle(m, cx, cy, medR, stamp(1, 250, ice ? 225 : 115), 7.5);

    // Top & bottom compass ticks on orbital ring
    compassRose(a, cx, cy - medR - 12, 34, foilG, 'rgba(0,0,0,0.45)', 4);
    compassRose(m, cx, cy - medR - 12, 34, stamp(1, 248, 200), null, 4);

    // 6. Collector Typography & Industrial Micro-Spec Footer (crisp, high-contrast)
    const titleStr = ice ? '棱镜极光' : '暮色森林';
    const subStr = ice ? 'AURORA  EDITION' : 'DUSK  EDITION';

    txt(a, titleStr, cx, 1188, 98, 'rgba(4, 6, 12, 0.72)', '"Microsoft YaHei UI", sans-serif', 700, 22);
    txt(a, titleStr, cx, 1182, 98, foilG, '"Microsoft YaHei UI", sans-serif', 700, 22);
    txt(m, titleStr, cx, 1182, 98, stamp(1, 252, ice ? 125 : 85), '"Microsoft YaHei UI", sans-serif', 700, 22);

    txt(a, subStr, cx, 1266, 26, ice ? '#bfe4ff' : '#ecc278', 'Georgia, serif', 500, 11);
    txt(m, subStr, cx, 1266, 26, stamp(0.85, 220, ice ? 95 : 65), 'Georgia, serif', 500, 11);

    // Industrial collector footer row (prism-holo-pack detail)
    const footY = 1326;
    line(a, fx + 44, footY - 22, fx + fw - 44, footY - 22, ice ? 'rgba(186,230,253,0.22)' : 'rgba(244,205,126,0.22)', 1.5);
    txt(
      a,
      ice ? 'SERIES 01 // PRISM' : 'SERIES 01 // FOREST',
      fx + 44,
      footY,
      20,
      ice ? 'rgba(205, 236, 255, 0.78)' : 'rgba(245, 214, 152, 0.78)',
      'system-ui, sans-serif',
      700,
      3,
      'left',
    );
    txt(
      a,
      '3 CURATED PICKS',
      fx + fw - 44,
      footY,
      20,
      ice ? 'rgba(205, 236, 255, 0.78)' : 'rgba(245, 214, 152, 0.78)',
      'system-ui, sans-serif',
      700,
      3,
      'right',
    );
    txt(
      a,
      ice ? 'OPTICAL MYLAR FOIL · CYAN-VIOLET POLARIZED' : 'METALLIZED FOIL · BURNISHED GOLD EDITION',
      cx,
      1362,
      16,
      ice ? 'rgba(186, 224, 255, 0.50)' : 'rgba(240, 206, 146, 0.50)',
      'system-ui, sans-serif',
      600,
      3.5,
    );

    // Subtle tactile micro-grain (clean, never muddy)
    for (let i = 0; i < 28000; i++) {
      rect(a, rand() * w, rand() * h, 1.2, 1, rand() < 0.5 ? 'rgba(255,255,255,0.025)' : 'rgba(0,0,0,0.05)');
    }

    return {
      albedo: createCanvasTexture(a, true),
      mat: createCanvasTexture(m, false),
    };
  }

  // Geometry constants (identical footprint & aspect to baseline packScene.js)
  const pw = 336;
  const ph = 504;

  // Natural organic booster-pack tear line (subtle slope + arch + irregular foil teeth)
  function seam(u) {
    const norm = u * 2 - 1;
    const arch = 0.004 * (1 - norm * norm);
    const teeth =
      (0.46 * sin(u * 520 + 0.7) +
        0.58 * sin(u * 213 + 1.9) +
        0.34 * sin(u * 367 + 0.4) +
        0.95 * sin(u * 68 + 0.3)) *
      0.0032;
    return 0.863 + arch + teeth;
  }

  function foilMaterial(albedoMap, matMap) {
    return new T.ShaderMaterial({
      uniforms: {
        ice: { value: ice ? 1 : 0 },
        vanish: { value: 1 },
        art: { value: albedoMap },
        mat: { value: matMap },
        time: { value: 0 },
        heat: { value: 0 },
        rip: { value: 0 },
        dir: { value: 1 },
        tilt: { value: new T.Vector2(0, 0) },
      },
      side: T.DoubleSide,
      transparent: true,
      forceSinglePass: true,
      vertexShader: `
        varying vec2 vUv;
        varying vec3 vN, vP;
        void main() {
          vUv = uv;
          vec4 p = modelViewMatrix * vec4(position, 1.0);
          vP = -p.xyz;
          vN = normalMatrix * normal;
          gl_Position = projectionMatrix * p;
        }
      `,
      fragmentShader: `
        uniform sampler2D art;
        uniform sampler2D mat;
        uniform float time, heat, rip, dir, vanish, ice;
        uniform vec2 tilt;
        varying vec2 vUv;
        varying vec3 vN, vP;

        float sq(float a) { return a * a; }

        float hash12(vec2 p) {
          vec3 p3 = fract(vec3(p.xyx) * 0.1031);
          p3 += dot(p3, p3.yzx + 33.33);
          return fract((p3.x + p3.y) * p3.z);
        }

        float seamV(float u) {
          float norm = u * 2.0 - 1.0;
          float arch = 0.004 * (1.0 - norm * norm);
          float teeth = (0.46 * sin(u * 520.0 + 0.7) + 0.58 * sin(u * 213.0 + 1.9) + 0.34 * sin(u * 367.0 + 0.4) + 0.95 * sin(u * 68.0 + 0.3)) * 0.0032;
          return 0.863 + arch + teeth;
        }

        void main() {
          vec2 uv = vUv;
          vec3 base = texture2D(art, uv).rgb;
          vec4 mp = texture2D(mat, uv);
          float foilMask = mp.r;
          float holoZone = mp.b;
          float ao = mp.a;

          // Embossed height-map normal perturbation (makes gold/silver lettering & crimp catch light!)
          vec2 texel = vec2(1.0 / 1024.0, 1.0 / 1536.0);
          float hC = mp.g;
          float hX = texture2D(mat, uv + vec2(texel.x * 1.5, 0.0)).g;
          float hY = texture2D(mat, uv + vec2(0.0, texel.y * 1.5)).g;
          vec2 embossGrad = vec2(hC - hX, hC - hY) * 1.65;

          float band = 1.0 - step(0.068, min(uv.y, 1.0 - uv.y));
          float q = abs(uv.x - 0.5) * 2.0;

          vec3 V = normalize(vP);
          vec3 n = normalize(vN) * (gl_FrontFacing ? 1.0 : -1.0);
          float crimpRipple = band * sin(uv.x * 540.0) * 0.28;
          float pouchTension = (1.0 - band) * 0.022 * cos(uv.x * 30.0 + uv.y * 5.0);
          n = normalize(n + vec3(embossGrad.x + crimpRipple + pouchTension, embossGrad.y + 0.024 * sin(uv.y * 28.0 + uv.x * 6.0), 0.0));

          vec3 R = reflect(-V, n);
          float ndotv = clamp(dot(n, V), 0.0, 1.0);
          float fresnel = pow(1.0 - ndotv, 2.8);

          // Studio lighting + broad Mylar diagonal glint band (prism-holo-pack signature!)
          vec3 L1 = normalize(vec3(-0.36 + tilt.x * 0.4, 0.78 - tilt.y * 0.3, 1.0));
          vec3 L2 = normalize(vec3(0.55, -0.25, 0.85));
          float diff = 0.70 + max(0.0, dot(n, L1)) * 0.42 + max(0.0, dot(n, L2)) * 0.14;

          // Wide diagonal Mylar specular sweep that glides with pointer tilt
          float glintCoord = uv.x * 0.94 + uv.y * 0.32 - 0.58 - tilt.x * 0.45 - 0.14 * sin(time * 0.82);
          float wideGlint = exp(-sq(glintCoord * 6.8)) * (1.0 - band * 0.55);

          float sweepCoord = R.x * 1.05 + R.y * 0.40 + 0.14 * sin(time * 0.88);
          float reflMain = exp(-sq((sweepCoord + 0.42) * 5.0))
                         + 0.46 * exp(-sq((sweepCoord - 0.30) * 8.2))
                         + 0.70 * exp(-sq((sweepCoord - 0.75) * 4.5));
          float specSharp = pow(max(0.0, dot(R, normalize(vec3(0.18, 0.48, 0.90)))), 24.0);

          vec3 col;
          if (ice < 0.5) {
            // === TWILIGHT FOREST: Satin obsidian-pine Mylar + burnished champagne-gold foil ===
            vec3 goldShadow = vec3(0.30, 0.16, 0.05);
            vec3 goldMid = vec3(0.95, 0.74, 0.34);
            vec3 goldHi = vec3(1.00, 0.93, 0.72);
            vec3 foilTint = mix(goldShadow, goldMid, clamp(0.36 + reflMain * 0.72, 0.0, 1.0));
            foilTint = mix(foilTint, goldHi, clamp(specSharp * 1.15, 0.0, 1.0));

            vec3 bodyCol = base * (diff * (0.86 + 0.14 * ao)) + vec3(0.98, 0.86, 0.64) * wideGlint * 0.14;
            vec3 foilCol = base * (0.62 + 0.34 * diff) + foilTint * (0.40 * reflMain + 0.50 * specSharp + 0.18 * fresnel + 0.22 * wideGlint);

            col = mix(bodyCol, foilCol, foilMask);

            // Subtle traveling highlight sweep across embossed gold
            float sheen = exp(-sq((uv.x + 0.28 * uv.y - mod(time * 0.27, 2.2) + 0.34) * 14.0));
            col += vec3(1.0, 0.83, 0.48) * sheen * (0.04 + 0.34 * foilMask);

            // Warm gold edge bevel + metallic crimp ridges
            col += vec3(0.98, 0.68, 0.28) * (smoothstep(0.93, 1.0, q) * 0.26 + band * foilMask * reflMain * 0.22);

            float spark = pow(hash12(floor(uv * vec2(260.0, 390.0))), 16.0);
            col += vec3(1.0, 0.92, 0.70) * spark * foilMask * (0.35 + reflMain * 0.75);
          } else {
            // === PRISM AURORA: Optical cyan-indigo-violet polarization on silver-cobalt Mylar ===
            float pAngle = uv.x * 0.78 + uv.y * 0.44 + R.x * 0.72 + R.y * 0.40 + tilt.x * 0.55 + 0.12 * sin(time * 0.92);
            float tPolar = 0.5 + 0.5 * sin(pAngle * 5.0);
            float tShift = 0.5 + 0.5 * cos(pAngle * 3.2 + 1.05);

            vec3 cCyan = vec3(0.22, 0.78, 0.98);
            vec3 cIndigo = vec3(0.50, 0.56, 0.98);
            vec3 cViolet = vec3(0.76, 0.52, 0.99);
            vec3 cIce = vec3(0.88, 0.96, 1.00);

            vec3 polarCol = mix(cCyan, cViolet, tPolar);
            polarCol = mix(polarCol, cIndigo, tShift * 0.45);
            polarCol = mix(polarCol, cIce, clamp(specSharp * 0.72 + fresnel * 0.35, 0.0, 0.78));

            float etched = 0.58 + 0.42 * sin(uv.y * 580.0 + uv.x * 240.0);
            float spark = pow(hash12(floor(uv * vec2(280.0, 420.0))), 16.0);

            vec3 bodyCol = base * (diff * (0.88 + 0.12 * ao))
                         + polarCol * (0.17 * holoZone * (0.42 + fresnel))
                         + mix(polarCol, cIce, 0.42) * wideGlint * 0.22;
            vec3 foilCol = base * (0.64 + 0.30 * diff)
                         + polarCol * (0.38 * reflMain + 0.40 * specSharp + 0.24 * fresnel + 0.28 * wideGlint) * (0.58 + 0.42 * etched);

            col = mix(bodyCol, foilCol, foilMask);

            float sheen = exp(-sq((uv.x + 0.28 * uv.y - mod(time * 0.27, 2.2) + 0.34) * 14.0));
            col += polarCol * sheen * (0.06 + 0.26 * foilMask);

            // Cool silver-white rim bevel + controlled metallic crimp
            col += mix(cCyan, cIce, 0.62) * (smoothstep(0.93, 1.0, q) * 0.28 + band * foilMask * reflMain * 0.16);
            col += cIce * spark * (0.14 * holoZone + 0.62 * foilMask) * (0.4 + reflMain * 0.6);
          }

          // === TEAR SEAM: Exposed silver-aluminum foil lip (foil-lip) + torn fibers + light spill ===
          float sY = seamV(uv.x);
          float seamDist = abs(uv.y - sY);
          float passed = smoothstep(-0.014, 0.042, rip - (dir > 0.0 ? uv.x : 1.0 - uv.x));

          if (rip > 0.005) {
            // Crisp metallic torn aluminum lip band (prism-holo-pack's signature silver foil-lip!)
            float lipNoise = hash12(vec2(floor(uv.x * 480.0), floor(uv.y * 260.0)));
            float lipMask = smoothstep(0.016, 0.002, seamDist) * passed;
            float silverBand = 0.72 + 0.28 * sin(uv.x * 42.0 + R.x * 4.0);
            vec3 aluLip = mix(vec3(0.72, 0.77, 0.85), vec3(0.98, 0.99, 1.0), silverBand) * (0.88 + 0.24 * lipNoise);
            col = mix(col, aluLip, clamp(lipMask * (0.65 + 0.35 * lipNoise), 0.0, 0.92));

            // Skin-matched interior light spilling over the torn lip
            vec3 spillCore = ice > 0.5 ? vec3(0.55, 0.92, 1.0) : vec3(1.0, 0.70, 0.24);
            vec3 spillEdge = ice > 0.5 ? vec3(0.74, 0.50, 1.0) : vec3(1.0, 0.44, 0.08);
            float spillGlow = exp(-seamDist * 40.0) * passed * clamp(heat * 0.30, 0.0, 1.05);
            col += mix(spillEdge, spillCore, exp(-seamDist * 90.0)) * spillGlow;
          }

          // === INNER ALUMINUM FOIL LINING OF CURLED TOP STRIP (foil-lining + curl-shade) ===
          if (!gl_FrontFacing && rip > 0.025 && uv.y > 0.852) {
            float aluWave = 0.5 + 0.5 * sin(uv.x * 36.0 + R.x * 3.5);
            float innerRib = 0.5 + 0.5 * sin(uv.x * 540.0) * band;
            vec3 innerAlu = mix(vec3(0.70, 0.75, 0.84), vec3(0.95, 0.97, 1.0), aluWave) * (0.78 + 0.16 * innerRib);
            // Curl-fold darkening + interior light bounce from pouch opening
            float curlShade = mix(0.62, 1.0, ndotv);
            vec3 bounceCol = ice > 0.5 ? vec3(0.38, 0.82, 1.0) : vec3(1.0, 0.66, 0.22);
            float bounce = exp(-seamDist * 16.0) * clamp(rip * 1.4, 0.0, 1.0);
            col = innerAlu * curlShade + bounceCol * bounce * 0.58;
          }

          // Smooth filmic highlight rolloff (zero clipping, preserves metallic nuance)
          float luma = dot(col, vec3(0.2126, 0.7152, 0.0722));
          float rolloff = ice > 0.5 ? 0.36 : 0.24;
          col = col / (1.0 + max(0.0, luma - 0.80) * rolloff);

          gl_FragColor = vec4(col, vanish);
          #include <colorspace_fragment>
        }
      `,
    });
  }

  /**
   * Volumetric interior light-cavity mesh tucked inside the lower pouch mouth.
   */
  function createInnerCavity() {
    const geo = new T.PlaneGeometry(pw * 0.92, 62, 48, 4);
    const mat = new T.ShaderMaterial({
      uniforms: {
        ice: { value: ice ? 1 : 0 },
        rip: { value: 0 },
        dir: { value: 1 },
        vanish: { value: 1 },
        time: { value: 0 },
      },
      transparent: true,
      depthWrite: false,
      blending: T.AdditiveBlending,
      side: T.DoubleSide,
      vertexShader: `
        varying vec2 vUv;
        void main() {
          vUv = uv;
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }
      `,
      fragmentShader: `
        uniform float ice, rip, dir, vanish, time;
        varying vec2 vUv;
        void main() {
          float u = dir > 0.0 ? vUv.x : 1.0 - vUv.x;
          float openMask = smoothstep(-0.02, 0.055, rip - u);
          float sideFade = smoothstep(0.0, 0.10, vUv.x) * smoothstep(1.0, 0.90, vUv.x);
          float vCore = exp(-pow((vUv.y - 0.52) * 3.0, 2.0));
          float shimmer = 0.88 + 0.12 * sin(vUv.x * 26.0 - time * 5.0);
          vec3 innerCol = ice > 0.5
            ? mix(vec3(0.48, 0.42, 0.98), vec3(0.58, 0.95, 1.0), vCore)
            : mix(vec3(0.98, 0.50, 0.12), vec3(1.0, 0.92, 0.66), vCore);
          float alpha = openMask * sideFade * vCore * shimmer * clamp(rip * 1.9, 0.0, 1.0) * vanish * 0.96;
          gl_FragColor = vec4(innerCol * (1.12 + 0.32 * vCore), alpha);
        }
      `,
    });
    const mesh = new T.Mesh(geo, mat);
    mesh.position.set(0, ph * 0.363 - 5, 0);
    mesh.frustumCulled = false;
    return mesh;
  }

  /**
   * 3D Mylar booster pouch mesh with:
   * - 28-tooth crisp sawtooth top/bottom edges
   * - Laser V-shaped easy-tear notches on left & right at v ≈ 0.863
   * - Pinched waist transition from flat heat-sealed crimp to puffed pillow body
   * - Solid stitched side walls & deep thermal-pressed crimp ribs
   */
  function pouchPart(top, material) {
    const nx = 140; // 28 sawtooth teeth = 5 segments per tooth
    const ny = top ? 18 : 60;
    const row = nx + 1;
    const g = new T.BufferGeometry();
    const arr = [];
    const uv = [];
    const idx = [];
    const basis = [];

    for (let face = 0; face < 2; face++) {
      for (let j = 0; j <= ny; j++) {
        for (let i = 0; i <= nx; i++) {
          const u = i / nx;
          const v = top ? mix(seam(u), 1, j / ny) : mix(0, seam(u), j / ny);
          const d = min(v, 1 - v);
          const e = min(u, 1 - u);
          const s = face ? -1 : 1;

          // Pinched pillow-to-crimp waist + laser V-shaped easy-tear notches at v ≈ 0.863
          const bodyPinch = 1 - 0.022 * S(d, 0.06, 0.11);
          const vNotch = exp(-(((v - 0.863) / 0.011) ** 2)) * (e < 0.04 ? 1 - e / 0.04 : 0);
          const xBase = (u - 0.5) * pw * bodyPinch;
          const x = xBase - Math.sign(xBase || 1) * vNotch * 7.5;

          // Crisp triangular 28-tooth sawtooth along outer top/bottom edges
          let tooth = 0;
          if (j === (top ? ny : 0)) {
            const tri = 1 - abs(((u * 28) % 1) * 2 - 1);
            tooth = (top ? 1 : -1) * tri * 3.6;
          }
          const y = (v - 0.5) * ph + tooth;

          const pillow = S(d, 0.064, 0.215);
          const seal = 1 - S(d, 0.054, 0.072);
          const sideFlange = 1 - S(e, 0.014, 0.042);

          // Domed booster pillow volume + thick stepped crimp ribs
          let z = pow(max(0.001, sin(pi * u)), 0.44) * (0.66 * pow(sin(pi * v), 0.48) + 0.34) * 34 * pillow;
          const crimpRib = 2.6 + 1.15 * cos(u * 280);
          z += 0.9 + seal * crimpRib + sideFlange * (1 - seal) * 0.9;
          // Subtle Mylar foil tension creases near crimp shoulders
          z +=
            (1 - seal) *
            (0.30 * sin(u * 33 + v * 9) + 0.30 * cos(u * 23 - v * 16));
          z +=
            pow(sin(pi * u), 0.25) *
            (1 - seal) *
            (1.60 * exp(-d * 8.4) * sin(80 * u + 10 * v) +
              1.75 * exp(-e * 8.4) * cos(88 * v + u * 12) +
              1.30 * exp(-abs(0.072 - d) * 10.5) * sin(156 * u + sin(22 * v)));
          z += 0.65 * sin(6 * u + v * 8) + 1.05 * cos(v * 2 + u * 5);

          const aIdx = arr.length / 3;
          arr.push(x, y, s * z);
          basis.push(x, y, s * z);
          uv.push(u, v);

          if (i < nx && j < ny) {
            const bIdx = aIdx + 1;
            const cIdx = aIdx + row;
            const dIdx = cIdx + 1;
            if (face) idx.push(aIdx, cIdx, bIdx, bIdx, cIdx, dIdx);
            else idx.push(aIdx, bIdx, cIdx, bIdx, dIdx, cIdx);
          }
        }
      }
    }

    // Stitch left, right, and outer top/bottom side walls for real physical foil thickness
    const side = row * (ny + 1);
    for (let j = 0; j < ny; j++) {
      for (const i of [0, nx]) {
        const aIdx = j * row + i;
        const bIdx = aIdx + row;
        idx.push(aIdx, bIdx, aIdx + side, bIdx, bIdx + side, aIdx + side);
      }
    }
    for (let i = 0; i < nx; i++) {
      const aIdx = (top ? ny : 0) * row + i;
      idx.push(aIdx, aIdx + 1, aIdx + side, aIdx + 1, aIdx + side + 1, aIdx + side);
    }

    g.setAttribute('position', new T.Float32BufferAttribute(arr, 3));
    g.setAttribute('uv', new T.Float32BufferAttribute(uv, 2));
    g.setIndex(idx);
    g.computeVertexNormals();

    const ob = new T.Mesh(g, material);
    bag.add(ob);
    ob.frustumCulled = false;

    if (top) {
      ob.bend = (progress, dDir, fly) => {
        const pos = g.attributes.position;
        for (let i = 0; i < pos.count; i++) {
          const u = dDir > 0 ? uv[i * 2] : 1 - uv[i * 2];
          const f = max(0, progress - u);
          const bend = S(f, 0, 0.36);
          const x = basis[i * 3];
          const y = basis[i * 3 + 1];
          const z = basis[i * 3 + 2];
          const dy = y - ph * 0.363;
          // Progressive spiral peel curl inspired by prism-holo-pack's 12-segment rolling strip
          const rot = bend * (1.28 + 1.56 * sin(f * 4.2)) + fly * 2.4;
          pos.setXYZ(
            i,
            x + dDir * max(0, f - 0.03) ** 1.45 * 24,
            ph * 0.363 + dy * cos(rot) - z * sin(rot) + bend * 40 + f * 56,
            z * cos(rot) + dy * sin(rot) + bend * 14 + 20 * f * f,
          );
        }
        pos.needsUpdate = true;
        g.computeVertexNormals();
      };
    }

    return ob;
  }

  function initPacket() {
    bag = new T.Group();
    scene.add(bag);
    const { albedo, mat } = buildTextures();
    foil = foilMaterial(albedo, mat);
    sleeve = pouchPart(false, foil);
    lid = pouchPart(true, foil);
    cavity = createInnerCavity();
    sleeve.add(cavity);
  }

  function proj(ob, x, y, z = 0) {
    ob.updateWorldMatrix(true, false);
    const pos = new T.Vector3(x, y, z).applyMatrix4(ob.matrixWorld).project(cam);
    return [pos.x * W * 0.5, -pos.y * 450];
  }

  function packet(t, time, f) {
    let a = tear;
    if (t < 0) {
      const target = drag ? drag.progress : 0;
      for (let z = 0; z < 8; z++) {
        speed += (((target - tear) * 1230 - speed * 49) * dt) / 8;
        tear = clamp(tear + (speed * dt) / 8);
      }
      a = tear;
    }
    if (t >= 0) a = mix(startAt, 1, out(clamp(t / 0.42)));

    const fly = t > 0 ? ramp(t, 0.335, 0.93) : 0;
    const down = t >= 0 ? S(t, 0.44, 1.06) : 0;
    const pose = 1 - S(a, 0, 0.9);
    const k = min(1, W / 555);

    // Smooth damped tilt tracking (crosspet & prism-holo-pack spring feel)
    smoothPtr.x += (ptr.x - smoothPtr.x) * 0.14;
    smoothPtr.y += (ptr.y - smoothPtr.y) * 0.14;

    bag.visible = t < 1.06;
    bag.position.set(2.5 * sin(time * 0.78), 22 + sin(time * 1.28) * 4.5 - 4 * a, 0);
    bag.rotation.set(
      -0.032 + 0.28 * smoothPtr.y * pose,
      (sin(time * 0.88) * 0.15 + smoothPtr.x * 0.52 - 0.06) * pose - 0.045,
      -0.042 + 0.036 * sin(0.72 * time) - dir * 0.075 * a,
    );
    bag.scale.setScalar(k);

    const vanishVal = 1 - S(t, 0.55, 0.89);
    const uniforms = foil.uniforms;
    uniforms.ice.value = ice ? 1 : 0;
    uniforms.vanish.value = vanishVal;
    uniforms.time.value = time;
    uniforms.rip.value = a;
    uniforms.dir.value = dir;
    uniforms.heat.value = a * 3.8;
    uniforms.tilt.value.set(smoothPtr.x, smoothPtr.y);

    const cUni = cavity.material.uniforms;
    cUni.ice.value = ice ? 1 : 0;
    cUni.rip.value = a;
    cUni.dir.value = dir;
    cUni.vanish.value = vanishVal;
    cUni.time.value = time;
    cavity.visible = a > 0.015 && vanishVal > 0.01;

    if (lid.last !== a + fly) {
      lid.bend(a, dir, fly);
      lid.last = a + fly;
    }
    lid.position.set(dir * fly * 660, fly * (320 - fly * 124), fly * 75);
    lid.rotation.set(0, fly * 0.76, dir * fly * 1.28);
    lid.visible = fly < 0.96;
    lid.scale.setScalar(1 - S(fly, 0.43, 0.97));

    sleeve.position.set(0, -down * 224, 0);
    sleeve.rotation.z = -down * 0.16 * dir;
    sleeve.scale.setScalar(1 - down * 0.52);

    if (t > 1.06) return;

    const pal = ice
      ? {
          ambient: '#52b0ff',
          seamOuter: '#38bdf8',
          seamMid: '#a855f7',
          seamCore: '#f0f9ff',
          jetTop: '#818cf800',
          jetMid: '#38bdf84a',
          jetBase: '#e0f2fea8',
          spark: '#e0f2fe',
          glint: '#7dd3fc',
          star: '#f0f9ff',
        }
      : {
          ambient: '#eb8820',
          seamOuter: '#ff9c24',
          seamMid: '#ff6d12',
          seamCore: '#fff6cc',
          jetTop: '#ff7a1400',
          jetMid: '#ffa22e4e',
          jetBase: '#fff2bca4',
          spark: '#fff1c4',
          glint: '#ffae3c',
          star: '#fff8da',
        };

    // Subtle ground contact shadow + breathing back aura (prism-holo-pack staging!)
    glow(under, 0, -24, 430 * k, pal.ambient, (0.22 + clamp(a * 1.8) * 0.40) * vanishVal, 1.05);

    // Reveal light rays (clean & restrained, zero strobe)
    if (t >= 0.22 && t < 1.22) {
      const r = ramp(t, 0.22, 1.22);
      f.save();
      f.translate(0, -148);
      for (let n = 0; n < 26; n++) {
        const phase = (r + 0.001) ** 0.76;
        const len = (230 + 320 * random[n]) * phase;
        const angle = (n * tau) / 26 + sin(n) * 0.1;
        const rayCol = ice
          ? `hsl(${192 + (n % 9) * 10}, 92%, 72%)`
          : `hsl(${28 + random[n] * 26}, 95%, 68%)`;
        f.save();
        f.rotate(angle);
        f.globalAlpha = 0.44 * (1 - r) ** 2;
        f.fillStyle = grad(f, 0, 0, len, 0, '#ffffff88', rayCol, '#ffffff00');
        f.beginPath();
        f.moveTo(0, 0);
        f.lineTo(len, -5 - 9 * random[n]);
        f.lineTo(len, 5 + 9 * random[n]);
        f.fill();
        f.restore();
      }
      f.restore();
    }

    const L = proj(bag, -pw / 2, ph * 0.363);
    const R = proj(bag, pw / 2, ph * 0.363);
    const d = dir === 1 ? a : 1 - a;
    const u = dir === 1 ? L : R;
    const hit = proj(bag, (d - 0.5) * pw, ph * 0.363, 19 * sin(pi * d));

    const x = hit[0];
    const y = hit[1];
    const power = clamp(a * 2.0) * (1 - S(t, 0.42, 0.92));

    if (a < 0.006) {
      // Gentle traveling notch glint hinting the rightward pre-tear gesture
      const mPhase = (time * 0.46) % 1;
      const sPt = proj(bag, (mPhase - 0.5) * pw, ph * 0.363, 18 * sin(pi * mPhase));
      glow(f, ...sPt, 26, pal.glint, 0.62);
      star4(f, ...sPt, 8, pal.star, 0.85);
    } else if (power > 0) {
      // 1. Volumetric upward light jet (soft feathered rays + organic envelope, zero flat cutoff)
      if (t < 0.46) {
        const x0 = dir > 0 ? -1 : 1;
        const steps = 40;
        f.save();
        // Soft continuous upward volumetric bloom behind individual rays (unclipped radial fade)
        const midX = (x + u[0]) * 0.5;
        const midY = (y + u[1]) * 0.5;
        const spanW = abs(x - u[0]) * 0.58 + 26;
        const coneH = a * 96 * k + 26;
        const bloomR = Math.max(spanW, coneH) * 1.15;
        const coneGrad = f.createRadialGradient(midX, midY, 2, midX, midY - coneH * 0.18, bloomR);
        coneGrad.addColorStop(0, pal.jetBase);
        coneGrad.addColorStop(0.32, pal.jetMid);
        coneGrad.addColorStop(0.72, pal.jetTop);
        coneGrad.addColorStop(1, pal.jetTop);
        f.globalAlpha = power * 0.48;
        f.fillStyle = coneGrad;
        f.beginPath();
        f.arc(midX, midY - coneH * 0.18, bloomR, 0, Math.PI * 2);
        f.fill();

        // Organic tapered volumetric light shafts with varying heights
        f.globalAlpha = power * 0.52;
        for (let j = 0; j < steps; j++) {
          const qStep = (j + 0.5) / steps;
          const wPos = x0 * 0.5 + dir * a * qStep;
          const [gx, gy] = proj(bag, pw * wPos, ph * 0.363, 19 * cos(wPos * pi));
          const bell = sin(pi * clamp(qStep * 0.92 + 0.04));
          const wave = 0.68 + 0.32 * sin(j * 1.9 + time * 4.2) * cos(j * 0.73);
          const hRay = (0.28 + 0.72 * bell) * wave * a * 108 * k;
          const drift = (qStep - 0.5) * 18 * a;
          const stripe = f.createLinearGradient(gx, gy + 2, gx + drift, gy - hRay - 10);
          stripe.addColorStop(0, pal.jetBase);
          stripe.addColorStop(0.38, pal.jetMid);
          stripe.addColorStop(1, pal.jetTop);
          const sw = (abs(x - u[0]) / steps) * 1.15 + 1.2;
          f.strokeStyle = stripe;
          f.lineWidth = sw;
          f.lineCap = 'round';
          f.beginPath();
          f.moveTo(gx, gy + 2);
          f.lineTo(gx + drift, gy - hRay - 10);
          f.stroke();
        }
        f.restore();
      }

      // 2. Luminous tear lip + crisp moving tear spark
      f.save();
      f.globalAlpha = power * 0.90;
      f.shadowColor = pal.seamOuter;
      f.shadowBlur = 16;
      line(f, ...u, x, y, pal.seamOuter, 6);
      line(f, ...u, x, y, pal.seamCore, 2.2);
      f.restore();

      glow(f, x, y, 74, pal.seamOuter, power * 0.85);
      star8(f, x, y, 16, pal.star, power * 0.92);
      glow(f, (x + u[0]) / 2, (y + u[1]) / 2, abs(x - u[0]) * 0.86 + 14, pal.glint, power * 0.72, 0.16);

      // 3. Torn metallic foil slivers & rising energy sparks
      for (let j = 0; j < 44; j++) {
        const v = (time * 1.85 + random[j]) % 1;
        const px = x + sin(j * 4.1) * v * 78 - dir * v * 22;
        const py = y - (46 + 58 * random[j]) * v + 34 * v * v;
        if (j % 3 === 0) {
          f.save();
          f.globalAlpha = (1 - v) * power * 0.88;
          f.translate(px, py);
          f.rotate(v * 6.5 + j);
          rect(f, -2.8, -1.0, 5.6, 2.0, pal.spark);
          f.restore();
        } else {
          circle(f, px, py, (1 - v) * power * 2.1, pal.spark);
        }
      }
    }
  }

  // CrossPet-inspired clean expanding shockwave ring + 8-point starlight burst on reveal
  function burst(x, y, t, c, r) {
    if (t < 0 || t >= 1) return;
    const p = fx;
    const e = out(t);
    p.save();
    p.translate(x, y);
    glow(p, 0, 0, r * 1.22, c, (1 - t) ** 3 * 0.82);
    glow(p, 0, 0, r * 1.85, ice ? '#e0f2fe' : '#fff6d0', 0.72 * (1 - t) ** 4, 0.072);
    p.scale(1, 0.86);
    // Double concentric shockwave ring (crosspet cards-fx.js feel)
    circle(p, 0, 0, r * e * 0.76, c + '66', (1 - t) ** 2 * 4.0);
    if (t > 0.08) {
      const t2 = ramp(t, 0.08, 1);
      circle(p, 0, 0, r * out(t2) * 0.56, (ice ? '#c084fc' : '#ffe39a') + '48', (1 - t2) ** 2 * 2.6);
    }
    for (let j = 0; j < 104; j++) {
      const ang = j * 2.399;
      const d = random[j];
      const l = (0.3 + 0.86 * d) * r * e;
      const sz = (1 - t) * (1 + 2.5 * d);
      p.globalAlpha = (1 - t) * 0.9;
      if (j % 3 === 0) {
        star8(p, l * cos(ang), l * sin(ang) + 54 * t * t, sz * 1.35, ice ? '#e0f2fe' : '#fff4cc');
      } else {
        line(
          p,
          cos(ang) * l,
          sin(ang) * l + 54 * t * t,
          cos(ang) * (l - sz * 7.5),
          sin(ang) * (l - sz * 7.5) + 54 * t * t,
          c,
          sz * 0.6,
        );
      }
    }
    p.restore();
  }

  const ice = skin === 'prism';
  const scene = new T.Scene();
  const cam = new T.PerspectiveCamera((2 * Math.atan(450 / 1360) * 180) / pi, 1, 1, 4000);
  const tex = [];
  const random = Array.from({ length: 220 }, rand);
  const ptr = { x: 0, y: 0 };
  const smoothPtr = { x: 0, y: 0 };
  const fx = overlay.getContext('2d');
  const under = fx;

  let bag;
  let foil;
  let sleeve;
  let lid;
  let cavity;
  let W = 1280;
  let lastW = 0;
  let lastH = 0;
  let speed = 0;
  let tear = 0;
  let startAt = 0;
  let dir = 1;
  let drag = null;
  let dt = 0.016;

  cam.position.z = 1360;
  cam.updateMatrixWorld();

  const renderer = new T.WebGLRenderer({
    canvas,
    alpha: true,
    antialias: true,
    powerPreference: 'low-power',
  });

  function syncSize() {
    const w = max(1, canvas.clientWidth || window.innerWidth);
    const h = max(1, canvas.clientHeight || window.innerHeight);
    if (w === lastW && h === lastH) return;
    lastW = w;
    lastH = h;
    const d = min(window.devicePixelRatio || 1, 1.5);
    W = (w * 900) / h;
    cam.aspect = w / h;
    cam.updateProjectionMatrix();
    renderer.setPixelRatio(d);
    renderer.setSize(w, h, false);
    overlay.width = Math.round(w * d);
    overlay.height = Math.round(h * d);
    fx.setTransform((h * d) / 900, 0, 0, (h * d) / 900, (w * d) / 2, (h * d) / 2);
    fx.globalCompositeOperation = 'lighter';
  }

  function dispose() {
    scene.traverse((o) => {
      o.geometry?.dispose();
      if (o.material && o.material !== foil) o.material.dispose?.();
    });
    tex.forEach((t) => t.dispose());
    foil?.dispose();
    renderer.dispose();
    renderer.forceContextLoss();
  }

  try {
    initPacket();
    syncSize();
    let opened = false;
    // Ceremonial slow-pace factor (0.62x post-delay speed so tear, foil curl & starburst breathe)
    const PACE = 0.62;
    return {
      dispose,
      ptr,
      emergeAt: 0.62,
      durationAfterDelay: 1.08 / PACE,
      frame(time, delay) {
        syncSize();
        const rawT = time - delay;
        const t = rawT < 0 ? rawT : rawT * PACE;
        if (rawT >= 0 && !opened) {
          opened = true;
          startAt = tear;
        }
        fx.clearRect(-W / 2, -450, W, 900);
        packet(t, time, fx);
        burst(0, -108, (t - 0.36) / 0.72, ice ? '#67d8ff' : '#ffbd56', 395);
        renderer.render(scene, cam);
      },
      pull(progress) {
        if (!opened) drag = { progress: clamp(progress) };
      },
    };
  } catch (e) {
    dispose();
    throw e;
  }
}
