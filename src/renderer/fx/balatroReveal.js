import * as T from 'three';

/**
 * Balatro-Authentic Booster Pack Reveal (learned directly from D:\AI\Balatro shaders + video!)
 * - WebGL background: swirling pixelated vortex (shifts from teal-green to blazing amber-orange on rip)
 * - WebGL booster pack mesh:
 *   1) Real booster.fs holographic foil-wrinkle shader (5-wave diagonal metallic sheen + crinkle ridges)
 *   2) Real dissolve_mask pixelated organic burn-dissolve with glowing orange/white burn borders
 *   3) Perspective hover tilt + elastic swell/shake before explosive pop
 * - 2D pixel overlay: floating background embers + Balatro's signature big white/gold square burst
 *   followed by 3 crisp pixel Poker card backs fanning out!
 */

const clamp = (v, lo = 0, hi = 1) => (v < lo ? lo : v > hi ? hi : v);
const ramp = (x, a, b) => clamp((x - a) / (b - a));
const smooth = (t) => t * t * (3 - 2 * t);
const outBack = (t) => {
  const c1 = 1.70158;
  const c3 = c1 + 1;
  return 1 + c3 * Math.pow(clamp(t) - 1, 3) + c1 * Math.pow(clamp(t) - 1, 2);
};

const STEAM_SVG_PATH =
  'M11.979 0C5.678 0 .511 4.86.022 11.037l6.432 2.658a3.387 3.387 0 0 1 1.912-.59c.064 0 .127.003.19.008l2.861-4.142V8.91a4.528 4.528 0 0 1 4.524-4.524 4.528 4.528 0 0 1 4.524 4.524 4.528 4.528 0 0 1-4.524 4.525h-.105l-4.076 2.911c0 .052.004.105.004.159 0 1.875-1.515 3.396-3.39 3.396-1.635 0-3.016-1.173-3.331-2.727L.436 15.27C1.862 20.307 6.486 24 11.979 24c6.627 0 11.999-5.373 11.999-12S18.606 0 11.979 0zM7.54 18.21l-1.473-.61c.262.543.714.999 1.314 1.25 1.297.539 2.793-.076 3.332-1.375.263-.63.264-1.319.005-1.949s-.75-1.121-1.377-1.383c-.624-.26-1.29-.249-1.878-.03l1.523.63c.956.4 1.409 1.5 1.009 2.455-.397.957-1.497 1.41-2.454 1.012H7.54zm11.415-9.303a3.015 3.015 0 0 0-3.015-3.015 3.015 3.015 0 0 0-3.015 3.015 3.015 3.015 0 0 0 3.015 3.015 3.015 3.015 0 0 0 3.015-3.015zm-5.273-.005c0-1.252 1.013-2.266 2.265-2.266 1.249 0 2.266 1.014 2.266 2.266 0 1.251-1.017 2.265-2.266 2.265-1.253 0-2.265-1.014-2.265-2.265z';

function drawPixelSteam(ctx, cx, cy, sizePx, gridSize, color) {
  const tc = document.createElement('canvas');
  tc.width = gridSize;
  tc.height = gridSize;
  const tg = tc.getContext('2d');
  tg.scale(gridSize / 24, gridSize / 24);
  tg.fillStyle = color;
  tg.fill(new Path2D(STEAM_SVG_PATH));
  const img = tg.getImageData(0, 0, gridSize, gridSize);
  const d = img.data;
  const cr = parseInt(color.slice(1, 3), 16);
  const cg = parseInt(color.slice(3, 5), 16);
  const cb = parseInt(color.slice(5, 7), 16);
  for (let i = 0; i < d.length; i += 4) {
    if (d[i + 3] >= 115) {
      d[i] = cr; d[i + 1] = cg; d[i + 2] = cb; d[i + 3] = 255;
    } else {
      d[i + 3] = 0;
    }
  }
  tg.putImageData(img, 0, 0);
  ctx.imageSmoothingEnabled = false;
  ctx.drawImage(tc, Math.round(cx - sizePx * 0.5), Math.round(cy - sizePx * 0.5), sizePx, sizePx);
}

