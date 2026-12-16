/**
 * The personal evaluation: how the app's own recognizer does on the owner's recordings. It runs the
 * exact code live recognition runs (recognizer.ts: three boundary cuts, few-shot search with the mirror
 * image, the network, the hybrid score, the live decision rule), on a library read from a backup file.
 *
 *  - Every recording is tested as if it were new: left out of the few-shot matcher, and the network
 *    votes only if it never trained on it (as in the Accuracy Test).
 *  - The owner's recordings are the yardstick. Dataset recordings are scored separately.
 *  - Cross-validation (crossValidate) trains a network per fold on the other folds, so networks trained
 *    on the owner's recordings are measured on recordings they never saw.
 *
 * Honest limit: most of the owner's words were recorded in one session, so a test recording usually
 * comes from the same session as the others; a new day or room can do worse. newDayEvidence measures
 * that for the words recorded in 2+ sessions.
 */
import { DEFAULT_THRESHOLD, MIN_AGREEMENT } from "../config/engine";
import { isDatasetSample } from "../datasets/origin";
import { extractFeatures } from "../features/extract";
import { mirrorSequence, type Sequence } from "../features/sequence";
import { blendWeight, decide, fewShotThreshold, networkBarShare } from "../recognition/combine";
import { KnnIndex, makeTemplate } from "../recognition/knn";
import { replaySegments, type ReplayOptions } from "../recognition/liveReplay";
import { trainClassifier, type Classifier, type TrainOptions } from "../recognition/model";
import { rankEvidence, signEvidence, type RecognizerContext, type SignEvidence } from "../recognition/recognizer";
import { retrainExamples, type RetrainMode } from "../recognition/retrain";
import { signCore } from "../recognition/signCore";
import { DEFAULT_TEMPLATE_POLICY, networkWords, planTemplates, type TemplatePolicy } from "../recognition/templatePolicy";
import type { SampleRecord } from "../storage/types";
import { decodeFrames } from "../training/sampleFormat";
import { isRecognized } from "../vocabulary/active";
import type { WordRecord } from "../vocabulary/types";
import { metricsOf, type MetricsReport } from "./metrics";
import { sessionIndex, sessionsOf } from "./sessions";

export interface LibraryContent {
  words: readonly WordRecord[];
  samples: readonly SampleRecord[];
}

export interface DecisionRule {
  threshold: number;
  minAgreement: number;
}

/** The app's default rule (config/engine.ts: the Settings default threshold, 2 of 3 cuts agree). */
export const APP_RULE: DecisionRule = { threshold: DEFAULT_THRESHOLD, minAgreement: MIN_AGREEMENT };

export const sequenceOf = (record: SampleRecord): Sequence => ({
  frames: decodeFrames(record.data),
  frameCount: record.frameCount,
  width: record.width,
  height: record.height,
});

/** Recordings of the words live recognition matches, by word (own recordings oldest first). */
export function recognizedRecords(content: LibraryContent): Map<string, SampleRecord[]> {
  const builtIn = new Map(content.words.map((word) => [word.id, word.builtIn]));
  const byWord = new Map<string, SampleRecord[]>();
  for (const sample of content.samples) {
    const isBuiltIn = builtIn.get(sample.wordId);
    if (isBuiltIn === undefined || !isRecognized(sample.wordId, isBuiltIn)) continue;
    byWord.set(sample.wordId, [...(byWord.get(sample.wordId) ?? []), sample]);
  }
  for (const list of byWord.values()) list.sort((a, b) => a.createdAt - b.createdAt || a.id.localeCompare(b.id));
  return byWord;
}

/** Words with none of the owner's recordings (they rely on starter recordings). */
export function starterOnlyWords(byWord: ReadonlyMap<string, readonly SampleRecord[]>): Set<string> {
  return new Set([...byWord].filter(([, list]) => list.every((record) => isDatasetSample(record.id))).map(([wordId]) => wordId));
}

/**
 * The few-shot index live recognition would build from these recordings (worker.ts loadAll).
 * `others`: recordings of words live recognition does not match; they are kept in the index (not
 * answered) so the user's own can serve as "not a word" examples (RecognizerContext.outsideExamples).
 */
