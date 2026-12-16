import { describe, expect, it } from "vitest";
import { extractFeatures } from "../features/extract";
import { circling, syntheticCapture, syntheticSign } from "../training/testSamples";
import { combineScores, decide, type Decision } from "./combine";
import { buildReport, outcomeOf, scoreOf, type TestOutcome } from "./evaluate";
import { KnnIndex, makeTemplate } from "./knn";

const CONTEXT = { threshold: 0.5, skipped: [], inactive: 0, tensorsBefore: null, tensorsAfter: null, durationMs: 1, finishedAt: 0 };

function outcome(wordId: string, predicted: string | null, best: string | null = predicted, mirrored = false): TestOutcome {
  return { wordId, sampleId: `${wordId}-${Math.random()}`, mirrored, predicted, best, confidence: 0.7, usedNetwork: false, ms: 12, windows: 3 };
}

describe("Accuracy Test report", () => {
  const outcomes = [
    outcome("hello", "hello"),
    outcome("hello", "hello"),
    outcome("hello", "hello"),
    outcome("hello", "hi"), // read as another word
    outcome("hi", "hi"),
    outcome("hi", "hi"),
    outcome("hi", null, "hello"), // "?" that leaned towards HELLO
    outcome("hi", null, "hi"), // "?" with the right best guess: not a confusion
    outcome("thanks", "thanks"),
    outcome("thanks", "thanks", "thanks", true),
  ];
  const report = buildReport(outcomes, CONTEXT);

  it("counts right, unsure ('?') and wrong", () => {
    expect(report.overall).toEqual({ tested: 10, correct: 7, unsure: 2, wrong: 1, accuracy: 0.7 });
    expect(report.mirrored).toEqual({ tested: 1, correct: 1, unsure: 0, wrong: 0, accuracy: 1 });
    expect(report.asRecorded.tested).toBe(9);
  });

  it("lists words worst first, with what each was mistaken for", () => {
    expect(report.words.map((w) => [w.wordId, w.accuracy])).toEqual([
      ["hi", 0.5],
      ["hello", 0.75],
      ["thanks", 1],
    ]);
    expect(report.words[0].mistakenFor).toEqual([{ wordId: "hello", count: 1 }]);
    expect(report.words[1].mistakenFor).toEqual([{ wordId: "hi", count: 1 }]);
  });

  it("finds the most confused pair, in both directions", () => {
    expect(report.pairs).toEqual([{ a: "hello", b: "hi", aAsB: 1, bAsA: 1, count: 2 }]);
  });

  it("reports time per window and per sign", () => {
    expect(report.perWindowMs?.mean).toBeCloseTo(4, 6);
    expect(report.perSignMs?.mean).toBe(12);
  });

  it("scores a word on the user's own recordings when it has any", () => {
    const starter = (wordId: string, predicted: string | null, n: number): TestOutcome => ({
      ...outcome(wordId, predicted),
      sampleId: `asl-signs-rerun-${wordId}-${n}`,
    });
    const mixed = buildReport(
      [
        outcome("water", "water"), // own, right
        outcome("water", "water"),
        outcome("water", null, "water", true), // own but mirrored: not the user's own signing
        starter("water", null, 1), // starter recordings, tested few-shot only
        starter("water", "apple", 2),
        starter("water", null, 3),
        starter("apple", "apple", 1),
        starter("apple", null, 2),
      ],
      CONTEXT,
    );
    const water = mixed.words.find((w) => w.wordId === "water");
    const apple = mixed.words.find((w) => w.wordId === "apple");
    if (!water || !apple) throw new Error("missing");
    expect(water.accuracy).toBeCloseTo(2 / 6, 6);
    expect(water.personal).toEqual({ tested: 2, correct: 2, unsure: 0, wrong: 0, accuracy: 1 });
    expect(scoreOf(water)).toBe(1);
    expect(apple.personal).toBeNull();
    expect(scoreOf(apple)).toBe(0.5);
    expect(mixed.words.map((w) => w.wordId)).toEqual(["apple", "water"]); // judged by the score, worst first
    expect(mixed.personal).toEqual({ tested: 2, correct: 2, unsure: 0, wrong: 0, accuracy: 1 });
    expect(buildReport([starter("apple", "apple", 1)], CONTEXT).personal).toBeNull();
  });

  it("turns a live decision into an outcome", () => {
    const top = [{ wordId: "hi", score: 0.4, fewShot: 0.4, network: null, closeness: 1 }];
    const unsure: Decision = { kind: "unsure", confidence: 0.4, top, reason: "low-confidence" };
    expect(outcomeOf("hello", "s1", false, unsure, false, 30, 3)).toMatchObject({ predicted: null, best: "hi" });
    const repeat: Decision = { kind: "repeat", wordId: "hi", confidence: 0.9, top };
    expect(outcomeOf("hi", "s2", true, repeat, true, 30, 3)).toMatchObject({ predicted: "hi", mirrored: true, usedNetwork: true });
  });
});

describe("leave-one-out testing on a library", () => {
  // Two clearly different signs, and a near-identical pair that a person would also mix up.
  const makers: Record<string, (take: number) => ReturnType<typeof syntheticCapture>> = {
    wave: (take) => syntheticSign(100, take),
    both: (take) => syntheticSign(230, take),
    circle: (take) => syntheticCapture({ frames: 40, right: circling(0.42 + take * 0.004, 0.55) }),
    twin: (take) => syntheticCapture({ frames: 40, right: circling(0.421 + take * 0.004, 0.551) }),
  };
  const index = new KnnIndex();
  for (const [wordId, make] of Object.entries(makers)) {
    index.setWord(
      wordId,
      Array.from({ length: 4 }, (_, take) => makeTemplate(wordId, `${wordId}-${take}`, extractFeatures(make(take)))),
    );
  }
  index.calibrate();

  const outcomes: TestOutcome[] = [];
  for (const [wordId, make] of Object.entries(makers)) {
    for (let take = 0; take < 4; take += 1) {
      const ranked = combineScores(index.classify([extractFeatures(make(take))], `${wordId}-${take}`), null, 0);
      const decision = decide(ranked, 1, { threshold: 0.3, minAgreement: 0, cooldownMs: 0, lastAccepted: null, now: 0 });
      outcomes.push(outcomeOf(wordId, `${wordId}-${take}`, false, decision, false, 1, 1));
    }
  }
  const report = buildReport(outcomes, CONTEXT);

  it("never matches a recording with itself", () => {
    // With itself in the library every test would be a perfect (distance 0) match.
    const ranked = index.classify([extractFeatures(makers.circle(1))], "circle-1");
    expect(ranked.words[0].distance).toBeGreaterThan(0);
    expect(index.classify([extractFeatures(makers.circle(1))]).words[0].distance).toBe(0);
  });

  it("recognizes the distinct signs and flags the look-alike pair", () => {
    const accuracy = Object.fromEntries(report.words.map((w) => [w.wordId, w.accuracy]));
    expect(accuracy.wave).toBe(1);
    expect(accuracy.both).toBe(1);
    expect(report.pairs[0]).toMatchObject({ a: "circle", b: "twin" });
    expect(report.pairs.every((pair) => pair.a !== "wave" && pair.b !== "wave")).toBe(true);
  });
});
