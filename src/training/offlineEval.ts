/**
 * Offline evaluation helpers (pure, unit-tested), used by the training tool (tools/train-tool.html):
 *  - split samples by SIGNER, so the test measures people the recognizer has never seen;
 *  - top-k accuracy, per-word accuracy and the most confused pairs;
 *  - choose the decision rule (confidence threshold, agreement) on held-out signers: as accurate as
 *    possible while signs outside the vocabulary are almost never shown as a word.
 */
import { decide, type WordScore } from "../recognition/combine";

export interface SignerSample {
  wordId: string;
  signer: string;
}

export interface SignerSplit<T> {
  train: T[];
  validation: T[];
  test: T[];
}

/** Puts every sample of a signer in exactly one set: test, validation, or (everyone else) train. */
export function splitBySigner<T extends SignerSample>(samples: readonly T[], testSigners: ReadonlySet<string>, validationSigners: ReadonlySet<string>): SignerSplit<T> {
  for (const signer of testSigners) if (validationSigners.has(signer)) throw new Error(`Signer ${signer} cannot be in both the test and the validation set.`);
  const split: SignerSplit<T> = { train: [], validation: [], test: [] };
  for (const sample of samples) {
    if (testSigners.has(sample.signer)) split.test.push(sample);
    else if (validationSigners.has(sample.signer)) split.validation.push(sample);
    else split.train.push(sample);
  }
  return split;
}

/**
 * Words that a held-out signer has but no training signer has: the network cannot learn them, so
 * every such sign is counted wrong and spoils whatever is chosen on the held-out set. This happened:
 * Mendeley letters K, Q and T come only from video 3, so holding video 3 out for validation left
 * them with no training data. Lists each word with the held-out signers that have it.
 */
export function wordsMissingFromTraining<T extends SignerSample>(split: SignerSplit<T>): { wordId: string; set: "validation" | "test"; signers: string[] }[] {
  const trained = new Set(split.train.map((sample) => sample.wordId));
  const missing = new Map<string, { wordId: string; set: "validation" | "test"; signers: Set<string> }>();
  for (const set of ["validation", "test"] as const) {
    for (const sample of split[set]) {
      if (trained.has(sample.wordId)) continue;
      const key = `${set}:${sample.wordId}`;
      const entry = missing.get(key) ?? { wordId: sample.wordId, set, signers: new Set<string>() };
      entry.signers.add(sample.signer);
      missing.set(key, entry);
    }
  }
  return [...missing.values()].map((entry) => ({ wordId: entry.wordId, set: entry.set, signers: [...entry.signers].sort() }));
}

/** The signers of one source with how many samples each has, most first (ties by name). */
export function signersBySize(samples: readonly SignerSample[], prefix: string): { signer: string; samples: number }[] {
  const counts = new Map<string, number>();
  for (const sample of samples) if (sample.signer.startsWith(prefix)) counts.set(sample.signer, (counts.get(sample.signer) ?? 0) + 1);
  return [...counts].map(([signer, n]) => ({ signer, samples: n })).sort((a, b) => b.samples - a.samples || a.signer.localeCompare(b.signer));
}

/**
 * Up to `perWord` samples of each word, one signer after another, so the few-shot index sees as many
 * different people as possible. Deterministic (input order within each signer).
 */
export function spreadPerWord<T extends SignerSample>(samples: readonly T[], perWord: number): T[] {
  const byWord = new Map<string, Map<string, T[]>>();
  for (const sample of samples) {
    let signers = byWord.get(sample.wordId);
    if (!signers) byWord.set(sample.wordId, (signers = new Map()));
    const list = signers.get(sample.signer);
    if (list) list.push(sample);
    else signers.set(sample.signer, [sample]);
  }
  const out: T[] = [];
  for (const signers of byWord.values()) {
    const queues = [...signers.entries()].sort((a, b) => a[0].localeCompare(b[0])).map(([, list]) => list);
    let taken = 0;
    for (let round = 0; taken < perWord; round += 1) {
      let any = false;
      for (const queue of queues) {
        if (round < queue.length && taken < perWord) {
          out.push(queue[round]);
          taken += 1;
          any = true;
        }
      }
      if (!any) break;
    }
  }
  return out;
}

/**
 * The network's "other" class for a training run (signs outside the vocabulary as one more class,
 * named `label`): up to `perSign` recordings of each outside sign train it. The `heldOutSigns` never
 * do, and only they are counted for false positives, so those numbers measure movements the network
 * never learned to reject (training on all 18 outside signs and testing on the same signs, made by
 * other people, would flatter them). `perSign` null: no such class, every outside sign is measured.
 */
