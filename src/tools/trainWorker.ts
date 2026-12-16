/**
 * Training tool worker (development only; started by tools/train-tool.html). Trains the app's own
 * network on the training store (processed/store/*.ndjson, written by scripts/build-dataset.mjs),
 * split by SIGNER, and measures the app's own recognizer (recognizer.ts: few-shot + network, three
 * cuts, agreement) on people it has never seen. Runs in a worker so a hidden page does not slow it.
 */
import vocabulary from "../data/vocabulary.json";
import { extractFeatures } from "../features/extract";
import { mirrorSequence, type Sequence } from "../features/sequence";
import { templateFactor } from "../datasets/origin";
import { fromBase64, parseStore, type StoreSample } from "../datasets/sources";
import { buildReport, outcomeOf, type TestOutcome } from "../recognition/evaluate";
import { KnnIndex, makeTemplate, type Template } from "../recognition/knn";
import {
  DEFAULT_TRAIN_OPTIONS,
  initBackend,
  OTHER_CLASS,
  predictProbabilities,
  serializeClassifier,
  tensorCount,
  trainClassifier,
  type Classifier,
  type TrainingExample,
} from "../recognition/model";
import { rankEvidence, rankSign, signEvidence, type RecognizerContext, type SignEvidence } from "../recognition/recognizer";
import { blendWeight, decide } from "../recognition/combine";
import { timingStats } from "../lib/stats";
import { decodeFrames } from "../training/sampleFormat";
import { applyRule, chooseRule, otherClassPlan, spreadPerWord, splitBySigner, topK, wordsMissingFromTraining, type RankedSign, type RuleOutcome } from "../training/offlineEval";
import { personalKey, personalSplit, poolPersonal, type PersonalSigns } from "../training/personal";
import type { CompactSign } from "../training/pool";
import type { VocabularyEntry } from "../vocabulary/types";
import { DEFAULT_SETTINGS } from "../state/settings";

/** The app's default decision rule (Settings threshold, live.ts agreement), reported next to the chosen one. */
const APP_DEFAULT_RULE = { threshold: DEFAULT_SETTINGS.recognitionThreshold, minAgreement: 0.66 };

export interface RunConfig {
  /** Store files (processed/store/<name>.ndjson) with vocabulary samples. */
  stores: string[];
  /**
   * Stores used ONLY to test, whoever signed them (e.g. Mendeley's separate evaluation pictures):
   * never trained on, not even by the final model trained on every signer.
   */
  testStores: string[];
  /**
   * At most this many training samples per word, spread over signers (null: all). Keeps a class with
   * many samples (200 pictures per letter) from drowning one with few (≈40 recordings per word).
   */
  maxPerWord: number | null;
  /** Store of signs outside the vocabulary, for the false-positive test. */
  negatives: string | null;
  testSigners: string[];
  validationSigners: string[];
  /** Few-shot templates per word, from the training signers. */
  templatesPerWord: number;
  maxEpochs: number;
  minEpochs: number;
  patience: number;
  /** Also test the mirror image of every test sign (a left-handed signer). */
  leftHanded: boolean;
  /**
   * Closeness scales to try on the validation signers (knn.ts CLOSENESS_SCALE); the one with the most
   * right words within the limits is used for the test. Empty: the app's current scale only.
   */
  closenessScales: number[];
  /**
   * Network weights to try on the validation signers (combine.ts: network against few-shot). The one
   * with the most right minus wrong words within the limits is saved with the model. Empty: the app's
   * formula.
   */
  networkWeights: number[];
  /** Network layer widths (null: the app's default). */
  widths: [number, number, number] | null;
  /** Share of training examples mirrored (null: the app's default, model.ts DEFAULT_TRAIN_OPTIONS). */
  mirrorProbability: number | null;
  /**
   * Outside signs (the negatives store) as one more network class, OTHER_CLASS: up to this many
   * recordings per outside sign, from the training signers (null: no such class).
   */
  otherPerSign?: number | null;
  /**
   * Outside signs never used for OTHER_CLASS: the false-positive numbers use only these, so they
   * measure movements the network never learned to reject. Required with otherPerSign.
   */
  otherHeldOutSigns?: string[];
  /**
   * Only these words are trained, matched and tested (the app's active vocabulary,
   * vocabulary/active.ts). The stores' recordings of other words become signs outside the vocabulary
   * for the false-positive test ("inactive"), next to the negatives store ("outside"). null: every word.
   */
  words?: string[] | null;
  /**
   * Own-recordings simulation on each test signer (training/personal.ts): `shots` own recordings per
   * word added to the few-shot matcher, dataset templates weighted by each of `datasetFactors`.
   */
  personal?: { shots: number[]; datasetFactors: number[] } | null;
  /** Decision rule limits on held-out signers. */
  maxFalse: number;
  maxWrong: number;
  /** Save the evaluated model as processed/models/<name>.json/.bin. */
  saveAs: string | null;
  /** Then train once more on EVERY signer for this many epochs and save it as <saveAs>-all. */
  finalEpochs: number | null;
}

