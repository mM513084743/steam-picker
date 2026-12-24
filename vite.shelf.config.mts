import { defineConfig } from 'vite';
import path from 'node:path';

// Rhine's shader patches target Three r183. Keep them out of the pack renderer (r180).
export default defineConfig({
  root: path.resolve('vendor/rhine'),
  base: './',
  resolve: { alias: { three: 'three-shelf' } },
  build: {
    outDir: path.resolve('dist/renderer/shelf'),
    emptyOutDir: true,
    target: 'chrome130',
    chunkSizeWarningLimit: 1500,
  },
});
