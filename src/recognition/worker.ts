/**
 * The recognition worker: everything heavy happens here, off the page's main thread, so the camera
 * view never stutters.
 *
 *  - Keeps the few-shot index (one template per recorded sample) in sync with IndexedDB; the app
 *    announces changes on a BroadcastChannel and the worker reloads only what changed.
 *  - Loads, trains and saves the sequence network (TensorFlow.js: WebGL → WebAssembly → CPU).
 *  - Classifies signs: few-shot + network, three boundary cuts for the stability check.
 */
import { extractFeatures, FEATURES_PER_FRAME, SEQUENCE_LENGTH } from "../features/extract";
import { mirrorSequence, type Sequence } from "../features/sequence";
import { openSignBridgeDB, type SignBridgeDB } from "../storage/db";
import type { SampleRecord } from "../storage/types";
import { decodeFrames } from "../training/sampleFormat";
import { timingStats } from "../lib/stats";
import { blendWeight, combineScores, decide, fewShotThreshold, networkBarShare } from "./combine";
import { buildReport, outcomeOf, type TestOutcome } from "./evaluate";
import { KnnIndex, makeTemplate } from "./knn";
import { isLetterId, LETTER_IDS, letterPart, rankLetterSign } from "./letters";
import { networkInput, networkScores, rankSign as rankWith, VARIANT_CUTS, type Ranking } from "./recognizer";
import { chooseModel, retrainExamples, unseenBy, type ModelComparison } from "./retrain";
import { signCore } from "./signCore";
import { countPersonal, isDatasetSample } from "../datasets/origin";
import { DEFAULT_TEMPLATE_POLICY, networkVotes, planTemplates } from "./templatePolicy";
import { isRecognized } from "../vocabulary/active";
import {
  DEFAULT_TRAIN_OPTIONS,
  deserializeClassifier,
  initBackend,
  predictProbabilities,
  serializeClassifier,
  tensorCount,
  trainClassifier,
  type Classifier,
  type TrainingExample,
} from "./model";
import {
  LIBRARY_CHANNEL,
  type AccuracyTestRequest,
  type FromWorker,
  type LibraryNotice,
  type RecognizerOptions,
  type RecognizerStatus,
  type SignInput,
  type TestKind,
  type ToWorker,
} from "./protocol";

const MODEL_ID = "sign-classifier";

interface WorkerScope {
  postMessage(message: FromWorker, transfer?: Transferable[]): void;
  onmessage: ((event: MessageEvent<ToWorker>) => void) | null;
}
const scope = self as unknown as WorkerScope;
const post = (message: FromWorker) => scope.postMessage(message);

// TensorFlow.js prints backend chatter with console.log/warn; route it to the app's diagnostics log.
for (const method of ["log", "info", "warn", "debug"] as const) {
  console[method] = (...args: unknown[]) => {
    post({ type: "log", level: method === "warn" ? "warn" : "info", message: args.map(String).join(" ") });
  };
}

let db: SignBridgeDB | null = null;
const index = new KnnIndex();
/**
 * Letters mode (letters.ts): the letters' recordings in an index of their own, each trimmed to its held
 * handshape (J and Z: to their movement). Matched few-shot only: the network was trained on words.
 * Train and the Accuracy Test keep using `index`.
 */
const letterIndex = new KnnIndex();
let classifier: Classifier | null = null;
let backend: string | null = null;
let backendPromise: Promise<string | null> | null = null;
let assetBase = "";
let options: RecognizerOptions = { mirrored: true };
let state: RecognizerStatus["state"] = "starting";
let stateMessage: string | undefined;
let modelLoading = true;
let training: { cancelled: boolean } | null = null;
let testing: { cancelled: boolean } | null = null;
let queue: Promise<void> = Promise.resolve();

const yieldToEvents = () => new Promise<void>((resolve) => setTimeout(resolve, 0));
const tensorsNow = () => (backend ? tensorCount() : null);

function status(): RecognizerStatus {
  return {
    state,
    message: stateMessage,
    words: index.wordIds.length,
    templates: index.templateCount,
    letters: letterIndex.wordIds.length,
    letterTemplates: letterIndex.templateCount,
    lettersMissing: LETTER_IDS.filter((id) => !letterIndex.hasWord(id)).map((id) => id.slice(-1).toUpperCase()),
    modelClasses: classifier?.classes ?? [],
    modelLoading,
    modelAccuracy: classifier?.validationAccuracy ?? null,
    modelTrainedAt: classifier?.trainedAt ?? null,
    backend,
  };
}

