import { describe, expect, it } from "vitest";
import { measuredSummary, starterModelMeta } from "./starterMeta";

describe("the starter model's meta", () => {
  const meta = { classes: ["a", "b"], networkWeight: 0.35, rule: { threshold: 0.5 }, heldOutTest: { correct: 1 }, heldOutSigners: [] };

  it("lists the shipped recordings as trained on and keeps the fold's choices by default", () => {
    const out = starterModelMeta(meta, 1, ["s1", "s2"]);
    expect(out).toMatchObject({ starter: 1, trainedSampleIds: ["s1", "s2"], networkWeight: 0.35, rule: { threshold: 0.5 } });
    expect(meta).not.toHaveProperty("starter");
  });

  it("takes a weight chosen over every fold and drops the single fold's rule, which belonged to its own weight", () => {
    const out = starterModelMeta(meta, 1, ["s1"], 0.5);
    expect(out.networkWeight).toBe(0.5);
    expect(out.networkWeightFrom).toMatch(/every fold/);
    expect(out).not.toHaveProperty("rule");
    expect(out).not.toHaveProperty("heldOutTest");
    expect(meta.networkWeight).toBe(0.35);
  });

  it("refuses a weight outside 0–1", () => {
    expect(() => starterModelMeta(meta, 1, [], 1.5)).toThrow(/between 0 and 1/);
    expect(() => starterModelMeta(meta, 1, [], Number.NaN)).toThrow(/between 0 and 1/);
  });
});

describe("the manifest's accuracy on new people", () => {
  it("summarizes a pooled report", () => {
    const summary = measuredSummary({
      reports: ["fold-1", "fold-2"],
      rule: { threshold: 0.6, minAgreement: 0.66 },
      groups: { words: { top: { tested: 200, top1: 0.54321, top3: 0.7 }, atRule: { correct: 30, wrong: 2, positives: 200 } } },
      negatives: { negatives: 40, falsePositiveRate: 0.025 },
    });
    expect(summary).toMatchObject({
      folds: ["fold-1", "fold-2"],
      rule: { threshold: 0.6, minAgreement: 0.66 },
      words: { signs: 200, top1: 0.543, top3: 0.7, rightAtRule: 0.15, wrongAtRule: 0.01 },
      outsideSigns: { signs: 40, shownAsWord: 0.025 },
    });
  });

  it("adds outside signs per source and the own-recordings rows at the app's dataset factor", () => {
    const row = (shots: number, datasetFactor: number, correct: number) => ({ shots, datasetFactor, top: { tested: 10, top1: correct / 10 }, atRule: { correct, wrong: 1, positives: 10 }, outsideShown: 0.02 });
    const summary = measuredSummary(
      {
        reports: ["a"],
        rule: { threshold: 0.6, minAgreement: 0.66 },
        groups: {},
        negatives: { negatives: 4, falsePositiveRate: 0.25 },
        negativesBySource: { inactive: { negatives: 3, falsePositiveRate: 1 / 3 } },
        personal: [row(0, 1.15, 5), row(3, 1.15, 9), row(3, 1.5, 8)],
      },
      1.15,
    );
    expect(summary.outsideSigns.bySource).toEqual({ inactive: { signs: 3, shownAsWord: 0.333 } });
    expect(summary.withOwnRecordings?.rows.map((r) => [r.ownRecordings, r.rightAtRule])).toEqual([
      [0, 0.5],
      [3, 0.9],
    ]);
  });

  it("refuses something that is not a pooled report", () => {
    expect(() => measuredSummary({} as never)).toThrow(/pooled/);
  });
});
