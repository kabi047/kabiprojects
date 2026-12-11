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
        maximumFileSizeToCacheInBytes: 15 * 1024 * 1024,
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
          { src: "icon.svg", sizes: "any", type: "image/svg+xml", purpose: "any maskable" },
        ],
        file_handlers: [
          {
            action: ".",
            accept: {
              "application/pdf": [".pdf"],
              "image/*": [".png", ".jpg", ".jpeg", ".webp", ".gif", ".bmp"],
              "application/vnd.openxmlformats-officedocument.wordprocessingml.document": [".docx"],
              "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet": [".xlsx"],
              "text/*": [".txt", ".md", ".csv", ".json", ".html", ".xml"],
            },
          },
        ],
      } as any,
    }),
  ],
  build: { chunkSizeWarningLimit: 4000 },
});