type FromTrainWorker =
  | { type: "progress"; stage: string; detail: string }
  | { type: "done"; report: unknown }
  | { type: "error"; message: string };

const post = (message: FromTrainWorker) => (self as unknown as Worker).postMessage(message);
const progress = (stage: string, detail = "") => post({ type: "progress", stage, detail });
const entries = vocabulary.entries as VocabularyEntry[];
const category = new Map(entries.map((entry) => [entry.id, entry.category]));
const groupOf = (wordId: string) => (category.get(wordId) === "Alphabet" ? "letters" : category.get(wordId) === "Numbers" ? "numbers" : "words");

interface Loaded extends StoreSample {
  buffer: ArrayBuffer;
}

async function loadStore(name: string): Promise<Loaded[]> {
  const response = await fetch(`/__datasets/file?path=${encodeURIComponent(`processed/store/${name}.ndjson`)}`);
  if (!response.ok) throw new Error(`${name}: ${response.status} ${await response.text()}`);
  const { samples, damaged } = parseStore(await response.text());
  if (damaged) progress("load", `${name}: ${damaged} damaged lines skipped`);
  return samples.map((sample) => ({ ...sample, buffer: fromBase64(sample.data), data: "" }));
}

const sequenceOf = (sample: Loaded): Sequence => ({ frames: decodeFrames(sample.buffer), frameCount: sample.frameCount, width: sample.width, height: sample.height });

async function save(path: string, body: BodyInit): Promise<void> {
  const response = await fetch(`/__datasets/save?path=${encodeURIComponent(path)}`, { method: "POST", body });
  if (!response.ok) throw new Error(`Saving ${path}: ${response.status} ${await response.text()}`);
}

async function saveModel(name: string, classifier: Classifier, backend: string, extra: Record<string, unknown>): Promise<void> {
  const serialized = await serializeClassifier(classifier, backend);
  // The model's own list of training recordings is not needed outside this tool (and is large).
  const meta = { ...serialized.meta, trainedSampleIds: null, ...extra };
  await save(`processed/models/${name}.json`, JSON.stringify(meta));
  await save(`processed/models/${name}.bin`, serialized.data);
}

const yieldNow = () => new Promise<void>((resolve) => setTimeout(resolve, 0));
/** A ranked sign in a few numbers: truth, the top 3 words with scores, cut agreement, time. */
const compact = (s: RankedSign & { ms?: number; mirrored?: boolean }): CompactSign => ({
  truth: s.truth,
  top: s.ranked.slice(0, 3).map((w) => [w.wordId, +w.score.toFixed(4)] as [string, number]),
  agreement: +s.agreement.toFixed(3),
  ms: s.ms === undefined ? null : +s.ms.toFixed(2),
});

async function rankAll(context: RecognizerContext, samples: readonly Loaded[], truthOf: (s: Loaded) => string | null, mirror: boolean, label: string, fewShotToo = true) {
  const out: (RankedSign & { sample: Loaded; ms: number; mirrored: boolean; knnTop: string[]; usedNetwork: boolean })[] = [];
  for (const [i, sample] of samples.entries()) {
    const sequence = mirror ? mirrorSequence(sequenceOf(sample)) : sequenceOf(sample);
    const ranking = await rankSign(context, sequence, true);
    const knnOnly = fewShotToo ? await rankSign({ ...context, classifier: null }, sequence, false) : null;
    out.push({ truth: truthOf(sample), ranked: ranking.ranked, agreement: ranking.agreement, sample, ms: ranking.ms, mirrored: mirror, knnTop: knnOnly ? knnOnly.ranked.slice(0, 3).map((w) => w.wordId) : [], usedNetwork: ranking.usedNetwork });
    if (i % 50 === 0) {
      progress("test", `${label}: ${i}/${samples.length}`);
      await yieldNow();
    }
  }
  return out;
}

