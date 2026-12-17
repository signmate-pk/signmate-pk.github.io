import { describe, expect, it } from "vitest";
import { extractFeatures, FEATURE_WEIGHTS, FEATURES_PER_FRAME, HAND_FEATURES, SEQUENCE_LENGTH } from "../features/extract";
import { mirrorSequence } from "../features/sequence";
import { circling, still, syntheticCapture } from "../training/testSamples";
import { aggregateVariants, bestGuess, blendWeight, combineScores, decide, fewShotThreshold, networkWeight, type WordScore } from "./combine";
import { rankEvidence } from "./recognizer";
import { dtwDistance, summaryDistance } from "./dtw";
import { closenessOf, KnnIndex, makeTemplate, scaleFeatures, summarize } from "./knn";

const T = SEQUENCE_LENGTH;
const D = FEATURES_PER_FRAME;
const scratch = new Float64Array(2 * (T + 1));
const dtw = (a: Float32Array, b: Float32Array) => dtwDistance(a, b, T, D, FEATURE_WEIGHTS, 6, scratch);

const signs = {
  circle: (i: number) => syntheticCapture({ frames: 40 + i, right: circling(0.42 + i * 0.005, 0.55) }),
  raise: (i: number) => syntheticCapture({ frames: 35 + i, right: (f) => [0.45 + i * 0.004, 0.75 - f * 0.01] }),
  both: (i: number) => syntheticCapture({ frames: 40, left: circling(0.6, 0.5 + i * 0.004), right: circling(0.4, 0.5) }),
};

function index(samplesPerWord = 3): KnnIndex {
  const knn = new KnnIndex();
  for (const [wordId, make] of Object.entries(signs)) {
    knn.setWord(
      wordId,
      Array.from({ length: samplesPerWord }, (_, i) => makeTemplate(wordId, `${wordId}-${i}`, extractFeatures(make(i)))),
    );
  }
  knn.calibrate();
  return knn;
}

describe("dtw", () => {
  it("is zero for identical signs", () => {
    const f = extractFeatures(signs.circle(0));
    expect(dtw(f, f)).toBe(0);
  });

  it("is smaller between two recordings of the same sign than between different signs", () => {
    const a = extractFeatures(signs.circle(0));
    expect(dtw(a, extractFeatures(signs.circle(2)))).toBeLessThan(dtw(a, extractFeatures(signs.raise(0))));
  });

  it("abandons early when the distance is clearly too large", () => {
    const a = extractFeatures(signs.circle(0));
    const b = extractFeatures(signs.both(0));
    expect(dtwDistance(a, b, T, D, FEATURE_WEIGHTS, 6, scratch, 1e-6)).toBe(Infinity);
  });

  it("gives the same distances when it skips hands absent in both signs (the recognizer's fast path)", () => {
    // One hand, the other hand, both, and a hand that appears halfway: every combination of absent hands.
    const halfway = syntheticCapture({ frames: 40, right: circling(0.4, 0.5), left: (f) => (f < 20 ? null : [0.6, 0.5]) });
    const all = [signs.circle(0), signs.raise(1), signs.both(0), mirrorSequence(signs.circle(1)), halfway].map((s) => scaleFeatures(extractFeatures(s)));
    for (const a of all) {
      for (const b of all) {
        const plain = dtwDistance(a, b, T, D, null, 6, scratch);
        expect(dtwDistance(a, b, T, D, null, 6, scratch, Infinity, HAND_FEATURES)).toBeCloseTo(plain, 9);
        const [sa, sb] = [summarize(a), summarize(b)];
        expect(summaryDistance(sa, sb, null, D, Infinity, HAND_FEATURES)).toBeCloseTo(summaryDistance(sa, sb, null, D), 9);
      }
    }
  });
});

