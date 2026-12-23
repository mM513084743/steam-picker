import * as T from 'three';

/**
 * Rhine Lab Optical Archive Array Lift & Pixel-Aligned Card Docking Reveal
 * Strictly adheres to Rhine Lab aesthetic:
 * - Warm alabaster studio #EAE5E1, matte black typography, warm apricot-amber #E08A3C
 * - Lifts the drawn optical glass slabs from the 5x6 archive array, sweeps the camera
 *   into dead-on orthographic-like alignment, and docks EVERY lifted slab pixel-for-pixel
 *   onto the live `.pk-cards article` DOM slots before cleanly crossfading out.
 * - Zero lingering overlay after the real cards emerge!
 */

const clamp = (v, lo = 0, hi = 1) => (v < lo ? lo : v > hi ? hi : v);
const ramp = (x, a, b) => clamp((x - a) / (b - a));
const smooth = (t) => t * t * (3 - 2 * t);
const outCubic = (t) => 1 - Math.pow(1 - clamp(t), 3);

function selectColumnIndices(count) {
  if (count <= 1) return [2];
  if (count === 2) return [1, 3];
  if (count === 3) return [1, 2, 3];
  if (count === 4) return [0, 1, 2, 3];
  return [0, 1, 2, 3, 4];
}

export function createRhineReveal(canvas, overlay) {
  const scene = new T.Scene();
  scene.fog = new T.Fog(0xeae5e1, 16, 38);

  const cam = new T.PerspectiveCamera(28, 1, 0.5, 100);
  cam.position.set(11.2, 6.2, 14.2);
  cam.lookAt(0, 0.4, 0);

  const renderer = new T.WebGLRenderer({
    canvas,
    alpha: true,
    antialias: true,
    powerPreference: 'low-power',
  });

  scene.add(new T.HemisphereLight(0xfaf6f2, 0xd8cfc7, 0.98));
  const key = new T.DirectionalLight(0xfff9f0, 1.6);
  key.position.set(-8, 14, 6);
  scene.add(key);
  const fill = new T.DirectionalLight(0xffffff, 0.48);
  fill.position.set(10, 6, 8);
  scene.add(fill);

  // Measure live target DOM slots so 3D slabs dock 1:1 onto the actual cards
  const readCardRects = () => {
    const els = Array.from(document.querySelectorAll('.pk-cards article'));
    return els
      .map((el) => el.getBoundingClientRect())
      .filter((r) => r.width > 24 && r.height > 24)
      .slice(0, 5);
  };

  let targetRects = readCardRects();
  const selCols = selectColumnIndices(targetRects.length || 3);
  const selectedSlotByKey = new Map(selCols.map((c, idx) => [`${c},2`, idx]));

  const COLS = 5;
  const ROWS = 6;
  const arrayGroup = new T.Group();
  scene.add(arrayGroup);

  const SLAB_W = 1.72;
  const SLAB_H = 2.38;
  const slabGeo = new T.BoxGeometry(SLAB_W, SLAB_H, 0.14);
  const edgeGeo = new T.EdgesGeometry(slabGeo);
  const outerRingGeo = new T.RingGeometry(0.42, 0.49, 36);
  const midRingGeo = new T.RingGeometry(0.24, 0.29, 32);
  const dotGeo = new T.CircleGeometry(0.055, 16);
  const guideGeo = new T.BoxGeometry(0.04, 1.98, 0.155);
  const screwGeo = new T.CircleGeometry(0.032, 12);

  // Separate materials for background array vs lifted target slabs so background dissolves cleanly before dock
  const bgSlabMat = new T.MeshPhysicalMaterial({
    color: 0xfffdfa,
    roughness: 0.4,
    metalness: 0.015,
    transparent: true,
    opacity: 0.28,
    clearcoat: 0.42,
    clearcoatRoughness: 0.24,
  });
  const bgEdgeMat = new T.LineBasicMaterial({ color: 0x3b3835, transparent: true, opacity: 0.22 });
  const bgRingMat = new T.MeshBasicMaterial({ color: 0x3b3835, transparent: true, opacity: 0.28, side: T.DoubleSide });
  const bgGuideMat = new T.MeshBasicMaterial({ color: 0xb9afa6, transparent: true, opacity: 0.45 });

  const selSlabMat = new T.MeshPhysicalMaterial({
    color: 0xf7f3ee,
    roughness: 0.3,
    metalness: 0.02,
    transparent: true,
    opacity: 0.92,
    clearcoat: 0.65,
    clearcoatRoughness: 0.16,
  });
  const selEdgeMat = new T.LineBasicMaterial({ color: 0x1f1d1b, transparent: true, opacity: 0.42 });
  const selRingMat = new T.MeshBasicMaterial({ color: 0x1f1d1b, transparent: true, opacity: 0.28, side: T.DoubleSide });
  const selAmberMat = new T.MeshBasicMaterial({ color: 0xe08a3c, transparent: true, opacity: 0.94, side: T.DoubleSide });

  const slabs = [];

  for (let c = 0; c < COLS; c++) {
    for (let r = 0; r < ROWS; r++) {
      const slotIdx = selectedSlotByKey.get(`${c},${r}`);
      const isSelected = slotIdx !== undefined;
      const holder = new T.Group();
      const baseX = (c - (COLS - 1) / 2) * 2.18;
      const baseZ = (r - 2) * 0.76;
      holder.position.set(baseX, 0, baseZ);

      holder.add(new T.Mesh(slabGeo, isSelected ? selSlabMat : bgSlabMat));
      holder.add(new T.LineSegments(edgeGeo, isSelected ? selEdgeMat : bgEdgeMat));

      const outerR = new T.Mesh(outerRingGeo, isSelected ? selRingMat : bgRingMat);
      outerR.position.set(0, 0.12, 0.074);
      holder.add(outerR);

      const midR = new T.Mesh(midRingGeo, isSelected ? selAmberMat : bgRingMat);
      midR.position.set(0, 0.12, 0.076);
      holder.add(midR);

      const centerDot = new T.Mesh(dotGeo, isSelected ? selAmberMat : bgRingMat);
      centerDot.position.set(0, 0.12, 0.078);
      holder.add(centerDot);

      if (isSelected) {
        [
          [-0.72, 1.04],
          [0.72, 1.04],
          [-0.72, -1.04],
          [0.72, -1.04],
        ].forEach(([sx, sy]) => {
          const sc = new T.Mesh(screwGeo, selRingMat);
          sc.position.set(sx, sy, 0.076);
          holder.add(sc);
        });
      }

      const guide = new T.Mesh(guideGeo, isSelected ? selAmberMat : bgGuideMat);
      guide.position.set(0.84, 0, 0);
      holder.add(guide);

      arrayGroup.add(holder);
      slabs.push({ holder, c, r, isSelected, slotIdx: slotIdx ?? -1, baseX, baseZ });
    }
  }

  const fx = overlay.getContext('2d');
  const ptr = { x: 0, y: 0 };
  const smoothPtr = { x: 0, y: 0 };
  let lastW = 0;
  let lastH = 0;
  let W = 1280;
  let H = 800;
  let pullProgress = 0;

  const CAM_END_Z = 12.0;

  function syncSize() {
    const w = Math.max(1, canvas.clientWidth || window.innerWidth);
    const h = Math.max(1, canvas.clientHeight || window.innerHeight);
    if (w === lastW && h === lastH) return;
    lastW = w;
    lastH = h;
    W = w;
    H = h;
    const d = Math.min(window.devicePixelRatio || 1, 1.5);
    cam.aspect = w / h;
    cam.updateProjectionMatrix();
    renderer.setPixelRatio(d);
    renderer.setSize(w, h, false);
    overlay.width = Math.round(w * d);
    overlay.height = Math.round(h * d);
    fx.setTransform(d, 0, 0, d, 0, 0);
    const fresh = readCardRects();
    if (fresh.length) targetRects = fresh;
  }

  function rectToWorld(rect) {
    const visH = 2 * CAM_END_Z * Math.tan((cam.fov * Math.PI) / 360);
    const visW = visH * (W / Math.max(1, H));
    const sx = rect.left + rect.width * 0.5;
    const sy = rect.top + rect.height * 0.5;
    const nx = sx / Math.max(1, W) - 0.5;
    const ny = 0.5 - sy / Math.max(1, H);
    const worldW = (rect.width / Math.max(1, W)) * visW;
    const worldH = (rect.height / Math.max(1, H)) * visH;
    return {
      x: nx * visW,
      y: ny * visH,
      sx: worldW / SLAB_W,
      sy: worldH / SLAB_H,
    };
  }

  let rectsLocked = false;
  function frame(time, delay) {
    syncSize();
    if (!rectsLocked) {
      const fresh = readCardRects();
      if (fresh.length) {
        targetRects = fresh;
        rectsLocked = true;
      }
    }
    smoothPtr.x += (ptr.x - smoothPtr.x) * 0.1;
    smoothPtr.y += (ptr.y - smoothPtr.y) * 0.1;

    const t = time - delay;
    const enter = outCubic(ramp(time, 0, Math.max(0.45, delay * 0.85)));
    const waveT = ramp(time, 0.1, delay + 0.4);
    const liftT = smooth(ramp(t, 0.0, 0.48));
    // Smoothly dock the 3D slabs directly onto the live DOM card coordinates between t = 0.22..0.84
    const dockT = smooth(ramp(t, 0.22, 0.84));
    // Dissolve background array BEFORE cards emerge so nothing lingers behind/over real cards
    const bgFade = smooth(ramp(t, 0.28, 0.72));
    // Crossfade the docked 3D slabs cleanly into the real DOM cards right at emergeAt (0.86..1.04)
    const handoffFade = smooth(ramp(t, 0.86, 1.04));

    const decryptIn = smooth(ramp(t, 0.24, 0.54));
    const decryptOut = smooth(ramp(t, 0.64, 0.86));
    const hudFade = smooth(ramp(t, 0.68, 0.88));

    // Decay pointer parallax to 0 as dockT -> 1 for 100% pixel-exact alignment
    const ptrWeight = 1 - dockT;
    const cx = 11.2 * (1 - dockT) + smoothPtr.x * 1.8 * ptrWeight;
    const cy = 6.2 * (1 - dockT) - smoothPtr.y * 0.9 * ptrWeight;
    const cz = 14.2 * (1 - dockT) + CAM_END_Z * dockT;
    cam.position.set(cx, cy, cz);
    cam.lookAt(0, 0.45 * (1 - dockT), 0);

    const dragLift = pullProgress * 0.75 * (1 - dockT);
    const slideIn = outCubic(ramp(time, 0, 0.5));
    arrayGroup.position.x = (1 - slideIn) * 9.5 * (1 - dockT);
    arrayGroup.rotation.y = -(1 - slideIn) * 0.28 * (1 - dockT);

    // Fade non-selected background slabs cleanly out before docking finishes
    const bgAlpha = 1 - bgFade;
    bgSlabMat.opacity = 0.28 * bgAlpha;
    bgEdgeMat.opacity = 0.22 * bgAlpha;
    bgRingMat.opacity = 0.28 * bgAlpha;
    bgGuideMat.opacity = 0.45 * bgAlpha;

    // Crossfade selected slabs smoothly into real DOM card backs right after emergeAt
    const selAlpha = 1 - handoffFade;
    selSlabMat.opacity = 0.92 * selAlpha;
    selEdgeMat.opacity = 0.42 * selAlpha;
    selRingMat.opacity = 0.28 * selAlpha;
    selAmberMat.opacity = 0.94 * selAlpha;

    for (const s of slabs) {
      const dist = Math.hypot(s.c - 2, (s.r - 2) * 0.8);
      const wavePhase = waveT * 4.2 - dist * 0.65;
      const waveY =
        wavePhase > 0 && wavePhase < Math.PI
          ? Math.sin(wavePhase) * 0.55 * Math.exp(-dist * 0.28)
          : 0;
      const breathe = Math.sin(time * 0.8 + s.c * 0.6 + s.r * 0.4) * 0.05;

      if (s.isSelected) {
        s.holder.visible = selAlpha > 0.01;
        const staggerLift = smooth(ramp(t - s.slotIdx * 0.05, 0, 0.44));
        const liftY = (enter - 1) * 1.1 + waveY * (1 - dockT) + staggerLift * 1.75 + dragLift;
        const rect = targetRects[s.slotIdx];
        if (rect) {
          const target = rectToWorld(rect);
          s.holder.position.x = s.baseX + (target.x - s.baseX) * dockT;
          s.holder.position.y = liftY + (target.y - liftY) * dockT;
          s.holder.position.z = s.baseZ * (1 - dockT);
          s.holder.scale.set(
            1 + (target.sx - 1) * dockT,
            1 + (target.sy - 1) * dockT,
            1 - 0.65 * dockT,
          );
        } else {
          s.holder.position.set(s.baseX, liftY, s.baseZ * (1 - dockT));
        }
      } else {
        s.holder.visible = bgAlpha > 0.01;
        s.holder.position.set(
          s.baseX,
          (enter - 1) * 1.1 + waveY + breathe - bgFade * 1.6,
          s.baseZ - bgFade * 2.8,
        );
      }
    }

    renderer.render(scene, cam);

    // 2D Clinical Optics & Decryption HUD (clears completely by t = 0.88!)
    fx.clearRect(0, 0, W, H);
    const alpha = 1 - hudFade;
    if (alpha <= 0.01) return;

    fx.save();
    fx.globalAlpha = alpha;

    const pad = Math.min(54, W * 0.045);

    // Center focus around actual card cluster if known
    let focusX = W * 0.5;
    let focusY = H * 0.5;
    if (targetRects.length) {
      const first = targetRects[0];
      const last = targetRects[targetRects.length - 1];
      focusX = (first.left + last.right) * 0.5;
      focusY = (first.top + first.bottom) * 0.5;
    }

    if (liftT > 0.05) {
      const halo = fx.createRadialGradient(focusX, focusY, 20, focusX, focusY, W * 0.34);
      halo.addColorStop(0, `rgba(224, 138, 60, ${0.16 * liftT})`);
      halo.addColorStop(1, 'rgba(224, 138, 60, 0)');
      fx.fillStyle = halo;
      fx.fillRect(0, 0, W, H);
    }

    fx.fillStyle = '#1f1d1b';
    fx.font = '600 12px "Segoe UI", system-ui, sans-serif';
    fx.fillText('RHINE LAB · ARCHIVE ACCESS', pad, pad + 6);
    fx.fillStyle = '#E08A3C';
    fx.beginPath();
    fx.arc(pad + 188, pad + 2, 3.5, 0, Math.PI * 2);
    fx.fill();

    fx.fillStyle = '#1f1d1b';
    fx.font = '700 28px "Microsoft YaHei UI", sans-serif';
    fx.fillText('光学档案检索', pad, pad + 42);

    fx.strokeStyle = 'rgba(31, 29, 27, 0.18)';
    fx.lineWidth = 1;
    fx.beginPath();
    fx.moveTo(pad, pad + 56);
    fx.lineTo(pad + 260 * enter, pad + 56);
    fx.stroke();

    fx.fillStyle = 'rgba(31, 29, 27, 0.58)';
    fx.font = '600 11px "Consolas", monospace';
    fx.textAlign = 'right';
    fx.fillText(
      liftT > 0.35 ? `AUTH : CONFIRMED · ${targetRects.length || 3} FILES` : 'AUTH : SCANNING ARRAY...',
      W - pad,
      pad + 8,
    );
    fx.fillText('OPTICAL DEPTH · 72.0 MM', W - pad, pad + 24);
    fx.textAlign = 'left';

    for (let i = 0; i < 8; i++) {
      const tx = pad + i * 22;
      const isLit = i <= Math.floor(clamp(time * 3.0, 0, 7));
      fx.fillStyle = isLit ? '#E08A3C' : 'rgba(31, 29, 27, 0.22)';
      fx.fillRect(tx, H - pad - 10, isLit ? 12 : 6, 3);
    }

    const codeNum = String(1 + Math.floor(clamp(time * 2.5, 0, 3))).padStart(3, '0');
    fx.fillStyle = 'rgba(31, 29, 27, 0.72)';
    fx.font = '600 12px "Consolas", monospace';
    fx.textAlign = 'right';
    fx.fillText(`X-${codeNum}  ·  CLEARANCE VERIFIED`, W - pad, H - pad);
    fx.textAlign = 'left';

    if (decryptIn > 0.01 && decryptOut < 0.99) {
      const span = decryptIn * (1 - decryptOut);
      const diag = Math.min(W, H) * 0.28 * span;

      fx.save();
      fx.strokeStyle = `rgba(24, 22, 20, ${0.86 * (1 - decryptOut * 0.65)})`;
      fx.lineWidth = 1.8;
      fx.beginPath();
      fx.moveTo(focusX - diag, focusY + diag * 0.55);
      fx.lineTo(focusX + diag, focusY - diag * 0.55);
      fx.stroke();

      fx.strokeStyle = `rgba(224, 138, 60, ${0.65 * span})`;
      fx.lineWidth = 1;
      fx.beginPath();
      fx.moveTo(focusX - diag * 0.85, focusY + diag * 0.55 + 10);
      fx.lineTo(focusX + diag * 0.85, focusY - diag * 0.55 + 10);
      fx.stroke();

      fx.strokeStyle = `rgba(31, 29, 27, ${0.42 * span})`;
      fx.lineWidth = 1.1;
      fx.beginPath();
      fx.arc(focusX, focusY, 58 + 24 * decryptIn, time * 0.8, time * 0.8 + Math.PI * 1.45 * span);
      fx.stroke();

      fx.strokeStyle = `rgba(224, 138, 60, ${0.82 * span})`;
      fx.lineWidth = 1.5;
      fx.beginPath();
      fx.arc(focusX, focusY, 38 + 14 * decryptIn, -time * 1.1, -time * 1.1 + Math.PI * 1.7 * span);
      fx.stroke();

      // Anchor X-001..X-00N tags directly above each live DOM card slot!
      targetRects.forEach((rect, idx) => {
        const lx = rect.left + rect.width * 0.5;
        const ly = Math.max(pad + 64, rect.top - 12);
        fx.fillStyle = `rgba(31, 29, 27, ${0.86 * span})`;
        fx.fillRect(lx - 26, ly - 12, 52, 18);
        fx.fillStyle = '#faf7f4';
        fx.font = '700 10px "Consolas", monospace';
        fx.textAlign = 'center';
        fx.fillText(`X-${String(idx + 1).padStart(3, '0')}`, lx, ly);
      });
      fx.textAlign = 'left';
      fx.restore();
    }

    fx.restore();
  }

  function dispose() {
    scene.traverse((o) => {
      o.geometry?.dispose();
      o.material?.dispose?.();
    });
    renderer.dispose();
    renderer.forceContextLoss();
  }

  syncSize();
  return {
    ptr,
    emergeAt: 0.86,
    durationAfterDelay: 1.06,
    pull(p) {
      pullProgress = clamp(p);
    },
    frame,
    dispose,
  };
}
