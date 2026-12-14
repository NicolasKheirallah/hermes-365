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
    },
  },
  build: {
    outDir: "dist",
    sourcemap: false,
    rollupOptions: {
      output: {
        manualChunks: {
          "vendor-react": ["react", "react-dom"],
          "vendor-fluent-icons": ["@fluentui/react-icons"],
          "vendor-fluent": ["@fluentui/react-components"],
          "vendor-m365": ["@azure/msal-browser", "@microsoft/teams-js"],
        },
      },
    },
  },
});
