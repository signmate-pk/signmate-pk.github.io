#!/usr/bin/env node
/**
 * npm run local:wlasl -- [--datasets <folder>] [--out <file.signbridge>]
 *
 * LOCAL USE ONLY. Turns the WLASL recordings (processed/store/wlasl.ndjson: help, name, you, me, want,
 * the numbers, J …) into a SignBridge backup the owner imports into their OWN library on this
 * computer (Training Studio → Import → "Merge into my library"). WLASL's licence (C-UDA) forbids
 * redistribution, so:
 *   - the file is written outside the project folder (default <datasets>/local-only/), never into
 *     public/ or anything that ships; the script refuses a path inside the project;
 *   - only non-shippable samples go in, and no model;
 *   - a README next to it says not to share it, nor any backup exported after importing it.
 *
 * In the app these recordings count as dataset recordings (ids "wlasl-…"): the owner's own recordings
 * win a close call, and Retrain never measures on them.
 */
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createServer } from "vite";

const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const args = process.argv.slice(2);
let datasets = process.env.SIGNBRIDGE_DATASETS || path.join(projectRoot, "..", "datasets");
let out = null;
for (let i = 0; i < args.length; i += 1) {
  const arg = args[i];
  const value = () => {
    const next = args[++i];
    if (next === undefined) throw new Error(`${arg} needs a value`);
    return next;
  };
  if (arg === "--datasets") datasets = value();
  else if (arg === "--out") out = value();
  else throw new Error(`Unknown option ${arg}`);
}
datasets = path.resolve(datasets);
out = path.resolve(out ?? path.join(datasets, "local-only", "wlasl-words.signbridge"));

const server = await createServer({ root: projectRoot, appType: "custom", logLevel: "error", server: { middlewareMode: true, hmr: false } });
try {
  const load = (p) => server.ssrLoadModule(p);
  const { isInsideFolder, localOnlySamples } = await load("/src/datasets/localOnly.ts");
  if (isInsideFolder(out, projectRoot)) throw new Error(`Refusing to write ${out}: it is inside the project folder, and WLASL data must never ship with the app.`);
  const sources = await load("/src/datasets/sources.ts");
  const { encodeBackup } = await load("/src/storage/backup.ts");
  const { default: vocabulary } = await load("/src/data/vocabulary.json");
  const entryById = new Map(vocabulary.entries.map((entry, index) => [entry.id, { entry, index }]));

  const { samples: stored, damaged } = sources.parseStore(await readFile(path.join(datasets, "processed", "store", "wlasl.ndjson"), "utf8"));
  if (damaged) console.warn(`wlasl: ${damaged} damaged lines skipped`);
  const { samples: chosen, unknownWords } = localOnlySamples(stored, new Set(entryById.keys()));
  if (unknownWords.length) console.warn(`Not in the vocabulary, left out: ${unknownWords.join(", ")}`);

  const now = Date.now();
  const wordIds = [...new Set(chosen.map((s) => s.wordId))];
  const words = wordIds.map((id) => {
    const { entry, index } = entryById.get(id);
    return { ...entry, synonyms: [...entry.synonyms], samplesCount: 0, trained: false, emoji: null, builtIn: true, order: index, poorSamples: 0, twoHandSamples: 0, createdAt: now, updatedAt: now };
  });
  const samples = chosen.map((s, i) => sources.storeToSampleRecord(s, now + i));
  const backup = await encodeBackup({ createdAt: now, language: vocabulary.language, languageName: vocabulary.languageName, words, samples, models: [], deletedBuiltIns: [] });

  await mkdir(path.dirname(out), { recursive: true });
  await writeFile(out, Buffer.from(await backup.arrayBuffer()));
  await writeFile(
    path.join(path.dirname(out), "README.txt"),
    [
      "LOCAL USE ONLY - do not share, upload or ship.",
      "",
      `${path.basename(out)}: ${samples.length} WLASL recordings of ${words.length} words (hand and body landmarks only).`,
      "WLASL's licence (C-UDA) forbids redistribution. Use it on this computer only:",
      "SignBridge > Train > Import > choose this file > Merge into my library.",
      "",
      "After importing, your own backups (Export backup) contain these recordings too:",
      "keep those backups private as well.",
      "",
    ].join("\r\n"),
  );
  const signers = new Set(chosen.map((s) => s.signer)).size;
  console.log(`Local-only file: ${words.length} words, ${samples.length} recordings from ${signers} signers, ${(backup.size / 1024 / 1024).toFixed(1)} MB → ${out}`);
} finally {
  await server.close();
}
