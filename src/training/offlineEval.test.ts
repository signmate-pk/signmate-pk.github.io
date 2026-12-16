import { describe, expect, it } from "vitest";
import type { WordScore } from "../recognition/combine";
import { applyRule, chooseRule, otherClassPlan, rankOf, signersBySize, splitBySigner, spreadPerWord, topK, wordsMissingFromTraining, type RankedSign } from "./offlineEval";

const s = (wordId: string, signer: string, id = `${wordId}-${signer}`) => ({ wordId, signer, id });

describe("splitting by signer", () => {
  const samples = [s("a", "r:1"), s("b", "r:1"), s("a", "r:2"), s("a", "r:3"), s("b", "r:3"), s("a", "m:u1")];

  it("never puts one person in two sets", () => {
    const split = splitBySigner(samples, new Set(["r:2"]), new Set(["r:3"]));
    expect(split.test.map((x) => x.id)).toEqual(["a-r:2"]);
    expect(split.validation.map((x) => x.id)).toEqual(["a-r:3", "b-r:3"]);
    expect(split.train.map((x) => x.signer)).toEqual(["r:1", "r:1", "m:u1"]);
    expect(() => splitBySigner(samples, new Set(["r:2"]), new Set(["r:2"]))).toThrow(/both/);
  });

  it("plans an \"other\" class that never trains on the outside signs it is measured on", () => {
    const outside = [s("cow", "r:1", "c1"), s("cow", "r:2", "c2"), s("cow", "r:1", "c3"), s("pig", "r:1", "p1"), s("pig", "r:2", "p2")];
    const plan = otherClassPlan(outside, 2, ["pig"], "__other__");
    expect(plan.used).toBe(true);
    expect(outside.filter(plan.measured).map((x) => x.id)).toEqual(["p1", "p2"]);
    // Up to 2 per sign, spread over signers, relabelled; the held-out pig never trains it...
    expect(plan.examples(outside).map((x) => [x.id, x.wordId])).toEqual([["c1", "__other__"], ["c2", "__other__"]]);
    // ...except in the network trained on everything, which ships.
    expect(plan.examples(outside, true).map((x) => x.id)).toEqual(["c1", "c2", "p1", "p2"]);
    expect(outside[0].wordId).toBe("cow");

    const off = otherClassPlan(outside, null, [], "__other__");
    expect(off.used).toBe(false);
    expect(off.examples(outside)).toEqual([]);
    expect(outside.every(off.measured)).toBe(true);
    expect(() => otherClassPlan(outside, 2, [], "__other__")).toThrow(/held-out/);
    expect(() => otherClassPlan(outside, 2, ["owl"], "__other__")).toThrow(/owl/);
  });

  it("finds held-out words that no training signer has", () => {
    // Like Mendeley video 3: the only source of letter K.
    const withK = [...samples, s("k", "m:v3"), s("k", "m:v3", "k2"), s("b", "m:v3")];
    expect(wordsMissingFromTraining(splitBySigner(withK, new Set(["r:2"]), new Set(["m:v3"])))).toEqual([{ wordId: "k", set: "validation", signers: ["m:v3"] }]);
    expect(wordsMissingFromTraining(splitBySigner(withK, new Set(["r:2"]), new Set(["r:3"])))).toEqual([]);
    // A test-only store's sign of a word nobody trained on counts too.
    const split = splitBySigner(samples, new Set(), new Set());
    expect(wordsMissingFromTraining({ ...split, test: [s("z", "eval")] })).toEqual([{ wordId: "z", set: "test", signers: ["eval"] }]);
  });

  it("lists a source's signers, largest first", () => {
    expect(signersBySize(samples, "r:")).toEqual([
      { signer: "r:1", samples: 2 },
      { signer: "r:3", samples: 2 },
      { signer: "r:2", samples: 1 },
    ]);
  });

  it("spreads the few-shot templates of each word over different signers", () => {
    const many = [s("a", "r:1", "1"), s("a", "r:1", "2"), s("a", "r:1", "3"), s("a", "r:2", "4"), s("b", "r:2", "5")];
    expect(spreadPerWord(many, 2).map((x) => x.id)).toEqual(["1", "4", "5"]);
    expect(spreadPerWord(many, 10)).toHaveLength(5);
  });
});

describe("accuracy measures", () => {
  it("counts top-1 and top-3", () => {
    expect(rankOf(["x", "y"], "y")).toBe(1);
    expect(rankOf(["x"], "z")).toBe(Infinity);
    const result = topK([
      { truth: "a", ranked: ["a", "b"] },
      { truth: "b", ranked: ["a", "c", "b"] },
      { truth: "c", ranked: ["a", "b", "d", "c"] },
      { truth: "d", ranked: [] },
    ]);
    expect(result).toEqual({ tested: 4, top1: 0.25, top3: 0.5 });
  });
});

describe("choosing the decision rule on held-out signers", () => {
  const ws = (wordId: string, score: number): WordScore => ({ wordId, score, fewShot: score, network: null, closeness: 1 });
  const signs: RankedSign[] = [
    { truth: "a", ranked: [ws("a", 0.9)], agreement: 1 },
    { truth: "a", ranked: [ws("a", 0.6)], agreement: 1 },
    { truth: "b", ranked: [ws("a", 0.5)], agreement: 1 }, // wrong at a low threshold
    { truth: "b", ranked: [ws("b", 0.7)], agreement: 0.66 },
    { truth: null, ranked: [ws("a", 0.45)], agreement: 1 }, // a sign outside the vocabulary
    { truth: null, ranked: [ws("b", 0.3)], agreement: 0.33 },
  ];

  it("applies the live rule: threshold, then agreement", () => {
    const loose = applyRule(signs, 0.25, 0.66);
    expect(loose).toMatchObject({ correct: 3, wrong: 1, unsure: 0, positives: 4, negatives: 2, falsePositiveRate: 0.5 });
    const strict = applyRule(signs, 0.55, 1);
    expect(strict).toMatchObject({ correct: 2, wrong: 0, unsure: 2, falsePositiveRate: 0 });
  });

  it("takes the most correct words that keep false positives and wrong words rare", () => {
    const { chosen } = chooseRule(signs, 0, 0.1, [0.25, 0.4, 0.5, 0.55, 0.65], [0.66, 1]);
    expect(chosen).toMatchObject({ threshold: 0.55, minAgreement: 0.66, correct: 3, wrong: 0, falsePositiveRate: 0 });
  });

  it("falls back to the strictest rule when nothing qualifies", () => {
    const { chosen } = chooseRule([{ truth: null, ranked: [ws("a", 0.99)], agreement: 1 }], 0, 0, [0.3, 0.6], [0.66, 1]);
    expect(chosen).toMatchObject({ threshold: 0.6, minAgreement: 1 });
  });
});