export function buildIndex(byWord: ReadonlyMap<string, readonly SampleRecord[]>, policy: TemplatePolicy, others: readonly SampleRecord[] = []): KnnIndex {
  const index = new KnnIndex();
  const add = (wordId: string, records: readonly SampleRecord[]) =>
    index.setWord(
      wordId,
      planTemplates(records, policy).map(({ record, factor }) => makeTemplate(wordId, record.id, extractFeatures(signCore(sequenceOf(record))), factor)),
    );
  for (const [wordId, records] of byWord) add(wordId, records);
  const otherWords = new Map<string, SampleRecord[]>();
  for (const record of others) if (!byWord.has(record.wordId)) otherWords.set(record.wordId, [...(otherWords.get(record.wordId) ?? []), record]);
  for (const [wordId, records] of otherWords) add(wordId, records);
  index.setRecognized((wordId) => byWord.has(wordId));
  index.calibrate();
  return index;
}

/** The user's own recordings of signs outside the vocabulary, used as "not a word" examples (as live). */
export const ownOutsideExamples = (sampleId: string) => !isDatasetSample(sampleId);

/** The user's own recordings of words live recognition does not match (letters, other words). */
export function ownOutsideRecords(content: LibraryContent): SampleRecord[] {
  return outsideRecords(content, 1).filter((record) => !isDatasetSample(record.id));
}

export interface TestEvidence {
  record: SampleRecord;
  own: boolean;
  /** The recording's mirror image (a left-handed signer), as the Accuracy Test also tests. */
  mirrored: boolean;
  evidence: SignEvidence;
}

/** Whether a network trained on this recording (then it may not vote on it). */
export function trainedOn(classifier: Classifier, sampleId: string): boolean {
  return classifier.trainedSampleIds ? classifier.trainedSampleIds.includes(sampleId) : false;
}

export interface EvidenceOptions {
  /** Also test each recording's mirror image, as the Accuracy Test does by default. */
  leftHanded?: boolean;
  onProgress?: (done: number, total: number) => void;
}

/**
 * The slow part, once per recording: few-shot search (leaving the recording out) and the network
 * (only on recordings it never trained on, and only for the words context.networkFor allows).
 */
export async function collectEvidence(context: RecognizerContext, records: readonly SampleRecord[], options: EvidenceOptions = {}): Promise<TestEvidence[]> {
  const out: TestEvidence[] = [];
  const versions = options.leftHanded ? [false, true] : [false];
  for (const record of records) {
    const network = context.classifier !== null && !trainedOn(context.classifier, record.id);
    for (const flip of versions) {
      const sequence = flip ? mirrorSequence(sequenceOf(record)) : sequenceOf(record);
      const evidence = await signEvidence(context, sequence, true, record.id, network);
      out.push({ record, own: !isDatasetSample(record.id), mirrored: flip, evidence });
    }
    if ((out.length / versions.length) % 25 === 0) options.onProgress?.(out.length / versions.length, records.length);
  }
  return out;
}

/** One sign that live sign detection cut out of a recording (collectReplayEvidence). */
export interface ReplayTest extends TestEvidence {
  /** Which sign of the recording (0-based) and how many there were. */
  segment: number;
  segments: number;
  /** Frames of the recording the sign spans, and why it ended. */
  first: number;
  last: number;
  reason: string;
}

/**
 * The live replay: each recording goes through live sign detection (liveReplay.ts), and every sign it
 * cuts out is classified as live recognition would (the recording left out of the few-shot matcher,
 * the network only if it never trained on it).
 */
export async function collectReplayEvidence(context: RecognizerContext, records: readonly SampleRecord[], options: ReplayOptions = {}): Promise<{ tests: ReplayTest[]; segments: Map<string, number> }> {
  const tests: ReplayTest[] = [];
  const segments = new Map<string, number>();
  for (const record of records) {
    const cut = replaySegments(sequenceOf(record), options);
    segments.set(record.id, cut.length);
    const network = context.classifier !== null && !trainedOn(context.classifier, record.id);
    for (const [i, part] of cut.entries()) {
      const evidence = await signEvidence(context, part.sign, true, record.id, network);
      tests.push({ record, own: !isDatasetSample(record.id), mirrored: false, evidence, segment: i, segments: cut.length, first: part.first, last: part.last, reason: part.reason });
    }
  }
  return { tests, segments };
}

