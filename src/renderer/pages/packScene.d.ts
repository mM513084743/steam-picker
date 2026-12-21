export function createPack(
  canvas: HTMLCanvasElement,
  overlay: HTMLCanvasElement,
  skin: 'forest' | 'prism',
): {
  frame(time: number, delay: number): void;
  ptr: { x: number; y: number };
  pull(progress: number): void;
  dispose(): void;
};
