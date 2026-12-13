import { resolve } from 'node:path';
import { defineConfig, externalizeDepsPlugin } from 'electron-vite';
import react from '@vitejs/plugin-react';

/*
 * Pulse is a local, personal tool: there is no backend URL to bake in. Every
 * secret (Slack token, ClickUp tokens, inbox session creds) is entered at
 * runtime and stored in the Keychain, so unlike digistay-desktop there is no
 * build-time `define` block.
 */
export default defineConfig({
  main: { plugins: [externalizeDepsPlugin()] },
  preload: {
    plugins: [externalizeDepsPlugin()],
    build: {
      rollupOptions: {
        input: { index: resolve('src/preload/index.ts') },
      },
    },
  },
  renderer: {
    root: 'src/renderer',
    plugins: [react()],
    resolve: { alias: { '@shared': resolve('src/shared') } },
    build: {
      assetsInlineLimit: 0,
      rollupOptions: {
        input: {
          // Two independent windows: the always-on-top widget and the panel.
          widget: resolve('src/renderer/widget/index.html'),
          panel: resolve('src/renderer/panel/index.html'),
        },
      },
    },
  },
});
