/**
 * Three.js Studio PBR 3D Physical Vessel Stage for prism-holo-pack
 *
 * High-FPS 60fps+ Zero-Stutter Architecture:
 * - Pre-compiles GLSL shaders on mount & keeps material `transparent` flags stable
 *   (ZERO mid-animation shader recompilation stalls!).
 * - Caches normalized vessel instances per theme (instant <1ms re-mount / theme switch).
 * - Caps WebGL DPR (1.25 for high-poly Rhine CAD, 1.5 for Apple/Balatro) and disables
 *   double-pass `transmission` FBO overhead.
 * - Caches unprojected world-space fan targets on mount/resize (0 per-frame allocations).
 * - Sub-pixel 1:1 camera-projected handoff + instant 0ms WebGL canvas clear & hide.
 */

import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';

const CARD_W = 0.92;
const CARD_H = 1.38; // Exact 1:1.50 match to CSS --card-h: calc(var(--card-w) * 1.5)
const CARD_T = 0.022;
const HANDOFF_Z = 1.15;

const VESSEL_CONFIG = {
  rhine: {
    url: new URL('../../rhine-archive/archive-assembly.glb', import.meta.url).href,
    hint: '按住盖板向右/向上拖动缓缓掀开 · 或点击直接解封',
    baseRotX: 0.14,
    baseRotY: -0.18,
    camZ: 6.0,
    exposure: 0.86,
    keyColor: 0xfff5ea,
    keyIntensity: 1.9,
    rimColor: 0xe08a3c,
    rimIntensity: 1.65,
    ambientIntensity: 0.68,
    openDurationMs: 1280,
    cardRadius: 0.048,
    maxDpr: 1.25,
  },
  apple: {
    url: new URL('../../apple-box/apple-rigid-box.glb', import.meta.url).href,
    hint: '向上缓慢拖动感受苹果包装盒阻尼拔盖 · 或点击开盒',
    baseRotX: 0.44,
    baseRotY: -0.30,
    camZ: 5.6,
    exposure: 1.06,
    keyColor: 0xf8fbff,
    keyIntensity: 2.05,
    rimColor: 0x67e8f9,
    rimIntensity: 1.85,
    ambientIntensity: 0.74,
    openDurationMs: 1360,
    cardRadius: 0.088,
    maxDpr: 1.5,
  },
  balatro: {
    url: new URL('../../balatro-box/balatro-tuckbox.glb', import.meta.url).href,
    hint: '向上拨开扑克牌盒盖 · 或点击翻盖抽牌',
    baseRotX: 0.16,
    baseRotY: -0.24,
    camZ: 5.8,
    exposure: 1.02,
    keyColor: 0xfff3de,
    keyIntensity: 2.0,
    rimColor: 0xffd15c,
    rimIntensity: 1.75,
    ambientIntensity: 0.70,
    openDurationMs: 1220,
    cardRadius: 0.018,
    maxDpr: 1.5,
  },
};

const clamp = (v, lo = 0, hi = 1) => Math.min(hi, Math.max(lo, v));
const lerp = (a, b, t) => a + (b - a) * t;
const easeOutCubic = (t) => 1 - Math.pow(1 - clamp(t), 3);
const easeOutQuart = (t) => 1 - Math.pow(1 - clamp(t), 4);
const easeInOutCubic = (t) => {
  const x = clamp(t);
  return x < 0.5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2;
};

/** Rounded-rectangle 3D card mesh matching CSS border-radius & exact 1:1.50 aspect ratio */
function createRoundedCardGeometry(w, h, depth, radius) {
  const r = Math.min(radius, w * 0.45, h * 0.45);
  const hw = w * 0.5;
  const hh = h * 0.5;
  const shape = new THREE.Shape();
  shape.moveTo(-hw + r, -hh);
  shape.lineTo(hw - r, -hh);
  shape.quadraticCurveTo(hw, -hh, hw, -hh + r);
  shape.lineTo(hw, hh - r);
  shape.quadraticCurveTo(hw, hh, hw - r, hh);
  shape.lineTo(-hw + r, hh);
  shape.quadraticCurveTo(-hw, hh, -hw, hh - r);
  shape.lineTo(-hw, -hh + r);
  shape.quadraticCurveTo(-hw, -hh, -hw + r, -hh);

  const geo = new THREE.ExtrudeGeometry(shape, {
    depth,
    bevelEnabled: false,
    curveSegments: 8,
  });
  geo.translate(0, 0, -depth * 0.5);

  const pos = geo.attributes.position;
  const uv = geo.attributes.uv;
  for (let i = 0; i < pos.count; i++) {
    uv.setXY(i, (pos.getX(i) + hw) / w, (pos.getY(i) + hh) / h);
  }
  uv.needsUpdate = true;
  return geo;
}

function strokeRoundedRect(ctx, x, y, w, h, r) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.lineTo(x + w - r, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + r);
  ctx.lineTo(x + w, y + h - r);
  ctx.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
  ctx.lineTo(x + r, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - r);
  ctx.lineTo(x, y + r);
  ctx.quadraticCurveTo(x, y, x + r, y);
  ctx.closePath();
  ctx.stroke();
}

