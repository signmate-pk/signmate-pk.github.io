#!/usr/bin/env node
/**
 * npm run datasets:build -- [--datasets <folder>] [--only rerun,wlasl,alphabet] [--per-word 200]
 *
 * Turns the downloaded datasets into one training store, SignBridge samples with where each came
 * from, who signed it and whether its licence lets it ship:
 *
 *   asl-signs-rerun/ (labels.parqet + Parquet landmarks, CC0)   → processed/store/asl-signs-rerun.ndjson
 *   processed/wlasl/*.json (dataset tool, WLASL videos, C-UDA)  → processed/store/wlasl.ndjson  (local only)
 *   processed/alphabet/*.json (dataset tool, Mendeley, CC BY)   → processed/store/mendeley-asl-alphabet.ndjson
 *   processed/alphabet-eval/*.json (its evaluation set)         → processed/store/mendeley-asl-alphabet-eval.ndjson  (test only)
 *   and processed/store/summary.json (counts per word, signer and source).
 *
 * Only the Basic ASL words (src/data/vocabulary.json) are kept. Files not downloaded yet are skipped,
 * so this can run while a download is still going. Datasets are only read; nothing leaves this computer.
 * The datasets folder: --datasets, else SIGNBRIDGE_DATASETS, else "datasets" next to the project.
 */