/** The slow part (few-shot search, network) for each sign, so several network weights can be tried. */
async function evidenceAll(context: RecognizerContext, samples: readonly Loaded[], truthOf: (s: Loaded) => string | null, label: string) {
  const out: { truth: string | null; evidence: SignEvidence }[] = [];
  for (const [i, sample] of samples.entries()) {
    out.push({ truth: truthOf(sample), evidence: await signEvidence(context, sequenceOf(sample), true) });
    if (i % 50 === 0) {
      progress("test", `${label}: ${i}/${samples.length}`);
      await yieldNow();
    }
  }
  return out;
}

/**
 * Own-recordings simulation (training/personal.ts) on each test signer: their first k recordings of a
 * word join the few-shot templates (weight 1, like the user's own), dataset templates get each factor,
 * and their later recordings, plus every third of their signs outside the vocabulary, are tested. The
 * network's evidence is computed once per sign: it is not retrained on the own recordings.
 */
async function personalSimulation(
  config: RunConfig,
  test: readonly Loaded[],
  templates: readonly Loaded[],
  context: RecognizerContext,
  weight: number,
  outsideTest: readonly Loaded[],
  sourceOf: (sample: Loaded) => string,
): Promise<PersonalSigns> {
  const { shots, datasetFactors } = config.personal ?? { shots: [], datasetFactors: [] };
  const maxShots = Math.max(0, ...shots);
  const result: PersonalSigns = { shots, datasetFactors, signs: {}, negatives: {} };
  const dataset = templates.map((s) => makeTemplate(s.wordId, s.id, extractFeatures(sequenceOf(s)), 1));
  for (const signer of config.testSigners) {
    const { own, test: later } = personalSplit(test.filter((s) => s.signer === signer), maxShots);
    const outside = outsideTest.filter((s) => s.signer === signer).filter((_, i) => i % 3 === 0);
    const ownTemplates = new Map(own(maxShots).map((s) => [s.id, makeTemplate(s.wordId, s.id, extractFeatures(sequenceOf(s)), 1)]));
    const tested = [...later.map((sample) => ({ sample, truth: sample.wordId as string | null })), ...outside.map((sample) => ({ sample, truth: null }))];
    const network = new Map<string, SignEvidence["network"]>();
    for (const { sample } of tested) network.set(sample.id, (await signEvidence(context, sequenceOf(sample), true)).network);
    for (const k of shots) {
      const mine = own(k).map((s) => ownTemplates.get(s.id) as Template);
      for (const factor of datasetFactors) {
        const index = new KnnIndex();
        index.closenessScale = context.index.closenessScale;
        const byWord = new Map<string, Template[]>();
        for (const template of [...dataset.map((t) => ({ ...t, factor })), ...mine]) byWord.set(template.wordId, [...(byWord.get(template.wordId) ?? []), template]);
        for (const [wordId, list] of byWord) index.setWord(wordId, list);
        index.calibrate();
        const key = personalKey(k, factor);
        const signs: CompactSign[] = (result.signs[key] ??= []);
        const outsideSigns: CompactSign[] = (result.negatives[key] ??= []);
        for (const { sample, truth } of tested) {
          const knn = await signEvidence({ index, classifier: null, mirrored: true }, sequenceOf(sample), true);
          const ranking = rankEvidence({ ...knn, network: network.get(sample.id) ?? null }, weight);
          const entry = compact({ truth, ranked: ranking.ranked, agreement: ranking.agreement });
          if (truth === null) outsideSigns.push({ ...entry, source: sourceOf(sample) });
          else signs.push(entry);
        }
        progress("personal", `signer ${signer}: ${k} own, dataset ×${factor}, ${tested.length} signs`);
        await yieldNow();
      }
    }
  }
  return result;
}