function createPixelPackTexture() {
  const c = document.createElement('canvas');
  c.width = 142;
  c.height = 190;
  const g = c.getContext('2d');
  g.imageSmoothingEnabled = false;

  // Metallic silver/gold serrated top & bottom crimps (matching Balatro pack silhouette)
  for (let x = 6; x < 136; x += 4) {
    g.fillStyle = (x / 4) % 2 === 0 ? '#eef2f7' : '#aeb8c7';
    g.fillRect(x, 2, 3, 14);
    g.fillRect(x, 174, 3, 14);
    g.fillStyle = '#6c7788';
    g.fillRect(x + 3, 4, 1, 12);
    g.fillRect(x + 3, 174, 1, 12);
  }
  // Horizontal crimp heat-seal line
  g.fillStyle = '#ffffff';
  g.fillRect(6, 16, 130, 3);
  g.fillRect(6, 171, 130, 3);

  // Outer pixel ink frame
  g.fillStyle = '#161922';
  g.fillRect(6, 19, 130, 152);

  // Rich crimson-to-purple-blue Balatro booster pouch gradient bands (pixel-stepped)
  const bands = ['#c92a2a', '#d93b38', '#e8593a', '#d93b38', '#9c2542', '#3b2c66', '#1e3a6e'];
  for (let y = 0; y < 144; y += 6) {
    g.fillStyle = bands[Math.floor((y / 144) * bands.length) % bands.length];
    g.fillRect(10, 23 + y, 122, 6);
  }

  // Diagonal holographic foil stripes baked into base artwork
  g.fillStyle = 'rgba(255, 255, 255, 0.14)';
  for (let i = -140; i < 200; i += 14) {
    for (let d = 0; d < 120; d += 2) {
      const px = 10 + d;
      const py = 23 + i + d;
      if (py >= 23 && py < 165) g.fillRect(px, py, 4, 4);
    }
  }

  // Ornate gold inner border
  g.fillStyle = '#ffd452';
  g.fillRect(14, 27, 114, 136);
  g.fillStyle = '#22283a';
  g.fillRect(18, 31, 106, 128);

  // Starburst behind center emblem
  g.fillStyle = '#2f3b5c';
  for (let i = 0; i < 8; i++) {
    const ang = (i / 8) * Math.PI * 2;
    for (let r = 8; r < 42; r += 3) {
      g.fillRect(Math.round(71 + Math.cos(ang) * r), Math.round(76 + Math.sin(ang) * r), 4, 4);
    }
  }

  // Center pixel Steam medallion crest
  g.fillStyle = '#161922';
  g.fillRect(43, 48, 56, 56);
  g.fillStyle = '#ffd452';
  g.fillRect(45, 50, 52, 52);
  g.fillStyle = '#161922';
  g.fillRect(47, 52, 48, 48);
  drawPixelSteam(g, 71, 76, 40, 20, '#ffd452');

  // Classic Balatro red-bordered ribbon banner ("STEAM PACK")
  g.fillStyle = '#161922';
  g.fillRect(16, 114, 110, 34);
  g.fillStyle = '#fe5f55';
  g.fillRect(20, 118, 102, 26);
  g.fillStyle = '#ffffff';
  g.font = '900 16px "Consolas", monospace';
  g.textAlign = 'center';
  g.fillText('STEAM', 71, 133);
  g.fillStyle = '#ffd452';
  g.font = '900 10px "Consolas", monospace';
  g.fillText('BOOSTER PACK', 71, 143);

  // Glossy vertical foil highlight streaks on sides (like Balatro's plastic wrapper)
  g.fillStyle = 'rgba(255,255,255,0.22)';
  g.fillRect(14, 22, 6, 146);
  g.fillRect(122, 22, 4, 146);

  const tex = new T.CanvasTexture(c);
  tex.magFilter = T.NearestFilter;
  tex.minFilter = T.NearestFilter;
  tex.colorSpace = T.SRGBColorSpace;
  return tex;
}

