import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import { VitePWA } from "vite-plugin-pwa";

// Every library (including the pdf.js worker) is bundled locally and
// precached by the service worker, so the app works with no network at all.
export default defineConfig({
  base: "./",
  plugins: [
    react(),
    VitePWA({
      registerType: "autoUpdate",
      includeAssets: ["icon.svg"],
      workbox: {
        globPatterns: ["**/*.{js,mjs,css,html,svg,png,woff2}"],
        // The big engines (video, OCR, PDF security) are cached the first time they are used.
        globIgnores: ["vendor/**"],
        maximumFileSizeToCacheInBytes: 15 * 1024 * 1024,
        runtimeCaching: [
          {
            urlPattern: ({ url }: { url: URL }) => url.pathname.includes("/vendor/"),
            handler: "CacheFirst",
            options: { cacheName: "engines", expiration: { maxEntries: 40 } },
          },
        ],
      },
      manifest: {
        name: "AnyFile Studio",
        short_name: "AnyFile",
        description: "Open, edit and convert PDFs, images, Word documents, spreadsheets and text — fully offline.",
        theme_color: "#1f6feb",
        background_color: "#0f1115",
        display: "standalone",
        start_url: ".",
        icons: [
          { src: "icon.svg", sizes: "any", type: "image/svg+xml", purpose: "any" },
          { src: "icon-192.png", sizes: "192x192", type: "image/png" },
          { src: "icon-512.png", sizes: "512x512", type: "image/png" },
        ],
        file_handlers: [
          {
            action: ".",
            accept: {
              "application/pdf": [".pdf"],
              "image/*": [".png", ".jpg", ".jpeg", ".webp", ".gif", ".bmp", ".heic", ".heif", ".tif", ".tiff", ".avif"],
              "video/*": [".mp4", ".mov", ".mkv", ".webm", ".avi"],
              "audio/*": [".mp3", ".wav", ".m4a", ".flac", ".ogg"],
              "application/zip": [".zip"],
              "application/epub+zip": [".epub"],
              "application/vnd.openxmlformats-officedocument.presentationml.presentation": [".pptx"],
              "application/vnd.openxmlformats-officedocument.wordprocessingml.document": [".docx"],
              "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet": [".xlsx"],
              "text/*": [".txt", ".md", ".csv", ".json", ".html", ".xml"],
            },
          },
        ],
      } as any,
    }),
  ],
  optimizeDeps: { exclude: ["@ffmpeg/ffmpeg", "@ffmpeg/util"] },
  build: { chunkSizeWarningLimit: 4000, target: "es2020" },
});
