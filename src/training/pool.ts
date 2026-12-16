/**
 * Pools several signer folds (each a train-tool run with its own held-out signers) into one honest
 * measurement: the decision rule is chosen on the pooled VALIDATION signers only, then applied to the
 * pooled TEST signers, whom no fold trained on.
 */
import type { WordScore } from "../recognition/combine";
import { applyRule, chooseRule, topK, type RankedSign, type RuleOutcome, type TopK } from "./offlineEval";

export interface CompactSign {
  /** The word signed, or null for a sign outside the vocabulary. */
  truth: string | null;
  top: [string, number][];
  agreement: number;
  ms: number | null;
  /** For a sign outside the vocabulary: where it comes from ("outside" store, or an "inactive" word). */
  source?: string;
}

export interface FoldSigns {
  validation: CompactSign[];
  test: CompactSign[];
  testMirrored: CompactSign[];
  negatives: CompactSign[];
}

export function expand(sign: CompactSign): RankedSign {
  const ranked: WordScore[] = sign.top.map(([wordId, score]) => ({ wordId, score, fewShot: score, network: null, closeness: 1 }));
  return { truth: sign.truth, ranked, agreement: sign.agreement };
}

export interface WordResult {
  wordId: string;
  tested: number;
  correct: number;
  wrong: number;
  unsure: number;
  /** Shown instead, most often first. */
  mistakenFor: [string, number][];
}

export interface PooledReport {
  folds: number;
  rule: RuleOutcome;
  /** Per group (words / letters / numbers): top-1 / top-3 of the ranking, and the rule's outcome. */
  groups: Record<string, { top: TopK; atRule: RuleOutcome }>;
  mirrored: RuleOutcome | null;
  /** Signs outside the vocabulary: falsePositiveRate is the share shown as a word. */
  negatives: RuleOutcome;
  /** The same, per source (only for signs that name one). */
  negativesBySource: Record<string, RuleOutcome>;
  /** Every tested word (as recorded and mirrored), worst first. */
  perWord: WordResult[];
  pairs: { a: string; b: string; count: number }[];
  msMedian: number | null;
  msP95: number | null;
}

const shownAs = (sign: RankedSign, rule: { threshold: number; minAgreement: number }): string | null => {
  const best = sign.ranked[0];
  if (!best || best.score < rule.threshold || sign.agreement < rule.minAgreement) return null;
  return best.wordId;
};

export function poolFolds(folds: FoldSigns[], groupOf: (wordId: string) => string, maxFalse: number, maxWrong: number): PooledReport {
  const validation = folds.flatMap((f) => f.validation.map(expand));
  const { chosen } = chooseRule(validation, maxFalse, maxWrong);
  const test = folds.flatMap((f) => f.test.map(expand));
  const mirrored = folds.flatMap((f) => f.testMirrored.map(expand));
  const negatives = folds.flatMap((f) => f.negatives.map(expand));

  const groups: PooledReport["groups"] = {};
  for (const group of new Set(test.map((s) => groupOf(s.truth as string)))) {
    const signs = test.filter((s) => groupOf(s.truth as string) === group);
    groups[group] = {
      top: topK(signs.map((s) => ({ truth: s.truth as string, ranked: s.ranked.map((w) => w.wordId) }))),
      atRule: applyRule(signs, chosen.threshold, chosen.minAgreement),
    };
  }

  const words = new Map<string, WordResult>();
  const pairCounts = new Map<string, { a: string; b: string; count: number }>();
  for (const sign of [...test, ...mirrored]) {
    const truth = sign.truth as string;
    const entry = words.get(truth) ?? { wordId: truth, tested: 0, correct: 0, wrong: 0, unsure: 0, mistakenFor: [] };
    entry.tested += 1;
    const shown = shownAs(sign, chosen);
    if (shown === null) entry.unsure += 1;
    else if (shown === truth) entry.correct += 1;
    else {
      entry.wrong += 1;
      const found = entry.mistakenFor.find(([w]) => w === shown);
      if (found) found[1] += 1;
      else entry.mistakenFor.push([shown, 1]);
      const [a, b] = [truth, shown].sort();
      const key = `${a}|${b}`;
      const pair = pairCounts.get(key) ?? { a, b, count: 0 };
      pair.count += 1;
      pairCounts.set(key, pair);
    }
    words.set(truth, entry);
  }
  for (const entry of words.values()) entry.mistakenFor.sort((x, y) => y[1] - x[1]);

  const times = folds.flatMap((f) => f.test.map((s) => s.ms)).filter((ms): ms is number => ms !== null).sort((x, y) => x - y);
  const at = (q: number) => (times.length ? times[Math.min(times.length - 1, Math.floor(q * times.length))] : null);
  return {
    folds: folds.length,
    rule: chosen,
    groups,
    mirrored: mirrored.length ? applyRule(mirrored, chosen.threshold, chosen.minAgreement) : null,
    negatives: applyRule(negatives, chosen.threshold, chosen.minAgreement),
    negativesBySource: Object.fromEntries(
      [...new Set(folds.flatMap((f) => f.negatives.map((s) => s.source)))]
        .filter((source): source is string => source !== undefined)
        .map((source) => [source, applyRule(folds.flatMap((f) => f.negatives.filter((s) => s.source === source).map(expand)), chosen.threshold, chosen.minAgreement)]),
    ),
    perWord: [...words.values()].sort((x, y) => x.correct / x.tested - y.correct / y.tested || x.wordId.localeCompare(y.wordId)),
    pairs: [...pairCounts.values()].sort((x, y) => y.count - x.count || x.a.localeCompare(y.a)),
    msMedian: at(0.5),
    msP95: at(0.95),
  };
}