export interface ReplayOutcome {
  sampleId: string;
  wordId: string;
  own: boolean;
  /** Signs detected in the recording. */
  segments: number;
  /** Word shown for each sign (null = "?"). */
  shown: (string | null)[];
  /** right: the word was shown and nothing else; wrong: another word was shown; unsure: only "?". */
  result: "right" | "wrong" | "unsure";
}

/** Per recording: what live recognition would have shown for the signs it detected. */
export function replayOutcomes(records: readonly SampleRecord[], replay: { tests: readonly ReplayTest[]; segments: ReadonlyMap<string, number> }, weight: number, rule: DecisionRule, barShare = 1): ReplayOutcome[] {
  const decided = decideAll(replay.tests, weight, rule, barShare);
  const shownBy = new Map<string, (string | null)[]>();
  for (const outcome of decided) shownBy.set(outcome.sampleId, [...(shownBy.get(outcome.sampleId) ?? []), outcome.predicted]);
  return records.map((record) => {
    const shown = shownBy.get(record.id) ?? [];
    const words = shown.filter((word): word is string => word !== null);
    const result = words.some((word) => word !== record.wordId) ? "wrong" : words.length ? "right" : "unsure";
    return { sampleId: record.id, wordId: record.wordId, own: !isDatasetSample(record.id), segments: replay.segments.get(record.id) ?? 0, shown, result };
  });
}

/**
 * The "new day" test: each of the owner's recordings of a word recorded in 2+ sessions is matched
 * with that word's recordings from the OTHER sessions only (other words keep all theirs). Few-shot
 * matcher alone: a network trained in the app has usually seen these recordings. `guard`: the owner's
 * recordings of other signs, as "not a word" examples (as live). Returns the evidence for decideAll,
 * and the words tested.
 */
export async function newDayEvidence(
  byWord: ReadonlyMap<string, readonly SampleRecord[]>,
  guard: readonly SampleRecord[],
  policy: TemplatePolicy = DEFAULT_TEMPLATE_POLICY,
): Promise<{ tests: TestEvidence[]; words: string[] }> {
  const isOwn = (record: SampleRecord) => !isDatasetSample(record.id);
  const own = [...byWord.values()].flat().filter(isOwn);
  const sessions = sessionsOf([...own, ...guard].map((record) => record.createdAt));
  const sessionOf = (record: SampleRecord) => sessionIndex(sessions, record.createdAt);
  const tests: TestEvidence[] = [];
  const words: string[] = [];
  for (const [wordId, records] of byWord) {
    const mine = records.filter(isOwn);
    const days = [...new Set(mine.map(sessionOf))];
    if (days.length < 2) continue;
    words.push(wordId);
    for (const day of days) {
      const held = mine.filter((record) => sessionOf(record) === day);
      const others = new Map(byWord);
      others.set(wordId, records.filter((record) => !held.includes(record)));
      const context: RecognizerContext = {
        index: buildIndex(others, policy, guard),
        classifier: null,
        mirrored: true,
        outsideExamples: guard.length ? ownOutsideExamples : undefined,
      };
      tests.push(...(await collectEvidence(context, held)));
    }
  }
  return { tests, words };
}

/**
 * Recordings of words live recognition does NOT match: signs outside the vocabulary, which should come
 * out as "?". All of the owner's, and every `every`-th starter recording, in a fixed order.
 */
export function outsideRecords(content: LibraryContent, every = 1): SampleRecord[] {
  const builtIn = new Map(content.words.map((word) => [word.id, word.builtIn]));
  const outside = content.samples
    .filter((sample) => {
      const isBuiltIn = builtIn.get(sample.wordId);
      return isBuiltIn !== undefined && !isRecognized(sample.wordId, isBuiltIn);
    })
    .sort((a, b) => a.id.localeCompare(b.id));
  const own = outside.filter((sample) => !isDatasetSample(sample.id));
  const dataset = outside.filter((sample) => isDatasetSample(sample.id)).filter((_, i) => i % every === 0);
  return [...own, ...dataset];
}