const sendStatus = () => post({ type: "status", status: status() });

const errorText = (error: unknown) => (error instanceof Error ? error.message : String(error));

function sequenceOf(record: SampleRecord): Sequence {
  return { frames: decodeFrames(record.data), frameCount: record.frameCount, width: record.width, height: record.height };
}

/** The user's own recordings per word (personal-first: templatePolicy.ts). */
const personalCounts = new Map<string, number>();

function templatesFor(wordId: string, records: SampleRecord[]) {
  // Personal-first (templatePolicy.ts): a word with 3 or more of the user's own recordings is matched
  // by those alone; other words keep their dataset recordings, weighted down (datasets/origin.ts).
  // Recomputed whenever the word's recordings change (loadWords).
  personalCounts.set(wordId, countPersonal(records.map((record) => record.id)));
  // Each recording is matched by its core, as live signs are (signCore.ts, recognizer.ts).
  return planTemplates(records, DEFAULT_TEMPLATE_POLICY).map(({ record, factor }) => makeTemplate(wordId, record.id, extractFeatures(signCore(sequenceOf(record))), factor));
}

/** A letter's templates for Letters mode: the same recordings (personal-first), by their held part (J, Z: movement). */
function letterTemplatesFor(wordId: string, records: SampleRecord[]) {
  return planTemplates(records, DEFAULT_TEMPLATE_POLICY).map(({ record, factor }) => makeTemplate(wordId, record.id, extractFeatures(letterPart(wordId, sequenceOf(record))), factor));
}

/** Where the network votes: a starter network stays out of words matched by the user's own recordings. */
const networkFor = (wordId: string) => networkVotes(classifier, personalCounts.get(wordId) ?? 0, DEFAULT_TEMPLATE_POLICY);

/** The user's own recordings of signs outside the vocabulary are "not a word" examples (combine.ts). */
const outsideExamples = (sampleId: string) => !isDatasetSample(sampleId);

/**
 * Built-in words in the library. Only the active ones are matched while signing (vocabulary/active.ts);
 * words the user created are always matched. Every word keeps its recordings in the index (Learn mode).
 */
const builtInWords = new Set<string>();
const recognized = (wordId: string) => isRecognized(wordId, builtInWords.has(wordId));

async function loadAll(): Promise<void> {
  if (!db) return;
  builtInWords.clear();
  for (const word of await db.getAll("words")) if (word.builtIn) builtInWords.add(word.id);
  index.setRecognized(recognized);
  const byWord = new Map<string, SampleRecord[]>();
  for (const record of await db.getAll("samples")) {
    const list = byWord.get(record.wordId);
    if (list) list.push(record);
    else byWord.set(record.wordId, [record]);
  }
  index.clear();
  letterIndex.clear();
  personalCounts.clear();
  for (const [wordId, records] of byWord) {
    index.setWord(wordId, templatesFor(wordId, records));
    if (isLetterId(wordId)) letterIndex.setWord(wordId, letterTemplatesFor(wordId, records));
  }
  index.calibrate();
  letterIndex.calibrate();
}

async function loadWords(wordIds: string[]): Promise<void> {
  if (!db) return;
  for (const wordId of wordIds) {
    const word = await db.get("words", wordId);
    if (word?.builtIn) builtInWords.add(wordId);
    else builtInWords.delete(wordId);
    const records = await db.getAllFromIndex("samples", "byWord", wordId);
    index.setWord(wordId, templatesFor(wordId, records));
    if (isLetterId(wordId)) letterIndex.setWord(wordId, letterTemplatesFor(wordId, records));
  }
  index.calibrate();
  if (wordIds.some(isLetterId)) letterIndex.calibrate();
}

function ensureBackend(): Promise<string | null> {
  backendPromise ??= initBackend(new URL("tfjs/", assetBase).href)
    .then((name) => {
      backend = name;
      return name;
    })
    .catch((error: unknown) => {
      post({ type: "log", level: "warn", message: `Neural network unavailable: ${errorText(error)}` });
      return null;
    });
  return backendPromise;
}

async function loadModel(): Promise<void> {
  if (!db || !(await ensureBackend())) return;
  const record = await db.get("models", MODEL_ID);
  const loaded = record ? await deserializeClassifier(record.meta, record.data) : null;
  if (record && !loaded) post({ type: "log", level: "warn", message: "The saved model is from an older version and was ignored. Retrain to update it." });
  classifier?.model.dispose();
  classifier = loaded;
  if (classifier) await warmUp(classifier);
}

