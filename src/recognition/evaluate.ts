/**
 * The Accuracy Test's report (pure, unit-tested; the worker runs the tests and calls buildReport).
 *
 * Every recording is tested as if it were a new sign: it is left out of the few-shot matcher, and the
 * network only votes on recordings it never trained on. Each test uses the live decision rule (three
 * boundary cuts, agreement check, confidence threshold), so "?" here means "?" on the Translate screen.
 */
import type { Decision } from "./combine";
import { isDatasetSample } from "../datasets/origin";
import { timingStats, type TimingStats } from "../lib/stats";

export interface TestOutcome {
  wordId: string;
  sampleId: string;
  /** The mirrored (left-handed) version of the recording. */
  mirrored: boolean;
  /** The word SignBridge would show, or null for "?". */
  predicted: string | null;
  /** Its best guess, even below the threshold. */
  best: string | null;
  confidence: number;
  usedNetwork: boolean;
  /** Classification time for the whole sign (all windows), and the number of windows. */
  ms: number;
  windows: number;
}

export function outcomeOf(
  wordId: string,
  sampleId: string,
  mirrored: boolean,
  decision: Decision,
  usedNetwork: boolean,
  ms: number,
  windows: number,
): TestOutcome {
  const predicted = decision.kind === "unsure" ? null : decision.wordId;
  return { wordId, sampleId, mirrored, predicted, best: decision.top[0]?.wordId ?? null, confidence: decision.confidence, usedNetwork, ms, windows };
}

export interface WordAccuracy {
  wordId: string;
  tested: number;
  correct: number;
  /** Shown as "?". */
  unsure: number;
  /** Shown as another word. */
  wrong: number;
  accuracy: number;
  /** Words this one was read as, or leaned towards when unsure (most often first). */
  mistakenFor: { wordId: string; count: number }[];
  /**
   * The user's own recordings of this word, as recorded (not mirrored): the closest thing to signing
   * it on this webcam. Null when the word has none (only dataset recordings were tested).
   */
  personal: Tally | null;
}

/**
 * The accuracy a word is judged by (below WEAK = re-record): on the user's own recordings when it has
 * any, else on all its recordings.
 */
export function scoreOf(word: WordAccuracy): number {
  return word.personal ? word.personal.accuracy : word.accuracy;
}

export interface ConfusedPair {
  a: string;
  b: string;
  /** Times a was read as (or leaned towards) b, and the reverse. */
  aAsB: number;
  bAsA: number;
  count: number;
}

export interface Tally {
  tested: number;
  correct: number;
  unsure: number;
  wrong: number;
  accuracy: number;
}

export interface AccuracyReport {
  overall: Tally;
  /** The recordings as made (right-handed, for most signers). */
  asRecorded: Tally;
  /** Their mirror images, i.e. a left-handed signer; null when not tested. */
  mirrored: Tally | null;
  /** The user's own recordings, as recorded (dataset recordings left out); null when there are none. */
  personal: Tally | null;
  /** Tests where the network voted (recordings it never trained on). */
  networkTests: number;
  /** Worst words first. */
  words: WordAccuracy[];
  /** Most confused first. */
  pairs: ConfusedPair[];
  /** Classification time per window (one boundary cut) and per whole decision. */
  perWindowMs: TimingStats | null;
  perSignMs: TimingStats | null;
  /** Words with fewer than 2 recordings cannot be tested (leaving one out leaves nothing to match). */
  skipped: string[];
  /** Words with recordings that are outside the active vocabulary (not matched, so not tested). */
  inactive: number;
  threshold: number;
  tensorsBefore: number | null;
  tensorsAfter: number | null;
  durationMs: number;
  finishedAt: number;
}

function tally(outcomes: readonly TestOutcome[]): Tally {
  const correct = outcomes.filter((o) => o.predicted === o.wordId).length;
  const unsure = outcomes.filter((o) => o.predicted === null).length;
  return { tested: outcomes.length, correct, unsure, wrong: outcomes.length - correct - unsure, accuracy: outcomes.length ? correct / outcomes.length : 0 };
}

