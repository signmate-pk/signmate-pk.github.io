#!/usr/bin/env node
/**
 * npm run train:pool -- --reports fold-1,fold-2,... [--datasets <folder>] [--out pooled]
 *
 * Pools the train-tool reports of several signer folds (processed/models/<name>.report.json): one
 * decision rule chosen on all folds' validation signers, measured on all folds' test signers
 * (src/training/pool.ts). Writes processed/models/<out>.json and prints a summary.
 */
import { readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createServer } from "vite";

const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const args = process.argv.slice(2);
let datasets = process.env.SIGNBRIDGE_DATASETS || path.join(projectRoot, "..", "datasets");
let reports = [];
let out = "pooled";
for (let i = 0; i < args.length; i += 1) {
  const arg = args[i];
  const value = () => {
    const next = args[++i];
    if (next === undefined) throw new Error(`${arg} needs a value`);
    return next;
  };
  if (arg === "--datasets") datasets = value();
  else if (arg === "--reports") reports = value().split(",");
  else if (arg === "--out") out = value();
  else throw new Error(`Unknown option ${arg}`);
}
if (reports.length === 0) throw new Error("Give --reports fold-1,fold-2,…");
const models = path.join(path.resolve(datasets), "processed", "models");
const safeName = (name) => {
  if (!/^[\w-]+$/.test(name)) throw new Error(`Bad report name ${name}`);
  return name;
};

const server = await createServer({ root: projectRoot, appType: "custom", logLevel: "error", server: { middlewareMode: true, hmr: false } });
try {
  const { poolFolds } = await server.ssrLoadModule("/src/training/pool.ts");
  const { poolPersonal } = await server.ssrLoadModule("/src/training/personal.ts");
  const { default: vocabulary } = await server.ssrLoadModule("/src/data/vocabulary.json");
  const category = new Map(vocabulary.entries.map((e) => [e.id, e.category]));
  const groupOf = (id) => (category.get(id) === "Alphabet" ? "letters" : category.get(id) === "Numbers" ? "numbers" : "words");

  const folds = [];
  const personalFolds = [];
  const chosen = [];
  let limits = null;
  for (const name of reports) {
    const report = JSON.parse(await readFile(path.join(models, `${safeName(name)}.report.json`), "utf8"));
    if (!report.signs) throw new Error(`${name} has no per-sign results (made by an older train tool): run it again.`);
    folds.push(report.signs);
    if (report.personal) personalFolds.push(report.personal);
    chosen.push(`${name}: network weight ${report.rule?.networkWeight ?? "formula"}, closeness ×${report.rule?.closenessScale ?? "?"}`);
    limits ??= { maxFalse: report.config.maxFalse, maxWrong: report.config.maxWrong };
  }
  const pooled = poolFolds(folds, groupOf, limits.maxFalse, limits.maxWrong);
  // The own-recordings simulation only when every fold ran it (else the folds would not compare).
  const personal = personalFolds.length === folds.length ? poolPersonal(personalFolds, pooled.rule) : null;
  await writeFile(path.join(models, `${safeName(out)}.json`), JSON.stringify({ reports, ...pooled, personal }, null, 1));

  const pct = (x) => `${(x * 100).toFixed(1)}%`;
  const rate = (r) => `${pct(r.correct / Math.max(1, r.positives))} right, ${pct(r.wrong / Math.max(1, r.positives))} wrong, ${pct(r.unsure / Math.max(1, r.positives))} "?"`;
  console.log(`${pooled.folds} folds; rule (chosen on validation signers): threshold ${pooled.rule.threshold}, agreement ${pooled.rule.minAgreement}`);
  for (const line of chosen) console.log(`  ${line}`);
  for (const [group, g] of Object.entries(pooled.groups)) {
    console.log(`  ${group.padEnd(8)} ${g.top.tested} signs  top-1 ${pct(g.top.top1)}  top-3 ${pct(g.top.top3)}  at the rule: ${rate(g.atRule)}`);
  }
  if (pooled.mirrored) console.log(`  mirrored (left-handed): ${rate(pooled.mirrored)}`);
  console.log(`  outside the vocabulary: ${pooled.negatives.negatives} signs, ${pct(pooled.negatives.falsePositiveRate)} shown as a word`);
  for (const [source, r] of Object.entries(pooled.negativesBySource)) console.log(`    ${source}: ${r.negatives} signs, ${pct(r.falsePositiveRate)} shown as a word`);
  if (personal) {
    console.log("  own recordings (simulated on the test signers, at the same rule):");
    for (const row of personal) {
      console.log(
        `    ${row.shots} own, dataset ×${row.datasetFactor}: ${row.top.tested} signs, top-1 ${pct(row.top.top1)}, top-3 ${pct(row.top.top3)}; at the rule ${rate(row.atRule)}; outside shown ${pct(row.outsideShown)} of ${row.outsideSigns}`,
      );
    }
  }
  console.log(`  time per sign: median ${pooled.msMedian?.toFixed(1)} ms, 95% ${pooled.msP95?.toFixed(1)} ms`);
  console.log(`  most confused: ${pooled.pairs.slice(0, 10).map((p) => `${p.a}/${p.b} ×${p.count}`).join(", ")}`);
  console.log(`→ ${path.join(models, `${out}.json`)}`);
} finally {
  await server.close();
}
