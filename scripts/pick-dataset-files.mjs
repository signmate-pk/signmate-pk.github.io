#!/usr/bin/env node
/**
 * npm run datasets:pick -- [--root <datasets folder>] [--plan scripts/data/dataset-plan.json]
 *
 * Step 2 of getting the Basic ASL data (step 1 downloads the small index files, step 3 downloads the
 * files listed here with scripts/kaggle_download.py). Reads each dataset's index and writes the list
 * of files worth downloading: the words in the plan, a few recordings each, from as many different
 * signers as possible. Nothing is downloaded here.
 *
 * Folder layout under --root (default: a "datasets" folder next to the SignBridge folder):
 *   asl-signs-rerun/labels.parqet          → asl-signs-rerun/_wanted.txt
 *   asl-signs-train/train.csv              → asl-signs-train/_wanted.txt
 *   wlasl/WLASL_v0.3.json + missing.txt    → wlasl/_wanted.txt and wlasl/_clips.json (frame ranges)
 * A part whose index file is not there yet is skipped.
 */
import { existsSync } from "node:fs";
import { readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import zlib from "node:zlib";
import { parquetReadObjects } from "hyparquet";
import { createServer } from "vite";

const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const args = process.argv.slice(2);
const option = (name, fallback) => {
  const i = args.indexOf(name);
  return i >= 0 && args[i + 1] ? args[i + 1] : fallback;
};
const root = path.resolve(option("--root", path.join(projectRoot, "..", "datasets")));
const planPath = path.resolve(option("--plan", path.join(projectRoot, "scripts", "data", "dataset-plan.json")));

const plan = JSON.parse(await readFile(planPath, "utf8"));
const compressors = {
  GZIP: (input) => new Uint8Array(zlib.gunzipSync(input)),
  BROTLI: (input) => new Uint8Array(zlib.brotliDecompressSync(input)),
  ...(zlib.zstdDecompressSync ? { ZSTD: (input) => new Uint8Array(zlib.zstdDecompressSync(input)) } : {}),
};

function report(title, result, averageFileMB, estimateGB) {
  const thin = Object.entries(result.counts).filter(([, n]) => n > 0 && n < 10);
  console.log(`\n${title}: ${result.picked.length} files ≈ ${estimateGB(result.picked.length, averageFileMB).toFixed(2)} GB`);
  const signers = Object.values(result.signers).filter((n) => n > 0);
  if (signers.length) console.log(`  signers per word: ${Math.min(...signers)}–${Math.max(...signers)}`);
  if (result.missing.length) console.log(`  not in this dataset (${result.missing.length}): ${result.missing.join(", ")}`);
  if (thin.length) console.log(`  fewer than 10 files: ${thin.map(([w, n]) => `${w} (${n})`).join(", ")}`);
  if (result.rejected) console.log(`  refused ${result.rejected} unsafe paths`);
}

async function writeList(folder, picked, interleaveByWord) {
  const file = path.join(folder, "_wanted.txt");
  // Round by round across words, so a download that stops early is still balanced.
  await writeFile(file, interleaveByWord(picked).map((entry) => entry.path).join("\n") + "\n");
  console.log(`  → ${file}`);
}

const server = await createServer({ root: projectRoot, appType: "custom", logLevel: "error", server: { middlewareMode: true, hmr: false } });
let totalGB = 0;
try {
  const { parseTrainCsv } = await server.ssrLoadModule("/src/datasets/aslSigns.ts");
  const { entriesFromLabels, pickRecordings, wlaslClips, parseMissingList, pickWlasl, estimateGB, interleaveByWord } = await server.ssrLoadModule("/src/datasets/downloadPlan.ts");
  console.log(`Datasets folder: ${root}`);

  const rerunDir = path.join(root, "asl-signs-rerun");
  const labels = path.join(rerunDir, "labels.parqet");
  if (existsSync(labels)) {
    const bytes = await readFile(labels);
    const rows = await parquetReadObjects({ file: bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength), compressors });
    const entries = entriesFromLabels(rows);
    console.log(`\nRerun Set: ${entries.length} recordings, ${new Set(entries.map((e) => e.participant)).size} signers (columns: ${Object.keys(rows[0] ?? {}).join(", ")})`);
    const result = pickRecordings(entries, plan.aslSignsWords, plan.aslSignsRerun.perWord, plan.seed);
    report("Rerun Set pick", result, plan.aslSignsRerun.averageFileMB, estimateGB);
    totalGB += estimateGB(result.picked.length, plan.aslSignsRerun.averageFileMB);
    await writeList(rerunDir, result.picked, interleaveByWord);
  } else console.log(`\nRerun Set: skipped (no ${labels} yet)`);

  const trainDir = path.join(root, "asl-signs-train");
  const trainCsv = path.join(trainDir, "train.csv");
  if (plan.aslSignsTrain.enabled === false) console.log(`\nasl-signs train: off in the plan (${plan.aslSignsTrain.skippedReason ?? "disabled"})`);
  else if (existsSync(trainCsv)) {
    const entries = parseTrainCsv(await readFile(trainCsv, "utf8"));
    console.log(`\nasl-signs train: ${entries.length} recordings, ${new Set(entries.map((e) => e.participant)).size} signers`);
    const result = pickRecordings(entries, plan.aslSignsWords, plan.aslSignsTrain.perWord, plan.seed);
    report("asl-signs train pick", result, plan.aslSignsTrain.averageFileMB, estimateGB);
    totalGB += estimateGB(result.picked.length, plan.aslSignsTrain.averageFileMB);
    await writeList(trainDir, result.picked, interleaveByWord);
  } else console.log(`\nasl-signs train: skipped (no ${trainCsv} yet)`);

  const wlaslDir = path.join(root, "wlasl");
  const wlaslJson = path.join(wlaslDir, "WLASL_v0.3.json");
  if (existsSync(wlaslJson)) {
    const missingFile = path.join(wlaslDir, "missing.txt");
    const missing = existsSync(missingFile) ? parseMissingList(await readFile(missingFile, "utf8")) : new Set();
    const clips = wlaslClips(JSON.parse(await readFile(wlaslJson, "utf8")), missing);
    console.log(`\nWLASL: ${clips.length} videos present (${missing.size} listed as missing)`);
    const glosses = Object.values(plan.wlasl.glosses).flat();
    const result = pickWlasl(clips, glosses, plan.wlasl.maxPerGloss, plan.seed);
    report("WLASL pick", result, plan.wlasl.averageFileMB, estimateGB);
    totalGB += estimateGB(result.picked.length, plan.wlasl.averageFileMB);
    await writeList(wlaslDir, result.picked, interleaveByWord);
    await writeFile(path.join(wlaslDir, "_clips.json"), JSON.stringify(result.picked, null, 1) + "\n");
  } else console.log(`\nWLASL: skipped (no ${wlaslJson} yet)`);

  console.log(`\nEstimated total of the lists: ${totalGB.toFixed(2)} GB (+ ${plan.mendeleyAlphabet.sizeGB} GB Mendeley alphabet zip)`);
} finally {
  await server.close();
}