/**
 * The first prediction of each batch size compiles GPU programs (seconds on some laptops). Do it now,
 * for both sizes used (1 = live preview, 3 = final decision), not during someone's first sign.
 */
async function warmUp(model: Classifier): Promise<void> {
  const empty = new Float32Array(SEQUENCE_LENGTH * FEATURES_PER_FRAME);
  await predictProbabilities(model, [empty]);
  await predictProbabilities(model, [empty, empty, empty]);
}

function enqueue(task: () => Promise<void>): void {
  queue = queue.then(task).catch((error: unknown) => post({ type: "log", level: "error", message: errorText(error) }));
}

function onLibraryNotice(notice: LibraryNotice): void {
  enqueue(async () => {
    if (notice.type === "samples") await loadWords(notice.wordIds);
    else if (notice.type === "word-deleted") {
      index.removeWord(notice.wordId);
      letterIndex.removeWord(notice.wordId);
      personalCounts.delete(notice.wordId);
    } else {
      await loadAll();
      await loadModel();
    }
    sendStatus();
  });
}

async function init(base: string, initialOptions: RecognizerOptions): Promise<void> {
  assetBase = base;
  options = initialOptions;
  try {
    db = await openSignBridgeDB();
    await loadAll();
    state = "ready";
  } catch (error) {
    state = "error";
    stateMessage = `Could not read the recorded signs: ${errorText(error)}`;
  }
  sendStatus();
  new BroadcastChannel(LIBRARY_CHANNEL).onmessage = (event: MessageEvent<LibraryNotice>) => onLibraryNotice(event.data);
  // The few-shot recognizer works already; the network loads in the background.
  enqueue(async () => {
    try {
      await loadModel();
    } finally {
      modelLoading = false;
      sendStatus();
    }
  });
}

/** The recognizer (recognizer.ts) with this worker's index, network and options. */
function rankSign(sign: SignInput, variants: boolean, excludeSampleId?: string, network = true): Promise<Ranking> {
  return rankWith({ index, classifier, mirrored: options.mirrored, networkFor, outsideExamples }, sign, variants, excludeSampleId, network);
}

async function classify(id: number, sign: SignInput, variants: boolean): Promise<void> {
  // Letters mode: the letters only, few-shot (letters.ts).
  const { ranked, agreement, ms, windows } = options.alphabet ? rankLetterSign({ index: letterIndex, mirrored: options.mirrored }, sign, variants) : await rankSign(sign, variants);
  post({ type: "result", result: { id, ranked: ranked.slice(0, 5), agreement, ms, windows } });
}

/** Learn mode: how close an attempt is to one word's recordings, and what it looked like overall. */
async function score(id: number, sign: SignInput, wordId: string): Promise<void> {
  const started = performance.now();
  // The few-shot matcher compares the sign's core, the network the whole sign (as in recognizer.ts).
  const core = signCore(sign);
  const features = extractFeatures(core);
  const queries = options.mirrored ? [features, extractFeatures(mirrorSequence(core))] : [features];
  const distance = index.distanceToWord(wordId, queries);
  const closeness = Number.isFinite(distance) ? index.closenessFor(wordId, distance) : 0;
  const current = classifier;
  const wholeFeatures = core === sign ? features : extractFeatures(sign);
  const wholeMirrored = options.mirrored ? (core === sign ? queries[1] : extractFeatures(mirrorSequence(sign))) : null;
  const network = current
    ? (await networkScores(current, networkInput(sign, [wholeFeatures], wholeMirrored ? [wholeMirrored] : null), (word) => index.hasWord(word) && networkFor(word)))[0]
    : null;
  const ranked = combineScores(index.classify(queries), network, blendWeight(current), networkBarShare(current));
  post({ type: "score-result", result: { id, wordId, closeness, ranked: ranked.slice(0, 3), ms: performance.now() - started } });
}