export interface Outcome {
  sampleId: string;
  wordId: string;
  own: boolean;
  mirrored: boolean;
  predicted: string | null;
  best: string | null;
  confidence: number;
  usedNetwork: boolean;
  ms: number;
}

/**
 * Mixes the evidence with a network weight (and bar share: networkBarShare) and applies the live
 * decision rule (cheap).
 */
export function decideAll(tests: readonly TestEvidence[], weight: number, rule: DecisionRule, barShare = 1): Outcome[] {
  return tests.map(({ record, own, mirrored, evidence }) => {
    const ranking = rankEvidence(evidence, weight, barShare);
    const decision = decide(ranking.ranked, ranking.agreement, {
      threshold: rule.threshold,
      fewShotThreshold: fewShotThreshold(rule.threshold),
      minAgreement: rule.minAgreement,
      cooldownMs: 0,
      lastAccepted: null,
      now: 0,
    });
    return {
      sampleId: record.id,
      wordId: record.wordId,
      own,
      mirrored,
      predicted: decision.kind === "unsure" ? null : decision.wordId,
      best: decision.top[0]?.wordId ?? null,
      confidence: decision.confidence,
      usedNetwork: ranking.usedNetwork,
      ms: ranking.ms,
    };
  });
}

export interface Scorecard {
  /** The owner's recordings, as recorded: the yardstick. */
  own: MetricsReport;
  /** The owner's recordings the network voted on (it never trained on them), or null if none. */
  ownNetworkVoted: MetricsReport | null;
  /** Dataset recordings of the recognized words, as recorded (the starter-only words live here). */
  dataset: MetricsReport | null;
  /** Every test of a recognized word, mirror images included: the Accuracy Test's "overall". */
  overall: MetricsReport;
  /** Signs outside the vocabulary (outsideRecords): how many were shown as a word anyway. */
  outside: { tested: number; shown: number; rate: number } | null;
  /** The same, for the owner's own recordings of signs outside the vocabulary only. */
  ownOutside: { tested: number; shown: number; rate: number } | null;
  /** The owner's recordings shown as a word that has none of the owner's recordings. */
  ownShownAsStarterOnly: number;
  /** Median classification time per sign (all cuts), ms. */
  medianMs: number;
}

/** `recognized`: the words live recognition matches; outcomes of any other word count as outside signs. */
export function scorecard(all: readonly Outcome[], starterOnly: ReadonlySet<string>, recognized?: ReadonlySet<string>): Scorecard {
  const toPrediction = (o: Outcome) => ({ truth: o.wordId, predicted: o.predicted, best: o.best });
  const outcomes = recognized ? all.filter((o) => recognized.has(o.wordId)) : all;
  const outside = recognized ? all.filter((o) => !recognized.has(o.wordId)) : [];
  const own = outcomes.filter((o) => o.own && !o.mirrored);
  const dataset = outcomes.filter((o) => !o.own && !o.mirrored);
  const times = all.map((o) => o.ms).sort((a, b) => a - b);
  const shownTally = (list: readonly Outcome[]) => {
    const shown = list.filter((o) => o.predicted !== null).length;
    return list.length ? { tested: list.length, shown, rate: shown / list.length } : null;
  };
  const voted = own.filter((o) => o.usedNetwork);
  return {
    own: metricsOf(own.map(toPrediction)),
    ownNetworkVoted: voted.length ? metricsOf(voted.map(toPrediction)) : null,
    dataset: dataset.length ? metricsOf(dataset.map(toPrediction)) : null,
    overall: metricsOf(outcomes.map(toPrediction)),
    outside: shownTally(outside),
    ownOutside: shownTally(outside.filter((o) => o.own && !o.mirrored)),
    ownShownAsStarterOnly: own.filter((o) => o.predicted !== null && starterOnly.has(o.predicted)).length,
    medianMs: times.length ? times[Math.floor(times.length / 2)] : 0,
  };
}

// ------------------------------------------------------------------ live configuration + baseline

