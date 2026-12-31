// Reopening the iframe must not give Chromium a fresh transfer-cache entry
// for each 1920×1080 backdrop. Only the picker page owns the two sources.
export function createStagePainter() {
  const sources = new Map<string, HTMLImageElement>();

  return (stage: Document) => {
    const slots = stage.querySelectorAll<HTMLImageElement>('.stage-backdrop > img[data-src]');
    if (!slots.length) return;
    const surfaces: HTMLCanvasElement[] = [];
    let closed = false;
    stage.defaultView?.addEventListener('pagehide', (event) => {
      if (event.persisted) return;
      closed = true;
      for (const surface of surfaces) surface.width = 0;
    });

    async function paint(original: HTMLImageElement) {
      const src = original.dataset.src;
      if (!src) return;
      const url = new URL(src, stage.baseURI).href;
      delete original.dataset.src;
      let image = sources.get(url);
      if (!image) {
        image = new Image();
        image.src = url;
        sources.set(url, image);
      }
      try {
        if (!image.complete || !image.naturalWidth) await image.decode();
        if (closed || !original.isConnected) return;
        const surface = stage.createElement('canvas');
        surface.className = original.className;
        surface.width = image.naturalWidth;
        surface.height = image.naturalHeight;
        const ctx = surface.getContext('2d', { alpha: false });
        if (!ctx) {
          original.src = url;
          return;
        }
        ctx.drawImage(image, 0, 0);
        surface.addEventListener('contextlost', () => {
          if (closed || !surface.isConnected) return;
          original.src = url;
          surface.replaceWith(original);
          surface.width = 0;
        }, { once: true });
        original.replaceWith(surface);
        surfaces.push(surface);
      } catch {
        if (sources.get(url) === image) sources.delete(url);
        if (!closed && original.isConnected) original.src = url;
      }
    }

    for (const img of slots) void paint(img);
  };
}
