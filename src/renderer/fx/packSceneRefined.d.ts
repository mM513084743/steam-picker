export interface RevealScene {
  frame(t: number, delay: number): void;
  ptr: { x: number; y: number };
  pull(progress: number): void;
  dispose(): void;
  durationAfterDelay?: number;
  emergeAt?: number;
  manualGate?: boolean;
}
export function createPack(
  canvas: HTMLCanvasElement,
  overlay: HTMLCanvasElement,
  skin: 'forest' | 'prism',
): RevealScene;
