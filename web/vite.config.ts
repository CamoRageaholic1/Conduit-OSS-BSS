import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
// eslint-disable-next-line @typescript-eslint/no-unused-vars
/// <reference types="vitest" />

// Vite config for the Conduit admin UI.
//
// During `npm run dev`, Vite serves the SPA on :5173 and proxies any
// /api/* request to the Fastify API at :3000. That avoids CORS setup
// and means the SPA's fetch URLs look the same in dev and prod
// (same-origin "/api/v1/...") -- as long as the prod deploy puts the
// SPA + API behind a single domain, no fetch URL changes are needed.

export default defineConfig({
  plugins: [react()],
  server: {
    port: 5173,
    proxy: {
      // Inventory API runs on 5001; match before the catch-all /api rule
      "/api/inventory": {
        target: "http://localhost:5001",
        changeOrigin: true,
      },
      "/api": {
        target: "http://localhost:3000",
        changeOrigin: true,
      },
    },
  },
  test: {
    environment: "jsdom",
    globals:     true,
  },
});