export interface LiveEvaluationOptions {
  rule?: DecisionRule;
  /** Test every n-th sign outside the vocabulary (outsideRecords). */
  outsideEvery?: number;
  leftHanded?: boolean;
  policy?: TemplatePolicy;
}

/**
 * The context live recognition uses (worker.ts): `policy` for the few-shot matcher, the network kept
 * out of the words that policy says (networkWords), and, with `guard`, the user's own recordings of
 * other signs as "not a word" examples.
 */
export function liveContext(content: LibraryContent, classifier: Classifier | null, policy: TemplatePolicy = DEFAULT_TEMPLATE_POLICY, guard = true): RecognizerContext {
  const byWord = recognizedRecords(content);
  return {
    index: buildIndex(byWord, policy, guard ? ownOutsideRecords(content) : []),
    classifier,
    mirrored: true,
    networkFor: classifier ? networkWords(byWord, classifier, policy) : undefined,
    outsideExamples: guard ? ownOutsideExamples : undefined,
  };
}

/** The configuration live recognition uses (liveContext, the network's weight and bar share). */
export async function evaluateLive(content: LibraryContent, classifier: Classifier | null, options: LiveEvaluationOptions = {}): Promise<Scorecard> {
  const byWord = recognizedRecords(content);
  const context = liveContext(content, classifier, options.policy ?? DEFAULT_TEMPLATE_POLICY);
  const tests = [
    ...(await collectEvidence(context, [...byWord.values()].flat(), { leftHanded: options.leftHanded })),
    ...(await collectEvidence(context, outsideRecords(content, options.outsideEvery ?? 3))),
  ];
  return scorecard(decideAll(tests, blendWeight(classifier), options.rule ?? APP_RULE, networkBarShare(classifier)), starterOnlyWords(byWord), new Set(byWord.keys()));
}

interface Figures {
  tested: number;
  correct: number;
  unsure: number;
  wrong: number;
}

/** A saved result of evaluateLive, kept next to the owner's backup (never in the project). */
export interface PersonalBaseline {
  backup: string;
  savedAt: number;
  policy: TemplatePolicy;
  own: Figures;
  dataset: Figures | null;
  outside: { tested: number; shown: number } | null;
  /** The owner's recordings of signs outside the vocabulary shown as a word (absent in older baselines). */
  ownOutside?: { tested: number; shown: number } | null;
}

const figures = (m: MetricsReport): Figures => ({ tested: m.tested, correct: m.correct, unsure: m.unsure, wrong: m.wrong });

export function baselineOf(card: Scorecard, backup: string, policy: TemplatePolicy = DEFAULT_TEMPLATE_POLICY, savedAt = Date.now()): PersonalBaseline {
  return {
    backup,
    savedAt,
    policy,
    own: figures(card.own),
    dataset: card.dataset ? figures(card.dataset) : null,
    outside: card.outside ? { tested: card.outside.tested, shown: card.outside.shown } : null,
    ownOutside: card.ownOutside ? { tested: card.ownOutside.tested, shown: card.ownOutside.shown } : null,
  };
}

/**
 * What got worse against a baseline (empty = nothing). Allowed: one fewer of the owner's recordings
 * shown right; no more of them shown wrong; up to 2 more starter recordings shown wrong; outside signs
 * shown up to 1 % of those tested (at least 2) more often; no more of the owner's own recordings of
 * other signs shown as a word.
 */
export function regressions(card: Scorecard, baseline: PersonalBaseline): string[] {
  const out: string[] = [];
  if (card.own.tested !== baseline.own.tested) out.push(`tested ${card.own.tested} of your recordings, the baseline ${baseline.own.tested}: save a new baseline for this backup`);
  if (card.own.correct < baseline.own.correct - 1) out.push(`your recordings shown right: ${card.own.correct}, baseline ${baseline.own.correct}`);
  if (card.own.wrong > baseline.own.wrong) out.push(`your recordings shown wrong: ${card.own.wrong}, baseline ${baseline.own.wrong}`);
  if (card.dataset && baseline.dataset && card.dataset.wrong > baseline.dataset.wrong + 2) out.push(`starter recordings shown wrong: ${card.dataset.wrong}, baseline ${baseline.dataset.wrong}`);
  if (card.outside && baseline.outside) {
    const allowed = baseline.outside.shown + Math.max(2, Math.ceil(0.01 * baseline.outside.tested));
    if (card.outside.shown > allowed) out.push(`signs outside the vocabulary shown as a word: ${card.outside.shown}, baseline ${baseline.outside.shown}`);
  }
  if (card.ownOutside && baseline.ownOutside && card.ownOutside.shown > baseline.ownOutside.shown) {
    out.push(`your recordings of other signs shown as a word: ${card.ownOutside.shown}, baseline ${baseline.ownOutside.shown}`);
  }
  return out;
}