function createPokerBackCanvas() {
  const pb = document.createElement('canvas');
  pb.width = 71;
  pb.height = 95;
  const g = pb.getContext('2d');
  g.imageSmoothingEnabled = false;
  g.fillStyle = '#14171f';
  g.fillRect(0, 0, 71, 95);
  g.fillStyle = '#f8f5ed';
  g.fillRect(2, 2, 67, 91);
  g.fillStyle = '#d13434';
  g.fillRect(6, 6, 59, 83);
  g.fillStyle = '#f5c242';
  g.fillRect(8, 8, 55, 79);
  g.fillStyle = '#b52222';
  g.fillRect(10, 10, 51, 75);
  // Crisp diamond lattice
  g.fillStyle = '#f5c242';
  for (let y = 14; y < 80; y += 8) {
    for (let x = 14; x < 56; x += 8) {
      g.fillRect(x, y, 2, 2);
      g.fillRect(x - 2, y + 2, 2, 2);
      g.fillRect(x + 2, y + 2, 2, 2);
      g.fillRect(x, y + 4, 2, 2);
    }
  }
  // Crisp crimson center medallion + pixel Steam emblem
  g.fillStyle = '#b52222';
  g.fillRect(19, 31, 33, 33);
  drawPixelSteam(g, 35.5, 47.5, 24, 16, '#fffaf0');
  return pb;
}

