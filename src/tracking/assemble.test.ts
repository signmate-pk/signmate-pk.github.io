import type { HandLandmarkerResult, PoseLandmarkerResult } from "@mediapipe/tasks-vision";
import { describe, expect, it } from "vitest";
import { FrameAssembler } from "./assemble";
import { POSE } from "./landmarks";
import { HAND_POINTS, POSE_POINTS } from "./types";

/** A hand: every point at the wrist position, with MediaPipe's label. */
function hands(...list: { x: number; y: number; label: string }[]): HandLandmarkerResult {
  return {
    landmarks: list.map(({ x, y }) => Array.from({ length: HAND_POINTS }, () => ({ x, y, z: 0, visibility: 1 }))),
    worldLandmarks: [],
    handedness: list.map(({ label }) => [{ categoryName: label, displayName: label, score: 0.9, index: 0 }]),
    handednesses: [],
  } as unknown as HandLandmarkerResult;
}

/** A pose whose anatomical left wrist is at `left` and right wrist at `right`. */
function pose(left: [number, number], right: [number, number]): PoseLandmarkerResult {
  const points = Array.from({ length: POSE_POINTS }, () => ({ x: 0.5, y: 0.5, z: 0, visibility: 1 }));
  points[POSE.LEFT_WRIST] = { x: left[0], y: left[1], z: 0, visibility: 1 };
  points[POSE.RIGHT_WRIST] = { x: right[0], y: right[1], z: 0, visibility: 1 };
  return { landmarks: [points], worldLandmarks: [], segmentationMasks: [] } as unknown as PoseLandmarkerResult;
}

describe("FrameAssembler", () => {
  it("puts each hand in the slot of the nearest pose wrist, whatever its label says", () => {
    const assembler = new FrameAssembler(undefined, null);
    assembler.applyPose(pose([0.7, 0.6], [0.3, 0.6]), 1000);
    // MediaPipe's label says "Left" (= the person's right in an unmirrored image), but the hand is at the LEFT wrist.
    assembler.applyHands(hands({ x: 0.69, y: 0.6, label: "Left" }), 1000, 4 / 3);
    expect(assembler.frame.assignment).toBe("pose");
    expect(assembler.frame.left.present).toBe(true);
    expect(assembler.frame.right.present).toBe(false);
    expect(assembler.frame.left.points[0]).toBeCloseTo(0.69, 5);
  });

  it("ignores a pose that is too old and falls back to the label", () => {
    const assembler = new FrameAssembler(undefined, null);
    assembler.applyPose(pose([0.7, 0.6], [0.3, 0.6]), 1000);
    assembler.applyHands(hands({ x: 0.69, y: 0.6, label: "Left" }), 1600, 4 / 3);
    expect(assembler.frame.assignment).toBe("label");
    expect(assembler.frame.right.present).toBe(true); // "Left" in an unmirrored image = the person's right
  });

  it("restarts smoothing when a hand jumps, so it does not drift across the picture", () => {
    const assembler = new FrameAssembler(undefined, { minCutoff: 0.01, beta: 0, dCutoff: 1 });
    assembler.applyHands(hands({ x: 0.2, y: 0.5, label: "Left" }), 0, 1);
    assembler.applyHands(hands({ x: 0.22, y: 0.5, label: "Left" }), 33, 1);
    const smoothed = assembler.frame.right.points[0];
    expect(smoothed).toBeGreaterThan(0.2);
    expect(smoothed).toBeLessThan(0.22); // a small move is smoothed
    assembler.applyHands(hands({ x: 0.8, y: 0.5, label: "Left" }), 66, 1);
    expect(assembler.frame.right.points[0]).toBeCloseTo(0.8, 5); // a big jump is taken as it is
  });

  it("forgets everything on reset", () => {
    const assembler = new FrameAssembler(undefined, null);
    assembler.applyPose(pose([0.7, 0.6], [0.3, 0.6]), 0);
    assembler.applyHands(hands({ x: 0.3, y: 0.6, label: "Left" }), 0, 1);
    assembler.reset();
    expect(assembler.frame.right.present).toBe(false);
    expect(assembler.frame.pose.present).toBe(false);
    expect(assembler.frame.assignment).toBe("none");
  });
});

describe("FrameAssembler live options", () => {
  it("keeps a hand lost for one frame, and drops it after the hold", () => {
    const assembler = new FrameAssembler(undefined, null, { holdMs: 90 });
    assembler.applyHands(hands({ x: 0.3, y: 0.5, label: "Left" }), 0, 1);
    assembler.applyHands(hands(), 33, 1);
    expect(assembler.frame.right.present).toBe(true);
    expect(assembler.frame.right.points[0]).toBeCloseTo(0.3, 5);
    assembler.applyHands(hands(), 120, 1);
    expect(assembler.frame.right.present).toBe(false);
  });

  it("drops a hand at once without the hold (dataset tool)", () => {
    const assembler = new FrameAssembler(undefined, null);
    assembler.applyHands(hands({ x: 0.3, y: 0.5, label: "Left" }), 0, 1);
    assembler.applyHands(hands(), 33, 1);
    expect(assembler.frame.right.present).toBe(false);
  });

  it("does not fill both slots with one hand detected twice", () => {
    const assembler = new FrameAssembler(undefined, null, { filterHands: true });
    assembler.applyHands(hands({ x: 0.3, y: 0.5, label: "Left" }, { x: 0.301, y: 0.5, label: "Right" }), 0, 1);
    const count = (assembler.frame.left.present ? 1 : 0) + (assembler.frame.right.present ? 1 : 0);
    expect(count).toBe(1);
  });

  it("ignores a pose wrist the model only guessed", () => {
    const assembler = new FrameAssembler(undefined, null, { filterHands: true });
    const guessed = pose([0.7, 0.6], [0.69, 0.6]);
    guessed.landmarks[0][POSE.RIGHT_WRIST].visibility = 0.1;
    assembler.applyPose(guessed, 0);
    // The hand is on the seen LEFT wrist; the guessed right wrist sits almost on top of it.
    assembler.applyHands(hands({ x: 0.7, y: 0.6, label: "Left" }), 0, 1);
    expect(assembler.frame.left.present).toBe(true);
    expect(assembler.frame.right.present).toBe(false);
  });
});