export function otherClassPlan<T extends SignerSample>(negatives: readonly T[], perSign: number | null, heldOutSigns: readonly string[], label: string) {
  const heldOut = new Set(heldOutSigns);
  if (perSign !== null) {
    if (heldOut.size === 0) throw new Error("An \"other\" class needs held-out outside signs: false positives must be measured on signs it never trained on.");
    const known = new Set(negatives.map((s) => s.wordId));
    const unknown = [...heldOut].filter((sign) => !known.has(sign));
    if (unknown.length) throw new Error(`Held-out outside signs that do not exist: ${unknown.join(", ")}`);
  }
  return {
    used: perSign !== null,
    /** Whether this outside sign counts for the false-positive numbers. */
    measured: (sample: T) => perSign === null || heldOut.has(sample.wordId),
    /** Training examples labelled `label` (`everySign`: the shipped network also learns the held-out signs). */
    examples: (from: readonly T[], everySign = false): T[] =>
      perSign === null ? [] : spreadPerWord(from.filter((s) => everySign || !heldOut.has(s.wordId)), perSign).map((s) => ({ ...s, wordId: label })),
  };
}

/** Position of the true word in a ranking (0 = first), or Infinity when it is not ranked. */
export function rankOf(ranked: readonly string[], truth: string): number {
  const index = ranked.indexOf(truth);
  return index < 0 ? Infinity : index;
}

export interface TopK {
  tested: number;
  top1: number;
  top3: number;
}

export function topK(results: readonly { truth: string; ranked: readonly string[] }[]): TopK {
  let top1 = 0;
  let top3 = 0;
  for (const result of results) {
    const rank = rankOf(result.ranked, result.truth);
    if (rank < 1) top1 += 1;
    if (rank < 3) top3 += 1;
  }
  const n = results.length;
  return { tested: n, top1: n ? top1 / n : 0, top3: n ? top3 / n : 0 };
}

/** A sign the recognizer ranked: truth is null for a sign outside the vocabulary (should be "?"). */
export interface RankedSign {
  truth: string | null;
  ranked: WordScore[];
  agreement: number;
}

export interface RuleOutcome {
  threshold: number;
  minAgreement: number;
  /** Vocabulary signs shown as the right word. */
  correct: number;
  /** Vocabulary signs shown as another word. */
  wrong: number;
  /** Vocabulary signs shown as "?". */
  unsure: number;
  /** Share of signs outside the vocabulary (or idle movement) that were shown as a word. */
  falsePositiveRate: number;
  positives: number;
  negatives: number;
}

/** What the live decision rule does with each ranked sign, for one threshold and agreement. */
export function applyRule(signs: readonly RankedSign[], threshold: number, minAgreement: number): RuleOutcome {
  let correct = 0;
  let wrong = 0;
  let unsure = 0;
  let falsePositives = 0;
  let positives = 0;
  let negatives = 0;
  for (const sign of signs) {
    const decision = decide(sign.ranked, sign.agreement, { threshold, minAgreement, cooldownMs: 0, lastAccepted: null, now: 0 });
    const shown = decision.kind === "unsure" ? null : decision.wordId;
    if (sign.truth === null) {
      negatives += 1;
      if (shown !== null) falsePositives += 1;
    } else {
      positives += 1;
      if (shown === null) unsure += 1;
      else if (shown === sign.truth) correct += 1;
      else wrong += 1;
    }
  }
  return { threshold, minAgreement, correct, wrong, unsure, falsePositiveRate: negatives ? falsePositives / negatives : 0, positives, negatives };
}

export const THRESHOLDS: readonly number[] = Array.from({ length: 15 }, (_, i) => +(0.25 + i * 0.05).toFixed(2));
export const AGREEMENTS: readonly number[] = [0.66, 1];

/**
 * The rule with the most correct words among those whose false-positive rate is at most `maxFalse`
 * and whose wrong-word rate is at most `maxWrong` (a wrong word is worse than "?"). If none qualifies,
 * the strictest rule. Ties: the lower threshold (fewer "?").
 */
export function chooseRule(signs: readonly RankedSign[], maxFalse: number, maxWrong: number, thresholds = THRESHOLDS, agreements = AGREEMENTS): { chosen: RuleOutcome; all: RuleOutcome[] } {
  const all = agreements.flatMap((agreement) => thresholds.map((threshold) => applyRule(signs, threshold, agreement)));
  const ok = all.filter((rule) => rule.falsePositiveRate <= maxFalse && (rule.positives ? rule.wrong / rule.positives : 0) <= maxWrong);
  const pool = ok.length ? ok : [all.reduce((a, b) => (b.threshold > a.threshold || (b.threshold === a.threshold && b.minAgreement > a.minAgreement) ? b : a))];
  const chosen = pool.reduce((a, b) => (b.correct > a.correct || (b.correct === a.correct && b.threshold < a.threshold) ? b : a));
  return { chosen, all };
}
