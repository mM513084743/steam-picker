export const soundEngine: {
  setEnabled(enabled: boolean): void;
  setTheme(theme: string): void;
  stopAllChannels(): void;
  playUiClick(theme: string, surface?: 'normal' | 'immersive'): void;
  playCardFlip(theme: string): void;
  playThemeStage(theme: string, stage: 'open' | 'reveal'): void;
};
