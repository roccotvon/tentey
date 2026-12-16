import { resolve } from 'node:path';
import react from '@vitejs/plugin-react';
import { defineConfig, externalizeDepsPlugin } from 'electron-vite';

export default defineConfig({
  // The main process reads VITE_API_URL (Tentey's AI server) from .env too.
  main: { plugins: [externalizeDepsPlugin()], envPrefix: ['VITE_'], envDir: resolve('.') },
  preload: { plugins: [externalizeDepsPlugin()] },
  renderer: {
    root: 'src/renderer',
    envPrefix: ['VITE_'],
    envDir: resolve('.'),
    resolve: { alias: { '@': resolve('src/renderer/src') } },
    plugins: [react()],
    // electron-vite leaves code unminified by default; a smaller bundle parses faster at launch.
    // Two pages: the app, and the card that asks to take notes when a call starts.
    build: { minify: true, rollupOptions: { input: { index: resolve('src/renderer/index.html'), popup: resolve('src/renderer/popup.html') } } },
  },
});
