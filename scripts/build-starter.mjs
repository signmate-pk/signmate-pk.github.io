#!/usr/bin/env node
/**
 * npm run starter:build -- --model <processed/models/name> [--per-word 12] [--datasets <folder>]
 *                          [--network-weight 0.5] [--measured pooled]
 *
 *   --network-weight  replaces the weight chosen by the one fold that trained the model with one
 *                     chosen on every fold's validation signers (docs/STEP-E-RESULTS.md)
 *   --measured        a pooled report (npm run train:pool): the accuracy on new people that the
 *                     manifest states
 *
 * Builds the starter library that ships with the app and loads on first launch:
 *   public/starter/starter-library.signbridge   a normal SignBridge backup (words, samples, model)
 *   public/starter/manifest.json                version, sources, licences, counts
 *
 * ONLY data whose licence allows shipping goes in: the Rerun Set (CC0) and the Mendeley alphabet
 * (CC BY 4.0, credited in the manifest and the app's About text). Every sample is checked; WLASL
 * (C-UDA, local only) is refused, and so is a model trained on it.
 *
 * Samples per word are spread over as many signers as possible (the few-shot matcher's templates).
 */
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createServer } from "vite";

const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const args = process.argv.slice(2);
let datasets = process.env.SIGNBRIDGE_DATASETS || path.join(projectRoot, "..", "datasets");
let model = null;
let perWord = 12;
let stores = ["asl-signs-rerun", "mendeley-asl-alphabet"];
let networkWeight = null;
let measured = null;
for (let i = 0; i < args.length; i += 1) {
  const arg = args[i];
  const value = () => {
    const next = args[++i];
    if (next === undefined) throw new Error(`${arg} needs a value`);
    return next;
  };
  if (arg === "--datasets") datasets = value();
  else if (arg === "--model") model = value();
  else if (arg === "--per-word") perWord = Number(value());
  else if (arg === "--stores") stores = value().split(",");
  else if (arg === "--network-weight") networkWeight = Number(value());
  else if (arg === "--measured") measured = value();
  else throw new Error(`Unknown option ${arg}`);
}
datasets = path.resolve(datasets);
if (!model) throw new Error("Give --model processed/models/<name> (a model trained only on shippable data).");

const SHIPPABLE_SOURCES = new Set(["asl-signs-rerun", "mendeley-asl-alphabet"]);
// 2: the network knows only the active vocabulary (src/vocabulary/active.ts). A higher version makes
// installed apps replace an older starter network (never one the user trained); samples already
// installed are kept.
const STARTER_VERSION = 2;

