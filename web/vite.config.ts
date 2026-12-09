import { defineConfig } from "vite";
export default defineConfig({
  base: "./",
  build: { target: "es2022", chunkSizeWarningLimit: 2000 },
  server: {
    // the relayer SDK uses SharedArrayBuffer for its worker threads
    headers: { "Cross-Origin-Opener-Policy": "same-origin", "Cross-Origin-Embedder-Policy": "credentialless" },
    // gasless play: `npm run relayer` serves /api/relay on :8787
    proxy: { "/api": "http://localhost:8787" },
  },
});