/** Tally of the user's own recordings as recorded, or null when there are none. */
function personalTally(outcomes: readonly TestOutcome[]): Tally | null {
  const own = outcomes.filter((o) => !o.mirrored && !isDatasetSample(o.sampleId));
  return own.length ? tally(own) : null;
}

/** The other word an outcome went to: the shown word, or the best guess behind a "?". */
function confusedWith(outcome: TestOutcome): string | null {
  const other = outcome.predicted ?? outcome.best;
  return other !== null && other !== outcome.wordId ? other : null;
}

export interface ReportContext {
  threshold: number;
  skipped: string[];
  inactive: number;
  tensorsBefore: number | null;
  tensorsAfter: number | null;
  durationMs: number;
  finishedAt: number;
}

export function buildReport(outcomes: readonly TestOutcome[], context: ReportContext): AccuracyReport {
  const byWord = new Map<string, TestOutcome[]>();
  for (const outcome of outcomes) {
    const list = byWord.get(outcome.wordId);
    if (list) list.push(outcome);
    else byWord.set(outcome.wordId, [outcome]);
  }

  const words: WordAccuracy[] = [...byWord].map(([wordId, list]) => {
    const counts = new Map<string, number>();
    for (const outcome of list) {
      const other = confusedWith(outcome);
      if (other) counts.set(other, (counts.get(other) ?? 0) + 1);
    }
    const t = tally(list);
    return {
      wordId,
      tested: t.tested,
      correct: t.correct,
      unsure: t.unsure,
      wrong: t.wrong,
      accuracy: t.accuracy,
      mistakenFor: [...counts].map(([other, count]) => ({ wordId: other, count })).sort((x, y) => y.count - x.count || x.wordId.localeCompare(y.wordId)),
      personal: personalTally(list),
    };
  });
  words.sort((x, y) => scoreOf(x) - scoreOf(y) || x.accuracy - y.accuracy || y.tested - x.tested || x.wordId.localeCompare(y.wordId));

  const pairMap = new Map<string, ConfusedPair>();
  for (const outcome of outcomes) {
    const other = confusedWith(outcome);
    if (!other) continue;
    const [a, b] = outcome.wordId < other ? [outcome.wordId, other] : [other, outcome.wordId];
    const key = `${a}\u0000${b}`;
    const pair = pairMap.get(key) ?? { a, b, aAsB: 0, bAsA: 0, count: 0 };
    if (outcome.wordId === a) pair.aAsB += 1;
    else pair.bAsA += 1;
    pair.count += 1;
    pairMap.set(key, pair);
  }
  const pairs = [...pairMap.values()].sort((x, y) => y.count - x.count || x.a.localeCompare(y.a) || x.b.localeCompare(y.b));

  const mirroredOutcomes = outcomes.filter((o) => o.mirrored);
  return {
    overall: tally(outcomes),
    asRecorded: tally(outcomes.filter((o) => !o.mirrored)),
    mirrored: mirroredOutcomes.length ? tally(mirroredOutcomes) : null,
    personal: personalTally(outcomes),
    networkTests: outcomes.filter((o) => o.usedNetwork).length,
    words,
    pairs,
    perWindowMs: timingStats(outcomes.map((o) => o.ms / Math.max(1, o.windows))),
    perSignMs: timingStats(outcomes.map((o) => o.ms)),
    ...context,
  };
}

/** Result of the stress test: many classifications in a row, to check speed and that nothing leaks. */
export interface StressReport {
  signs: number;
  windows: number;
  usedNetwork: boolean;
  perWindowMs: TimingStats | null;
  perSignMs: TimingStats | null;
  /** TensorFlow.js tensors alive before and after (equal = no GPU/memory leak). */
  tensorsBefore: number | null;
  tensorsAfter: number | null;
  durationMs: number;
  finishedAt: number;
}