const server = await createServer({ root: projectRoot, appType: "custom", logLevel: "error", server: { middlewareMode: true, hmr: false } });
try {
  const load = (p) => server.ssrLoadModule(p);
  const sources = await load("/src/datasets/sources.ts");
  const { spreadPerWord } = await load("/src/training/offlineEval.ts");
  const { starterModelMeta, measuredSummary } = await load("/src/training/starterMeta.ts");
  if (measured !== null && !/^[\w-]+$/.test(measured)) throw new Error(`Bad pooled report name ${measured}`);
  const { DATASET_TEMPLATE_FACTOR } = await load("/src/datasets/origin.ts");
  const measuredOnNewSigners =
    measured === null ? null : measuredSummary(JSON.parse(await readFile(path.join(datasets, "processed", "models", `${measured}.json`), "utf8")), DATASET_TEMPLATE_FACTOR);
  const { encodeBackup } = await load("/src/storage/backup.ts");
  const { default: vocabulary } = await load("/src/data/vocabulary.json");
  const entryById = new Map(vocabulary.entries.map((entry, index) => [entry.id, { entry, index }]));

  // ---- samples: shippable only, checked one by one
  const all = [];
  for (const name of stores) {
    const { samples, damaged } = sources.parseStore(await readFile(path.join(datasets, "processed", "store", `${name}.ndjson`), "utf8"));
    if (damaged) console.warn(`${name}: ${damaged} damaged lines skipped`);
    for (const sample of samples) {
      if (sample.shippable !== true || !SHIPPABLE_SOURCES.has(sample.source)) throw new Error(`Refusing ${sample.id}: source ${sample.source} may not ship.`);
      if (!entryById.has(sample.wordId)) continue;
      all.push(sample);
    }
  }
  // Best-quality recordings first within each signer, then spread over signers.
  all.sort((a, b) => b.quality.score - a.quality.score || a.id.localeCompare(b.id));
  const chosen = spreadPerWord(all, perWord);

  // ---- the model: must have been trained on shippable data only
  const meta = JSON.parse(await readFile(path.join(datasets, `${model}.json`), "utf8"));
  const weights = await readFile(path.join(datasets, `${model}.bin`));
  const trainedOn = meta.trainedOnStores ?? [];
  if (!Array.isArray(trainedOn) || trainedOn.length === 0 || trainedOn.some((store) => !stores.includes(store))) {
    throw new Error(`The model ${model} does not say it was trained only on ${stores.join(", ")} (trainedOnStores: ${JSON.stringify(trainedOn)}).`);
  }
  // Only the network trained on every signer ships (train-tool's "<name>-all"): then every shipped
  // recording is one it trained on, and the app's Accuracy Test must know that (trainedSampleIds).
  if (!Array.isArray(meta.heldOutSigners) || meta.heldOutSigners.length > 0) {
    throw new Error(`${model} kept signers out of its training (${JSON.stringify(meta.heldOutSigners)}): ship the "-all" model.`);
  }
  const modelWords = new Set(meta.classes);
  const sampleWords = new Set(chosen.map((s) => s.wordId));
  const missing = [...modelWords].filter((id) => !sampleWords.has(id));
  if (missing.length) throw new Error(`The model knows words with no starter samples (the app would never show them): ${missing.join(", ")}`);
  // Every word keeps its samples (Text → Sign plays them), but the network is for the active words only.
  // Words dropped after training are the one allowed exception: the app ignores their outputs.
  const { ACTIVE_WORD_IDS, DROPPED_AFTER_TRAINING } = await load("/src/vocabulary/active.ts");
  const outside = [...modelWords].filter((id) => !ACTIVE_WORD_IDS.has(id) && !DROPPED_AFTER_TRAINING.includes(id));
  if (outside.length) throw new Error(`The model knows ${outside.length} words outside the active vocabulary (train it with words: the active list): ${outside.slice(0, 10).join(", ")}…`);

  // ---- words: the shipped vocabulary entries that get samples
  const now = Date.now();
  const words = [...sampleWords].map((id) => {
    const { entry, index } = entryById.get(id);
    return { ...entry, synonyms: [...entry.synonyms], samplesCount: 0, trained: modelWords.has(id), emoji: null, builtIn: true, order: index, poorSamples: 0, twoHandSamples: 0, createdAt: now, updatedAt: now };
  });
  const samples = chosen.map((s, i) => sources.storeToSampleRecord(s, now + i));
  const modelMeta = starterModelMeta(meta, STARTER_VERSION, samples.map((s) => s.id), networkWeight);
  const backup = await encodeBackup({
    createdAt: now,
    language: vocabulary.language,
    languageName: vocabulary.languageName,
    words,
    samples,
    models: [
      {
        id: "sign-classifier",
        kind: "sequence-classifier",
        createdAt: now,
        meta: modelMeta,
        data: weights.buffer.slice(weights.byteOffset, weights.byteOffset + weights.byteLength),
      },
    ],
    deletedBuiltIns: [],
  });

  const outDir = path.join(projectRoot, "public", "starter");
  await mkdir(outDir, { recursive: true });
  await writeFile(path.join(outDir, "starter-library.signbridge"), Buffer.from(await backup.arrayBuffer()));
  const bySource = {};
  for (const s of chosen) bySource[s.source] = (bySource[s.source] ?? 0) + 1;
  const manifest = {
    format: "signbridge-starter",
    version: STARTER_VERSION,
    createdAt: new Date(now).toISOString(),
    file: "starter-library.signbridge",
    bytes: backup.size,
    words: words.length,
    samples: samples.length,
    samplesPerWord: perWord,
    activeWords: ACTIVE_WORD_IDS.size,
    signers: new Set(chosen.map((s) => s.signer)).size,
    model: {
      classes: meta.classes.length,
      epochs: meta.epochs,
      networkWeight: modelMeta.networkWeight ?? null,
      ...(measuredOnNewSigners ? { measuredOnNewSigners } : { heldOutAccuracy: modelMeta.heldOutTest ?? null }),
    },
    sources: {
      "asl-signs-rerun": {
        samples: bySource["asl-signs-rerun"] ?? 0,
        name: "Google - Isolated Sign Language Recognition, Rerun Set (Kaggle: sohier/461054610546105)",
        licence: "CC0 1.0 (public domain)",
      },
      "mendeley-asl-alphabet": {
        samples: bySource["mendeley-asl-alphabet"] ?? 0,
        name: "ASL alphabet pictures, Mendeley Data, DOI 10.17632/97yd3b5f5h.1",
        licence: "CC BY 4.0 — credit: Elisa Cabana Garceran del Vall",
      },
    },
    note: "Landmarks only (no pictures or video). WLASL data is never included (local use only).",
  };
  await writeFile(path.join(outDir, "manifest.json"), JSON.stringify(manifest, null, 2) + "\n");
  console.log(`Starter library: ${words.length} words, ${samples.length} samples (${JSON.stringify(bySource)}), ${(backup.size / 1024 / 1024).toFixed(1)} MB → ${outDir}`);
} finally {
  await server.close();
}
