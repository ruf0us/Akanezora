import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'
import { VitePWA } from 'vite-plugin-pwa'

// GitHub Pages のプロジェクトページでは VITE_BASE="/<repo>/" を渡す
const base = process.env.VITE_BASE ?? '/'

// https://vite.dev/config/
export default defineConfig({
  base,
  // 同一 LAN のスマートフォンからも開発サーバーを開けるよう、全インターフェースで待ち受ける
  // （例: iPhone から http://<PCのLAN IP>:5173/ にアクセス）
  server: {
    host: true,
  },
  plugins: [
    react(),
    VitePWA({
      registerType: 'autoUpdate',
      includeAssets: ['favicon.svg', 'apple-touch-icon.png'],
      manifest: {
        name: '茜空 — 青空文庫リーダー',
        short_name: '茜空',
        description: '青空文庫を縦書きで読める読書アプリ',
        lang: 'ja',
        start_url: base,
        scope: base,
        display: 'standalone',
        orientation: 'portrait',
        background_color: '#F5EFE1',
        theme_color: '#F5EFE1',
        icons: [
          { src: 'icons/icon-192.png', sizes: '192x192', type: 'image/png' },
          { src: 'icons/icon-512.png', sizes: '512x512', type: 'image/png' },
          {
            src: 'icons/icon-512.png',
            sizes: '512x512',
            type: 'image/png',
            purpose: 'maskable',
          },
        ],
      },
      workbox: {
        globPatterns: ['**/*.{js,css,html,svg,png,ico}'],
        globIgnores: ['search/**'],
        maximumFileSizeToCacheInBytes: 4 * 1024 * 1024,
        // 注意: 本文テキスト（raw.githubusercontent.com）は Service Worker で横取りしない。
        // iOS Safari では SW 経由のクロスオリジン fetch が失敗することがあるため、
        // ブラウザから直接取得する。ダウンロードした本文は IndexedDB に保存するので
        // オフライン読書には影響しない。
        runtimeCaching: [
          {
            // 公式サイトの外字・挿絵画像（opaque レスポンス status 0 もキャッシュ）
            urlPattern: /^https:\/\/www\.aozora\.gr\.jp\/(?:gaiji|cards)\//,
            handler: 'CacheFirst',
            options: {
              cacheName: 'aozora-images-v1',
              expiration: { maxEntries: 1000, maxAgeSeconds: 60 * 60 * 24 * 365 },
              cacheableResponse: { statuses: [0, 200] },
            },
          },
          {
            // 検索インデックス（同一オリジン）
            urlPattern: /\/search\/.*\.json$/,
            handler: 'StaleWhileRevalidate',
            options: {
              cacheName: 'search-index-v1',
              expiration: { maxEntries: 100 },
              cacheableResponse: { statuses: [200] },
            },
          },
        ],
      },
    }),
  ],
})
