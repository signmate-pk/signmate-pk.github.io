import { describe, expect, it } from "vitest";
import { extractFeatures } from "../features/extract";
import { FIELD, FRAME_STRIDE } from "../training/sampleFormat";
import { circling, still, syntheticCapture } from "../training/testSamples";
import { combineScores, type Decision, type WordScore } from "./combine";
import { bothHandsRaisedShare, fastDropAccepts, fastDropPlan, fastDropRetries, movingMs, withoutExit } from "./fastDrop";
import { KnnIndex, makeTemplate } from "./knn";

/** Shoulders at y 0.75, 0.24 wide in a 16:9 picture: one shoulder width ≈ 0.427 (picture heights). */
const SHOULDER = 0.24 * (16 / 9);
const right = circling(0.4, 0.6, 0.06);
const left = circling(0.6, 0.6, 0.06);
/** 20 frames of signing at 20 fps, then 2 frames of the hands going down fast (still raised), then 3 out of view. */
const DOWN = [0.6 + 0.35 * SHOULDER, 0.6 + 0.7 * SHOULDER];
const atDrop = (sign: (i: number) => [number, number], i: number): [number, number] | null =>
  i < 20 ? sign(i) : i < 22 ? [sign(19)[0], DOWN[i - 20]] : null;
const twoHandedDrop = () => syntheticCapture({ frames: 25, fps: 20, right: (i) => atDrop(right, i), left: (i) => atDrop(left, i) });
const oneHandedDrop = () => syntheticCapture({ frames: 25, fps: 20, right: (i) => atDrop(right, i) });
const heldDrop = () =>
  syntheticCapture({ frames: 25, fps: 20, right: (i) => atDrop(still(0.4, 0.6), i), left: (i) => atDrop(still(0.6, 0.6), i) });

describe("fast sign-and-drop", () => {
  it("measures how two-handed a sign is and how long its hands moved", () => {
    expect(bothHandsRaisedShare(twoHandedDrop())).toBe(1);
    expect(bothHandsRaisedShare(oneHandedDrop())).toBe(0);
    expect(movingMs(twoHandedDrop())).toBeGreaterThan(500);
    expect(movingMs(withoutExit(heldDrop()) ?? heldDrop())).toBe(0);
  });

  it("cuts the hands going down and out of view at the end of a sign, and nothing else", () => {
    const cut = withoutExit(twoHandedDrop());
    expect(cut?.frameCount).toBe(20);
    expect(cut?.frames[19 * FRAME_STRIDE + FIELD.RIGHT + 1]).toBeCloseTo(right(19)[1], 5);
    // A sign still being made at its last frame has no exit.
    expect(withoutExit(syntheticCapture({ frames: 20, fps: 20, right, left }))).toBeNull();
  });

  it("retries only a two-handed sign that moved and ended with the hands dropping", () => {
    const sign = twoHandedDrop();
    const peak = syntheticCapture({ frames: 15, fps: 20, right, left });
    const retries = fastDropRetries(sign, "drop", peak);
    expect(retries.map((s) => s.frameCount)).toEqual([20, 15]);
    expect(fastDropRetries(sign, "pause", peak)).toEqual([]);
    expect(fastDropRetries(oneHandedDrop(), "drop", peak)).toEqual([]);
    // Hands held still in signing space, then dropped: a pose, not a sign.
    expect(fastDropRetries(heldDrop(), "drop", peak)).toEqual([]);
  });

  it("says what it tries, or what stopped it (for the live log)", () => {
    const peak = syntheticCapture({ frames: 15, fps: 20, right, left });
    const plan = fastDropPlan(twoHandedDrop(), "drop", peak);
    expect(plan).toMatchObject({ labels: ["without-exit", "peak-window"], blocked: null, bothHands: 1, exitFrames: 5 });
    expect(plan.movedMs).toBeGreaterThan(500);
    expect(fastDropPlan(twoHandedDrop(), "drop", null).labels).toEqual(["without-exit"]);
    expect(fastDropPlan(twoHandedDrop(), "pause", peak)).toMatchObject({ retries: [], blocked: "not-drop" });
    expect(fastDropPlan(oneHandedDrop(), "drop", peak)).toMatchObject({ retries: [], blocked: "one-handed", bothHands: 0 });
    expect(fastDropPlan(heldDrop(), "drop", peak)).toMatchObject({ retries: [], blocked: "held-still", movedMs: 0 });
    // Two-handed and moving, but nothing to cut at the end and no "So far" window.
    expect(fastDropPlan(syntheticCapture({ frames: 20, fps: 20, right, left }), "drop", null)).toMatchObject({ retries: [], blocked: "nothing-to-retry" });
  });

  it("shows a retry's word only when the usual rule accepts it and it is a two-handed word of the user's own", () => {
    const word: WordScore = { wordId: "car", score: 0.9, fewShot: 0.9, network: null, closeness: 1 };
    const accepted = (top: WordScore): Decision => ({ kind: "accepted", wordId: top.wordId, confidence: top.score, top: [top] });
    expect(fastDropAccepts(accepted({ ...word, twoHanded: true }))).toBe(true);
    expect(fastDropAccepts(accepted(word))).toBe(false);
    expect(fastDropAccepts({ kind: "unsure", confidence: 0.3, top: [{ ...word, twoHanded: true }], reason: "low-confidence" })).toBe(false);
  });

  it("marks a word two-handed only when all its recordings are the user's own and show both hands", () => {
    const two = (take: number) => extractFeatures(syntheticCapture({ frames: 30, fps: 20, right: circling(0.4, 0.6 + take * 0.004), left: circling(0.6, 0.6 + take * 0.004) }));
    const one = (take: number) => extractFeatures(syntheticCapture({ frames: 30, fps: 20, right: circling(0.45, 0.55 + take * 0.004) }));
    const index = new KnnIndex();
    index.setWord("both", [0, 1, 2].map((t) => makeTemplate("both", `own-b${t}`, two(t))));
    index.setWord("one", [0, 1, 2].map((t) => makeTemplate("one", `own-o${t}`, one(t))));
    index.setWord("theirs", [3, 4].map((t) => makeTemplate("theirs", `asl-signs-${t}`, two(t), 1.15)));
    index.calibrate();
    const flag = (query: Float32Array, wordId: string) => index.classify([query]).words.find((w) => w.wordId === wordId)?.twoHanded;
    expect(flag(two(0), "both")).toBe(true);
    expect(flag(one(0), "one")).toBeUndefined();
    expect(flag(two(3), "theirs")).toBeUndefined();
    const scores = combineScores(index.classify([two(0)]), null, 0);
    expect(scores.find((s) => s.wordId === "both")?.twoHanded).toBe(true);
  });
});