import { createWriteStream } from "node:fs";
import { mkdir, readdir, readFile, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import zlib from "node:zlib";
import { createServer } from "vite";

const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const args = process.argv.slice(2);
let datasets = process.env.SIGNBRIDGE_DATASETS || path.join(projectRoot, "..", "datasets");
let only = new Set(["rerun", "wlasl", "alphabet"]);
let perWord = 200;
/**
 * Rerun video shape: "auto" (one measurement for all signers) or "per-signer" (each measured). An A/B
 * on held-out signers showed no difference (docs/STEP-D-EVIDENCE.md), so the simpler one is the default.
 */
let aspectMode = "auto";
/** Added to the Rerun store names, to compare two builds side by side. */
let suffix = "";
for (let i = 0; i < args.length; i += 1) {
  const arg = args[i];
  const value = () => {
    const next = args[++i];
    if (next === undefined) throw new Error(`${arg} needs a value`);
    return next;
  };
  if (arg === "--datasets") datasets = value();
  else if (arg === "--only") only = new Set(value().split(","));
  else if (arg === "--per-word") perWord = Number(value());
  else if (arg === "--aspect") aspectMode = value();
  else if (arg === "--suffix") suffix = value();
  else throw new Error(`Unknown option ${arg}`);
}
datasets = path.resolve(datasets);
const storeDir = path.join(datasets, "processed", "store");

/** Only files inside `root` may be read (paths in dataset index files are data, not trusted). */
function insideOf(root) {
  return (relativePath) => {
    const resolved = path.resolve(root, relativePath);
    if (!resolved.startsWith(root + path.sep)) throw new Error(`Refusing a path outside ${root}: ${relativePath}`);
    return resolved;
  };
}

const arrayBuffer = (bytes) => bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
const exists = (file) => stat(file).then((s) => s.isFile() && s.size > 0, () => false);

async function writeStore(name, lines) {
  await mkdir(storeDir, { recursive: true });
  const file = path.join(storeDir, `${name}.ndjson`);
  const out = createWriteStream(file);
  for (const line of lines) if (!out.write(line + "\n")) await new Promise((resolve) => out.once("drain", resolve));
  await new Promise((resolve, reject) => out.end((error) => (error ? reject(error) : resolve())));
  return file;
}

function countBy(items, key) {
  const counts = {};
  for (const item of items) counts[key(item)] = (counts[key(item)] ?? 0) + 1;
  return counts;
}

const server = await createServer({ root: projectRoot, appType: "custom", logLevel: "error", server: { middlewareMode: true, hmr: false } });
try {
  const load = (p) => server.ssrLoadModule(p);
  const { collectAslSignsSamples, rightDominant } = await load("/src/datasets/aslSigns.ts");
  const sources = await load("/src/datasets/sources.ts");
  const { finalizeCapture } = await load("/src/training/sampleQuality.ts");
  const { BASIC_IDS } = await load("/src/vocabulary/basic.ts");
  const { STATIC_CATEGORIES } = await load("/src/vocabulary/types.ts");
  const { default: vocabulary } = await load("/src/data/vocabulary.json");
  const { default: plan } = await load("/scripts/data/dataset-plan.json");
  const basic = new Set(BASIC_IDS);
  const entryById = new Map(vocabulary.entries.map((entry) => [entry.id, entry]));
  const summary = { builtAt: new Date().toISOString(), datasets, sources: {} };
  const SKIP = new Set(["no-body", "hands-out"]);

  /** Shared by WLASL and the alphabet: a raw capture → a store line, or the reason it is skipped. */
  function convert(capture, wordId, id, meta, { mirror = true, skip = SKIP } = {}) {
    const entry = entryById.get(wordId);
    const dominant = mirror ? rightDominant(capture) : { capture, mirrored: false };
    const finalized = finalizeCapture(dominant.capture, { expectedHands: entry.oneOrTwoHanded, isStatic: STATIC_CATEGORIES.has(entry.category) });
    const problem = !finalized.accepted ? finalized.quality.issues[0] : finalized.quality.issues.find((issue) => skip.has(issue));
    if (problem) return { problem };
    const sample = sources.sampleFromFinalized(id, wordId, finalized);
    return { stored: sources.toStoreSample(sample, { ...meta, mirrored: dominant.mirrored }) };
  }

  // ---------------------------------------------------------------- Rerun Set (CC0)
  if (only.has("rerun")) {
    const root = path.join(datasets, "asl-signs-rerun");
    const inside = insideOf(root);
    const files = {
      readText: (p) => readFile(inside(p), "utf8"),
      readBinary: async (p) => arrayBuffer(await readFile(inside(p))),
      exists: (p) => exists(inside(p)),
      compressors: {
        GZIP: (input) => new Uint8Array(zlib.gunzipSync(input)),
        BROTLI: (input) => new Uint8Array(zlib.brotliDecompressSync(input)),
        ...(zlib.zstdDecompressSync ? { ZSTD: (input) => new Uint8Array(zlib.zstdDecompressSync(input)) } : {}),
      },
    };
    console.log(`Rerun Set: ${root}`);
    const started = Date.now();
    const { samples, report } = await collectAslSignsSamples(
      files,
      vocabulary,
      { perWord, aspect: aspectMode, fps: 30, addMissing: false, seed: 1, idPrefix: "asl-signs-rerun", onlyWords: basic },
      (done, total, sign) => process.stdout.write(`\r  ${done}/${total} words ${sign ? `(${sign})` : ""}`.padEnd(50)),
    );
    process.stdout.write("\n");
    const lines = samples.map((s) =>
      JSON.stringify(sources.toStoreSample(s.sample, { source: "asl-signs-rerun", signer: `asl-signs-rerun:${s.signer}`, shippable: true, mirrored: s.mirrored })),
    );
    const file = await writeStore(`asl-signs-rerun${suffix}`, lines);
    summary.sources[`asl-signs-rerun${suffix}`] = {
      licence: "CC0-1.0",
      shippable: true,
      file: path.relative(datasets, file),
      samples: samples.length,
      recordingsListed: report.recordings,
      notDownloaded: report.notDownloaded,
      aspect: report.aspect,
      aspectPerSigner: report.aspectPerSigner,
      skipped: report.skipped,
      mirrored: report.mirrored,
      words: Object.fromEntries(report.words.map((w) => [w.wordId, { sign: w.sign, how: w.how, onDisk: w.available, samples: w.imported, signers: w.signers }])),
      perSigner: countBy(samples, (s) => s.signer),
      mirroredPerSigner: countBy(samples.filter((s) => s.mirrored), (s) => s.signer),
    };
    console.log(`  ${samples.length} samples for ${report.words.length} words in ${((Date.now() - started) / 1000).toFixed(0)} s; aspect ${report.aspect.aspect.toFixed(3)}; skipped ${JSON.stringify(report.skipped)}`);

    // The Rerun signs left out of Basic ASL (animals, farm…): real signs the app must NOT turn into a
    // Basic word. Used only to measure false positives; never templates or training classes. Same aspect.
    const others = new Set(vocabulary.entries.map((entry) => entry.id).filter((id) => !basic.has(id)));
    const other = await collectAslSignsSamples(files, vocabulary, {
      perWord: 40,
      aspect: aspectMode === "per-signer" ? "per-signer" : report.aspect.aspect,
      fps: 30,
      addMissing: false,
      seed: 2,
      idPrefix: "asl-signs-rerun",
      onlyWords: others,
    });
    const otherLines = other.samples.map((s) =>
      JSON.stringify(sources.toStoreSample(s.sample, { source: "asl-signs-rerun", signer: `asl-signs-rerun:${s.signer}`, shippable: true, mirrored: s.mirrored })),
    );
    const otherFile = await writeStore(`asl-signs-rerun-other${suffix}`, otherLines);
    summary.sources[`asl-signs-rerun-other${suffix}`] = {
      licence: "CC0-1.0",
      use: "false-positive test only (signs outside the Basic ASL set)",
      file: path.relative(datasets, otherFile),
      samples: other.samples.length,
      words: Object.fromEntries(other.report.words.map((w) => [w.wordId, w.imported])),
    };
    console.log(`  + ${other.samples.length} recordings of ${other.report.words.length} signs outside the Basic set (false-positive test)`);
  }

  // ---------------------------------------------------------------- WLASL via the dataset tool (local only)
  if (only.has("wlasl")) {
    const folder = path.join(datasets, "processed", "wlasl");
    const names = (await readdir(folder).catch(() => [])).filter((name) => name.endsWith(".json")).sort();
    const map = sources.wlaslGlossMap(plan.wlasl.glosses, vocabulary.entries);
    const lines = [];
    const kept = [];
    const skipped = {};
    for (const name of names) {
      let json;
      try {
        json = JSON.parse(await readFile(path.join(folder, name), "utf8"));
      } catch {
        skipped.unreadable = (skipped.unreadable ?? 0) + 1;
        continue;
      }
      const wordId = map.get(String(json.gloss).toLowerCase());
      if (!wordId || !basic.has(wordId)) {
        skipped[`not mapped: ${json.gloss}`] = (skipped[`not mapped: ${json.gloss}`] ?? 0) + 1;
        continue;
      }
      const result = convert(sources.captureFromToolFile(json), wordId, `wlasl-${json.videoId}`, { source: "wlasl", signer: `wlasl:${json.signer}`, shippable: false });
      if (result.problem) {
        skipped[result.problem] = (skipped[result.problem] ?? 0) + 1;
        continue;
      }
      lines.push(JSON.stringify(result.stored));
      kept.push(result.stored);
    }
    const file = await writeStore("wlasl", lines);
    summary.sources.wlasl = {
      licence: "C-UDA-1.0 (computational use, no redistribution): LOCAL ONLY",
      shippable: false,
      file: path.relative(datasets, file),
      clipsProcessed: names.length,
      samples: kept.length,
      skipped,
      mirrored: kept.filter((s) => s.mirrored).length,
      words: countBy(kept, (s) => s.wordId),
      signersPerWord: Object.fromEntries([...new Set(kept.map((s) => s.wordId))].map((w) => [w, new Set(kept.filter((s) => s.wordId === w).map((s) => s.signer)).size])),
    };
    console.log(`WLASL: ${kept.length} samples from ${names.length} processed clips; skipped ${JSON.stringify(skipped)}`);
  }

  // ---------------------------------------------------------------- Mendeley alphabet pictures (CC BY 4.0)
  // processed/alphabet: training pictures; processed/alphabet-eval: the dataset's separate "Controlled
  // Evaluation Dataset", kept as its own store so it is only ever used to test.
  const alphabetSets = [
    ["alphabet", "mendeley-asl-alphabet"],
    ["alphabet-eval", "mendeley-asl-alphabet-eval"],
  ];
  for (const [processedName, storeName] of only.has("alphabet") ? alphabetSets : []) {
    const folder = path.join(datasets, "processed", processedName);
    const names = (await readdir(folder).catch(() => [])).filter((name) => /^[A-Z]\.json$/.test(name)).sort();
    if (names.length === 0) continue;
    const lines = [];
    const kept = [];
    const skipped = {};
    let withBody = 0;
    let falseBodies = 0;
    for (const name of names) {
      const json = JSON.parse(await readFile(path.join(folder, name), "utf8"));
      const wordId = `letter-${String(json.letter).toLowerCase()}`;
      if (!basic.has(wordId)) continue;
      for (const picture of json.pictures) {
        // These pictures are close crops of a hand (192×192): no body is in view, so a "body" MediaPipe
        // reports in one is a false detection (checked: shoulders 0.1 apart around the wrist). Ignored.
        if (picture.pose) falseBodies += 1;
        // MediaPipe's Left/Right label on these crops is the other way round from live video (measured:
        // sources.withHandLabelsReversed, STEP-D-EVIDENCE finding 10), so it is swapped back first.
        const capture = sources.captureFromPicture(sources.withHandLabelsReversed({ ...picture, pose: null }));
        if (!capture) {
          skipped["no hand found"] = (skipped["no hand found"] ?? 0) + 1;
          continue;
        }
        // The dataset does not name its signers: the source video stands in (sources.alphabetSignerOf).
        const signer = sources.alphabetSignerOf(picture.file);
        const id = `mendeley-${picture.file.replace(/^.*?(Dataset_Original|Controlled Evaluation Dataset)\//, "$1/").replace(/[^\w]+/g, "-")}`;
        // A left-hand picture (most of them, once the label is swapped back) is mirrored, as
        // for the Rerun Set's left-handed signers, so every letter template is right-handed; left-handed
        // visitors are still recognized through mirrored matching. A missing body is allowed (recorded in
        // the quality issues; features place the hand beside the shoulder, see sequence.NO_BODY_WRIST).
        const result = convert(capture, wordId, id, { source: "mendeley-asl-alphabet", signer: `mendeley-asl-alphabet:${signer}`, shippable: true }, { mirror: true, skip: new Set(["hands-out"]) });
        if (result.problem) {
          skipped[result.problem] = (skipped[result.problem] ?? 0) + 1;
          continue;
        }
        if (!result.stored.quality.issues.includes("no-body")) withBody += 1;
        lines.push(JSON.stringify(result.stored));
        kept.push(result.stored);
      }
    }
    const file = await writeStore(storeName, lines);
    summary.sources[storeName] = {
      licence: "CC-BY-4.0 (credit: Elisa Cabana Garceran del Vall, DOI 10.17632/97yd3b5f5h.1)",
      shippable: true,
      ...(processedName === "alphabet-eval" ? { use: "test only (the dataset's Controlled Evaluation Dataset)" } : {}),
      file: path.relative(datasets, file),
      samples: kept.length,
      withBody,
      mirroredLeftHands: kept.filter((s) => s.mirrored).length,
      falseBodiesIgnored: falseBodies,
      skipped,
      words: countBy(kept, (s) => s.wordId),
      perSigner: countBy(kept, (s) => s.signer),
    };
    console.log(`${storeName}: ${kept.length} samples (${withBody} with a body) from ${names.length} letters; skipped ${JSON.stringify(skipped)}`);
  }

  await mkdir(storeDir, { recursive: true });
  const summaryFile = path.join(storeDir, "summary.json");
  let previous = {};
  try {
    previous = JSON.parse(await readFile(summaryFile, "utf8")).sources ?? {};
  } catch {
    previous = {};
  }
  summary.sources = { ...previous, ...summary.sources };
  await writeFile(summaryFile, JSON.stringify(summary, null, 2));
  console.log(`Summary: ${summaryFile}`);
} finally {
  await server.close();
}
