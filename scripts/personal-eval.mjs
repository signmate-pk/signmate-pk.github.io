/**
 * npm run personal:eval -- <backup.signbridge> [--cv] [--cv-personal] [--folds 3] [--epochs 60]
 *                          [--outside-every 3] [--no-left-handed] [--save-baseline] [--out <folder>]
 *
 * Measures the app's own recognizer on the owner's recordings (src/personal/evaluate.ts), with the live
 * decision rule, for several engine settings side by side, all with the stored network:
 *   before                    weighted matching, the network voting on every word (up to 2026-12-09)
 *   personal-first, no guard  your recordings alone for words with 3+ of them; a starter network
 *                             votes only on the other words (templatePolicy.ts)
 *   live                      what live recognition does now: the above plus your recordings of other
 *                             signs as "not a word" examples (penalizeOutside in combine.ts)
 *   live replay               the live configuration on each recording as live sign detection cuts it
 *                             (liveReplay.ts), with the hands out of view / lowered between signs
 *   --cv adds networks trained per fold, as Retrain trains them (k-fold, never tested on what they
 *   trained on), with the live matcher; --cv-personal also trains on your recordings only.
 * Signs outside the vocabulary (all your recordings of other signs, every n-th starter recording of
 * the library's other words) measure false alarms.
 *
 * Writes eval-<time>.json, eval-<time>.md (per-word precision/recall/F1 and confusion matrices) and
 * confusion CSVs next to the backup (never inside the project).
 */
import { writeFile } from "node:fs/promises";
import path from "node:path";
import { argument, readBackupFile, reportsFolder, stamp, startBackend, startLoader } from "./personal-common.mjs";

const file = process.argv[2];
if (!file || file.startsWith("--")) {
  console.error("Usage: npm run personal:eval -- <backup.signbridge> [--cv] [--cv-personal] [--folds 3] [--epochs 60] [--outside-every 3] [--no-left-handed] [--save-baseline | --baseline-only] [--out <folder>]");
  process.exit(2);
}
/** Only save the regression baseline (the live configuration), skip the comparison. */
const baselineOnly = process.argv.includes("--baseline-only");
const withCv = process.argv.includes("--cv") && !baselineOnly;
const folds = Number(argument("--folds") ?? 3);
const epochs = Number(argument("--epochs") ?? 60);
const outsideEvery = Number(argument("--outside-every") ?? 3);
/** Also test every recording's mirror image, as the app's Accuracy Test does (its "overall"). */
const leftHanded = !process.argv.includes("--no-left-handed");
const WEIGHTS = [0.35, 0.5, 0.65, 0.8];
const THRESHOLDS = [0.45, 0.5, 0.55, 0.6, 0.65, 0.7, 0.75, 0.8, 0.85];