describe("few-shot index", () => {
  it("recognizes new recordings of each sign", () => {
    const knn = index();
    for (const [wordId, make] of Object.entries(signs)) {
      const result = knn.classify([extractFeatures(make(5))]);
      expect(result.words[0].wordId).toBe(wordId);
      expect(result.words[0].closeness).toBeGreaterThan(0.5);
    }
  });

  it("works after a single sample per word", () => {
    const knn = index(1);
    expect(knn.classify([extractFeatures(signs.raise(4))]).words[0].wordId).toBe("raise");
  });

  it("recognizes a left-handed version through the mirrored query", () => {
    const knn = index();
    const leftHanded = mirrorSequence(signs.circle(4));
    const result = knn.classify([extractFeatures(leftHanded), extractFeatures(mirrorSequence(leftHanded))]);
    expect(result.words[0].wordId).toBe("circle");
  });

  it("gives low closeness to a movement unlike any recording", () => {
    const knn = index();
    const odd = syntheticCapture({ frames: 40, left: still(0.9, 0.2), right: still(0.1, 0.9) });
    const best = knn.classify([extractFeatures(odd)]).words[0];
    expect(best.closeness).toBeLessThan(0.3);
  });

  it("scores an attempt against one chosen word (Learn mode)", () => {
    const knn = index();
    const attempt = [extractFeatures(signs.circle(5))];
    const toCircle = knn.distanceToWord("circle", attempt);
    expect(toCircle).toBeLessThan(knn.distanceToWord("raise", attempt));
    expect(closenessOf(toCircle, knn.reference)).toBeGreaterThan(0.5);
    expect(knn.distanceToWord("unknown", attempt)).toBe(Infinity);
  });

  it("lets the user's own recording win a close call against a dataset recording", () => {
    const attempt = extractFeatures(signs.circle(3));
    const near = extractFeatures(signs.circle(4));
    const knnOf = (own: Float32Array, dataset: Float32Array) => {
      const knn = new KnnIndex();
      knn.setWord("own", [makeTemplate("own", "8d3c-uuid", own, 1)]);
      knn.setWord("dataset", [makeTemplate("dataset", "asl-signs-rerun-1", dataset, 1.15)]);
      knn.calibrate();
      return knn;
    };
    // Equally close: the user's own recording wins.
    const tie = knnOf(near, near).classify([attempt]);
    expect(tie.words[0].wordId).toBe("own");
    // The weight never makes a dataset match look less like a real sign (closeness uses the plain distance).
    const [own, dataset] = ["own", "dataset"].map((id) => tie.words.find((w) => w.wordId === id));
    expect(dataset?.closeness).toBe(own?.closeness);
    // A dataset recording that is much closer still wins.
    expect(knnOf(extractFeatures(signs.raise(0)), attempt).classify([attempt]).words[0].wordId).toBe("dataset");
  });

  it("updates immediately when words are added or removed", () => {
    const knn = index();
    knn.removeWord("raise");
    expect(knn.classify([extractFeatures(signs.raise(5))]).words.every((w) => w.wordId !== "raise")).toBe(true);
    expect(knn.wordIds).toEqual(["circle", "both"]);
  });

  it("answers only recognized words, but still scores the others in Learn mode", () => {
    const knn = index();
    knn.setRecognized((wordId) => wordId !== "raise");
    const attempt = [extractFeatures(signs.raise(5))];
    expect(knn.classify(attempt).words.map((w) => w.wordId)).not.toContain("raise");
    expect(knn.hasWord("raise")).toBe(false);
    expect(knn.wordIds).toEqual(["circle", "both"]);
    expect(knn.templateCount).toBe(6);
    expect(knn.distanceToWord("raise", attempt)).toBeLessThan(knn.distanceToWord("circle", attempt));
    knn.setRecognized(() => true);
    expect(knn.classify(attempt).words[0].wordId).toBe("raise");
  });
});

const score = (wordId: string, value: number): WordScore => ({ wordId, score: value, fewShot: value, network: null, closeness: 1 });

