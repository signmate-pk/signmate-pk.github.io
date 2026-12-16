/**
 * Retraining in the app, with two rules on top of plain training:
 *
 *  1. The user's own recordings count more than the starter library's dataset recordings: each is
 *     trained on OWN_SAMPLE_REPEATS times (with fresh random variation each time), so the network
 *     adapts to the person who uses it.
 *  2. A new network replaces the current one only if it does at least as well on held-out recordings
 *     that NEITHER network trained on. The pre-trained (starter) network must do strictly worse to be
 *     replaced, so retraining can never make a working app worse without evidence.
 */
import { isDatasetSample, OWN_SAMPLE_REPEATS, PERSONAL_PRIORITY_MIN } from "../datasets/origin";
import type { Sequence } from "../features/sequence";
import type { TrainingExample } from "./model";

export interface RetrainRecord {
  id: string;
  wordId: string;
  createdAt: number;
}

/**
 * What a network is trained on. Retrain uses "all": measured on the owner's recordings (3-fold,
 * 2026-12-09) it beat "personal" at every threshold (e.g. 117 against 113 of 123 shown right at 0.55,
 * 0 wrong for both), and the owner chose it.
 *   all         every recording of each word.
 *   personal    personal-first: a word with PERSONAL_PRIORITY_MIN+ of the user's own recordings is
 *               trained on those ONLY (its dataset recordings are left out, as in the few-shot matcher:
 *               templatePolicy.ts); a word with fewer keeps all its recordings (starter-only words have
 *               nothing else).
 */
export type RetrainMode = "all" | "personal";

export interface RetrainPlanOptions<R extends RetrainRecord> {
  mode?: RetrainMode;
  /**
   * Which recordings are held out to measure the network (never trained on). Default: the newest of
   * the user's own recordings of a word with 4+ of them.
   */
  holdOut?: (wordId: string, own: readonly R[]) => readonly R[];
}

/** The default hold-out: the newest own recording of a word with 4 or more of them. */
export const newestOwnHoldOut = <R extends RetrainRecord>(_wordId: string, own: readonly R[]): readonly R[] =>
  own.length >= 4 ? [own[own.length - 1]] : [];

/**
 * Training examples from the library: words with `minSamples`+ recordings (counted on what the mode
 * keeps); held-out recordings appear once as validation; the user's own recordings repeat
 * OWN_SAMPLE_REPEATS times when they share a word with dataset recordings (so they outweigh them),
 * once when the word is trained on the user's own alone; dataset recordings appear once.
 */
export function retrainExamples<R extends RetrainRecord>(
  byWord: ReadonlyMap<string, R[]>,
  minSamples: number,
  sequenceOf: (record: R) => Sequence,
  options: RetrainPlanOptions<R> = {},
): TrainingExample[] {
  const mode = options.mode ?? "all";
  const holdOut = options.holdOut ?? newestOwnHoldOut;
  const examples: TrainingExample[] = [];
  for (const [wordId, all] of byWord) {
    const own = all.filter((record) => !isDatasetSample(record.id)).sort((a, b) => a.createdAt - b.createdAt);
    const ownOnly = mode === "personal" && own.length >= PERSONAL_PRIORITY_MIN;
    const records = ownOnly ? own : all;
    if (records.length < minSamples) continue;
    const heldOut = new Set(holdOut(wordId, own));
    for (const record of records) {
      const validation = heldOut.has(record);
      const repeats = validation || isDatasetSample(record.id) || ownOnly ? 1 : OWN_SAMPLE_REPEATS;
      for (let i = 0; i < repeats; i += 1) examples.push({ wordId, sampleId: record.id, validation, sequence: () => sequenceOf(record) });
    }
  }
  return examples;
}

/** Whether a network never trained on this recording (so testing it there is fair). */
export function unseenBy(model: { trainedSampleIds: string[] | null; trainedAt: number }, record: RetrainRecord): boolean {
  return model.trainedSampleIds ? !model.trainedSampleIds.includes(record.id) : record.createdAt > model.trainedAt;
}

export interface ModelComparison {
  /** Held-out recordings neither network trained on. */
  examples: number;
  newCorrect: number;
  currentCorrect: number;
  keepNew: boolean;
  reason: "no-current-model" | "no-fair-test" | "better" | "equal" | "worse";
}

/**
 * Decides between the new network and the current one. `pretrained`: the current network is the
 * starter library's, which is replaced only on evidence that the new one is better.
 */
export function chooseModel(current: { pretrained: boolean } | null, examples: number, newCorrect: number, currentCorrect: number): ModelComparison {
  const result = (keepNew: boolean, reason: ModelComparison["reason"]): ModelComparison => ({ examples, newCorrect, currentCorrect, keepNew, reason });
  if (!current) return result(true, "no-current-model");
  if (examples === 0) return result(!current.pretrained, "no-fair-test");
  if (newCorrect > currentCorrect) return result(true, "better");
  if (newCorrect === currentCorrect) return result(!current.pretrained, "equal");
  return result(false, "worse");
}
