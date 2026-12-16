#!/usr/bin/env node
/**
 * npm run datasets:compare-live -- --backup <file.signbridge> [--stores asl-signs-rerun,mendeley-asl-alphabet]
 *
 * Step D check: do the dataset recordings (made by the importers) look like YOUR live recordings?
 * Reads a backup exported from the app (Training Studio → Export backup), takes your own recordings (not the
 * starter library's), and compares each with the dataset recordings of the same word
 * (src/training/liveCompare.ts). Everything stays on this computer; nothing is uploaded.
 */
import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createServer } from "vite";

const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const args = process.argv.slice(2);
let datasets = process.env.SIGNBRIDGE_DATASETS || path.join(projectRoot, "..", "datasets");
let backupFile = null;
let stores = ["asl-signs-rerun", "mendeley-asl-alphabet"];
for (let i = 0; i < args.length; i += 1) {
  const arg = args[i];
  const value = () => {
    const next = args[++i];
    if (next === undefined) throw new Error(`${arg} needs a value`);
    return next;
  };
  if (arg === "--datasets") datasets = value();
  else if (arg === "--backup") backupFile = value();
  else if (arg === "--stores") stores = value().split(",");
  else throw new Error(`Unknown option ${arg}`);
}
if (!backupFile) throw new Error("Give --backup <file.signbridge> (exported from the app: Training Studio → Export backup).");
datasets = path.resolve(datasets);

const server = await createServer({ root: projectRoot, appType: "custom", logLevel: "error", server: { middlewareMode: true, hmr: false } });
try {
  const load = (p) => server.ssrLoadModule(p);
  const { decodeBackup } = await load("/src/storage/backup.ts");
  const { isDatasetSample } = await load("/src/datasets/origin.ts");
  const sources = await load("/src/datasets/sources.ts");
  const { extractFeatures } = await load("/src/features/extract.ts");
  const { decodeFrames } = await load("/src/training/sampleFormat.ts");
  const { compareLive } = await load("/src/training/liveCompare.ts");

  const features = (record) => extractFeatures({ frames: decodeFrames(record.data), frameCount: record.frameCount, width: record.width, height: record.height });
  const backup = await decodeBackup(new Blob([await readFile(path.resolve(backupFile))]));
  const live = backup.samples.filter((s) => !isDatasetSample(s.id)).map((s) => ({ id: s.id, wordId: s.wordId, signer: "you", features: features(s) }));
  const words = new Set(live.map((s) => s.wordId));
  console.log(`${live.length} of your own recordings, ${words.size} words: ${[...words].join(", ")}`);

  const dataset = [];
  for (const name of stores) {
    const { samples } = sources.parseStore(await readFile(path.join(datasets, "processed", "store", `${name}.ndjson`), "utf8"));
    for (const s of samples) {
      if (!words.has(s.wordId)) continue;
      const data = sources.fromBase64(s.data);
      dataset.push({ id: s.id, wordId: s.wordId, signer: s.signer, features: features({ ...s, data }) });
    }
  }
  const results = compareLive(live, dataset);
  for (const r of results) {
    const worst = [...r.groups].sort((a, b) => b.live / Math.max(1e-6, b.betweenSigners) - a.live / Math.max(1e-6, a.betweenSigners))[0];
    console.log(
      `${r.wordId.padEnd(14)} ratio ${r.ratio.toFixed(2)} (you→nearest ${r.nearest.toFixed(2)}, between signers ${r.betweenSigners.toFixed(2)}, ${r.datasetCount} recordings)` +
        `  most different: ${worst.name} ${worst.live.toFixed(3)} vs ${worst.betweenSigners.toFixed(3)}`,
    );
  }
  const missing = [...words].filter((w) => !results.some((r) => r.wordId === w));
  if (missing.length) console.log(`No dataset recordings to compare for: ${missing.join(", ")}`);
} finally {
  await server.close();
}
