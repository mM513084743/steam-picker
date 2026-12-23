/**
 * Theme Switch Ripple Transition
 * Directly adapted from interaction/theme-switch-moves/PaletteThemeRipple.tsx
 * (video-shotcraft / 面板涟漪换肤.vmg, Apache-2.0 — see vendor/video-shotcraft/LICENSE
 * and vendor/panel-ripple/work/LICENSE.upstream).
 *
 * Uses native View Transitions API (radial clip-path reveal from the clicked button)
 * paired with the exact dual-ring white-hot + accent halo ripple & origin flash dot.
 */

const THEME_ACCENTS = {
  forest:   '#F5BE5B',
  prism:    '#6CE5FF',
  balatro:  '#FF4D4F',
  endfield: '#FFFA00',
  rhine:    '#F26D21',
  apple:    '#5AC8FA',
};

let activeRingLayer = null;

function clearRingLayer() {
  if (activeRingLayer) {
    activeRingLayer.remove();
    activeRingLayer = null;
  }
}

function spawnRippleRings(ox, oy, maxR, accent) {
  clearRingLayer();

  const layer = document.createElement('div');
  layer.className = 'theme-ripple-layer';
  layer.setAttribute('aria-hidden', 'true');
  layer.style.setProperty('--ripple-x', `${ox}px`);
  layer.style.setProperty('--ripple-y', `${oy}px`);
  layer.style.setProperty('--ripple-r', `${Math.ceil(maxR)}px`);
  layer.style.setProperty('--ripple-accent', accent);

  const dot = document.createElement('div');
  dot.className = 'theme-ripple-dot';

  const echo = document.createElement('div');
  echo.className = 'theme-ripple-ring is-echo';

  const main = document.createElement('div');
  main.className = 'theme-ripple-ring is-main';

  layer.append(dot, echo, main);
  document.body.appendChild(layer);
  activeRingLayer = layer;

  // Remove the origin flash dot immediately once the ring starts expanding
  window.setTimeout(() => dot.remove(), 140);

  window.setTimeout(() => {
    if (activeRingLayer === layer) clearRingLayer();
  }, 620);
}

/**
 * Trigger a circular expanding ripple theme transition centered on `triggerEl`.
 * @param {string} theme
 * @param {HTMLElement | null} triggerEl
 * @param {() => void} applyTheme
 * @param {boolean} reducedMotion
 */
export function runThemeRipple(theme, triggerEl, applyTheme, reducedMotion = false) {
  if (reducedMotion) {
    applyTheme();
    return;
  }

  const vw = window.innerWidth || 1440;
  const vh = window.innerHeight || 900;
  let ox = vw * 0.5;
  let oy = vh * 0.5;
  if (triggerEl && typeof triggerEl.getBoundingClientRect === 'function') {
    const r = triggerEl.getBoundingClientRect();
    ox = r.left + r.width * 0.5;
    oy = r.top + r.height * 0.5;
  }

  const dx = Math.max(ox, vw - ox);
  const dy = Math.max(oy, vh - oy);
  const maxR = Math.hypot(dx, dy) * 1.06;
  const accent = THEME_ACCENTS[theme] || '#F5BE5B';

  const supportsVT = typeof document.startViewTransition === 'function';
  if (!supportsVT) {
    applyTheme();
    spawnRippleRings(ox, oy, maxR, accent);
    return;
  }

  document.documentElement.style.setProperty('--vt-ripple-x', `${ox}px`);
  document.documentElement.style.setProperty('--vt-ripple-y', `${oy}px`);
  document.documentElement.style.setProperty('--vt-ripple-r', `${Math.ceil(maxR)}px`);

  // Mount ripple rings BEFORE starting View Transition so the top-layer
  // theme-ripple-overlay group renders crisp glowing rings ON TOP of the reveal edge.
  spawnRippleRings(ox, oy, maxR, accent);

  const transition = document.startViewTransition(() => {
    applyTheme();
  });

  transition.ready
    .then(() => {
      document.documentElement.animate(
        {
          clipPath: [
            `circle(0px at ${ox}px ${oy}px)`,
            `circle(${Math.ceil(maxR)}px at ${ox}px ${oy}px)`,
          ],
          transform: ['scale(1.028)', 'scale(1)'],
        },
        {
          duration: 640,
          easing: 'cubic-bezier(0.16, 1, 0.3, 1)',
          pseudoElement: '::view-transition-new(root)',
        },
      );
    })
    .catch(() => {});
}
