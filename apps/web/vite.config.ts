import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

export default defineConfig({
  base: "/app/",
  plugins: [react()],
  server: {
    port: 5173,
    proxy: {
      "/api": {
        target: "http://127.0.0.1:3978",
        changeOrigin: true,
      },
      "/healthz": {
        target: "http://127.0.0.1:3978",
        changeOrigin: true,
      },
      "/readyz": {
        target: "http://127.0.0.1:3978",
        changeOrigin: true,
      },
      "/app-config.json": {
        target: "http://127.0.0.1:3978",
        changeOrigin: true,
      },
    },
  },
  build: {
    outDir: "dist",
    sourcemap: false,
    // Teams WebView (WebView2/Chromium) and all evergreen browsers support
    // <link rel="modulepreload">; dropping Vite's fallback polyfill saves
    // the inline preload-helper code from the entry chunk (measured R6).
    modulePreload: { polyfill: false },
    target: "es2022",
    rollupOptions: {
      output: {
        manualChunks: {
          "vendor-fluent-icons": ["@fluentui/react-icons"],
          "vendor-fluent": ["@fluentui/react-components"],
        },
      },
    },
  },
});
