#!/usr/bin/env node
/**
 * npm run import:asl-signs -- <path to the unzipped asl-signs folder, or its Rerun Set folder> [options]
 *
 * Converts Google's Kaggle "asl-signs" dataset (Isolated Sign Language Recognition, train.csv) or its
 * Rerun Set (CC0, labels.parqet; files not downloaded yet are skipped) into a SignBridge
 * backup file: the recordings of every sign that is also in SignBridge's vocabulary, from as many
 * different signers as possible. Then in SignBridge: Train → Import → choose the file → Merge, and
 * Retrain.
 *
 * Options:
 *   --out <file>        where to write the backup (default: asl-signs-import.signbridge)
 *   --per-word <n>      recordings per word (default 15)
 *   --aspect <auto|0.75|3:4>  video width ÷ height; auto measures it from the hands (default)
 *   --fps <n>           frame rate of the recordings (default 30)
 *   --add-missing       also add the dataset's other signs as new words ("From asl-signs")
 *   --seed <n>          which recordings are picked (default 1)
 *
 * The dataset is only read. The conversion code is src/datasets/aslSigns.ts (unit-tested).
 */
import { readFile, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import zlib from "node:zlib";
import { createServer } from "vite";

function usage(message) {
  if (message) console.error(`\n${message}`);
  console.error("\nUsage: npm run import:asl-signs -- <asl-signs folder> [--out file] [--per-word 15] [--aspect auto] [--fps 30] [--add-missing]\n");
  process.exit(1);
}

const args = process.argv.slice(2);
const options = { perWord: 15, aspect: "auto", fps: 30, addMissing: false, seed: 1 };
let folder = null;
let out = "asl-signs-import.signbridge";
for (let i = 0; i < args.length; i += 1) {
  const arg = args[i];
  const value = () => {
    const next = args[++i];
    if (next === undefined) usage(`${arg} needs a value.`);
    return next;
  };
  if (arg === "--out") out = value();
  else if (arg === "--per-word") options.perWord = Number(value());
  else if (arg === "--fps") options.fps = Number(value());
  else if (arg === "--seed") options.seed = Number(value());
  else if (arg === "--add-missing") options.addMissing = true;
  else if (arg === "--aspect") {
    const text = value();
    if (text === "auto") options.aspect = "auto";
    else {
      const [w, h] = text.includes(":") ? text.split(":").map(Number) : [Number(text), 1];
      options.aspect = w / h;
    }
  } else if (arg.startsWith("--")) usage(`Unknown option ${arg}.`);
  else folder = arg;
}
if (!folder) usage("Give the path to the unzipped asl-signs folder (the one with train.csv).");
if (!(options.perWord >= 1 && options.perWord <= 200)) usage("--per-word must be between 1 and 200.");
if (!(options.fps > 1 && options.fps <= 240)) usage("--fps must be a frame rate such as 30.");
if (options.aspect !== "auto" && !(options.aspect > 0.2 && options.aspect < 5)) usage("--aspect must be like 0.75, 3:4 or auto.");

const root = path.resolve(folder);
const has = (name) => stat(path.join(root, name)).then(() => true, () => false);
const rerun = !(await has("train.csv")) && (await has("labels.parqet"));
if (!rerun && !(await has("train.csv"))) {
  usage(`No train.csv or labels.parqet in ${root}. Give the folder of asl-signs (train.csv) or of its Rerun Set (labels.parqet).`);
}
// Rerun Set sample ids get their own prefix, so both datasets can be in one library without clashes.
options.idPrefix = rerun ? "asl-signs-rerun" : "asl-signs";

/** Only files inside the dataset folder may be read (train.csv paths are data, not trusted). */
function inside(relativePath) {
  const resolved = path.resolve(root, relativePath);
  if (resolved !== root && !resolved.startsWith(root + path.sep)) throw new Error(`Refusing a path outside the dataset folder: ${relativePath}`);
  return resolved;
}

const files = {
  readText: (p) => readFile(inside(p), "utf8"),
  readBinary: async (p) => {
    const bytes = await readFile(inside(p));
    return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
  },
  // A download that is still running (or stopped early) has only some files: use those.
  exists: (p) => stat(inside(p)).then((s) => s.isFile() && s.size > 0, () => false),
  // Snappy is built into the reader; these cover the other common Parquet codecs.
  compressors: {
    GZIP: (input) => new Uint8Array(zlib.gunzipSync(input)),
    BROTLI: (input) => new Uint8Array(zlib.brotliDecompressSync(input)),
    ...(zlib.zstdDecompressSync ? { ZSTD: (input) => new Uint8Array(zlib.zstdDecompressSync(input)) } : {}),
  },
};

const server = await createServer({ appType: "custom", logLevel: "error", server: { middlewareMode: true, hmr: false } });
try {
  const { buildAslSignsBackup } = await server.ssrLoadModule("/src/datasets/aslSigns.ts");
  const { default: vocabulary } = await server.ssrLoadModule("/src/data/vocabulary.json");
  console.log(`Reading ${root} …`);
  const started = Date.now();
  const { backup, report } = await buildAslSignsBackup(files, vocabulary, options, (done, total, sign) => {
    process.stdout.write(`\r  ${done}/${total} words ${sign ? `(${sign})` : ""}`.padEnd(60));
  });
  process.stdout.write("\n");

  const target = path.resolve(out);
  await writeFile(target, Buffer.from(await backup.arrayBuffer()));
  const reportPath = target.replace(/\.signbridge$/, "") + ".report.json";
  await writeFile(reportPath, JSON.stringify(report, null, 2));

  const a = report.aspect;
  console.log(`\nDataset (${report.layout}): ${report.recordings.toLocaleString()} recordings listed, ${report.notDownloaded.toLocaleString()} of them not downloaded; ${report.datasetSigns} signs on disk`);
  console.log(
    a.source === "measured"
      ? `Video shape: measured ${a.raw.toFixed(3)} from ${a.handFrames} hands → using ${a.aspect.toFixed(3)} (width ÷ height)`
      : `Video shape: ${a.aspect.toFixed(3)} (given)`,
  );
  console.log(`Imported: ${report.samples} recordings for ${report.words.length} words` + (report.mirrored ? ` (${report.mirrored} left-handed ones mirrored)` : ""));
  const skipped = Object.entries(report.skipped);
  if (skipped.length) console.log(`Skipped: ${skipped.map(([issue, n]) => `${n} ${issue}`).join(", ")}`);
  const thin = report.words.filter((w) => w.imported < Math.min(5, options.perWord));
  if (thin.length) console.log(`Fewer than 5 recordings: ${thin.map((w) => `${w.word} (${w.imported})`).join(", ")}`);
  if (report.unmatched.length) {
    console.log(`\nNot in SignBridge's vocabulary (${report.unmatched.length}, use --add-missing to add them):`);
    console.log(`  ${report.unmatched.join(", ")}`);
  }
  console.log(`\nWrote ${target} (${(backup.size / 1024 / 1024).toFixed(1)} MB) in ${((Date.now() - started) / 1000).toFixed(0)} s`);
  console.log(`Details: ${reportPath}`);
  console.log("\nNext: SignBridge → Train → Import → choose the file → Merge into my library → Retrain.");
} finally {
  await server.close();
}
