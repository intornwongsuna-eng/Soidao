import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { VitePWA } from 'vite-plugin-pwa';
import { readFileSync } from 'node:fs';

const pkg = JSON.parse(readFileSync(new URL('./package.json', import.meta.url), 'utf-8')) as { version: string };

export default defineConfig({
  // version + Bangkok build time, so staff can see which deploy a device is running
  define: { __APP_VERSION__: JSON.stringify(`${pkg.version} · ${new Date().toLocaleString('sv-SE', { timeZone: 'Asia/Bangkok' }).slice(0, 16)}`) },
  base: './',
  plugins: [
    react(),
    VitePWA({
      registerType: 'prompt', // new versions wait for the idle screen (src/ui/update.ts)
      includeAssets: ['icon.svg', 'tree-fallback.svg'],
      workbox: {
        globPatterns: ['**/*.{js,css,html,svg,png,webp,woff2,woff,json}'],
        maximumFileSizeToCacheInBytes: 6 * 1024 * 1024,
        navigateFallback: 'index.html',
      },
      manifest: {
        name: 'KVK สอยดาวคริสต์มาส',
        short_name: 'สอยดาว KVK',
        lang: 'th',
        start_url: './',
        scope: './',
        display: 'fullscreen',
        orientation: 'portrait',
        background_color: '#9E0F1C',
        theme_color: '#E6192B',
        icons: [
          { src: 'icon-192.png', sizes: '192x192', type: 'image/png' },
          { src: 'icon-512.png', sizes: '512x512', type: 'image/png' },
          { src: 'icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
          { src: 'icon.svg', sizes: 'any', type: 'image/svg+xml' },
        ],
      },
    }),
  ],
  build: { chunkSizeWarningLimit: 1500 },
  // file events are unreliable in this (non-ASCII) folder on Windows: poll so edits are always picked up
  server: { watch: { usePolling: true, interval: 300 } },
  test: { environment: 'node' },
} as any);
