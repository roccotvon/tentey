import { resolve } from 'node:path';
import react from '@vitejs/plugin-react';
import { defineConfig, externalizeDepsPlugin } from 'electron-vite';

export default defineConfig({
  main: { plugins: [externalizeDepsPlugin()] },
  preload: { plugins: [externalizeDepsPlugin()] },
  renderer: {
    root: 'src/renderer',
    envPrefix: ['VITE_'],
    envDir: resolve('.'),
    resolve: { alias: { '@': resolve('src/renderer/src') } },
    plugins: [react()],
    // electron-vite leaves code unminified by default; a smaller bundle parses faster at launch.
    build: { minify: true },
  },
});
