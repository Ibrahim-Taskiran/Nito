import { defineConfig } from "vitest/config";
import { svelte } from "@sveltejs/vite-plugin-svelte";

// Tauri expects a fixed port and no screen clearing so Rust errors stay visible.
export default defineConfig({
  plugins: [svelte()],
  clearScreen: false,
  server: {
    port: 1420,
    strictPort: true,
    // Agent worktrees and Rust builds live inside the repo; their changes must not reload or clear the dev cache.
    watch: { ignored: ["**/.claude/**", "**/src-tauri/**", "**/graphify-out/**"] },
  },
  // Pre-bundle the libraries that load on demand, so their first use does not re-optimise and reload the page.
  optimizeDeps: { include: ["pdf-lib", "fflate"] },
  envPrefix: ["VITE_", "TAURI_ENV_"],
  build: {
    target: "es2022",
    chunkSizeWarningLimit: 1200,
  },
  test: {
    include: ["tests/**/*.test.ts"],
    environment: "node",
  },
});
