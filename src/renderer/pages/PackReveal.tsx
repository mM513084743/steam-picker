import { useEffect, useRef } from 'react';
import { BUNDLE_MAP, type ThemeBundle } from '../fx/themeBundles';
import { soundEngine } from '../fx/soundEngine.js';
import type { RevealScene } from '../fx/packSceneRefined.js';

async function createRevealScene(
  skin: ThemeBundle,
  canvas: HTMLCanvasElement,
  overlay: HTMLCanvasElement,
): Promise<RevealScene> {
  if (skin === 'endfield') {
    const { createEndfieldReveal } = await import('../fx/endfieldReveal.js');
    return createEndfieldReveal(canvas, overlay);
  }
  if (skin === 'rhine') {
    const { createRhineReveal } = await import('../fx/rhineReveal.js');
    return createRhineReveal(canvas, overlay);
  }
  if (skin === 'balatro') {
    const { createBalatroReveal } = await import('../fx/balatroReveal.js');
    return createBalatroReveal(canvas, overlay);
  }
  if (skin === 'apple') {
    const { createAppleReveal } = await import('../fx/appleReveal.js');
    return createAppleReveal(canvas, overlay);
  }
  const { createPack } = await import('../fx/packSceneRefined.js');
  return createPack(canvas, overlay, skin === 'prism' ? 'prism' : 'forest');
}

export function PackReveal({
  skin,
  finish,
  onEmerge,
  slow,
  speed = 0.85,
  sound = false,
}: {
  skin: ThemeBundle;
  finish: (skipped?: boolean) => void;
  onEmerge?: () => void;
  slow: boolean;
  speed?: number;
  sound?: boolean;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const meta = BUNDLE_MAP[skin] ?? BUNDLE_MAP.forest;

  useEffect(() => {
    const el = dialog.current!;
    el.showModal();
    let closed = false;
    let rafId = 0;
    let scene: RevealScene | undefined;

    soundEngine.setEnabled(sound);
    soundEngine.setTheme(skin);

    const safeSpeed = Math.min(2, Math.max(0.25, speed || 0.85));
    // Lightly weight pack opening speed so user slider primarily controls card emergence pace
    const packInv = 0.82 + 0.18 / safeSpeed;
    const baseDelay = (slow ? 0.85 : 0.42) * packInv;
    let effectiveDelay = baseDelay;
    let isManualGate = false;
    let triggeredGate = false;
    let sfxOpen = false;
    let sfxReveal = false;
    let emerged = false;

    function finishWithoutScene() {
      if (closed) return;
      if (!emerged) {
        emerged = true;
        onEmerge?.();
      }
      if (!sfxReveal) {
        sfxReveal = true;
        soundEngine.playThemeStage(skin, 'reveal');
      }
      finish(false);
    }

    const hardTimeout = window.setTimeout(() => {
      if (!isManualGate) finishWithoutScene();
    }, 5600);

    let dragX: number | undefined;
    let dragY: number | undefined;
    let dragMoved = false;
    let pointerDown = false;
    let startTs = performance.now();

    const triggerManualOpen = () => {
      if (triggeredGate) return;
      triggeredGate = true;
      effectiveDelay = (performance.now() - startTs) / 1000;
      el.classList.remove('is-manual-gate');
    };

    el.onpointerdown = (e) => {
      if ((e.target as HTMLElement)?.tagName === 'BUTTON') return;
      pointerDown = true;
      dragX = e.clientX;
      dragY = e.clientY;
      dragMoved = false;
    };
    el.onpointermove = (e) => {
      if (!scene) return;
      const r = el.getBoundingClientRect();
      scene.ptr.x = (e.clientX - r.left) / r.width - 0.5;
      scene.ptr.y = (e.clientY - r.top) / r.height - 0.5;
      if (pointerDown && dragX !== undefined && e.buttons) {
        const dx = Math.abs(e.clientX - dragX);
        const dy = Math.abs(e.clientY - (dragY ?? e.clientY));
        const dist = isManualGate ? Math.max(dx, dy) : Math.max(0, e.clientX - dragX);
        if (dist > 8) dragMoved = true;
        const progress = dist / (r.height * (isManualGate ? 0.28 : 0.37));
        scene.pull(progress);
        if (isManualGate && progress >= 0.38) triggerManualOpen();
      }
    };
    el.onpointerup = (e) => {
      if (pointerDown && isManualGate && !dragMoved && (e.target as HTMLElement)?.tagName !== 'BUTTON') {
        scene?.pull(0.45);
        triggerManualOpen();
      }
      pointerDown = false;
      dragX = undefined;
      dragY = undefined;
    };

    const [canvas, overlay] = Array.from(el.querySelectorAll('canvas'));
    createRevealScene(skin, canvas, overlay)
      .then((created) => {
        if (closed) {
          created.dispose();
          return;
        }
        scene = created;
        isManualGate = Boolean(created.manualGate);
        if (isManualGate) {
          effectiveDelay = 9999;
          el.classList.add('is-manual-gate');
        }
        const durationAfter = created.durationAfterDelay ?? 1.15;
        const emergeAt = created.emergeAt ?? durationAfter * 0.45;
        startTs = performance.now();
        scene.frame(0, effectiveDelay);
        el.dataset.ready = 'true';

        function frame(now: number) {
          if (closed || !scene) return;
          const t = (now - startTs) / 1000;
          const postT = t - effectiveDelay;
          if (!sfxOpen && postT >= 0.02) {
            sfxOpen = true;
            soundEngine.playThemeStage(skin, 'open');
          }
          if (!emerged && postT >= emergeAt) {
            emerged = true;
            el.classList.add('is-releasing');
            onEmerge?.();
          }
          if (!sfxReveal && postT >= emergeAt + 0.05) {
            sfxReveal = true;
            soundEngine.playThemeStage(skin, 'reveal');
          }
          if (t >= effectiveDelay + durationAfter) {
            finish(false);
            return;
          }
          try {
            scene.frame(t, effectiveDelay);
            const fadeDur = Math.min(0.32, Math.max(0.16, durationAfter - emergeAt));
            const remain = effectiveDelay + durationAfter - t;
            el.style.opacity = String(Math.max(0, Math.min(1, remain / fadeDur)));
            rafId = requestAnimationFrame(frame);
          } catch {
            finishWithoutScene();
          }
        }
        rafId = requestAnimationFrame(frame);
      })
      .catch(finishWithoutScene);

    return () => {
      closed = true;
      clearTimeout(hardTimeout);
      cancelAnimationFrame(rafId);
      el.onpointermove = el.onpointerdown = el.onpointerup = null;
      el.classList.remove('is-manual-gate', 'is-releasing');
      if (el.open) el.close();
      scene?.dispose();
    };
  }, [skin, finish, onEmerge, slow, speed, sound]);

  return (
    <dialog
      ref={dialog}
      aria-label="开启卡包"
      className="pk-pack"
      onCancel={() => finish(true)}
      onKeyDown={(e) => {
        e.stopPropagation();
        if (e.key === ' ' || e.key === 'Escape') {
          e.preventDefault();
          finish(true);
        }
      }}
    >
      <canvas />
      <canvas />
      <div className="pk-pack-hint">{meta.hint}</div>
      <button type="button" onClick={() => finish(true)}>
        跳过动画 · 空格
      </button>
    </dialog>
  );
}
