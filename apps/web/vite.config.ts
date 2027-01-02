import { ocrAssets } from './ocr-assets';
import { defineConfig } from 'vite';
import { env } from 'node:process';
import react from '@vitejs/plugin-react';
import { VitePWA } from 'vite-plugin-pwa';
const smartSite = env.VITE_FOLIO_SMART_SITE === '1';
const productName = smartSite ? 'Folio Smart' : 'Folio';
export default defineConfig({
  define: { 'import.meta.env.VITE_PRODUCT_NAME': JSON.stringify(productName) },
  plugins: [
    react(),
    ocrAssets(),
    VitePWA({
      registerType: 'prompt',
      includeAssets: ['icon.svg', 'icon-192.png', 'icon-512.png', 'maskable-512.png'],
      manifest: {
        name: productName + ' · Personal Finance',
        short_name: productName,
        description: 'Your finances, in focus.',
        theme_color: '#173e35',
        background_color: '#f5f6f2',
        display: 'standalone',
        start_url: '/',
        scope: '/',
        share_target: {
          action: '/receive-payment',
          method: 'POST',
          enctype: 'multipart/form-data',
          params: {
            text: 'text',
            title: 'title',
            files: [
              {
                name: 'receipt',
                accept: ['image/png', 'image/jpeg', 'image/webp', 'text/csv', '.csv'],
              },
            ],
          },
        },
        icons: [
          { src: '/icon-192.png', sizes: '192x192', type: 'image/png' },
          { src: '/icon-512.png', sizes: '512x512', type: 'image/png' },
          { src: '/maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
        ],
      },
      workbox: {
        importScripts: ['/receive-payment.js'],
        globIgnores: ['ocr/**', '**/node_modules/**/*'],
        globPatterns: ['**/*.{js,css,html,png,svg,woff2}'],
        navigateFallback: '/index.html',
        navigateFallbackDenylist: [/^\/api\//, /^\/folio-smart\.apk$/],
        cleanupOutdatedCaches: true,
        maximumFileSizeToCacheInBytes: 4 * 1024 * 1024,
      },
    }),
  ],
  server: {
    port: 5179,
    strictPort: true,
    proxy: {
      '/api': { target: `http://127.0.0.1:${env.API_PROXY_PORT ?? '8787'}`, changeOrigin: false },
    },
  },
  preview: {
    port: 5179,
    strictPort: true,
    proxy: {
      '/api': { target: `http://127.0.0.1:${env.API_PROXY_PORT ?? '8787'}`, changeOrigin: false },
    },
  },
  build: {
    sourcemap: false,
    rollupOptions: {
      output: {
        manualChunks: {
          charts: ['recharts'],
          react: ['react', 'react-dom', 'react-router-dom'],
          query: ['@tanstack/react-query'],
        },
      },
    },
  },
});