export function createBalatroReveal(canvas, overlay) {
  const scene = new T.Scene();
  const cam = new T.PerspectiveCamera(34, 1, 0.1, 50);
  cam.position.set(0, 0, 6.2);

  const renderer = new T.WebGLRenderer({
    canvas,
    alpha: true,
    antialias: false,
    powerPreference: 'low-power',
  });

  // 1) Swirling pixelated vortex background (shifts from teal-green -> fiery amber-orange on rip!)
  const bgUniforms = {
    uTime: { value: 0 },
    uSpin: { value: 0.7 },
    uShift: { value: 0 },
    uRes: { value: new T.Vector2(1280, 800) },
    uAlpha: { value: 1.0 },
  };

  const bgMat = new T.ShaderMaterial({
    uniforms: bgUniforms,
    transparent: true,
    depthWrite: false,
    vertexShader: `
      varying vec2 vUv;
      void main() {
        vUv = uv;
        gl_Position = vec4(position.xy, 0.0, 1.0);
      }
    `,
    fragmentShader: `
      uniform float uTime;
      uniform float uSpin;
      uniform float uShift;
      uniform vec2 uRes;
      uniform float uAlpha;
      varying vec2 vUv;

      void main() {
        float pxSize = length(uRes) / 380.0;
        vec2 sc = floor(gl_FragCoord.xy / pxSize) * pxSize;
        vec2 uv = (sc - 0.5 * uRes) / length(uRes);
        float len = length(uv);

        float angle = atan(uv.y, uv.x) + uTime * 0.25 - 12.0 * (uSpin * len + (1.0 - uSpin));
        uv = vec2(len * cos(angle), len * sin(angle)) * 25.0;

        vec2 uv2 = vec2(uv.x + uv.y);
        float sp = uTime * 1.55;
        for (int i = 0; i < 4; i++) {
          uv2 += sin(max(uv.x, uv.y)) + uv;
          uv += 0.5 * vec2(cos(5.112 + 0.353 * uv2.y + sp * 0.131), sin(uv2.x - 0.113 * sp));
          uv -= cos(uv.x + uv.y) - sin(uv.x * 0.711 - uv.y);
        }

        float paint = clamp(length(uv) * 0.04, 0.0, 2.0);
        float c1 = max(0.0, 1.0 - 1.55 * abs(1.0 - paint));
        float c2 = max(0.0, 1.0 - 1.55 * abs(paint));
        float c3 = 1.0 - min(1.0, c1 + c2);

        // Shift from Balatro shop felt teal -> fiery amber-orange opening swirl (matching video!)
        vec3 col1 = mix(vec3(0.18, 0.44, 0.38), vec3(0.95, 0.62, 0.12), uShift);
        vec3 col2 = mix(vec3(0.09, 0.28, 0.25), vec3(0.76, 0.24, 0.06), uShift);
        vec3 col3 = mix(vec3(0.07, 0.14, 0.14), vec3(0.16, 0.08, 0.04), uShift);
        vec3 col = col1 * c1 + col2 * c2 + col3 * c3;

        float scan = 0.94 + 0.06 * sin(gl_FragCoord.y * 1.5);
        float vig = 1.0 - smoothstep(0.32, 0.95, length(vUv - 0.5) * 1.45);
        gl_FragColor = vec4(col * scan * (0.72 + 0.28 * vig), uAlpha);
      }
    `,
  });
  const bgQuad = new T.Mesh(new T.PlaneGeometry(2, 2), bgMat);
  bgQuad.frustumCulled = false;
  bgQuad.renderOrder = -10;
  scene.add(bgQuad);

  // 2) Authentic Balatro Booster Pack Mesh with booster.fs foil-wrinkle + dissolve_mask shader!
  const packTex = createPixelPackTexture();
  const packUniforms = {
    uMap: { value: packTex },
    uTime: { value: 0 },
    uBooster: { value: new T.Vector2(0, 0) },
    uDissolve: { value: 0 },
  };

  const packMat = new T.ShaderMaterial({
    uniforms: packUniforms,
    transparent: true,
    side: T.DoubleSide,
    vertexShader: `
      varying vec2 vUv;
      void main() {
        vUv = uv;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: `
      uniform sampler2D uMap;
      uniform float uTime;
      uniform vec2 uBooster;
      uniform float uDissolve;
      varying vec2 vUv;

      void main() {
        vec4 tex = texture2D(uMap, vUv);
        if (tex.a < 0.05) discard;

        vec2 uv = vUv;
        float low = min(tex.r, min(tex.g, tex.b));
        float high = max(tex.r, max(tex.g, tex.b));
        float delta = max(high - low, low * 0.7);

        // Authentic Balatro booster.fs 5-wave diagonal foil crinkle & holographic sheen!
        float br = uBooster.x;
        float fac  = 0.8 + 0.9 * sin(13.0 * uv.x + 5.32 * uv.y + br * 12.0 + cos(br * 5.3 + uv.y * 4.2 - uv.x * 4.0));
        float fac2 = 0.5 + 0.5 * sin(10.0 * uv.x + 2.32 * uv.y + br * 5.0 - cos(br * 2.3 + uv.x * 8.2));
        float fac3 = 0.5 + 0.5 * sin(12.0 * uv.x + 6.32 * uv.y + br * 6.111 + sin(br * 5.3 + uv.y * 3.2));
        float fac4 = 0.5 + 0.5 * sin(4.0 * uv.x + 2.32 * uv.y + br * 8.111 + sin(br * 1.3 + uv.y * 13.2));
        float fac5 = sin(8.0 * uv.x + 5.32 * uv.y + br * 12.0 + cos(br * 5.3 + uv.y * 4.2 - uv.x * 4.0));

        float maxfac = 0.55 * max(max(fac, max(fac2, max(fac3, 0.0))) + (fac + fac2 + fac3 * fac4), 0.0);

        // Foil wrinkle specular + rainbow chromatic shift across the pack wrapper
        vec3 foil = tex.rgb * 0.72 + vec3(0.18, 0.16, 0.34);
        foil.r = foil.r - delta * 0.45 + delta * maxfac * (0.48 + fac5 * 0.08);
        foil.g = foil.g - delta * 0.45 + delta * maxfac * (0.46 - fac5 * 0.14);
        foil.b = foil.b - delta * 0.45 + delta * maxfac * 0.52;
        vec3 col = mix(tex.rgb, foil, 0.62);

        // Authentic Balatro dissolve_mask: pixelated organic burn-dissolve from edges & field!
        if (uDissolve > 0.001) {
          float adj = (uDissolve * uDissolve * (3.0 - 2.0 * uDissolve)) * 1.06 - 0.02;
          float t = uTime * 10.0 + 2003.0;
          vec2 fuv = floor(uv * vec2(71.0, 95.0)) / 95.0;
          vec2 sc = (fuv - 0.5) * 2.3 * 95.0;

          vec2 p1 = sc + 50.0 * vec2(sin(-t / 143.63), cos(-t / 99.43));
          vec2 p2 = sc + 50.0 * vec2(cos( t / 53.15),  cos( t / 61.45));
          vec2 p3 = sc + 50.0 * vec2(sin(-t / 87.53),  sin(-t / 49.0));
          float field = (1.0 + (
            cos(length(p1) / 19.48) +
            sin(length(p2) / 33.15) * cos(p2.y / 15.73) +
            cos(length(p3) / 27.19) * sin(p3.x / 21.92)
          )) * 0.5;

          float res = (0.5 + 0.5 * cos(adj / 82.6 + (field - 0.5) * 3.14159))
            - (uv.x > 0.8 ? (uv.x - 0.8) * (5.0 + 5.0 * uDissolve) : 0.0) * uDissolve
            - (uv.y > 0.8 ? (uv.y - 0.8) * (5.0 + 5.0 * uDissolve) : 0.0) * uDissolve
            - (uv.x < 0.2 ? (0.2 - uv.x) * (5.0 + 5.0 * uDissolve) : 0.0) * uDissolve
            - (uv.y < 0.2 ? (0.2 - uv.y) * (5.0 + 5.0 * uDissolve) : 0.0) * uDissolve;

          if (res <= adj) discard;
          // Glowing fiery orange + white burn edges (matching Balatro video 00:05.500!)
          float edgeBand = 0.72 * (0.5 - abs(adj - 0.5));
          if (res < adj + edgeBand * 0.55) {
            col = vec3(1.0, 0.96, 0.84);
          } else if (res < adj + edgeBand) {
            col = vec3(1.0, 0.48, 0.10);
          }
        }

        gl_FragColor = vec4(col, tex.a);
      }
    `,
  });

  const packMesh = new T.Mesh(new T.PlaneGeometry(1.78, 2.38), packMat);
  scene.add(packMesh);

  // 3) 2D Pixel Overlay: Floating embers + Big White/Gold Square Explosion + 3 Poker Card Backs
  const pokerBack = createPokerBackCanvas();
  const fx = overlay.getContext('2d');
  const ptr = { x: 0, y: 0 };
  const smoothPtr = { x: 0, y: 0 };

  const burstSquares = Array.from({ length: 68 }, (_, i) => ({
    ang: (i / 68) * Math.PI * 2 + ((i * 19) % 10) * 0.04,
    spd: 85 + ((i * 53) % 280),
    sz: 12 + (i % 4) * 9,
    rotSpd: ((i % 2 === 0 ? 1 : -1) * (1.2 + (i % 5) * 0.5)),
    col: i % 5 === 0 ? '#ffd452' : i % 7 === 0 ? '#fe5f55' : '#ffffff',
  }));

  const bgEmbers = Array.from({ length: 34 }, (_, i) => ({
    x: ((i * 37) % 100) / 100,
    y: ((i * 61) % 100) / 100,
    sz: 6 + (i % 3) * 4,
    spd: 0.08 + (i % 5) * 0.03,
  }));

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
    bgUniforms.uRes.value.set(w * d, h * d);
    overlay.width = Math.round(w * d);
    overlay.height = Math.round(h * d);
    fx.setTransform(d, 0, 0, d, 0, 0);
    fx.imageSmoothingEnabled = false;
  }

  function frame(time, delay) {
    syncSize();
    smoothPtr.x += (ptr.x - smoothPtr.x) * 0.16;
    smoothPtr.y += (ptr.y - smoothPtr.y) * 0.16;

    const t = time - delay;
    const enter = outBack(ramp(time, 0, 0.45));
    const swellT = ramp(t, 0, 0.36);
    const dissolveT = smooth(Math.max(pullProgress * 0.45, ramp(t, 0.22, 0.96)));
    const burstT = ramp(t, 0.86, 1.72);
    const fadeOut = ramp(t, 1.65, 2.08);

    // Update WebGL vortex & booster shader uniforms
    bgUniforms.uTime.value = time;
    bgUniforms.uSpin.value = 0.65 + smooth(ramp(t, 0, 0.85)) * 1.1;
    bgUniforms.uShift.value = smooth(ramp(t, -0.05, 0.55));
    bgUniforms.uAlpha.value = 1 - fadeOut;

    packUniforms.uTime.value = time;
    packUniforms.uBooster.value.set(time * 0.42 + smoothPtr.x * 1.4, smoothPtr.y);
    packUniforms.uDissolve.value = dissolveT;

    // Elastic Balatro swell + frantic pre-pop wobble
    const shake = dissolveT > 0.05 && dissolveT < 0.95 ? Math.sin(time * 68) * 0.09 * dissolveT : 0;
    const sc = enter * (1 + swellT * 0.16 - dissolveT * 0.08);
    packMesh.scale.set(sc * (1 + Math.sin(time * 18) * 0.03 * swellT), sc * (1 - Math.sin(time * 18) * 0.03 * swellT), 1);
    packMesh.position.set(shake, Math.sin(time * 3.1) * 0.08, 0);
    packMesh.rotation.y = smoothPtr.x * 0.62 + Math.sin(time * 2.4) * 0.18;
    packMesh.rotation.x = -smoothPtr.y * 0.38;
    packMesh.rotation.z = Math.sin(time * 4.5) * 0.065 + shake * 0.6;
    packMesh.visible = dissolveT < 0.99;

    renderer.render(scene, cam);

    // 2D Pixel Particles & Poker Card Back Fan
    fx.clearRect(0, 0, W, H);
    fx.imageSmoothingEnabled = false;
    const cx = W * 0.5;
    const cy = H * 0.48;
    const scale = Math.min(W, H) / 360;

    // Drifting ambient pixel embers during vortex shift
    if (bgUniforms.uShift.value > 0.05 && fadeOut < 0.98) {
      fx.save();
      fx.globalAlpha = bgUniforms.uShift.value * (1 - fadeOut) * 0.65;
      for (const e of bgEmbers) {
        const ey = ((e.y - time * e.spd) % 1 + 1) % 1;
        fx.fillStyle = e.sz > 10 ? '#ffd452' : '#fe5f55';
        fx.fillRect(Math.round(e.x * W), Math.round(ey * H), e.sz, e.sz);
      }
      fx.restore();
    }

    // Iconic Balatro Big White/Gold Square Explosion (matching video 00:06.000 & 00:12.000!)
    if (burstT > 0) {
      const puffAlpha = 1 - smooth(ramp(burstT, 0.25, 0.78));
      if (puffAlpha > 0.01) {
        fx.save();
        fx.globalAlpha = puffAlpha;
        for (const s of burstSquares) {
          const d = s.spd * Math.pow(burstT, 0.55);
          const sx = cx + Math.cos(s.ang) * d;
          const sy = cy + Math.sin(s.ang) * d;
          const curSz = s.sz * (1.25 - burstT * 0.85);
          if (curSz > 1) {
            fx.save();
            fx.translate(Math.round(sx), Math.round(sy));
            fx.rotate(burstT * s.rotSpd);
            fx.fillStyle = s.col;
            fx.fillRect(-curSz / 2, -curSz / 2, curSz, curSz);
            fx.restore();
          }
        }
        fx.restore();
      }

      // NOTE: Removed duplicate 2D canvas poker card backs!
      // The REAL interactive 2:3 DOM cards (wearing pixel Poker backs in Balatro mode)
      // now burst straight out of this explosion cloud and flip in place with zero hard cut.
    }
  }

  function dispose() {
    packTex.dispose();
    bgQuad.geometry.dispose();
    bgMat.dispose();
    packMesh.geometry.dispose();
    packMat.dispose();
    renderer.dispose();
    renderer.forceContextLoss();
  }

  syncSize();
  return {
    ptr,
    // Signal app.js to launch the real pixel Poker-backed DOM cards right out of the pixel pop!
    emergeAt: 0.88,
    durationAfterDelay: 1.48,
    pull(p) {
      pullProgress = clamp(p);
    },
    frame,
    dispose,
  };
}