// ------------------------------------------------------------------ cross-validation

export interface CrossValidationOptions {
  folds: number;
  policy: TemplatePolicy;
  mode: RetrainMode;
  /** Words need this many recordings (after the mode's filter) to be trained on (the app uses 3). */
  minSamples: number;
  train: TrainOptions;
  mirrored?: boolean;
  /** Signs outside the vocabulary (outsideRecords), tested once against the first fold's network. */
  outside?: readonly SampleRecord[];
  /** The owner's recordings of other signs, used as "not a word" examples (as live); none if left out. */
  guard?: readonly SampleRecord[];
  onProgress?: (text: string) => void;
}

/**
 * Fold of each recording: within each word, own and dataset recordings are dealt out in turn
 * (round-robin, oldest first), so every fold has some of each word.
 */
export function assignFolds(byWord: ReadonlyMap<string, readonly SampleRecord[]>, folds: number): Map<string, number> {
  const fold = new Map<string, number>();
  for (const records of byWord.values()) {
    const own = records.filter((record) => !isDatasetSample(record.id));
    const dataset = records.filter((record) => isDatasetSample(record.id));
    own.forEach((record, i) => fold.set(record.id, i % folds));
    dataset.forEach((record, i) => fold.set(record.id, i % folds));
  }
  return fold;
}

/**
 * K-fold cross-validation with a network trained per fold: each fold's recordings are tested against
 * a network trained on the other folds (and a few-shot matcher holding every recording but the one
 * being tested, as live). Returns the evidence of every recording, ready for decideAll at any weight.
 */
export async function crossValidate(
  byWord: ReadonlyMap<string, readonly SampleRecord[]>,
  options: CrossValidationOptions,
): Promise<{ tests: TestEvidence[]; networks: { fold: number; classes: number; examples: number; epochs: number; trainAccuracy: number; ms: number }[] }> {
  const index = buildIndex(byWord, options.policy, options.guard ?? []);
  const outsideExamples = options.guard?.length ? ownOutsideExamples : undefined;
  const fold = assignFolds(byWord, options.folds);
  const tests: TestEvidence[] = [];
  const networks = [];
  for (let f = 0; f < options.folds; f += 1) {
    const training = new Map([...byWord].map(([wordId, records]) => [wordId, records.filter((record) => fold.get(record.id) !== f)]));
    const examples = retrainExamples(training, options.minSamples, sequenceOf, { mode: options.mode, holdOut: () => [] });
    const started = performance.now();
    options.onProgress?.(`fold ${f + 1}/${options.folds}: training on ${examples.length} examples`);
    const classifier = await trainClassifier(examples, options.train, () => undefined, () => false);
    networks.push({ fold: f, classes: classifier.classes.length, examples: examples.length, epochs: classifier.epochs, trainAccuracy: classifier.trainAccuracy, ms: performance.now() - started });
    const held = [...byWord.values()].flat().filter((record) => fold.get(record.id) === f);
    options.onProgress?.(`fold ${f + 1}/${options.folds}: testing ${held.length} recordings`);
    const context: RecognizerContext = { index, classifier, mirrored: options.mirrored ?? true, outsideExamples };
    tests.push(...(await collectEvidence(context, held)));
    if (f === 0 && options.outside?.length) {
      options.onProgress?.(`fold 1/${options.folds}: testing ${options.outside.length} signs outside the vocabulary`);
      tests.push(...(await collectEvidence(context, options.outside)));
    }
    classifier.model.dispose();
  }
  return { tests, networks };
}