/** Generate theme-matched 3D card-back materials matching CSS .card-back 1:1 (sRGB exact) */
function createCardMaterials(themeKey) {
  const c = document.createElement('canvas');
  c.width = 256;
  c.height = 384;
  const g = c.getContext('2d');

  if (themeKey === 'balatro') {
    const drawBalatroBack = (img) => {
      g.fillStyle = '#8e1b1a';
      g.fillRect(0, 0, 256, 384);
      if (img) {
        g.imageSmoothingEnabled = false;
        const scale = Math.max(256 / img.width, 384 / img.height);
        const dw = img.width * scale;
        const dh = img.height * scale;
        g.drawImage(img, (256 - dw) * 0.5, (384 - dh) * 0.5, dw, dh);
      }
      g.strokeStyle = '#ffd15c';
      g.lineWidth = 4;
      g.strokeRect(8, 8, 240, 368);
      g.strokeStyle = '#f7f4ec';
      g.lineWidth = 5;
      g.strokeRect(3.5, 3.5, 249, 377);
      g.strokeStyle = '#14191c';
      g.lineWidth = 2;
      g.strokeRect(1, 1, 254, 382);
    };

    drawBalatroBack(null);
    const tex = new THREE.CanvasTexture(c);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.magFilter = THREE.NearestFilter;
    tex.minFilter = THREE.LinearFilter;

    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => {
      drawBalatroBack(img);
      tex.needsUpdate = true;
    };
    img.src = new URL('../../balatro-cc0/card-back-red-pixel.png', import.meta.url).href;

    const faceMat = new THREE.MeshBasicMaterial({ map: tex, toneMapped: false });
    const edgeMat = new THREE.MeshStandardMaterial({ color: 0xf7f4ec, roughness: 0.5 });
    return [faceMat, edgeMat];
  }

  if (themeKey === 'rhine') {
    const bg = g.createLinearGradient(0, 0, 140, 384);
    bg.addColorStop(0, '#fcf9f5');
    bg.addColorStop(1, '#e4dcd4');
    g.fillStyle = bg;
    g.fillRect(0, 0, 256, 384);

    const glow = g.createRadialGradient(128, 169, 6, 128, 169, 148);
    glow.addColorStop(0, 'rgba(224, 138, 60, 0.30)');
    glow.addColorStop(1, 'rgba(224, 138, 60, 0)');
    g.fillStyle = glow;
    g.fillRect(0, 0, 256, 384);

    g.strokeStyle = 'rgba(255, 255, 255, 0.78)';
    g.lineWidth = 3;
    strokeRoundedRect(g, 3.5, 3.5, 249, 377, 12);
    g.strokeStyle = 'rgba(31, 29, 27, 0.28)';
    g.lineWidth = 2.5;
    strokeRoundedRect(g, 1.5, 1.5, 253, 381, 13);

    const tex = new THREE.CanvasTexture(c);
    tex.colorSpace = THREE.SRGBColorSpace;
    const faceMat = new THREE.MeshBasicMaterial({ map: tex, toneMapped: false });
    const edgeMat = new THREE.MeshStandardMaterial({ color: 0xd8cfc4, roughness: 0.35, metalness: 0.12 });
    return [faceMat, edgeMat];
  }

  // apple
  const bg = g.createLinearGradient(0, 0, 140, 384);
  bg.addColorStop(0, '#161e30');
  bg.addColorStop(1, '#0b101c');
  g.fillStyle = bg;
  g.fillRect(0, 0, 256, 384);

  const orb1 = g.createRadialGradient(82, 108, 6, 82, 108, 134);
  orb1.addColorStop(0, 'rgba(103, 232, 249, 0.34)');
  orb1.addColorStop(1, 'rgba(103, 232, 249, 0)');
  g.fillStyle = orb1;
  g.fillRect(0, 0, 256, 384);

  const orb2 = g.createRadialGradient(179, 276, 6, 179, 276, 144);
  orb2.addColorStop(0, 'rgba(192, 132, 252, 0.32)');
  orb2.addColorStop(1, 'rgba(192, 132, 252, 0)');
  g.fillStyle = orb2;
  g.fillRect(0, 0, 256, 384);

  g.strokeStyle = 'rgba(255, 255, 255, 0.36)';
  g.lineWidth = 3;
  strokeRoundedRect(g, 2, 2, 252, 380, 23);

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  const faceMat = new THREE.MeshBasicMaterial({ map: tex, toneMapped: false });
  const edgeMat = new THREE.MeshStandardMaterial({ color: 0x94d8f8, roughness: 0.22, metalness: 0.42 });
  return [faceMat, edgeMat];
}

