interface Window {
  HKR_RENDERER?: {
    renderArknightsPass(
      ctx: CanvasRenderingContext2D,
      width: number,
      height: number,
      state: Record<string, unknown>,
      image: HTMLImageElement | null,
      options?: { isPrint?: boolean; showGuides?: boolean },
    ): void;
  };
  HKR_PRESETS?: {
    PASS_THEMES?: Array<Record<string, string>>;
  };
  LiquidGlass?: new (
    el: HTMLElement,
    opts?: Record<string, unknown>,
  ) => { destroy?: () => void };
}
