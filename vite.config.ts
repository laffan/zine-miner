import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

// One build serves three places: the Tauri app (macOS / iPadOS), `vite dev`,
// and GitHub Pages. A relative base makes the same `dist/` work at a domain
// root or under https://<user>.github.io/<repo>/.
export default defineConfig({
  base: "./",
  plugins: [react()],
  clearScreen: false,
  server: {
    port: 1420,
    strictPort: true,
    // On a physical iPad, `tauri ios dev` serves the frontend over the LAN.
    host: process.env.TAURI_DEV_HOST || false,
    hmr: process.env.TAURI_DEV_HOST
      ? { protocol: "ws", host: process.env.TAURI_DEV_HOST, port: 1421 }
      : undefined,
  },
  envPrefix: ["VITE_", "TAURI_ENV_"],
  build: {
    target: "es2022",
    outDir: "dist",
    chunkSizeWarningLimit: 2000,
  },
});
