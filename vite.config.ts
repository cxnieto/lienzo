import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'
import { VitePWA } from 'vite-plugin-pwa'

export default defineConfig({
  base: './',
  plugins: [
    react(),
    VitePWA({
      registerType: 'autoUpdate',
      manifest: {
        name: 'Lienzo', short_name: 'Lienzo', description: 'Photo editor that works on your device', theme_color: '#1d1f22', background_color: '#1d1f22', display: 'standalone', start_url: '.',
        launch_handler: { client_mode: 'focus-existing' },
        file_handlers: [{ action: '.', accept: { 'image/jpeg': ['.jpg', '.jpeg'], 'image/png': ['.png'], 'image/webp': ['.webp'], 'image/vnd.adobe.photoshop': ['.psd'], 'application/x-lienzo': ['.lienzo'] } }],
        icons: [{ src: 'icon-192.png', sizes: '192x192', type: 'image/png' }, { src: 'icon-512.png', sizes: '512x512', type: 'image/png' }]
      },
      workbox: { globPatterns: ['**/*.{js,css,html,woff2,svg,png,jpg,onnx,wasm,mjs}'], maximumFileSizeToCacheInBytes: 30_000_000 }
    })
  ],
  optimizeDeps: { include: ['onnxruntime-web/wasm', 'ag-psd', 'fflate'] },
  worker: { format: 'es' }
})