async function run(config: RunConfig): Promise<void> {
  const started = performance.now();
  const backend = await initBackend(null, ["webgl", "cpu"]);
  progress("load", `TensorFlow.js backend: ${backend}`);
  const wordSet = config.words?.length ? new Set(config.words) : null;
  const inVocabulary = (sample: Loaded) => !wordSet || wordSet.has(sample.wordId);
  const loadedAll: Loaded[] = [];
  for (const name of config.stores) {
    const loaded = await loadStore(name);
    loadedAll.push(...loaded);
    progress("load", `${name}: ${loaded.length} samples`);
  }
  const all = loadedAll.filter(inVocabulary);
  // Recordings of words outside the active vocabulary: someone may still sign them, and the app should
  // show "?" then. Tested as outside signs, never trained on.
  const inactive = loadedAll.filter((sample) => !inVocabulary(sample));
  const inactiveIds = new Set(inactive.map((sample) => sample.id));
  if (wordSet) progress("load", `active vocabulary: ${new Set(all.map((s) => s.wordId)).size} words with data; ${inactive.length} recordings of other words become outside signs`);
  const negatives = [...(config.negatives ? await loadStore(config.negatives) : []), ...inactive];
  const testOnly: Loaded[] = [];
  for (const name of config.testStores) {
    const loaded = (await loadStore(name)).filter(inVocabulary);
    testOnly.push(...loaded);
    progress("load", `${name} (test only): ${loaded.length} samples`);
  }
  const trainable = splitBySigner(all, new Set(config.testSigners), new Set(config.validationSigners));
  if (config.maxPerWord) trainable.train = spreadPerWord(trainable.train, config.maxPerWord);
  const split = { ...trainable, test: [...trainable.test, ...testOnly] };
  const untrainable = wordsMissingFromTraining(split);
  if (untrainable.length) {
    const list = untrainable.map((m) => `${m.wordId} (${m.set}: ${m.signers.join(", ")})`).join("; ");
    throw new Error(`No training signer has these held-out words, so they cannot be learned and would be counted wrong: ${list}. Choose other held-out signers.`);
  }
  const allNegatives = splitBySigner(negatives, new Set(config.testSigners), new Set(config.validationSigners));
  const other = otherClassPlan(negatives, config.otherPerSign ?? null, config.otherHeldOutSigns ?? [], OTHER_CLASS);
  // With an "other" class, false positives are counted only on outside signs it never trained on.
  const negativeSplit = { ...allNegatives, validation: allNegatives.validation.filter(other.measured), test: allNegatives.test.filter(other.measured) };
  const otherTrain = other.examples(allNegatives.train);
  progress("split", `train ${split.train.length}, validation ${split.validation.length}, test ${split.test.length}; negatives val ${negativeSplit.validation.length} test ${negativeSplit.test.length}; "other" class ${otherTrain.length}`);

  // ---- network on the training signers (validation signers pick the best epoch)
  const options = {
    ...DEFAULT_TRAIN_OPTIONS,
    maxEpochs: config.maxEpochs,
    minEpochs: config.minEpochs,
    patience: config.patience,
    ...(config.widths ? { widths: config.widths } : {}),
    ...(config.mirrorProbability !== null && config.mirrorProbability !== undefined ? { mirrorProbability: config.mirrorProbability } : {}),
  };
  const toExample = (sample: Loaded, validation: boolean): TrainingExample => ({ wordId: sample.wordId, sampleId: sample.id, validation, sequence: () => sequenceOf(sample) });
  const epochs: { epoch: number; loss: number; accuracy: number; validationAccuracy: number | null; seconds: number }[] = [];
  const classifier = await trainClassifier(
    [...split.train.map((s) => toExample(s, false)), ...otherTrain.map((s) => toExample(s, false)), ...split.validation.map((s) => toExample(s, true))],
    options,
    (p) => {
      epochs.push({ epoch: p.epoch, loss: +p.loss.toFixed(4), accuracy: +p.accuracy.toFixed(4), validationAccuracy: p.validationAccuracy === null ? null : +p.validationAccuracy.toFixed(4), seconds: +(p.elapsedMs / 1000).toFixed(1) });
      progress("train", `epoch ${p.epoch}: loss ${p.loss.toFixed(3)} train ${(p.accuracy * 100).toFixed(1)}% validation ${p.validationAccuracy === null ? "-" : (p.validationAccuracy * 100).toFixed(1) + "%"} (${(p.elapsedMs / 1000).toFixed(0)} s)`);
    },
    () => false,
  );
  const bestEpoch = epochs.reduce((best, e) => ((e.validationAccuracy ?? 0) > (best.validationAccuracy ?? 0) ? e : best), epochs[0]);

  // ---- few-shot templates from the training signers
  const templates = spreadPerWord(split.train, config.templatesPerWord);
  const index = new KnnIndex();
  const byWord = new Map<string, Loaded[]>();
  for (const sample of templates) byWord.set(sample.wordId, [...(byWord.get(sample.wordId) ?? []), sample]);
  // The same template weights as the app gives the starter library (datasets/origin.ts).
  for (const [wordId, list] of byWord) index.setWord(wordId, list.map((s) => makeTemplate(wordId, s.id, extractFeatures(sequenceOf(s)), templateFactor(s.id))));
  index.calibrate();
  progress("index", `${templates.length} templates for ${byWord.size} words; reference distance ${index.reference.toFixed(3)}`);
  const context: RecognizerContext = { index, classifier, mirrored: true };

  // ---- network alone on the test signers (top-1 / top-3 over its classes)
  const netResults: { truth: string; ranked: string[] }[] = [];
  for (let i = 0; i < split.test.length; i += 64) {
    const batch = split.test.slice(i, i + 64);
    const probabilities = await predictProbabilities(classifier, batch.map((s) => extractFeatures(sequenceOf(s))));
    probabilities.forEach((row, k) => {
      const order = Array.from(row.keys())
        .filter((j) => classifier.classes[j] !== OTHER_CLASS)
        .sort((a, b) => row[b] - row[a])
        .slice(0, 3)
        .map((j) => classifier.classes[j]);
      netResults.push({ truth: batch[k].wordId, ranked: order });
    });
  }

  // ---- the whole recognizer: validation signers choose the closeness scale, the network weight and the
  //      rule; test signers measure it
  const truth = (s: Loaded) => s.wordId;
  const withinLimits = (r: RuleOutcome) => r.falsePositiveRate <= config.maxFalse && (r.positives ? r.wrong / r.positives : 0) <= config.maxWrong;
  const scaleSweep: { scale: number; networkWeight: number; rule: RuleOutcome; withinLimits: boolean; top1: number }[] = [];
  let picked: { scale: number; weight: number; ranked: (RankedSign & { ms: number })[]; rule: ReturnType<typeof chooseRule> } | null = null;
  const weights = config.networkWeights.length ? config.networkWeights : [blendWeight(classifier)];
  for (const scale of config.closenessScales.length ? config.closenessScales : [index.closenessScale]) {
    index.closenessScale = scale;
    const evidence = [
      ...(await evidenceAll(context, split.validation, truth, `validation (closeness ×${scale})`)),
      ...(await evidenceAll(context, negativeSplit.validation, () => null, "validation negatives")),
    ];
    for (const weight of weights) {
      const ranked = evidence.map(({ truth: t, evidence: e }) => ({ truth: t, ...rankEvidence(e, weight) }));
      const rule = chooseRule(ranked, config.maxFalse, config.maxWrong);
      const ok = withinLimits(rule.chosen);
      const positives = ranked.filter((s) => s.truth !== null);
      const top1 = positives.filter((s) => s.ranked[0]?.wordId === s.truth).length / Math.max(1, positives.length);
      scaleSweep.push({ scale, networkWeight: weight, rule: rule.chosen, withinLimits: ok, top1: +top1.toFixed(4) });
      // A wrong word costs as much as a right word gains: fold 1 otherwise chose weight 0.35 for 2 more
      // right words than 0.5 (410 against 408) at the price of 16 more wrong ones (30 against 14).
      const net = (r: RuleOutcome) => r.correct - r.wrong;
      const better = !picked || (ok && (!withinLimits(picked.rule.chosen) || net(rule.chosen) > net(picked.rule.chosen)));
      if (better) picked = { scale, weight, ranked, rule };
    }
  }
  if (!picked) throw new Error("No closeness scale was tried.");
  index.closenessScale = picked.scale;
  classifier.networkWeight = picked.weight;
  progress("rule", `closeness ×${picked.scale}, network weight ${picked.weight}: threshold ${picked.rule.chosen.threshold}, agreement ${picked.rule.chosen.minAgreement}`);
  const validationRanked = picked.ranked;
  const rule = picked.rule;
  const testRanked = await rankAll(context, split.test, truth, false, "test");
  const testMirrored = config.leftHanded ? await rankAll(context, split.test, truth, true, "test mirrored") : [];
  const testNegatives = await rankAll(context, negativeSplit.test, () => null, false, "test negatives");
  const sourceOf = (sample: Loaded) => (inactiveIds.has(sample.id) ? "inactive" : "outside");
  const personal = config.personal ? await personalSimulation(config, split.test, templates, context, picked.weight, negativeSplit.test, sourceOf) : null;
  if (personal) {
    for (const row of poolPersonal([personal], rule.chosen)) {
      progress("personal", `${row.shots} own, dataset ×${row.datasetFactor}: top-1 ${(100 * row.top.top1).toFixed(1)}% of ${row.top.tested}; at the rule ${row.atRule.correct} right, ${row.atRule.wrong} wrong; outside shown ${(100 * row.outsideShown).toFixed(1)}%`);
    }
  }

  const ruleOn = (signs: RankedSign[], t: number, a: number) => applyRule(signs, t, a);
  const outcomesAt = (signs: typeof testRanked, t: number, a: number): TestOutcome[] =>
    signs.map((s) => outcomeOf(s.sample.wordId, s.sample.id, s.mirrored, decide(s.ranked, s.agreement, { threshold: t, minAgreement: a, cooldownMs: 0, lastAccepted: null, now: 0 }), s.usedNetwork, s.ms, 3));
  const chosen = rule.chosen;
  const report = buildReport(outcomesAt([...testRanked, ...testMirrored], chosen.threshold, chosen.minAgreement), {
    threshold: chosen.threshold,
    skipped: [],
    inactive: 0,
    tensorsBefore: null,
    tensorsAfter: tensorCount(),
    durationMs: performance.now() - started,
    finishedAt: Date.now(),
  });
  const groups = ["words", "letters", "numbers"].map((group) => {
    const signs = testRanked.filter((s) => groupOf(s.sample.wordId) === group);
    return {
      group,
      tested: signs.length,
      recognizer: topK(signs.map((s) => ({ truth: s.sample.wordId, ranked: s.ranked.map((w) => w.wordId) }))),
      fewShotOnly: topK(signs.map((s) => ({ truth: s.sample.wordId, ranked: s.knnTop }))),
      network: topK(netResults.filter((r) => groupOf(r.truth) === group)),
      atChosenRule: ruleOn(signs, chosen.threshold, chosen.minAgreement),
      atDefaultRule: ruleOn(signs, APP_DEFAULT_RULE.threshold, APP_DEFAULT_RULE.minAgreement),
    };
  });

  const result = {
    config,
    backend,
    counts: {
      train: split.train.length,
      validation: split.validation.length,
      test: split.test.length,
      testOnlyStores: testOnly.length,
      words: new Set(all.map((s) => s.wordId)).size,
      trainSigners: [...new Set(split.train.map((s) => s.signer))],
      negativesValidation: negativeSplit.validation.length,
      negativesTest: negativeSplit.test.length,
      otherClass: otherTrain.length,
    },
    network: { classes: classifier.classes.length, epochs, bestEpoch, validationAccuracy: classifier.validationAccuracy, params: classifier.model.countParams() },
    fewShot: { templates: templates.length, reference: index.reference },
    groups,
    rule: { closenessScale: picked.scale, networkWeight: picked.weight, chosen, defaultRule: ruleOn(validationRanked, APP_DEFAULT_RULE.threshold, APP_DEFAULT_RULE.minAgreement), scaleSweep, sweep: rule.all },
    test: {
      overallTop: topK(testRanked.map((s) => ({ truth: s.sample.wordId, ranked: s.ranked.map((w) => w.wordId) }))),
      atChosenRule: ruleOn(testRanked, chosen.threshold, chosen.minAgreement),
      atDefaultRule: ruleOn(testRanked, APP_DEFAULT_RULE.threshold, APP_DEFAULT_RULE.minAgreement),
      mirroredAtChosenRule: testMirrored.length ? ruleOn(testMirrored, chosen.threshold, chosen.minAgreement) : null,
      negativesAtChosenRule: ruleOn(testNegatives, chosen.threshold, chosen.minAgreement),
      negativesAtDefaultRule: ruleOn(testNegatives, APP_DEFAULT_RULE.threshold, APP_DEFAULT_RULE.minAgreement),
      negativesBySourceAtChosenRule: Object.fromEntries(
        ["outside", "inactive"].map((source) => [source, ruleOn(testNegatives.filter((s) => sourceOf(s.sample) === source), chosen.threshold, chosen.minAgreement)]),
      ),
      negativesShownAs: testNegatives
        .map((s) => ({ sign: s.sample.wordId, shown: decide(s.ranked, s.agreement, { threshold: chosen.threshold, minAgreement: chosen.minAgreement, cooldownMs: 0, lastAccepted: null, now: 0 }) }))
        .filter((x) => x.shown.kind !== "unsure")
        .map((x) => `${x.sign}→${(x.shown as { wordId: string }).wordId}`),
      perSignMs: timingStats(testRanked.map((s) => s.ms)),
      perWord: report.words.map((w) => ({ wordId: w.wordId, tested: w.tested, correct: w.correct, unsure: w.unsure, wrong: w.wrong, accuracy: +w.accuracy.toFixed(3), mistakenFor: w.mistakenFor.slice(0, 3) })),
      pairs: report.pairs.slice(0, 25),
    },
    // Compact per-sign results, so several folds can be pooled later (training/pool.ts): one rule chosen
    // on every fold's validation signers, then measured on every fold's test signers.
    signs: {
      validation: validationRanked.map(compact),
      test: testRanked.map(compact),
      testMirrored: testMirrored.map(compact),
      negatives: testNegatives.map((s) => ({ ...compact(s), source: sourceOf(s.sample) })),
    },
    personal,
    minutes: +((performance.now() - started) / 60000).toFixed(1),
  };

  const trainedOnStores = other.used && config.negatives ? [...config.stores, config.negatives] : config.stores;
  if (config.saveAs) {
    await saveModel(config.saveAs, classifier, backend, { trainedOnStores, heldOutSigners: config.testSigners, heldOutTest: result.test.atChosenRule, rule: { ...chosen, closenessScale: picked.scale, networkWeight: picked.weight } });
    await save(`processed/models/${config.saveAs}.report.json`, JSON.stringify(result, null, 1));
  }

  // ---- optionally: the same training on every signer, for the model that ships (test-only stores stay out)
  if (config.finalEpochs && config.saveAs) {
    progress("final", "training on every signer");
    const everyone = config.maxPerWord ? spreadPerWord(all, config.maxPerWord) : all;
    // The shipped network learns "other" from EVERY outside sign and signer.
    const final = await trainClassifier(
      [...everyone, ...other.examples(negatives, true)].map((s) => toExample(s, false)),
      { ...options, maxEpochs: config.finalEpochs, minEpochs: config.finalEpochs, patience: config.finalEpochs },
      (p) => progress("final", `epoch ${p.epoch}/${config.finalEpochs}: loss ${p.loss.toFixed(3)} train ${(p.accuracy * 100).toFixed(1)}%`),
      () => false,
    );
    // Its accuracy on new people is the held-out measurement above (it has no held-out signers itself).
    final.validationAccuracy = classifier.validationAccuracy;
    final.validationCount = split.validation.length;
    final.networkWeight = picked.weight;
    await saveModel(`${config.saveAs}-all`, final, backend, { trainedOnStores, heldOutSigners: [], estimatedFrom: config.saveAs, heldOutTest: result.test.atChosenRule, rule: { ...chosen, closenessScale: picked.scale, networkWeight: picked.weight } });
    progress("final", `saved processed/models/${config.saveAs}-all`);
  }
  post({ type: "done", report: result });
}

self.onmessage = (event: MessageEvent<{ type: "run"; config: RunConfig }>) => {
  if (event.data.type === "run") run(event.data.config).catch((error: unknown) => post({ type: "error", message: error instanceof Error ? `${error.message}\n${error.stack ?? ""}` : String(error) }));
};