const loader = await startLoader();
try {
  const { load } = loader;
  const content = await readBackupFile(load, file);
  const out = await reportsFolder(file, argument("--out"));
  const E = await load("/src/personal/evaluate.ts");
  const M = await load("/src/personal/metrics.ts");
  const P = await load("/src/recognition/templatePolicy.ts");
  const { isDatasetSample } = await load("/src/datasets/origin.ts");
  const model = await load("/src/recognition/model.ts");
  const { blendWeight, networkBarShare } = await load("/src/recognition/combine.ts");
  console.log(`TF.js backend: ${await startBackend(load)}`);

  const byWord = E.recognizedRecords(content);
  const recognized = new Set(byWord.keys());
  const records = [...byWord.values()].flat();
  const outside = E.outsideRecords(content, outsideEvery);
  const starterOnly = E.starterOnlyWords(byWord);
  const own = records.filter((r) => !isDatasetSample(r.id));
  console.log(`${byWord.size} recognized words, ${records.length} recordings (${own.length} yours), ${starterOnly.size} starter-only words; ${outside.length} signs outside the vocabulary.`);

  const stored = content.models.find((m) => m.id === "sign-classifier");
  const storedNet = stored ? await model.deserializeClassifier(stored.meta, stored.data) : null;
  const storedWeight = blendWeight(storedNet);
  if (storedNet) console.log(`Stored network: ${storedNet.classes.length} words, weight ${storedWeight}${storedNet.starter !== null ? ` (starter v${storedNet.starter})` : ""}.`);

  const rule = E.APP_RULE;
  const pct = (v) => `${(100 * v).toFixed(1)}%`;
  const results = [];
  const sweeps = [];
  const card = (tests, weight, threshold = rule.threshold, share = 1) => E.scorecard(E.decideAll(tests, weight, { ...rule, threshold }, share), starterOnly, recognized);
  const keep = (name, tests, weight, extra = {}, share = 1) => {
    const c = card(tests, weight, rule.threshold, share);
    results.push({ name, weight, rule, ...extra, card: c });
    const o = c.own;
    console.log(
      `  ${name.padEnd(30)} yours ${pct(o.accuracy)} (${o.correct}/${o.tested}) ?${o.unsure} wrong ${o.wrong} F1 ${pct(o.macroF1)}` +
        (c.dataset ? ` | starter recs ${pct(c.dataset.accuracy)} wrong ${c.dataset.wrong}` : "") +
        (c.outside ? ` | outside shown ${c.outside.shown}/${c.outside.tested} (${pct(c.outside.rate)})` : "") +
        (c.ownOutside ? ` | your other signs shown ${c.ownOutside.shown}/${c.ownOutside.tested}` : "") +
        (c.ownNetworkVoted ? ` | yours the network voted on: ${c.ownNetworkVoted.correct}/${c.ownNetworkVoted.tested} right, ${c.ownNetworkVoted.wrong} wrong` : "") +
        ` | overall ${pct(c.overall.accuracy)} of ${c.overall.tested}`,
    );
  };
  const sweep = (name, tests, weight, share = 1) => {
    const rows = THRESHOLDS.map((threshold) => {
      const c = card(tests, weight, threshold, share);
      return {
        threshold,
        ownRight: c.own.correct,
        ownUnsure: c.own.unsure,
        ownWrong: c.own.wrong,
        ownTested: c.own.tested,
        ownMacroF1: c.own.macroF1,
        datasetRight: c.dataset?.correct ?? 0,
        datasetWrong: c.dataset?.wrong ?? 0,
        datasetTested: c.dataset?.tested ?? 0,
        outsideShown: c.outside?.shown ?? 0,
        outsideTested: c.outside?.tested ?? 0,
        ownOutsideShown: c.ownOutside?.shown ?? 0,
        ownOutsideTested: c.ownOutside?.tested ?? 0,
        shownAsStarterOnly: c.ownShownAsStarterOnly,
      };
    });
    sweeps.push({ name, weight, rows });
  };
  const progress = (label) => (done, total) => {
    if (done % 200 === 0) console.log(`    ${label}: ${done}/${total}`);
  };

  // before (up to 2026-12-09) and the live configuration now (personal-first, network rule, guard)
  // A network trained in the app is accepted at a lower bar (networkBarShare); the engine before had none.
  const liveShare = networkBarShare(storedNet);
  const configs = [
    { name: "before", policy: "weighted", guard: false, share: 1 },
    { name: "personal-first, no guard", policy: "personal-first", guard: false, share: liveShare },
    { name: "live", policy: P.DEFAULT_TEMPLATE_POLICY, guard: true, share: liveShare },
  ];
  for (const config of baselineOnly ? [] : configs) {
    const context = E.liveContext(content, storedNet, config.policy, config.guard);
    if (config.name === "before") context.networkFor = undefined; // the network voted on every word
    const tests = [
      ...(await E.collectEvidence(context, records, { leftHanded, onProgress: progress(config.name) })),
      ...(await E.collectEvidence(context, outside, { onProgress: progress(`${config.name} (outside)`) })),
    ];
    keep(config.name, tests, storedWeight, { policy: config.policy, guard: config.guard, network: storedNet ? "stored" : "none", share: config.share }, config.share);
    sweep(config.name, tests, storedWeight, config.share);
  }

  // The "new day" test: words with your recordings from 2+ sessions, each session against the others.
  let newDay = null;
  if (!baselineOnly) {
    const { tests, words } = await E.newDayEvidence(byWord, E.ownOutsideRecords(content));
    const outcomes = E.decideAll(tests, 0, rule, 1);
    const perWord = words.map((word) => {
      const list = outcomes.filter((o) => o.wordId === word);
      return { word, right: list.filter((o) => o.predicted === o.wordId).length, wrong: list.filter((o) => o.predicted && o.predicted !== o.wordId).length, tested: list.length };
    });
    newDay = { words, tested: outcomes.length, right: perWord.reduce((s, p) => s + p.right, 0), wrong: perWord.reduce((s, p) => s + p.wrong, 0), perWord };
    console.log(
      words.length
        ? `  ${"new day (few-shot alone)".padEnd(30)} ${newDay.right}/${newDay.tested} right, ${newDay.wrong} wrong, on the ${words.length} word(s) you recorded in 2+ sessions: ${perWord.map((p) => `${p.word} ${p.right}/${p.tested}`).join(", ")}`
        : "  new day: none of your words has recordings from 2+ sessions yet.",
    );
  }

  // The live replay: each recording goes through live sign detection first (liveReplay.ts), with the
  // hands out of view ("absent") or lowered in view ("low") before and after, and every sign it cuts
  // out is decided as on the Translate screen.
  const replay = [];
  if (!baselineOnly) {
    const context = E.liveContext(content, storedNet, P.DEFAULT_TEMPLATE_POLICY, true);
    const ownRecords = records.filter((r) => !isDatasetSample(r.id));
    for (const restHands of ["absent", "low"]) {
      const mine = E.replayOutcomes(ownRecords, await E.collectReplayEvidence(context, ownRecords, { restHands }), storedWeight, rule, liveShare);
      const others = E.replayOutcomes(outside, await E.collectReplayEvidence(context, outside, { restHands }), storedWeight, rule, liveShare);
      const count = (list, result) => list.filter((o) => o.result === result).length;
      const shown = (list) => list.filter((o) => o.shown.some((w) => w !== null)).length;
      const perWord = {};
      for (const o of mine) perWord[o.wordId] = { right: (perWord[o.wordId]?.right ?? 0) + (o.result === "right" ? 1 : 0), tested: (perWord[o.wordId]?.tested ?? 0) + 1 };
      const row = {
        restHands,
        right: count(mine, "right"),
        wrong: count(mine, "wrong"),
        unsure: count(mine, "unsure"),
        tested: mine.length,
        outsideShown: shown(others.filter((o) => !o.own)),
        outsideTested: others.filter((o) => !o.own).length,
        ownOutsideShown: shown(others.filter((o) => o.own)),
        ownOutsideTested: others.filter((o) => o.own).length,
        perWord,
      };
      replay.push(row);
      console.log(`  ${`live replay, hands ${restHands}`.padEnd(30)} yours ${row.right}/${row.tested} right, ${row.wrong} wrong, ${row.unsure} only "?" | outside shown ${row.outsideShown}/${row.outsideTested} | your other signs shown ${row.ownOutsideShown}/${row.ownOutsideTested}`);
    }
  }

  const cvRuns = [];
  if (withCv) {
    // A network trained in the app, as Retrain does (mode "all", chosen by the owner 2026-12-09), with
    // the live matcher, guard and in-app bar share. --cv-personal adds training on yours only.
    const train = { ...model.DEFAULT_TRAIN_OPTIONS, maxEpochs: epochs, minEpochs: Math.min(epochs, 20) };
    const appShare = networkBarShare({ starter: null });
    const guard = E.ownOutsideRecords(content);
    const modes = [["cv: all", "all"], ...(process.argv.includes("--cv-personal") ? [["cv: personal", "personal"]] : [])];
    for (const [label, mode] of modes) {
      console.log(`${label}: ${folds} folds, up to ${epochs} epochs each`);
      const { tests, networks } = await E.crossValidate(byWord, { folds, policy: P.DEFAULT_TEMPLATE_POLICY, mode, minSamples: 3, train, outside, guard, onProgress: (t) => console.log(`    ${t}`) });
      cvRuns.push({ label, networks });
      // the app's bar share (IN_APP_NETWORK_SHARE), and other shares for comparison
      for (const share of [0.6, 0.65, 0.7, 0.8, 1]) {
        for (const weight of WEIGHTS) keep(`${label} @ ${weight}, share ${share}${share === appShare ? " (app)" : ""}`, tests, weight, { mode, network: "cross-validated", share }, share);
      }
      const best = WEIGHTS.map((w) => ({ w, c: card(tests, w, rule.threshold, appShare) })).sort((a, b) => b.c.own.macroF1 - a.c.own.macroF1)[0];
      sweep(`${label} @ ${best.w}, app share ${appShare}`, tests, best.w, appShare);
    }
  }

  // ---- reports
  const base = path.join(out, `eval-${stamp()}`);
  if (!baselineOnly) {
  await writeFile(`${base}.json`, `${JSON.stringify({ backup: path.basename(file), createdAt: Date.now(), rule, leftHanded, outsideEvery, starterOnly: [...starterOnly], results, sweeps, cvRuns, newDay, replay }, null, 1)}\n`);
  const md = [
    `# Personal evaluation: ${path.basename(file)}`,
    "",
    `Rule: threshold ${rule.threshold} (${(rule.threshold * 0.65).toFixed(2)} for a word scored without the network), 2 of 3 cuts agree. ${own.length} of your recordings, ${records.length - own.length} starter recordings of the same ${byWord.size} words, ${outside.length} signs outside the vocabulary (all your recordings of other signs, and every ${outsideEvery}th starter recording of the library's other words).`,
    `"overall" counts every test of the ${byWord.size} words${leftHanded ? ", mirror images included (as the Accuracy Test with left-handed on)" : ""}.`,
    "Most of your words were recorded in one session, so these numbers are optimistic for a new day or room.",
    "",
    newDay?.words.length
      ? `**New day** (few-shot matcher alone; each session of a word against that word's other sessions): ${newDay.right} of ${newDay.tested} right, ${newDay.wrong} wrong, on ${newDay.perWord.map((p) => `${p.word} ${p.right}/${p.tested}`).join(", ")}.`
      : "**New day**: none of your words has recordings from 2+ sessions yet, so this could not be measured.",
    "",
    ...replay.map(
      (r) =>
        `**Live replay, hands ${r.restHands === "low" ? "lowered in view" : "out of view"} between signs** (each recording cut by live sign detection first): yours ${r.right}/${r.tested} right, ${r.wrong} wrong, ${r.unsure} only "?"; outside signs shown ${r.outsideShown}/${r.outsideTested}; your other signs shown ${r.ownOutsideShown}/${r.ownOutsideTested}. Per word: ${Object.entries(r.perWord).map(([w, p]) => `${w} ${p.right}/${p.tested}`).join(", ")}.`,
    ),
    ...(replay.length ? [""] : []),
    "| setting | weight | yours: shown right | ? | wrong | best guess right | macro-F1 | yours shown as a starter-only word | starter recordings right | wrong | outside signs shown | your other signs shown | overall | ms per sign |",
    "|---|---|---|---|---|---|---|---|---|---|---|---|---|---|",
    ...results.map((r) => {
      const c = r.card;
      return `| ${r.name} | ${r.weight} | ${pct(c.own.accuracy)} (${c.own.correct}/${c.own.tested}) | ${c.own.unsure} | ${c.own.wrong} | ${pct(c.own.topGuessAccuracy)} | ${pct(c.own.macroF1)} | ${c.ownShownAsStarterOnly} | ${c.dataset ? `${pct(c.dataset.accuracy)} (${c.dataset.correct}/${c.dataset.tested})` : "-"} | ${c.dataset?.wrong ?? "-"} | ${c.outside ? `${pct(c.outside.rate)} (${c.outside.shown}/${c.outside.tested})` : "-"} | ${c.ownOutside ? `${c.ownOutside.shown}/${c.ownOutside.tested}` : "-"} | ${pct(c.overall.accuracy)} of ${c.overall.tested} | ${c.medianMs.toFixed(0)} |`;
    }),
    "",
    "## Threshold sweeps",
    ...sweeps.flatMap((s) => [
      "",
      `### ${s.name} (weight ${s.weight})`,
      "",
      "| threshold | yours right | ? | wrong | macro-F1 | starter right | starter wrong | outside shown | your other signs shown | yours shown as starter-only |",
      "|---|---|---|---|---|---|---|---|---|---|",
      ...s.rows.map((r) => `| ${r.threshold} | ${r.ownRight}/${r.ownTested} | ${r.ownUnsure} | ${r.ownWrong} | ${pct(r.ownMacroF1)} | ${r.datasetRight}/${r.datasetTested} | ${r.datasetWrong} | ${r.outsideShown}/${r.outsideTested} | ${r.ownOutsideShown}/${r.ownOutsideTested} | ${r.shownAsStarterOnly} |`),
    ]),
    ...results
      .filter((r) => ["before", "live"].includes(r.name))
      .flatMap((r) => [
        "",
        `## ${r.name}: per word (your recordings)`,
        "",
        M.classTableMarkdown(r.card.own),
        "",
        `### Confusion matrix (your recordings, ${r.name})`,
        "",
        M.confusionMarkdown(r.card.own),
        ...(r.card.dataset ? ["", `## ${r.name}: per word (starter recordings)`, "", M.classTableMarkdown(r.card.dataset)] : []),
      ]),
  ].join("\n");
  await writeFile(`${base}.md`, `${md}\n`);
  for (const r of results.filter((r) => ["before", "live"].includes(r.name))) {
    await writeFile(`${base}-${r.name.replace(/\W+/g, "-")}-confusion.csv`, `${M.confusionCsv(r.card.own)}\n`);
  }
  console.log(`\nWritten: ${base}.md (+ .json, confusion CSVs)`);
  }

  if (baselineOnly || process.argv.includes("--save-baseline")) {
    // The live configuration (what the regression test re-checks), on the default outside sample.
    const { writeBaseline } = await import("./personal-baseline.mjs");
    const live = await E.evaluateLive(content, storedNet);
    const target = await writeBaseline(file, E.baselineOf(live, path.basename(file)));
    console.log(`Baseline (live configuration, ${P.DEFAULT_TEMPLATE_POLICY}): yours ${live.own.correct}/${live.own.tested} right, ${live.own.wrong} wrong; outside shown ${live.outside?.shown ?? "-"}/${live.outside?.tested ?? "-"}. Written: ${target}`);
  }
} finally {
  await loader.close();
}
