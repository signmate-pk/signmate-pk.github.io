#!/usr/bin/env node
/**
 * `npm run bench`: measures recognition speed on a full-size synthetic library (500 words × 5 samples)
 * and prints it next to the targets. Loads the TypeScript sources through Vite, so nothing is built.
 */
import { createServer } from "vite";

const words = Number(process.argv[2] ?? 500);
const samples = Number(process.argv[3] ?? 5);

const server = await createServer({ appType: "custom", logLevel: "error", server: { middlewareMode: true, hmr: false } });
try {
  const { runRecognitionBenchmark } = await server.ssrLoadModule("/src/recognition/benchmark.ts");
  console.log(`Building a library of ${words} words × ${samples} samples…`);
  const result = runRecognitionBenchmark(words, samples);
  const fmt = (ms) => `${ms.toFixed(2).padStart(7)} ms`;
  const row = (label, stats, target) =>
    console.log(
      `${label.padEnd(44)} mean ${fmt(stats.mean)}   p95 ${fmt(stats.p95)}   max ${fmt(stats.max)}${
        target ? `   ${stats.p95 < target ? "OK" : "SLOW"} (target < ${target} ms)` : ""
      }`,
    );
  console.log(`Library ready in ${(result.buildMs / 1000).toFixed(1)} s (${result.words * result.samples} recordings)\n`);
  row("Feature extraction (one sign)", result.features);
  row("Classification, one window (+ mirrored)", result.window, 20);
  row("Final decision (3 cuts, features + search)", result.decision);
} finally {
  await server.close();
}
