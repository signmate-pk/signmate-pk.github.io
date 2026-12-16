/**
 * "What if this person recorded a few signs of their own?" A simulation on held-out signers, used by
 * the training tool (tools/train-tool.html): the first k recordings of each word by a test signer
 * become their "own recordings" (templates in the few-shot matcher, weighted like the user's own), and
 * their LATER recordings of the word are tested. The same later recordings are tested for every k, so
 * the numbers for 0, 1, 3 and 5 own recordings compare like with like.
 *
 * The network is not retrained on the own recordings (as in the app before Retrain), so this is what
 * recording alone does. All of a signer's recordings come from one session, as when someone records 5
 * samples and then signs: a different day or room can do worse.
 */
import { applyRule, topK, type RuleOutcome, type TopK } from "./offlineEval";
import { expand, type CompactSign } from "./pool";

export interface PersonalSample {
  id: string;
  wordId: string;
}

/** Recording order within a signer: dataset ids end in a number ("asl-signs-rerun-812"). */
const byId = (a: PersonalSample, b: PersonalSample) => a.id.localeCompare(b.id, "en", { numeric: true });

/**
 * One signer's recordings split for the simulation: `own(k)` gives the first k recordings of each word,
 * `test` the recordings after the first `maxShots` (words with no more than that are not tested).
 */
export function personalSplit<T extends PersonalSample>(samples: readonly T[], maxShots: number): { own: (k: number) => T[]; test: T[] } {
  const byWord = new Map<string, T[]>();
  for (const sample of samples) byWord.set(sample.wordId, [...(byWord.get(sample.wordId) ?? []), sample]);
  for (const list of byWord.values()) list.sort(byId);
  return {
    own: (k) => [...byWord.values()].flatMap((list) => list.slice(0, Math.min(k, maxShots))),
    test: [...byWord.values()].flatMap((list) => list.slice(maxShots)),
  };
}

/** Per fold: compact results for each setting, keyed by `personalKey`. */
export interface PersonalSigns {
  shots: number[];
  datasetFactors: number[];
  signs: Record<string, CompactSign[]>;
  negatives: Record<string, CompactSign[]>;
}

export const personalKey = (shots: number, factor: number) => `${shots}|${factor}`;

export interface PersonalRow {
  shots: number;
  datasetFactor: number;
  top: TopK;
  atRule: RuleOutcome;
  /** Share of the same signers' signs outside the active words shown as a word. */
  outsideShown: number;
  outsideSigns: number;
}

/** Pools the folds' simulations at one decision rule (chosen without them, on validation signers). */
export function poolPersonal(folds: readonly PersonalSigns[], rule: { threshold: number; minAgreement: number }): PersonalRow[] {
  if (folds.length === 0) return [];
  const rows: PersonalRow[] = [];
  for (const shots of folds[0].shots) {
    for (const datasetFactor of folds[0].datasetFactors) {
      const key = personalKey(shots, datasetFactor);
      const signs = folds.flatMap((fold) => (fold.signs[key] ?? []).map(expand));
      const negatives = folds.flatMap((fold) => (fold.negatives[key] ?? []).map(expand));
      const outside = applyRule(negatives, rule.threshold, rule.minAgreement);
      rows.push({
        shots,
        datasetFactor,
        top: topK(signs.map((s) => ({ truth: s.truth as string, ranked: s.ranked.map((w) => w.wordId) }))),
        atRule: applyRule(signs, rule.threshold, rule.minAgreement),
        outsideShown: outside.falsePositiveRate,
        outsideSigns: outside.negatives,
      });
    }
  }
  return rows;
}
