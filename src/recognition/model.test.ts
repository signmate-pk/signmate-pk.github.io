import * as tf from "@tensorflow/tfjs-core";
import { beforeAll, describe, expect, it } from "vitest";
import { extractFeatures } from "../features/extract";
import { circling, still, syntheticCapture } from "../training/testSamples";
import { networkScores } from "./recognizer";
import {
  DEFAULT_TRAIN_OPTIONS,
  deserializeClassifier,
  predictProbabilities,
  serializeClassifier,
  tensorCount,
  trainClassifier,
  type TrainingExample,
} from "./model";

// Three clearly different synthetic "signs".
const makers = {
  circle: (i: number) => syntheticCapture({ frames: 40, right: circling(0.42 + i * 0.004, 0.55) }),
  still: (i: number) => syntheticCapture({ frames: 40, right: still(0.45 + i * 0.004, 0.4) }),
  both: (i: number) => syntheticCapture({ frames: 40, left: circling(0.6, 0.5 + i * 0.003), right: circling(0.4, 0.5) }),
};

function examples(): TrainingExample[] {
  const list: TrainingExample[] = [];
  for (const [wordId, make] of Object.entries(makers)) {
    for (let i = 0; i < 5; i += 1) {
      const sequence = make(i);
      list.push({ wordId, sampleId: `${wordId}-${i}`, sequence: () => sequence, validation: i === 4 });
    }
  }
  return list;
}

describe("sequence classifier", () => {
  beforeAll(async () => {
    await tf.setBackend("cpu");
    await tf.ready();
  });

  it("learns separable signs, then saves and reloads identically", async () => {
    const progress: { epoch: number; loss: number }[] = [];
    // Kept tiny: the plain-JavaScript CPU backend used in tests is slow (the app trains on WebGL/WASM).
    const classifier = await trainClassifier(
      examples(),
      // No mirroring here: a mirrored right-hand circle is a left-hand circle, i.e. half of the "both" class.
      { ...DEFAULT_TRAIN_OPTIONS, maxEpochs: 30, batchSize: 12, patience: 30, mirrorProbability: 0 },
      (p) => progress.push({ epoch: p.epoch, loss: p.loss }),
      () => false,
    );
    expect(classifier.classes).toEqual(["both", "circle", "still"]);
    // Random starting weights make exact numbers vary run to run, but training must converge: the loss
    // starts near chance (ln 3 ≈ 1.1) and must end well below it. (A diverging run ends far above.)
    expect(progress[0].loss).toBeLessThan(2);
    expect(progress.at(-1)!.loss).toBeLessThan(0.7);
    expect(classifier.validationAccuracy).toBeGreaterThanOrEqual(2 / 3);

    const query = extractFeatures(makers.circle(7));
    const [probabilities] = await predictProbabilities(classifier, [query]);
    expect(probabilities).toHaveLength(3);
    expect(probabilities.reduce((a, b) => a + b, 0)).toBeCloseTo(1, 4);

    // It remembers which recordings it trained on (the held-out ones are not among them), so the
    // Accuracy Test can let it vote only on recordings it has never seen.
    expect(classifier.trainedSampleIds).toHaveLength(12);
    expect(classifier.trainedSampleIds).toContain("circle-0");
    expect(classifier.trainedSampleIds).not.toContain("circle-4");

    expect(classifier.networkWeight).toBeNull(); // trained in the app: the weight comes from the formula
    classifier.networkWeight = 0.65; // as the training tool sets it after measuring on held-out signers
    const saved = await serializeClassifier(classifier, "cpu");
    const restored = await deserializeClassifier(saved.meta, saved.data);
    expect(restored).not.toBeNull();
    expect(restored?.trainedSampleIds).toEqual(classifier.trainedSampleIds);
    expect(restored?.networkWeight).toBe(0.65);
    const odd = await deserializeClassifier({ ...saved.meta, networkWeight: 7 }, saved.data);
    expect(odd?.networkWeight).toBeNull(); // out of range: ignored
    odd?.model.dispose();
    const [again] = await predictProbabilities(restored!, [query]);
    for (let i = 0; i < 3; i += 1) expect(again[i]).toBeCloseTo(probabilities[i], 5);

    // No memory growth: thousands of predictions over an exhibition day must leave no tensors behind.
    const before = tensorCount();
    for (let i = 0; i < 40; i += 1) await predictProbabilities(restored!, [query, query, query]);
    expect(tensorCount()).toBe(before);

    // The network scores only words the few-shot index knows.
    const [scores] = await networkScores(classifier, [query], (wordId) => wordId !== "still");
    expect([...scores.keys()].sort()).toEqual(["both", "circle"]);
    expect(scores.get("circle")).toBeCloseTo(probabilities[classifier.classes.indexOf("circle")], 6);

    classifier.model.dispose();
    restored?.model.dispose();
  }, 180_000);

  it("refuses a model saved with a different feature version", async () => {
    expect(await deserializeClassifier({ format: "signbridge-sequence-model", featureVersion: 999 }, new ArrayBuffer(0))).toBeNull();
  });

  it("can be cancelled", async () => {
    await expect(trainClassifier(examples(), { ...DEFAULT_TRAIN_OPTIONS, maxEpochs: 5 }, () => undefined, () => true)).rejects.toThrow(
      /cancelled/,
    );
  });
});