async function train(minSamples: number): Promise<void> {
  if (training || !db) return;
  const job = { cancelled: false };
  training = job;
  const started = performance.now();
  try {
    const backendName = await ensureBackend();
    if (!backendName) throw new Error("TensorFlow.js could not start in this browser, so the network cannot be trained.");
    // Only the words live recognition matches: the others would take probability from them.
    const byWord = new Map([...(await groupedSamples())].filter(([wordId]) => recognized(wordId)));
    const examples: TrainingExample[] = retrainExamples(byWord, minSamples, sequenceOf);
    const words = new Set(examples.map((example) => example.wordId)).size;
    if (words < 2) throw new Error(`Training needs at least 2 words with ${minSamples} or more samples each (now ${words}).`);

    const trained = await trainClassifier(
      examples,
      DEFAULT_TRAIN_OPTIONS,
      (progress) => post({ type: "train-progress", progress }),
      () => job.cancelled,
    );
    const comparison = await compareWithCurrent(trained, examples, byWord);
    if (comparison.keepNew) {
      const serialized = await serializeClassifier(trained, backendName);
      await db.put("models", { id: MODEL_ID, kind: "sequence-classifier", createdAt: Date.now(), meta: serialized.meta, data: serialized.data });
      await warmUp(trained);
      classifier?.model.dispose();
      classifier = trained;
    } else {
      trained.model.dispose();
    }
    post({
      type: "train-done",
      summary: {
        classes: trained.classes,
        validationAccuracy: trained.validationAccuracy,
        validationCount: trained.validationCount,
        trainAccuracy: trained.trainAccuracy,
        sampleCount: trained.sampleCount,
        epochs: trained.epochs,
        ms: performance.now() - started,
        backend: backendName,
        comparison,
      },
    });
    sendStatus();
  } catch (error) {
    const cancelled = error instanceof DOMException && error.name === "AbortError";
    post({ type: "train-error", message: cancelled ? "Training was cancelled." : errorText(error), cancelled });
  } finally {
    training = null;
  }
}

/**
 * The new network against the current one, on held-out recordings that neither trained on
 * (recognition/retrain.ts decides which to keep).
 */
async function compareWithCurrent(trained: Classifier, examples: TrainingExample[], byWord: Map<string, SampleRecord[]>): Promise<ModelComparison> {
  const current = classifier;
  if (!current) return chooseModel(null, 0, 0, 0);
  const records = new Map([...byWord.values()].flat().map((record) => [record.id, record]));
  const fair = examples
    .filter((example) => example.validation)
    .map((example) => records.get(example.sampleId ?? ""))
    .filter((record): record is SampleRecord => record !== undefined && unseenBy(current, record));
  const features = fair.map((record) => extractFeatures(sequenceOf(record)));
  const correct = async (model: Classifier) => {
    const probabilities = await predictProbabilities(model, features);
    return probabilities.filter((values, i) => model.classes[values.indexOf(Math.max(...values))] === fair[i].wordId).length;
  };
  return chooseModel({ pretrained: current.starter !== null }, fair.length, await correct(trained), await correct(current));
}

async function groupedSamples(): Promise<Map<string, SampleRecord[]>> {
  const byWord = new Map<string, SampleRecord[]>();
  for (const record of (await db?.getAll("samples")) ?? []) {
    const list = byWord.get(record.wordId);
    if (list) list.push(record);
    else byWord.set(record.wordId, [record]);
  }
  return byWord;
}

const cancelledError = () => new DOMException("Test cancelled", "AbortError");

/**
 * Accuracy Test: every recording of every word with 2+ recordings, tested as if it were new (left out
 * of the few-shot matcher; the network votes only on recordings it never trained on), with the live
 * decision rule. Optionally also the mirror image of each recording (a left-handed signer).
 */
