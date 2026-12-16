import { describe, expect, it } from "vitest";
import { poolFolds, type CompactSign, type FoldSigns } from "./pool";

const sign = (truth: string | null, best: string, score: number, agreement = 1): CompactSign => ({ truth, top: [[best, score], ["other", 0.1]], agreement, ms: 10 });
const groupOf = (wordId: string) => (wordId.startsWith("letter-") ? "letters" : "words");

describe("pooling signer folds", () => {
  const fold = (offset: number): FoldSigns => ({
    // Validation: right answers score high, wrong ones and outside signs low → a rule near 0.5 fits.
    validation: [sign("hello", "hello", 0.8 + offset), sign("yes", "no", 0.3), sign(null, "hello", 0.35), sign("letter-a", "letter-a", 0.7)],
    test: [sign("hello", "hello", 0.9), sign("yes", "no", 0.6), sign("letter-a", "letter-a", 0.4), sign("no", "no", 0.7, 1 / 3)],
    testMirrored: [sign("hello", "hello", 0.75)],
    negatives: [{ ...sign(null, "yes", 0.2), source: "outside" }, { ...sign(null, "no", 0.65), source: "inactive" }],
  });
  const report = poolFolds([fold(0), fold(0.05)], groupOf, 0.05, 0.08);

  it("chooses one rule on the validation signers only", () => {
    expect(report.folds).toBe(2);
    expect(report.rule.threshold).toBeGreaterThan(0.35);
    expect(report.rule.threshold).toBeLessThanOrEqual(0.7);
  });

  it("measures the test signers at that rule, per group, with top-k from the ranking", () => {
    expect(report.groups.words.top).toEqual({ tested: 6, top1: 4 / 6, top3: 4 / 6 });
    expect(report.groups.letters.atRule.positives).toBe(2);
    expect(report.negatives.negatives).toBe(4);
  });

  it("counts outside signs per source", () => {
    expect(report.negativesBySource.outside).toMatchObject({ negatives: 2, falsePositiveRate: 0 });
    expect(report.negativesBySource.inactive.negatives).toBe(2);
    expect(report.negativesBySource.inactive.falsePositiveRate).toBe(report.rule.threshold <= 0.65 ? 1 : 0);
  });

  it("lists per-word results and the confused pairs", () => {
    const yes = report.perWord.find((w) => w.wordId === "yes");
    expect(yes).toMatchObject({ tested: 2, wrong: 2, mistakenFor: [["no", 2]] });
    expect(report.pairs[0]).toEqual({ a: "no", b: "yes", count: 2 });
    expect(report.perWord.find((w) => w.wordId === "hello")).toMatchObject({ tested: 4, correct: 4 });
  });
});
