import * as T from 'three';

/**
 * Rhine Lab Optical Archive Array Lift & Decryption Reveal (Enriched Edition)
 * Strictly adheres to D:\AI\RhineLabUI\DESIGN.md (100% separate from Endfield!):
 * - Warm alabaster studio #EAE5E1, matte black typography, warm apricot-amber #E08A3C
 * - Enriched 3D optical glass slabs: dual chamfered edge frames, multi-ring optical
 *   cores, amber edge lightguides, plus warm volumetric lift halo behind the 3 selected slabs
 * - Enriched 2D clinical overlay: Rhine Lab clearance authorization rings, precision
 *   axis tick hairlines, dual-stage diagonal black decryption scanlines + rolling X-001..X-003 codes!
 */

const clamp = (v, lo = 0, hi = 1) => (v < lo ? lo : v > hi ? hi : v);
const ramp = (x, a, b) => clamp((x - a) / (b - a));
const smooth = (t) => t * t * (3 - 2 * t);
const outCubic = (t) => 1 - Math.pow(1 - clamp(t), 3);

export function createRhineReveal(canvas, overlay) {
  const scene = new T.Scene();
  scene.fog = new T.Fog(0xeae5e1, 14, 34);

  const cam = new T.PerspectiveCamera(28, 1, 0.5, 100);
  cam.position.set(11.5, 6.2, 13.8);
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

  const COLS = 5;
  const ROWS = 6;
  const arrayGroup = new T.Group();
  scene.add(arrayGroup);

  const slabGeo = new T.BoxGeometry(1.72, 2.38, 0.15);
  const edgeGeo = new T.EdgesGeometry(slabGeo);
  const outerRingGeo = new T.RingGeometry(0.42, 0.49, 36);
  const midRingGeo = new T.RingGeometry(0.24, 0.29, 32);
  const dotGeo = new T.CircleGeometry(0.055, 16);
  const guideGeo = new T.BoxGeometry(0.036, 1.92, 0.165);
  const screwGeo = new T.CircleGeometry(0.032, 12);

  const frostedMat = new T.MeshPhysicalMaterial({
    color: 0xfffdfa,
    roughness: 0.4,
    metalness: 0.015,
    transparent: true,
    opacity: 0.27,
    clearcoat: 0.42,
    clearcoatRoughness: 0.24,
  });

  const activeMat = new T.MeshPhysicalMaterial({
    color: 0xfffdfa,
    roughness: 0.28,
    metalness: 0.02,
    transparent: true,
    opacity: 0.36,
    clearcoat: 0.72,
    clearcoatRoughness: 0.14,
  });

  const edgeMat = new T.LineBasicMaterial({ color: 0x3b3835, transparent: true, opacity: 0.22 });
  const activeEdgeMat = new T.LineBasicMaterial({ color: 0x1f1d1b, transparent: true, opacity: 0.45 });
  const ringMat = new T.MeshBasicMaterial({ color: 0x3b3835, transparent: true, opacity: 0.28, side: T.DoubleSide });
  const amberMat = new T.MeshBasicMaterial({ color: 0xe08a3c, transparent: true, opacity: 0.95, side: T.DoubleSide });
  const mutedGuideMat = new T.MeshBasicMaterial({ color: 0xb9afa6, transparent: true, opacity: 0.45 });

  const slabs = [];
  const selectedKeys = new Set(['1,2', '2,2', '3,2']);

  for (let c = 0; c < COLS; c++) {
    for (let r = 0; r < ROWS; r++) {
      const isSelected = selectedKeys.has(`${c},${r}`);
      const holder = new T.Group();
      const baseX = (c - (COLS - 1) / 2) * 2.18;
      const baseZ = (r - 2) * 0.76;
      holder.position.set(baseX, 0, baseZ);

      holder.add(new T.Mesh(slabGeo, isSelected ? activeMat : frostedMat));
      holder.add(new T.LineSegments(edgeGeo, isSelected ? activeEdgeMat : edgeMat));

      // Multi-ring internal optical chamber
      const outerR = new T.Mesh(outerRingGeo, ringMat);
      outerR.position.set(0, 0.16, 0.078);
      holder.add(outerR);

      const midR = new T.Mesh(midRingGeo, isSelected ? amberMat : ringMat);
      midR.position.set(0, 0.16, 0.08);
      holder.add(midR);

      const centerDot = new T.Mesh(dotGeo, isSelected ? amberMat : ringMat);
      centerDot.position.set(0, 0.16, 0.082);
      holder.add(centerDot);

      // Corner precision fasteners on selected slabs
      if (isSelected) {
        [
          [-0.72, 1.04],
          [0.72, 1.04],
          [-0.72, -1.04],
          [0.72, -1.04],
        ].forEach(([sx, sy]) => {
          const sc = new T.Mesh(screwGeo, ringMat);
          sc.position.set(sx, sy, 0.08);
          holder.add(sc);
        });
      }

      // Warm amber optical lightguide along right edge
      const guide = new T.Mesh(guideGeo, isSelected ? amberMat : mutedGuideMat);
      guide.position.set(0.84, 0, 0);
      holder.add(guide);

      arrayGroup.add(holder);
      slabs.push({ holder, c, r, isSelected, baseX, baseZ });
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
  }

  function frame(time, delay) {
    syncSize();
    smoothPtr.x += (ptr.x - smoothPtr.x) * 0.1;
    smoothPtr.y += (ptr.y - smoothPtr.y) * 0.1;

    const t = time - delay;
    const enter = outCubic(ramp(time, 0, Math.max(0.65, delay * 0.85)));
    const waveT = ramp(time, 0.15, delay + 0.55);
    const liftT = smooth(ramp(t, 0.0, 0.82));
    const decryptIn = smooth(ramp(t, 0.5, 1.08));
    const decryptOut = smooth(ramp(t, 1.22, 1.68));
    const fadeOut = smooth(ramp(t, 1.62, 2.08));

    const camMix = smooth(ramp(t, -0.1, 0.96));
    const cx = 11.2 * (1 - camMix) + 1.5 * camMix + smoothPtr.x * 2.1;
    const cy = 6.2 * (1 - camMix) + 2.75 * camMix - smoothPtr.y * 1.0;
    const cz = 14.2 * (1 - camMix) + 11.0 * camMix;
    cam.position.set(cx, cy, cz);
    cam.lookAt(0, 0.55 + liftT * 0.98, 0);

    const dragLift = pullProgress * 0.85;
    // Smooth right-to-center entrance for the entire optical archive array
    const slideIn = outCubic(ramp(time, 0, 0.62));
    arrayGroup.position.x = (1 - slideIn) * 10.5;
    arrayGroup.rotation.y = -(1 - slideIn) * 0.32;

    for (const s of slabs) {
      const dist = Math.hypot(s.c - 2, (s.r - 2) * 0.8);
      const wavePhase = waveT * 4.4 - dist * 0.65;
      const waveY =
        wavePhase > 0 && wavePhase < Math.PI
          ? Math.sin(wavePhase) * 0.65 * Math.exp(-dist * 0.28)
          : 0;
      const breathe = Math.sin(time * 0.8 + s.c * 0.6 + s.r * 0.4) * 0.06;

      if (s.isSelected) {
        const staggerLift = smooth(ramp(t - (s.c - 1) * 0.09, 0, 0.78));
        s.holder.position.y = (enter - 1) * 1.2 + waveY + (staggerLift * 2.12 + dragLift);
      } else {
        s.holder.position.y = (enter - 1) * 1.2 + waveY + breathe;
      }
    }

    renderer.render(scene, cam);

    // 2D Enriched Rhine Lab Clinical Optics & Dual-Stage Decryption
    fx.clearRect(0, 0, W, H);
    const alpha = 1 - fadeOut;
    if (alpha <= 0.01) return;

    fx.save();
    fx.globalAlpha = alpha;

    const pad = Math.min(54, W * 0.045);

    // Soft warm optical halo behind lifted slabs
    if (liftT > 0.05) {
      const halo = fx.createRadialGradient(W * 0.5, H * 0.45, 20, W * 0.5, H * 0.45, W * 0.36);
      halo.addColorStop(0, `rgba(224, 138, 60, ${0.18 * liftT})`);
      halo.addColorStop(1, 'rgba(224, 138, 60, 0)');
      fx.fillStyle = halo;
      fx.fillRect(0, 0, W, H);
    }

    // Top-left Rhine Lab clinical header + amber indicator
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

    // Clinical horizontal hairline + scale ticks
    fx.strokeStyle = 'rgba(31, 29, 27, 0.18)';
    fx.lineWidth = 1;
    fx.beginPath();
    fx.moveTo(pad, pad + 56);
    fx.lineTo(pad + 260 * enter, pad + 56);
    fx.stroke();

    // Top-right authorization status & clearance telemetry
    fx.fillStyle = 'rgba(31, 29, 27, 0.58)';
    fx.font = '600 11px "Consolas", monospace';
    fx.textAlign = 'right';
    fx.fillText(liftT > 0.35 ? 'AUTH : CONFIRMED · 3 FILES' : 'AUTH : SCANNING ARRAY...', W - pad, pad + 8);
    fx.fillText('OPTICAL DEPTH · 72.0 MM', W - pad, pad + 24);
    fx.textAlign = 'left';

    // Bottom-left 8-tick Rhine Lab archive ruler
    for (let i = 0; i < 8; i++) {
      const tx = pad + i * 22;
      const isLit = i <= Math.floor(clamp(time * 2.5, 0, 7));
      fx.fillStyle = isLit ? '#E08A3C' : 'rgba(31, 29, 27, 0.22)';
      fx.fillRect(tx, H - pad - 10, isLit ? 12 : 6, 3);
    }

    // Bottom-right rolling archive code stamp
    const codeNum = String(1 + Math.floor(clamp(time * 2.2, 0, 3))).padStart(3, '0');
    fx.fillStyle = 'rgba(31, 29, 27, 0.72)';
    fx.font = '600 12px "Consolas", monospace';
    fx.textAlign = 'right';
    fx.fillText(`X-${codeNum}  ·  CLEARANCE VERIFIED`, W - pad, H - pad);
    fx.textAlign = 'left';

    // Dual-Stage Diagonal Black Decryption Lines + Concentric Optical Aperture Rings
    if (decryptIn > 0.01 && decryptOut < 0.99) {
      const span = decryptIn * (1 - decryptOut);
      const cx2 = W * 0.5;
      const cy2 = H * 0.46;
      const diag = Math.min(W, H) * 0.32 * span;

      fx.save();
      // Main crisp diagonal black decryption line
      fx.strokeStyle = `rgba(24, 22, 20, ${0.9 * (1 - decryptOut * 0.65)})`;
      fx.lineWidth = 1.8;
      fx.beginPath();
      fx.moveTo(cx2 - diag, cy2 + diag * 0.58);
      fx.lineTo(cx2 + diag, cy2 - diag * 0.58);
      fx.stroke();

      // Secondary parallel fine amber echo line
      fx.strokeStyle = `rgba(224, 138, 60, ${0.65 * span})`;
      fx.lineWidth = 1;
      fx.beginPath();
      fx.moveTo(cx2 - diag * 0.85, cy2 + diag * 0.58 + 12);
      fx.lineTo(cx2 + diag * 0.85, cy2 - diag * 0.58 + 12);
      fx.stroke();

      // Concentric counter-rotating Rhine Lab optical calibration rings + 6 orbital dots
      fx.strokeStyle = `rgba(31, 29, 27, ${0.42 * span})`;
      fx.lineWidth = 1.1;
      fx.beginPath();
      fx.arc(cx2, cy2, 64 + 28 * decryptIn, time * 0.8, time * 0.8 + Math.PI * 1.45 * span);
      fx.stroke();

      fx.strokeStyle = `rgba(224, 138, 60, ${0.82 * span})`;
      fx.lineWidth = 1.5;
      fx.beginPath();
      fx.arc(cx2, cy2, 42 + 16 * decryptIn, -time * 1.1, -time * 1.1 + Math.PI * 1.7 * span);
      fx.stroke();

      for (let k = 0; k < 6; k++) {
        const a = (k / 6) * Math.PI * 2 + time * 0.9;
        fx.fillStyle = k % 2 === 0 ? '#E08A3C' : '#1f1d1b';
        fx.beginPath();
        fx.arc(cx2 + Math.cos(a) * 52, cy2 + Math.sin(a) * 52, 2.2 * span, 0, Math.PI * 2);
        fx.fill();
      }

      // Three crisp X-001 / X-002 / X-003 tags locking onto the 3 lifted slabs
      ['X-001', 'X-002', 'X-003'].forEach((code, idx) => {
        const lx = cx2 + (idx - 1) * Math.min(230, W * 0.19);
        const ly = cy2 - 118;
        fx.fillStyle = `rgba(31, 29, 27, ${0.84 * span})`;
        fx.fillRect(lx - 26, ly - 12, 52, 18);
        fx.fillStyle = '#faf7f4';
        fx.font = '700 10px "Consolas", monospace';
        fx.textAlign = 'center';
        fx.fillText(code, lx, ly);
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
    emergeAt: 0.72,
    durationAfterDelay: 1.72,
    pull(p) {
      pullProgress = clamp(p);
    },
    frame,
    dispose,
  };
}