async function accuracyTest(request: AccuracyTestRequest, job: { cancelled: boolean }): Promise<void> {
  const started = performance.now();
  const tensorsBefore = tensorsNow();
  const all = await groupedSamples();
  // Words outside the active vocabulary are not matched while signing, so they are not tested either.
  const byWord = new Map([...all].filter(([wordId]) => recognized(wordId)));
  const inactive = all.size - byWord.size;
  const skipped = [...byWord].filter(([wordId, records]) => records.length < 2 || !index.hasWord(wordId)).map(([wordId]) => wordId);
  const records = [...byWord].filter(([wordId, list]) => list.length >= 2 && index.hasWord(wordId)).flatMap(([, list]) => list);
  if (records.length === 0) throw new Error("Nothing to test yet: record at least 2 samples of a few words first.");

  const current = classifier;
  const trained = current?.trainedSampleIds ? new Set(current.trainedSampleIds) : null;
  // Older models did not list their training recordings: then only recordings made after training are unseen.
  const unseenByNetwork = (record: SampleRecord) => (current ? (trained ? !trained.has(record.id) : record.createdAt > current.trainedAt) : false);

  const versions = request.leftHanded ? [false, true] : [false];
  const total = records.length * versions.length;
  const outcomes: TestOutcome[] = [];
  for (const record of records) {
    const sequence = sequenceOf(record);
    for (const mirrored of versions) {
      if (job.cancelled) throw cancelledError();
      const sign = mirrored ? mirrorSequence(sequence) : sequence;
      const result = await rankSign(sign, true, record.id, unseenByNetwork(record));
      const decision = decide(result.ranked, result.agreement, {
        threshold: request.threshold,
        fewShotThreshold: fewShotThreshold(request.threshold),
        minAgreement: request.minAgreement,
        cooldownMs: 0,
        lastAccepted: null,
        now: 0,
      });
      outcomes.push(outcomeOf(record.wordId, record.id, mirrored, decision, result.usedNetwork, result.ms, result.windows));
      if (outcomes.length % 8 === 0) {
        post({ type: "test-progress", kind: "accuracy", done: outcomes.length, total });
        await yieldToEvents(); // let live signs and the cancel message through
      }
    }
  }
  const report = buildReport(outcomes, {
    threshold: request.threshold,
    skipped,
    inactive,
    tensorsBefore,
    tensorsAfter: tensorsNow(),
    durationMs: performance.now() - started,
    finishedAt: Date.now(),
  });
  post({ type: "accuracy-done", report });
}

/** Stress test: `signs` full classifications in a row (network included), for speed and leaks. */
async function stressTest(signs: number, job: { cancelled: boolean }): Promise<void> {
  const started = performance.now();
  const records = [...(await groupedSamples()).values()].flat();
  if (records.length === 0) throw new Error("Nothing to test yet: record a few samples first.");
  const sequences = records.slice(0, 64).map(sequenceOf);
  // Warm-up outside the measurement, like the app does at start.
  await rankSign(sequences[0], true);
  const tensorsBefore = tensorsNow();
  const perSign: number[] = [];
  const perWindow: number[] = [];
  let usedNetwork = false;
  for (let i = 0; i < signs; i += 1) {
    if (job.cancelled) throw cancelledError();
    const result = await rankSign(sequences[i % sequences.length], true);
    usedNetwork ||= result.usedNetwork;
    perSign.push(result.ms);
    perWindow.push(result.ms / result.windows);
    if ((i + 1) % 10 === 0) {
      post({ type: "test-progress", kind: "stress", done: i + 1, total: signs });
      await yieldToEvents();
    }
  }
  post({
    type: "stress-done",
    report: {
      signs,
      windows: VARIANT_CUTS.length,
      usedNetwork,
      perWindowMs: timingStats(perWindow),
      perSignMs: timingStats(perSign),
      tensorsBefore,
      tensorsAfter: tensorsNow(),
      durationMs: performance.now() - started,
      finishedAt: Date.now(),
    },
  });
}

/** Runs one test at a time, after any pending library update (so it sees the current recordings). */
function runTest(kind: TestKind, run: (job: { cancelled: boolean }) => Promise<void>): void {
  if (testing) return;
  const job = { cancelled: false };
  testing = job;
  enqueue(async () => {
    try {
      await run(job);
    } catch (error) {
      const cancelled = error instanceof DOMException && error.name === "AbortError";
      post({ type: "test-error", kind, message: cancelled ? "The test was cancelled." : errorText(error), cancelled });
    } finally {
      testing = null;
    }
  });
}

scope.onmessage = (event) => {
  const message = event.data;
  switch (message.type) {
    case "init":
      void init(message.assetBase, message.options);
      break;
    case "options":
      options = message.options;
      break;
    case "classify":
      classify(message.id, message.sign, message.variants).catch((error: unknown) =>
        post({ type: "classify-error", id: message.id, message: errorText(error) }),
      );
      break;
    case "score":
      score(message.id, message.sign, message.wordId).catch((error: unknown) =>
        post({ type: "classify-error", id: message.id, message: errorText(error) }),
      );
      break;
    case "train":
      void train(message.minSamples);
      break;
    case "cancel-train":
      if (training) training.cancelled = true;
      break;
    case "accuracy-test":
      runTest("accuracy", (job) => accuracyTest(message.request, job));
      break;
    case "stress-test":
      runTest("stress", (job) => stressTest(message.signs, job));
      break;
    case "cancel-test":
      if (testing) testing.cancelled = true;
      break;
    case "stats":
      post({ type: "stats", id: message.id, tensors: tensorsNow() });
      break;
  }
};
