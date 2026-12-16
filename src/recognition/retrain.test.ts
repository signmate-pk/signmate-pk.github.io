import { describe, expect, it } from "vitest";
import { OWN_SAMPLE_REPEATS } from "../datasets/origin";
import type { Sequence } from "../features/sequence";
import { chooseModel, retrainExamples, unseenBy, type RetrainRecord } from "./retrain";

const record = (id: string, wordId: string, createdAt: number): RetrainRecord => ({ id, wordId, createdAt });
const noSequence = (): Sequence => ({ frames: new Float32Array(0), frameCount: 0, width: 1, height: 1 });

describe("retraining", () => {
  const byWord = new Map([
    // 4 of the user's own + 2 dataset recordings
    ["hello", [record("u1", "hello", 1), record("u2", "hello", 2), record("u4", "hello", 4), record("u3", "hello", 3), record("asl-signs-rerun-1", "hello", 9), record("mendeley-x", "hello", 9)]],
    // dataset only
    ["thanks", [record("asl-signs-rerun-2", "thanks", 1), record("asl-signs-rerun-3", "thanks", 1), record("asl-signs-rerun-4", "thanks", 1), record("asl-signs-rerun-5", "thanks", 1)]],
    // too few
    ["yes", [record("y1", "yes", 1)]],
  ]);
  const examples = retrainExamples(byWord, 3, noSequence);
  const count = (id: string) => examples.filter((e) => e.sampleId === id).length;

  it("counts the user's own recordings more than dataset recordings", () => {
    expect(count("u1")).toBe(OWN_SAMPLE_REPEATS);
    expect(count("asl-signs-rerun-1")).toBe(1);
    expect(count("mendeley-x")).toBe(1);
    expect(count("y1")).toBe(0); // below the minimum
  });

  it("holds out the newest of the user's own recordings, never a dataset one", () => {
    expect(examples.filter((e) => e.validation).map((e) => e.sampleId)).toEqual(["u4"]);
    expect(count("u4")).toBe(1);
  });

  it("knows which recordings a network never trained on", () => {
    expect(unseenBy({ trainedSampleIds: ["u1"], trainedAt: 0 }, record("u1", "hello", 5))).toBe(false);
    expect(unseenBy({ trainedSampleIds: ["u1"], trainedAt: 0 }, record("u2", "hello", 5))).toBe(true);
    expect(unseenBy({ trainedSampleIds: null, trainedAt: 3 }, record("u2", "hello", 2))).toBe(false);
    expect(unseenBy({ trainedSampleIds: null, trainedAt: 3 }, record("u4", "hello", 4))).toBe(true);
  });
  it("replaces the pre-trained network only when the new one is better", () => {
    const pretrained = { pretrained: true };
    expect(chooseModel(pretrained, 10, 8, 7)).toMatchObject({ keepNew: true, reason: "better" });
    expect(chooseModel(pretrained, 10, 7, 7)).toMatchObject({ keepNew: false, reason: "equal" });
    expect(chooseModel(pretrained, 10, 6, 7)).toMatchObject({ keepNew: false, reason: "worse" });
    expect(chooseModel(pretrained, 0, 0, 0)).toMatchObject({ keepNew: false, reason: "no-fair-test" });
  });

  it("replaces a network trained in the app unless the new one is worse", () => {
    const own = { pretrained: false };
    expect(chooseModel(own, 10, 7, 7)).toMatchObject({ keepNew: true, reason: "equal" });
    expect(chooseModel(own, 0, 0, 0)).toMatchObject({ keepNew: true, reason: "no-fair-test" });
    expect(chooseModel(own, 10, 6, 7)).toMatchObject({ keepNew: false, reason: "worse" });
    expect(chooseModel(null, 0, 0, 0)).toMatchObject({ keepNew: true, reason: "no-current-model" });
  });
});
