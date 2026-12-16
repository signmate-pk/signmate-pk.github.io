import { describe, expect, it } from "vitest";
import { personalKey, personalSplit, poolPersonal, type PersonalSigns } from "./personal";

const sample = (wordId: string, n: number) => ({ id: `asl-signs-rerun-${n}`, wordId });

describe("personal recordings simulation", () => {
  it("takes each word's first recordings as own, in recording order, and tests the later ones", () => {
    // Out of order on purpose: 9 comes before 10 and 100.
    const samples = [sample("hello", 100), sample("hello", 9), sample("hello", 10), sample("hello", 11), sample("yes", 5), sample("yes", 6)];
    const split = personalSplit(samples, 2);
    expect(split.own(0)).toEqual([]);
    expect(split.own(1).map((s) => s.id)).toEqual(["asl-signs-rerun-9", "asl-signs-rerun-5"]);
    expect(split.own(5).map((s) => s.id)).toEqual(["asl-signs-rerun-9", "asl-signs-rerun-10", "asl-signs-rerun-5", "asl-signs-rerun-6"]);
    // The same test recordings whatever k is; "yes" has nothing after its first 2.
    expect(split.test.map((s) => s.id)).toEqual(["asl-signs-rerun-11", "asl-signs-rerun-100"]);
  });

  it("pools the folds per setting at one rule", () => {
    const fold = (right: boolean): PersonalSigns => ({
      shots: [0, 3],
      datasetFactors: [1.15],
      signs: {
        [personalKey(0, 1.15)]: [{ truth: "hello", top: [["yes", 0.7]], agreement: 1, ms: null }],
        [personalKey(3, 1.15)]: [{ truth: "hello", top: [[right ? "hello" : "yes", 0.9]], agreement: 1, ms: null }],
      },
      negatives: {
        [personalKey(0, 1.15)]: [{ truth: null, top: [["hello", 0.3]], agreement: 1, ms: null }],
        [personalKey(3, 1.15)]: [{ truth: null, top: [["hello", 0.8]], agreement: 1, ms: null }],
      },
    });
    const rows = poolPersonal([fold(true), fold(false)], { threshold: 0.6, minAgreement: 0.66 });
    expect(rows.map((r) => r.shots)).toEqual([0, 3]);
    expect(rows[0]).toMatchObject({ top: { tested: 2, top1: 0 }, atRule: { correct: 0, wrong: 2 }, outsideShown: 0, outsideSigns: 2 });
    expect(rows[1]).toMatchObject({ top: { tested: 2, top1: 0.5 }, atRule: { correct: 1, wrong: 1 }, outsideShown: 1 });
  });
});
