import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const rootDir = path.dirname(fileURLToPath(import.meta.url));

export default defineConfig({
  root: path.join(rootDir, 'src/renderer'),
  base: './',
  plugins: [react()],
  clearScreen: false,
  build: {
    outDir: path.join(rootDir, 'dist/renderer'),
    emptyOutDir: true,
    target: 'chrome130',
    sourcemap: false,
    assetsInlineLimit: 0,
    chunkSizeWarningLimit: 2000,
  },
  resolve: {
    alias: {
      '@shared': path.join(rootDir, 'src/shared'),
      '@core': path.join(rootDir, 'src/core'),
    },
  },
});