export function createVessel3DController({ canvas, lowPerf = false, getFanTargets, onOpenStart, onOpened, onProgress }) {
  const renderer = new THREE.WebGLRenderer({
    canvas,
    alpha: true,
    antialias: !lowPerf,
    powerPreference: 'high-performance',
  });
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.05;
  renderer.outputColorSpace = THREE.SRGBColorSpace;

  const scene = new THREE.Scene();
  let envReady = false;

  function ensureEnvironment() {
    if (envReady) return;
    envReady = true;
    const pmrem = new THREE.PMREMGenerator(renderer);
    const room = new RoomEnvironment();
    scene.environment = pmrem.fromScene(room, 0.04).texture;
    room.dispose();
    pmrem.dispose();
  }

  const camera = new THREE.PerspectiveCamera(32, 1, 0.1, 60);
  camera.position.set(0, 0, 5.8);
  camera.lookAt(0, 0, 0);

  const hemi = new THREE.HemisphereLight(0xffffff, 0x222630, 0.72);
  scene.add(hemi);

  const keyLight = new THREE.DirectionalLight(0xffffff, 2.0);
  keyLight.position.set(3.2, 5.2, 4.8);
  scene.add(keyLight);

  const rimLight = new THREE.DirectionalLight(0xe08a3c, 1.5);
  rimLight.position.set(-4.2, 2.5, -2.5);
  scene.add(rimLight);

  const fillLight = new THREE.DirectionalLight(0xcfe8ff, 0.75);
  fillLight.position.set(-3.0, -1.8, 3.8);
  scene.add(fillLight);

  const loader = new GLTFLoader();
  const gltfCache = new Map();
  const builtCache = new Map(); // Re-usable normalized vessel instances (0ms re-mount!)

  let activeTheme = null;
  let activeRoot = null;
  let parts = null;
  let visible = false;
  let rafId = 0;

  let ptrX = 0;
  let ptrY = 0;
  let smoothPtrX = 0;
  let smoothPtrY = 0;
  let dragging = false;
  let dragStartX = 0;
  let dragStartY = 0;
  let dragMoved = false;
  let manualProgress = 0;
  let openStartProgress = 0;
  let animProgress = 0;
  let opening = false;
  let openStartMs = 0;
  let openDurationMs = 1280;
  let enterStartMs = 0;
  let enterProgress = 1;
  const enterDurationMs = 740;
  const prefersReducedMotion = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches || false;
  let clock = 0;
  let lastFrameMs = performance.now();
  let lastVesselOpacity = -1;
  let cachedWorldTargets = null;
  let lastCanvasW = 0;
  let lastCanvasH = 0;
  let lastDpr = 0;

  const _vCenter = new THREE.Vector3();
  const _vRight = new THREE.Vector3();

  function syncSize(forceTargets = false) {
    const w = Math.max(1, canvas.clientWidth || window.innerWidth);
    const h = Math.max(1, canvas.clientHeight || window.innerHeight);
    const maxDpr = lowPerf ? 1 : VESSEL_CONFIG[activeTheme]?.maxDpr || 1.5;
    const dpr = Math.min(window.devicePixelRatio || 1, maxDpr);
    const resized = w !== lastCanvasW || h !== lastCanvasH || dpr !== lastDpr;
    if (resized) {
      lastCanvasW = w;
      lastCanvasH = h;
      lastDpr = dpr;
      renderer.setPixelRatio(dpr);
      renderer.setSize(w, h, false);
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
    }
    if (resized || forceTargets || !cachedWorldTargets) {
      cachedWorldTargets = computeWorldFanTargets(w, h);
    }
  }

  let activeCardCount = 3;

  /** Ensure parts.innerCards has at least `count` meshes and return the active count */
  function ensureInnerCardCount(pParts, count) {
    const desired = Math.max(1, Math.min(20, count || 3));
    if (pParts && pParts.cardGeo && pParts.cardMats) {
      while (pParts.innerCards.length < desired) {
        const idx = pParts.innerCards.length;
        const m = new THREE.Mesh(pParts.cardGeo, pParts.cardMats);
        m.userData.order = idx;
        m.visible = false;
        pParts.cardsGroup.add(m);
        pParts.innerCards.push(m);
      }
      for (let i = desired; i < pParts.innerCards.length; i++) {
        pParts.innerCards[i].visible = false;
      }
    }
    activeCardCount = desired;
    return desired;
  }

  /** Unproject desired DOM fan target { dx, dy, widthPx, rzDeg } into exact Three.js world space at z=HANDOFF_Z */
  function computeWorldFanTargets(w, h) {
    const dist = Math.max(0.5, camera.position.z - HANDOFF_Z);
    const visH = 2 * dist * Math.tan((camera.fov * Math.PI) / 360);
    const pxPerUnit = h / visH;

    const domTargets = typeof getFanTargets === 'function' ? getFanTargets() : null;
    if (domTargets && domTargets.length >= 1) {
      return domTargets.map((t, i) => ({
        x: t.dx / pxPerUnit,
        y: -t.dy / pxPerUnit,
        z: HANDOFF_Z + i * 0.004,
        scale: clamp((t.widthPx / pxPerUnit) / CARD_W, 0.28, 2.2),
        rz: -(t.rzDeg * Math.PI) / 180,
      }));
    }

    const fallbackW = Math.min(230, w * 0.2);
    const scale = clamp((fallbackW / pxPerUnit) / CARD_W, 0.5, 1.4);
    const step = (fallbackW * 1.08) / pxPerUnit;
    return [-1, 0, 1].map((slot, i) => ({
      x: slot * step,
      y: 0.06 - Math.abs(slot) * 0.04,
      z: HANDOFF_Z + i * 0.004,
      scale,
      rz: -slot * 0.035,
    }));
  }

  /** Project actual 3D card mesh transforms through the active camera into exact CSS viewport pixels */
  function projectInnerCardsToScreen() {
    if (!parts || !activeRoot) return null;
    activeRoot.updateMatrixWorld(true);
    camera.updateMatrixWorld(true);
    const rect = canvas.getBoundingClientRect();
    const cw = rect.width || window.innerWidth;
    const ch = rect.height || window.innerHeight;
    const halfVw = window.innerWidth * 0.5;
    const halfVh = window.innerHeight * 0.5;

    return parts.innerCards.slice(0, activeCardCount).map((mesh) => {
      _vCenter.set(0, 0, 0).applyMatrix4(mesh.matrixWorld).project(camera);
      _vRight.set(CARD_W * 0.5, 0, 0).applyMatrix4(mesh.matrixWorld).project(camera);

      const cx = rect.left + (_vCenter.x * 0.5 + 0.5) * cw;
      const cy = rect.top + (-_vCenter.y * 0.5 + 0.5) * ch;
      const rx = rect.left + (_vRight.x * 0.5 + 0.5) * cw;
      const ry = rect.top + (-_vRight.y * 0.5 + 0.5) * ch;

      const vx = rx - cx;
      const vy = ry - cy;
      return {
        dx: cx - halfVw,
        dy: cy - halfVh,
        widthPx: Math.hypot(vx, vy) * 2,
        rzDeg: Math.atan2(vy, vx) * (180 / Math.PI),
      };
    });
  }

  function loadModel(themeKey) {
    if (gltfCache.has(themeKey)) return Promise.resolve(gltfCache.get(themeKey));
    const cfg = VESSEL_CONFIG[themeKey];
    if (!cfg) return Promise.resolve(null);
    return new Promise((resolve) => {
      loader.load(
        cfg.url,
        (gltf) => {
          gltfCache.set(themeKey, gltf.scene);
          resolve(gltf.scene);
        },
        undefined,
        (err) => {
          console.error('[vessel3d] GLB load failed:', cfg.url, err);
          resolve(null);
        },
      );
    });
  }

  function buildOrGetVessel(themeKey, rawScene) {
    if (builtCache.has(themeKey)) {
      return builtCache.get(themeKey);
    }

    const cfg = VESSEL_CONFIG[themeKey];
    const clone = rawScene.clone(true);
    const vesselMats = [];
    clone.traverse((obj) => {
      if (obj.isMesh && obj.material) {
        obj.material = Array.isArray(obj.material)
          ? obj.material.map((m) => m.clone())
          : obj.material.clone();
        const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
        mats.forEach((m) => {
          // Disable expensive double-pass transmission FBO; preserve opaque depth-sorting!
          // Box retreats cleanly below the camera frustum during exit (0 shader recompiles!).
          if ('transmission' in m && m.transmission > 0) {
            m.transmission = 0;
          }
          m.userData.baseOpacity = m.opacity ?? 1;
          vesselMats.push(m);
        });
      }
    });

    const box = new THREE.Box3().setFromObject(clone);
    const size = new THREE.Vector3();
    const center = new THREE.Vector3();
    box.getSize(size);
    box.getCenter(center);
    const maxDim = Math.max(size.x, size.y, size.z) || 1;
    const targetScale = (themeKey === 'rhine' ? 2.25 : themeKey === 'apple' ? 2.18 : 1.66) / maxDim;

    const wrapper = new THREE.Group();
    const vesselGroup = new THREE.Group();
    const inner = new THREE.Group();
    clone.position.sub(center);
    inner.add(clone);
    inner.scale.setScalar(targetScale);
    vesselGroup.add(inner);
    wrapper.add(vesselGroup);

    const cardsGroup = new THREE.Group();
    wrapper.add(cardsGroup);
    const cardGeo = createRoundedCardGeometry(CARD_W, CARD_H, CARD_T, cfg.cardRadius);
    const cardMats = createCardMaterials(themeKey);
    const innerCards = [-1, 0, 1].map((slotIdx, i) => {
      const m = new THREE.Mesh(cardGeo, cardMats);
      m.userData.slotIdx = slotIdx;
      m.userData.order = i;
      cardsGroup.add(m);
      return m;
    });

    const extracted = {
      themeKey,
      wrapper,
      vesselGroup,
      inner,
      clone,
      vesselMats,
      cardsGroup,
      cardGeo,
      cardMats,
      innerCards,
      rhineCoverPivot: null,
      rhineFasteners: [],
      rhineCoverMats: [],
      rhineAmberMats: [],
      appleLid: null,
      appleLidBasePos: null,
      appleGlowMat: null,
      balatroLidPivot: null,
      balatroFlapL: null,
      balatroFlapR: null,
    };

    if (themeKey === 'rhine') {
      const coverPivot = new THREE.Group();
      const hingeX = -size.x * 0.48;
      coverPivot.position.set(hingeX, 0, 0);
      clone.add(coverPivot);
      extracted.rhineCoverPivot = coverPivot;

      const toReparent = [];
      clone.traverse((obj) => {
        const n = (obj.name || '').toLowerCase();
        if (n.includes('printed_label') || n.includes('moulded_lettering')) {
          obj.visible = false;
          return;
        }
        if (n.startsWith('cover__')) {
          toReparent.push(obj);
          if (obj.isMesh && obj.material && n.includes('frosted_polymer')) {
            obj.material.transparent = true;
            obj.material.opacity = 0.56;
            obj.material.userData.baseOpacity = 0.56;
            obj.material.roughness = 0.36;
            obj.material.clearcoat = 0.55;
            extracted.rhineCoverMats.push(obj.material);
          }
        } else if (n.startsWith('fasteners__')) {
          extracted.rhineFasteners.push({ obj, basePos: obj.position.clone() });
        } else if (n.includes('amber_optical_inlay') && obj.isMesh && obj.material) {
          obj.material.emissive = new THREE.Color(0xe08a3c);
          obj.material.emissiveIntensity = 0.35;
          extracted.rhineAmberMats.push(obj.material);
        }
      });

      clone.updateMatrixWorld(true);
      coverPivot.updateMatrixWorld(true);
      toReparent.forEach((obj) => coverPivot.attach(obj));
    } else if (themeKey === 'apple') {
      clone.traverse((obj) => {
        if (obj.name === 'Lid') {
          extracted.appleLid = obj;
          extracted.appleLidBasePos = obj.position.clone();
        } else if (obj.name === 'TrayGlow' && obj.isMesh && obj.material) {
          extracted.appleGlowMat = obj.material;
        }
      });
    } else if (themeKey === 'balatro') {
      inner.rotation.x = Math.PI * 0.5;
      clone.traverse((obj) => {
        if (obj.isMesh && obj.material && obj.material.name === 'Balatro_Crimson_Cardboard') {
          obj.material.color.setHex(0x8e1b1a);
          obj.material.roughness = 0.44;
        }
        if (obj.name === 'LidPivot') extracted.balatroLidPivot = obj;
        else if (obj.name === 'FlapLeft') extracted.balatroFlapL = obj;
        else if (obj.name === 'FlapRight') extracted.balatroFlapR = obj;
        else if (obj.name === 'InnerDeck') {
          obj.visible = false;
        }
      });
    }

    builtCache.set(themeKey, extracted);
    return extracted;
  }

  function resetVesselVisuals(ex) {
    if (!ex) return;
    ex.vesselGroup.visible = true;
    ex.vesselGroup.position.set(0, 0, 0);
    ex.vesselGroup.scale.setScalar(1);
    ex.vesselMats.forEach((m) => {
      m.opacity = m.userData.baseOpacity ?? 1;
    });
    if (ex.themeKey === 'rhine') {
      if (ex.rhineCoverPivot) {
        ex.rhineCoverPivot.rotation.set(0, 0, 0);
        ex.rhineCoverPivot.position.z = 0;
      }
      ex.rhineFasteners.forEach(({ obj, basePos }) => obj.position.copy(basePos));
      ex.rhineCoverMats.forEach((m) => {
        m.roughness = 0.36;
        m.opacity = 0.56;
      });
      ex.rhineAmberMats.forEach((m) => {
        m.emissiveIntensity = 0.35;
      });
      const targetCount = ensureInnerCardCount(ex, (typeof getFanTargets === 'function' && getFanTargets()?.length) || 3);
      ex.innerCards.forEach((c, i) => {
        c.visible = false;
        c.scale.setScalar(0.84);
        c.position.set(0, 0, 0.03 + Math.min(i, targetCount) * 0.018);
        c.rotation.set(0, 0, 0);
      });
    } else if (ex.themeKey === 'apple') {
      if (ex.appleLid && ex.appleLidBasePos) {
        ex.appleLid.position.copy(ex.appleLidBasePos);
        ex.appleLid.rotation.set(0, 0, 0);
      }
      if (ex.appleGlowMat) ex.appleGlowMat.emissiveIntensity = 1.2;
      const targetCount = ensureInnerCardCount(ex, (typeof getFanTargets === 'function' && getFanTargets()?.length) || 3);
      ex.innerCards.forEach((c, i) => {
        c.visible = i < targetCount;
        c.scale.setScalar(0.86);
        c.rotation.set(-Math.PI * 0.5, 0, 0);
        c.position.set(0, -0.02 + i * 0.02, 0);
      });
    } else if (ex.themeKey === 'balatro') {
      if (ex.balatroLidPivot) ex.balatroLidPivot.rotation.set(0, 0, 0);
      if (ex.balatroFlapL) ex.balatroFlapL.rotation.set(0, 0, 0);
      if (ex.balatroFlapR) ex.balatroFlapR.rotation.set(0, 0, 0);
      const targetCount = ensureInnerCardCount(ex, (typeof getFanTargets === 'function' && getFanTargets()?.length) || 3);
      ex.innerCards.forEach((c, i) => {
        c.visible = i < targetCount;
        c.scale.setScalar(0.90);
        c.position.set(0, -0.03, -0.035 + i * 0.022);
        c.rotation.set(0, 0, 0);
      });
    }
    lastVesselOpacity = 1;
  }

  function applyVesselPose(p, dt) {
    if (!parts || !activeRoot) return;
    const cfg = VESSEL_CONFIG[activeTheme];
    if (!cfg) return;

    clock += dt;
    const ptrLerp = Math.min(1, dt * 8);
    smoothPtrX += (ptrX - smoothPtrX) * ptrLerp;
    smoothPtrY += (ptrY - smoothPtrY) * ptrLerp;

    const flattenT = easeInOutCubic(clamp((p - 0.46) / 0.40));
    const idleBob = Math.sin(clock * 1.9) * 0.036 * (1 - flattenT);
    const idleTilt = Math.sin(clock * 1.2) * 0.024 * (1 - flattenT);

    // Unified right-to-center weighted swoop-in entrance (matches 2D foil pack arrival!)
    const enterT = easeOutQuart(enterProgress);
    const enterRem = (1 - enterT) * (1 - flattenT);
    const enterX = enterRem * 5.2;
    const enterY = enterRem * 0.28;
    const enterRotY = -enterRem * 1.42;
    const enterRotZ = -enterRem * 0.16;
    const enterScale = 1 - enterRem * 0.12;

    activeRoot.position.set(enterX, idleBob + enterY, 0);
    activeRoot.scale.setScalar(enterScale);
    activeRoot.rotation.set(
      (cfg.baseRotX + smoothPtrY * 0.22) * (1 - flattenT),
      (cfg.baseRotY + smoothPtrX * 0.30 + idleTilt) * (1 - flattenT) + enterRotY,
      smoothPtrX * -0.04 * (1 - flattenT) + enterRotZ,
    );

    // Opened box glides smoothly downward & out of the camera frustum by p=0.75
    // (0 material.transparent mutations -> 0 GLSL shader recompiles & crisp opaque PBR!)
    const exitT = opening ? easeInOutCubic(clamp((p - 0.44) / 0.31)) : 0;
    const boxVisible = exitT < 0.99;
    parts.vesselGroup.visible = boxVisible;
    if (boxVisible) {
      parts.vesselGroup.position.set(0, -exitT * 4.4, -exitT * 1.8);
      parts.vesselGroup.scale.setScalar(1 - exitT * 0.36);
    }

    const worldTargets = cachedWorldTargets || computeWorldFanTargets(lastCanvasW || window.innerWidth, lastCanvasH || window.innerHeight);
    const toTargetT = easeInOutCubic(clamp((p - 0.50) / 0.48));
    const vesselOpacityMul = boxVisible ? clamp(1 - exitT * 1.15) : 0;

    if (activeTheme === 'rhine') {
      if (boxVisible) {
        const fastT = easeOutCubic(clamp(p / 0.18));
        for (let i = 0; i < parts.rhineFasteners.length; i++) {
          const { obj, basePos } = parts.rhineFasteners[i];
          obj.position.set(basePos.x, basePos.y, basePos.z + fastT * 0.38);
        }
        const lidT = easeOutQuart(clamp((p - 0.08) / 0.38));
        if (parts.rhineCoverPivot) {
          parts.rhineCoverPivot.rotation.y = -lidT * 1.94;
          parts.rhineCoverPivot.position.z = lidT * 0.22;
        }
        for (let i = 0; i < parts.rhineCoverMats.length; i++) {
          const m = parts.rhineCoverMats[i];
          m.roughness = 0.36 - lidT * 0.28;
          m.opacity = (0.56 - lidT * 0.22) * vesselOpacityMul;
        }
        for (let i = 0; i < parts.rhineAmberMats.length; i++) {
          parts.rhineAmberMats[i].emissiveIntensity = 0.35 + lidT * 2.2;
        }
      }

      const cardCount = ensureInnerCardCount(parts, worldTargets.length);
      const center = (cardCount - 1) * 0.5;
      const staggerStep = Math.min(0.03, 0.10 / Math.max(1, cardCount));
      for (let i = 0; i < cardCount; i++) {
        const c = parts.innerCards[i];
        const slot = cardCount === 1 ? 0 : (i - center) / Math.max(1, center);
        const tgt = worldTargets[i];
        const emergeT = easeOutQuart(clamp((p - 0.24 - i * staggerStep) / 0.36));
        c.visible = p > 0.10;
        if (!c.visible) continue;

        const ex = slot * (0.04 + emergeT * 0.44);
        const ey = emergeT * 0.14;
        const ez = 0.03 + i * 0.018 + emergeT * 0.88;
        const es = 0.84 + emergeT * 0.14;
        const erz = -slot * emergeT * 0.06;

        c.position.set(lerp(ex, tgt.x, toTargetT), lerp(ey, tgt.y, toTargetT), lerp(ez, tgt.z, toTargetT));
        c.rotation.set(0, 0, lerp(erz, tgt.rz, toTargetT));
        c.scale.setScalar(lerp(es, tgt.scale, toTargetT));
      }
    } else if (activeTheme === 'apple') {
      if (boxVisible) {
        const lp = clamp(p / 0.46);
        const damped = lp < 0.52 ? Math.pow(lp / 0.52, 1.48) * 0.40 : 0.40 + easeOutQuart((lp - 0.52) / 0.48) * 0.60;
        if (parts.appleLid && parts.appleLidBasePos) {
          const liftY = damped * 1.72;
          const driftZ = -Math.max(0, damped - 0.42) * 1.15;
          const driftX = Math.max(0, damped - 0.46) * 0.58;
          parts.appleLid.position.set(
            parts.appleLidBasePos.x + driftX,
            parts.appleLidBasePos.y + liftY,
            parts.appleLidBasePos.z + driftZ,
          );
          parts.appleLid.rotation.set(-Math.max(0, damped - 0.44) * 0.34, 0, -Math.max(0, damped - 0.44) * 0.18);
        }
        if (parts.appleGlowMat) {
          parts.appleGlowMat.emissiveIntensity = 1.2 + damped * 2.6;
        }
      }

      const cardCount = ensureInnerCardCount(parts, worldTargets.length);
      const center = (cardCount - 1) * 0.5;
      const staggerStep = Math.min(0.03, 0.10 / Math.max(1, cardCount));
      for (let i = 0; i < cardCount; i++) {
        const c = parts.innerCards[i];
        const slot = cardCount === 1 ? 0 : (i - center) / Math.max(1, center);
        const tgt = worldTargets[i];
        const riseT = easeOutQuart(clamp((p - 0.24 - i * staggerStep) / 0.34));
        const standT = easeInOutCubic(clamp((p - 0.30) / 0.34));
        c.visible = true;

        const ex = slot * riseT * 0.34;
        const ey = -0.02 + i * 0.02 + riseT * 0.54;
        const ez = standT * 0.48 + i * 0.012;
        const es = 0.86 + riseT * 0.08;
        const erx = -Math.PI * 0.5 * (1 - standT);
        const erz = -slot * riseT * 0.05;

        c.position.set(lerp(ex, tgt.x, toTargetT), lerp(ey, tgt.y, toTargetT), lerp(ez, tgt.z, toTargetT));
        c.rotation.set(lerp(erx, 0, toTargetT), 0, lerp(erz, tgt.rz, toTargetT));
        c.scale.setScalar(lerp(es, tgt.scale, toTargetT));
      }
    } else if (activeTheme === 'balatro') {
      if (boxVisible) {
        const lidT = easeOutQuart(clamp(p / 0.36));
        if (parts.balatroLidPivot) {
          parts.balatroLidPivot.rotation.x = -lidT * 2.38;
        }
        const flapT = easeOutCubic(clamp((p - 0.08) / 0.28));
        if (parts.balatroFlapL) parts.balatroFlapL.rotation.y = -flapT * 1.24;
        if (parts.balatroFlapR) parts.balatroFlapR.rotation.y = flapT * 1.24;
      }

      const cardCount = ensureInnerCardCount(parts, worldTargets.length);
      const center = (cardCount - 1) * 0.5;
      const staggerStep = Math.min(0.036, 0.11 / Math.max(1, cardCount));
      for (let i = 0; i < cardCount; i++) {
        const c = parts.innerCards[i];
        const slot = cardCount === 1 ? 0 : (i - center) / Math.max(1, center);
        const tgt = worldTargets[i];
        const slideOutT = easeOutQuart(clamp((p - 0.20 - i * staggerStep) / 0.34));
        c.visible = true;

        const ex = slot * slideOutT * 0.34;
        const ey = -0.03 + slideOutT * 1.02;
        const ez = -0.035 + i * 0.022 + slideOutT * 0.54;
        const es = 0.90 + slideOutT * 0.08;
        const erz = -slot * slideOutT * 0.07;

        c.position.set(lerp(ex, tgt.x, toTargetT), lerp(ey, tgt.y, toTargetT), lerp(ez, tgt.z, toTargetT));
        c.rotation.set(0, 0, lerp(erz, tgt.rz, toTargetT));
        c.scale.setScalar(lerp(es, tgt.scale, toTargetT));
      }
    }
  }

  function triggerOpen() {
    if (opening || !visible || !parts) return;
    opening = true;
    openStartProgress = animProgress;
    openStartMs = performance.now();
    const baseDur = VESSEL_CONFIG[activeTheme]?.openDurationMs || 1280;
    openDurationMs = Math.max(660, baseDur * (1 - openStartProgress * 0.52));
    syncSize(true);
    document.documentElement.dataset.vesselOpening = '1';
    onOpenStart?.(activeTheme);
  }

  function finishHandoffNow() {
    applyVesselPose(1, 0);
    const projectedCards = projectInnerCardsToScreen();
    const completedTheme = activeTheme;

    visible = false;
    opening = false;
    rafId = 0;
    document.documentElement.dataset.vesselOpening = '0';
    renderer.clear();
    canvas.style.display = 'none';
    canvas.classList.add('is-hidden');

    onOpened?.(completedTheme, projectedCards);
  }

  function tick(now) {
    if (!visible) {
      rafId = 0;
      return;
    }
    const dt = Math.min(0.05, Math.max(0.001, (now - lastFrameMs) / 1000));
    lastFrameMs = now;

    if (enterProgress < 1) {
      enterProgress = clamp((now - enterStartMs) / enterDurationMs);
      if (opening) enterProgress = Math.min(1, enterProgress + dt * 3.5);
    }

    if (opening) {
      const t = clamp((now - openStartMs) / openDurationMs);
      animProgress = openStartProgress + (1 - openStartProgress) * t;
      if (t >= 1) {
        finishHandoffNow();
        return;
      }
    } else {
      animProgress += (manualProgress - animProgress) * Math.min(1, dt * 11);
    }

    applyVesselPose(animProgress, dt);
    renderer.render(scene, camera);
    rafId = requestAnimationFrame(tick);
  }

  window.addEventListener('resize', () => {
    if (visible) syncSize(true);
  });

  canvas.addEventListener('pointermove', (e) => {
    const r = canvas.getBoundingClientRect();
    ptrX = ((e.clientX - r.left) / Math.max(1, r.width) - 0.5) * 2;
    ptrY = ((e.clientY - r.top) / Math.max(1, r.height) - 0.5) * 2;
    if (!dragging || opening) return;
    const dx = e.clientX - dragStartX;
    const dy = dragStartY - e.clientY;
    const dist = activeTheme === 'rhine' ? Math.max(dx, dy) : Math.max(dy, Math.abs(dx) * 0.65);
    if (Math.abs(dx) > 8 || Math.abs(dy) > 8) dragMoved = true;
    const threshold = Math.min(r.width, r.height) * (activeTheme === 'apple' ? 0.34 : 0.28);
    manualProgress = clamp(dist / Math.max(120, threshold)) * 0.48;
    onProgress?.(manualProgress / 0.48);
    if (manualProgress >= 0.44) {
      dragging = false;
      triggerOpen();
    }
  });

  canvas.addEventListener('pointerdown', (e) => {
    if (!visible || !parts || opening) return;
    dragging = true;
    dragMoved = false;
    dragStartX = e.clientX;
    dragStartY = e.clientY;
    try { canvas.setPointerCapture(e.pointerId); } catch {}
  });

  const endDrag = (e) => {
    if (!dragging) return;
    dragging = false;
    try { canvas.releasePointerCapture(e.pointerId); } catch {}
    if (opening) return;
    if (!dragMoved || manualProgress >= 0.22) {
      triggerOpen();
    } else {
      manualProgress = 0;
      onProgress?.(0);
    }
  };
  canvas.addEventListener('pointerup', endDrag);
  canvas.addEventListener('pointercancel', endDrag);

  let generation = 0;
  async function mount(themeKey) {
    const token = ++generation;
    if (rafId) cancelAnimationFrame(rafId);
    rafId = 0;
    if (!VESSEL_CONFIG[themeKey]) {
      unmount();
      return false;
    }
    ensureEnvironment();
    const cfg = VESSEL_CONFIG[themeKey];
    activeTheme = themeKey;
    manualProgress = 0;
    openStartProgress = 0;
    animProgress = 0;
    opening = false;
    dragging = false;
    document.documentElement.dataset.vesselOpening = '0';

    if (activeRoot) {
      scene.remove(activeRoot);
      activeRoot = null;
      parts = null;
    }

    renderer.toneMappingExposure = cfg.exposure;
    camera.position.set(0, 0, cfg.camZ || 5.8);
    camera.lookAt(0, 0, 0);
    keyLight.color.setHex(cfg.keyColor);
    keyLight.intensity = cfg.keyIntensity;
    rimLight.color.setHex(cfg.rimColor);
    rimLight.intensity = cfg.rimIntensity;
    hemi.intensity = cfg.ambientIntensity;

    canvas.style.display = '';
    canvas.style.opacity = '1';
    canvas.classList.remove('is-hidden');
    visible = true;
    lastFrameMs = performance.now();

    const raw = await loadModel(themeKey);
    if (token !== generation || !raw || activeTheme !== themeKey) return false;

    const alreadyCompiled = builtCache.has(themeKey);
    parts = buildOrGetVessel(themeKey, raw);
    resetVesselVisuals(parts);
    activeRoot = parts.wrapper;
    scene.add(activeRoot);
    syncSize(true);

    // Pre-compile all shaders ONCE on first mount so mid-animation fade NEVER stutters!
    if (!alreadyCompiled) {
      renderer.compile(scene, camera);
    }

    enterStartMs = performance.now();
    enterProgress = prefersReducedMotion ? 1 : 0;
    lastFrameMs = enterStartMs;
    applyVesselPose(0, 0);
    renderer.render(scene, camera);

    if (!rafId) rafId = requestAnimationFrame(tick);
    return true;
  }

  function unmount() {
    generation++;
    visible = false;
    activeTheme = null;
    opening = false;
    dragging = false;
    document.documentElement.dataset.vesselOpening = '0';
    if (rafId) {
      cancelAnimationFrame(rafId);
      rafId = 0;
    }
    if (activeRoot) {
      scene.remove(activeRoot);
      activeRoot = null;
      parts = null;
    }
    canvas.style.display = 'none';
    canvas.classList.add('is-hidden');
    canvas.style.opacity = '';
    renderer.clear();
  }

  function getHint(themeKey) {
    return VESSEL_CONFIG[themeKey]?.hint || '';
  }

  return {
    isSupported: (themeKey) => Boolean(VESSEL_CONFIG[themeKey]),
    isReady: () => Boolean(parts && activeRoot),
    mount,
    unmount,
    dispose() {
      // Only on final page exit. Theme switches still reuse the GPU caches.
      unmount();
      builtCache.clear();
      gltfCache.clear();
      renderer.dispose();
      renderer.forceContextLoss();
    },
    triggerOpen,
    getHint,
    renderAtProgress(p, enterP = 1) {
      if (!parts || !activeRoot) return;
      if (rafId) {
        cancelAnimationFrame(rafId);
        rafId = 0;
      }
      enterProgress = clamp(enterP, 0, 1);
      opening = p > 0;
      animProgress = clamp(p, 0, 1);
      syncSize(true);
      applyVesselPose(animProgress, 0);
      renderer.render(scene, camera);
    },
  };
}
