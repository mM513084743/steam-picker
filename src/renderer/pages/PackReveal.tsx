import { useEffect, useRef } from 'react';

export function PackReveal({
  skin,
  finish,
  slow,
}: {
  skin: 'forest' | 'prism';
  finish: (v: false) => void;
  slow: boolean;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const el = dialog.current!;
    el.showModal();
    let closed = false,
      id = 0,
      scene: ReturnType<typeof import('./packScene').createPack> | undefined;
    const timeout = window.setTimeout(() => finish(false), 3500);
    let delay = slow ? 0.85 : 0.38,
      origin: number | undefined;
    el.onpointerdown = (e) => {
      origin = e.clientX;
    };
    el.onpointermove = (e) => {
      if (!scene) return;
      const r = el.getBoundingClientRect();
      scene.ptr.x = (e.clientX - r.left) / r.width - 0.5;
      scene.ptr.y = (e.clientY - r.top) / r.height - 0.5;
      if (origin !== undefined && e.buttons) scene.pull(Math.max(0, e.clientX - origin) / (r.height * 0.37));
    };
    import('./packScene')
      .then(({ createPack }) => {
        if (closed) return;
        const [canvas, overlay] = Array.from(el.querySelectorAll('canvas'));
        scene = createPack(canvas, overlay, skin);
        scene.frame(0, delay);
        el.dataset.ready = 'true';
        const start = performance.now();
        function frame(now: number) {
          if (closed) return;
          const t = (now - start) / 1000;
          if (t >= delay + 1.08) return finish(false);
          try {
            scene!.frame(t, delay);
            el.style.opacity = String(Math.min(1, (delay + 1.08 - t) / 0.32));
            id = requestAnimationFrame(frame);
          } catch {
            finish(false);
          }
        }
        id = requestAnimationFrame(frame);
      })
      .catch(() => {
        if (!closed) finish(false);
      });
    return () => {
      closed = true;
      clearTimeout(timeout);
      cancelAnimationFrame(id);
      el.onpointermove = el.onpointerdown = null;
      el.close();
      scene?.dispose();
    };
  }, [skin, finish, slow]);
  return (
    <dialog
      ref={dialog}
      aria-label="开启卡包"
      className="pk-pack"
      onCancel={() => finish(false)}
      onKeyDown={(e) => {
        e.stopPropagation();
        if (e.key === ' ' || e.key === 'Escape') {
          e.preventDefault();
          finish(false);
        }
      }}
    >
      <canvas />
      <canvas />
      <button type="button" onClick={() => finish(false)}>
        跳过动画 · 空格
      </button>
    </dialog>
  );
}
