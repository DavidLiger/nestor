import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import { VitePWA } from 'vite-plugin-pwa';

export default defineConfig({
  root: 'src/web',
  // Date de construction, affichée en bas de l'interface : une nouvelle version publiée se reconnaît.
  define: { __CONSTRUCTION__: JSON.stringify(new Date().toISOString()) },
  build: { outDir: '../../dist/web', emptyOutDir: true },
  server: {
    host: '127.0.0.1',
    port: 5173,
    proxy: { '/api': 'http://127.0.0.1:4317' },
  },
  plugins: [
    react(),
    tailwindcss(),
    VitePWA({
      registerType: 'autoUpdate',
      // Enregistrement par src/web/src/main.tsx (virtual:pwa-register) : contrôle des mises à jour et rechargement.
      injectRegister: false,
      includeAssets: ['icone.svg'],
      manifest: {
        name: 'Nestor',
        short_name: 'Nestor',
        description: 'Assistant de développement de David',
        lang: 'fr',
        start_url: '/',
        scope: '/',
        display: 'standalone',
        background_color: '#F7F5F0',
        theme_color: '#1E2A44',
        icons: [
          { src: 'icone-192.png', sizes: '192x192', type: 'image/png' },
          { src: 'icone-512.png', sizes: '512x512', type: 'image/png' },
          { src: 'icone-512-maskable.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
        ],
      },
      workbox: {
        // L'API n'est jamais servie par le service worker.
        navigateFallbackDenylist: [/^\/api\//],
        // Nouvelle version : active tout de suite et prend la main sur les pages ouvertes.
        skipWaiting: true,
        clientsClaim: true,
        cleanupOutdatedCaches: true,
      },
    }),
  ],
});
