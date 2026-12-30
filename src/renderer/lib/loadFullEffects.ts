// Classic vendor scripts share globals and must run in this order. The lazy
// workspace resolves only once, before theme canvases mount for the first time.
export function loadFullEffects() {
  return Promise.all([
    'arknights-pass/codes.js',
    'arknights-pass/presets.js',
    'arknights-pass/renderer.js',
    'liquid-glass/liquid-glass.js',
  ].map(path => new Promise<void>(resolve => {
    const script = document.createElement('script');
    script.async = false;
    script.src = './fx-assets/' + path;
    script.onload = script.onerror = () => resolve(); // Both themes already have a static fallback.
    document.head.appendChild(script);
  })));
}