describe("hybrid scores and decisions", () => {
  it("mixes network and few-shot evidence, gated by closeness", () => {
    const knn = {
      reference: 1,
      words: [
        { wordId: "a", distance: 1, probability: 0.6, closeness: 1 },
        { wordId: "b", distance: 2, probability: 0.4, closeness: 0.2 },
      ],
    };
    const ranked = combineScores(knn, new Map([["a", 0.2], ["b", 0.8]]), 0.5);
    expect(ranked[0].wordId).toBe("a"); // b is favoured by the network but far from every recording
    expect(ranked[0].score).toBeCloseTo(0.4, 5);
    expect(ranked[1].score).toBeCloseTo(0.6 * 0.2, 5);
  });

  it("weights the network by its measured accuracy and the evidence behind it", () => {
    expect(networkWeight(null)).toBe(0.15);
    expect(networkWeight(0.98, 40)).toBeCloseTo(0.576, 6);
    expect(networkWeight(0.4, 40)).toBeCloseTo(0.2, 6);
    expect(networkWeight(1, 1)).toBeCloseTo(0.125, 6); // 100 % on one sample proves little
  });

  it("uses the network weight chosen on held-out signers when the model has one", () => {
    const measured = { networkWeight: 0.65, validationAccuracy: 0.61, validationCount: 900 };
    expect(blendWeight(measured)).toBe(0.65);
    expect(blendWeight({ ...measured, networkWeight: 0 })).toBe(0); // a chosen 0 is kept, not replaced
    expect(blendWeight({ ...measured, networkWeight: null })).toBeCloseTo(networkWeight(0.61, 900), 6);
    expect(blendWeight(null)).toBe(networkWeight(null));
  });

  it("lets the training tool try several network weights on the same evidence", () => {
    const knn = {
      reference: 1,
      words: [
        { wordId: "a", distance: 1, probability: 0.7, closeness: 1 },
        { wordId: "b", distance: 1.1, probability: 0.3, closeness: 1 },
      ],
    };
    const evidence = { knn: [knn, knn, knn], network: [0, 1, 2].map(() => new Map([["a", 0.1], ["b", 0.9]])), variants: true, ms: 5 };
    const low = rankEvidence(evidence, 0.2);
    const high = rankEvidence(evidence, 0.8);
    expect(low.ranked[0].wordId).toBe("a"); // 0.2 · 0.1 + 0.8 · 0.7 = 0.58 against 0.42
    expect(high.ranked[0].wordId).toBe("b"); // 0.8 · 0.9 + 0.2 · 0.3 = 0.78 against 0.22
    expect(high.ranked[0].score).toBeCloseTo(0.78, 6);
    expect(high.agreement).toBe(1);
    expect(high.usedNetwork).toBe(true);
    expect(high.windows).toBe(3);
  });

  it("measures agreement between boundary cuts", () => {
    const { ranked, agreement } = aggregateVariants([
      [score("a", 0.8), score("b", 0.1)],
      [score("a", 0.6), score("b", 0.3)],
      [score("b", 0.7), score("a", 0.2)],
    ]);
    expect(ranked[0].wordId).toBe("a");
    expect(ranked[0].score).toBeCloseTo(1.6 / 3, 5);
    expect(agreement).toBeCloseTo(2 / 3, 5);
  });

  const options = { threshold: 0.5, minAgreement: 2 / 3, cooldownMs: 1000, lastAccepted: null, now: 10_000 };

  it("accepts a confident, stable word", () => {
    expect(decide([score("hello", 0.8)], 1, options)).toMatchObject({ kind: "accepted", wordId: "hello" });
  });

  it('shows "?" below the threshold or when unstable', () => {
    expect(decide([score("hello", 0.3)], 1, options)).toMatchObject({ kind: "unsure", reason: "low-confidence" });
    expect(decide([score("hello", 0.9)], 1 / 3, options)).toMatchObject({ kind: "unsure", reason: "unstable" });
    expect(decide([], 0, options)).toMatchObject({ kind: "unsure", reason: "no-match" });
  });

  it("uses the few-shot bar only for a word the network did not score", () => {
    const withBar = { ...options, threshold: 0.75, fewShotThreshold: fewShotThreshold(0.75) };
    expect(fewShotThreshold(0.75)).toBeCloseTo(0.4875, 5);
    // Few-shot only (e.g. HELP recorded but not retrained yet): 0.55 clears the lower bar.
    expect(decide([score("help", 0.55)], 1, withBar)).toMatchObject({ kind: "accepted", wordId: "help" });
    expect(decide([score("help", 0.45)], 1, withBar)).toMatchObject({ kind: "unsure", reason: "low-confidence" });
    // The same score with a network share must clear the full threshold.
    expect(decide([{ ...score("hello", 0.55), network: 0.6 }], 1, withBar)).toMatchObject({ kind: "unsure", reason: "low-confidence" });
    // Without the option (offline tools) every word uses the threshold.
    expect(decide([score("help", 0.55)], 1, { ...options, threshold: 0.75 })).toMatchObject({ kind: "unsure" });
  });

  it("ignores an accidental repeat within the cooldown", () => {
    const lastAccepted = { wordId: "hello", at: 9_500 };
    expect(decide([score("hello", 0.9)], 1, { ...options, lastAccepted })).toMatchObject({ kind: "repeat" });
    expect(decide([score("hello", 0.9)], 1, { ...options, lastAccepted, now: 11_000 })).toMatchObject({ kind: "accepted" });
  });

  it("turns an unsure sign into its best guess, keeping the repeat rule and a real no-match", () => {
    const guess = (decision: ReturnType<typeof decide>, lastAccepted: { wordId: string; at: number } | null = null) =>
      bestGuess(decision, lastAccepted, options.cooldownMs, options.now);
    const low = decide([score("hello", 0.3), score("help", 0.2)], 1, options);
    expect(guess(low)).toMatchObject({ kind: "accepted", wordId: "hello", confidence: 0.3 });
    expect(guess(decide([score("help", 0.9)], 1 / 3, options))).toMatchObject({ kind: "accepted", wordId: "help" });
    expect(guess(low, { wordId: "hello", at: 9_500 })).toMatchObject({ kind: "repeat", wordId: "hello" });
    expect(guess(decide([], 0, options))).toMatchObject({ kind: "unsure", reason: "no-match" });
    const confident = decide([score("hello", 0.8)], 1, options);
    expect(guess(confident)).toBe(confident);
  });
});
