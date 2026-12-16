import { afterEach, describe, expect, it } from "vitest";
import { KnnIndex, makeTemplate, useFeatureWeights } from "../recognition/knn";
import { circling, syntheticCapture } from "../training/testSamples";
import { DEFAULT_GROUP_WEIGHTS, extractFeatures, FEATURE_WEIGHTS, featureWeights, HAND_FEATURES, HAND_LAYOUT } from "./extract";

const groupSum = (weights: Float32Array, hand: number, offset: number, length: number) => {
  let sum = 0;
  for (let k = 0; k < length; k += 1) sum += weights[hand + offset + k];
  return sum;
};

describe("feature weights", () => {
  afterEach(() => useFeatureWeights());

  it("are built from the group totals", () => {
    expect([...featureWeights(DEFAULT_GROUP_WEIGHTS)]).toEqual([...FEATURE_WEIGHTS]);
    for (const hand of [0, HAND_FEATURES]) {
      expect(groupSum(FEATURE_WEIGHTS, hand, HAND_LAYOUT.face, 2)).toBeCloseTo(DEFAULT_GROUP_WEIGHTS.face, 5);
      expect(groupSum(FEATURE_WEIGHTS, hand, HAND_LAYOUT.shape, 40)).toBeCloseTo(DEFAULT_GROUP_WEIGHTS.shape, 5);
    }
    expect(groupSum(FEATURE_WEIGHTS, HAND_FEATURES * 2, 0, 3)).toBeCloseTo(DEFAULT_GROUP_WEIGHTS.between, 5);
  });

  it("weight the hand-to-face distance at 1.5 (measured on the owner's recordings, 2026-12-09)", () => {
    expect(DEFAULT_GROUP_WEIGHTS.face).toBe(1.5);
  });

  it("change only the group that changed", () => {
    const doubled = featureWeights({ ...DEFAULT_GROUP_WEIGHTS, palm: DEFAULT_GROUP_WEIGHTS.palm * 2 });
    for (let k = 0; k < FEATURE_WEIGHTS.length; k += 1) {
      const inPalm = [0, HAND_FEATURES].some((hand) => k >= hand + HAND_LAYOUT.palm && k < hand + HAND_LAYOUT.palm + 3);
      expect(doubled[k]).toBeCloseTo(FEATURE_WEIGHTS[k] * (inPalm ? 2 : 1), 6);
    }
  });

  it("can be swapped for an experiment and restored", () => {
    const a = extractFeatures(syntheticCapture({ frames: 30, right: circling(0.4, 0.55) }));
    const b = extractFeatures(syntheticCapture({ frames: 30, right: circling(0.42, 0.5, 0.07) }));
    const distance = () => {
      const index = new KnnIndex();
      index.setWord("w", [makeTemplate("w", "s", a)]);
      return index.distanceToWord("w", [b]);
    };
    const before = distance();
    useFeatureWeights(featureWeights({ ...DEFAULT_GROUP_WEIGHTS, position: 20 }));
    expect(distance()).not.toBeCloseTo(before, 3);
    useFeatureWeights();
    expect(distance()).toBeCloseTo(before, 6);
  });
});
