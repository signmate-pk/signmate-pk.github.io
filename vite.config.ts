import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import { datasetsDevPlugin } from "./scripts/datasets-dev-plugin.mjs";
import { liveLogDevPlugin } from "./scripts/live-log-dev-plugin.mjs";

// Relative base: the built app (dist/) works from any folder or local static server, which is what the
// exhibition laptop uses. Routing is hash-based (#/translate), so no server rewrites are needed.
// The datasets plugin exists only in the dev server (tools/dataset-tool.html), never in the build; so does
// the live log plugin (the app opened with ?livelog saves two-handed signs outside the project).
// SIGNBRIDGE_NO_HMR=1: a dev server without live reload, for the long-running dataset and training
// tools (an edit elsewhere in the project must not reload them mid-run). It keeps its pre-bundled
// dependencies in its own folder: sharing node_modules/.vite with the normal dev server made each one
// re-bundle React when the other started, and without live reload the open page then mixed two copies
// of React ("Invalid hook call").
const env = (globalThis as { process?: { env?: Record<string, string | undefined> } }).process?.env ?? {};

export default defineConfig({
  base: "./",
  cacheDir: env.SIGNBRIDGE_NO_HMR ? "node_modules/.vite-tools" : undefined,
  // TensorFlow.js is imported only by the recognition worker, which the dev server finds late; bundling
  // it in the first pass avoids a second pass (and a full page reload) on the first visit.
  optimizeDeps: {
    include: [
      "@tensorflow/tfjs-core",
      "@tensorflow/tfjs-layers",
      "@tensorflow/tfjs-backend-cpu",
      "@tensorflow/tfjs-backend-webgl",
      "@tensorflow/tfjs-backend-wasm",
    ],
  },
  plugins: [react(), datasetsDevPlugin(), liveLogDevPlugin()],
  server: { port: 5180, strictPort: false, hmr: env.SIGNBRIDGE_NO_HMR ? false : undefined },
  preview: { port: 5180, strictPort: false },
  build: {
    target: "es2022",
    sourcemap: false,
    // MediaPipe's JS bundle is large by nature; the WASM and models are separate static files.
    chunkSizeWarningLimit: 1500,
  },
});
