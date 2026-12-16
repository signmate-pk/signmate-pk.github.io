import { describe, expect, it } from "vitest";
import { createFrame, HAND_POINTS } from "../tracking/types";
import { FIELD, FRAME_STRIDE, frameTime, handPresent } from "../training/sampleFormat";
import { circling, still, syntheticCapture } from "../training/testSamples";
import { ActivityTracker, activityFrameOf, emptyActivityFrame } from "./activity";
import { replaySegments, withRest } from "./liveReplay";
import { DEFAULT_SEGMENTER } from "./segmenter";

/** Body: shoulders 0.24 wide at y 0.75 (16:9 picture), so a shoulder width is 0.24 × 16/9 ≈ 0.427. */
const SHOULDER = 0.24 * (16 / 9);

describe("activity tracker", () => {
  it("measures the wrist speed in shoulder widths per second, and which hands are raised", () => {
    // Right wrist moving 0.01 to the right per frame at 30 fps, at chest height.
    const capture = syntheticCapture({ frames: 12, fps: 30, right: (i) => [0.4 + 0.01 * i, 0.7] });
    const tracker = new ActivityTracker("wrist");
    const frame = emptyActivityFrame();
    let last = { raised: 0, speed: 0 };
    for (let i = 0; i < capture.frameCount; i += 1) last = tracker.step(activityFrameOf(capture.frames, i, 16 / 9, frame));
    expect(last.raised).toBe(1);
    // 0.01 × 16/9 per 1/30 s, in shoulder widths; the smoothing has converged after 12 frames.
    expect(last.speed).toBeCloseTo((0.01 * (16 / 9) * 30) / SHOULDER, 2);
  });

  it("counts a hand far below the chest as resting", () => {
    const capture = syntheticCapture({ frames: 3, right: still(0.5, 0.75 + 1.4 * SHOULDER) });
    const tracker = new ActivityTracker();
    expect(tracker.step(activityFrameOf(capture.frames, 0, 16 / 9, emptyActivityFrame())).raised).toBe(0);
  });

  it("follows the whole hand in 'hand' mode: a fist nodding at a still wrist moves", () => {
    const frame = createFrame();
    const a = emptyActivityFrame();
    a.body = true;
    a.leftShoulderX = 0.62;
    a.rightShoulderX = 0.38;
    a.leftShoulderY = a.rightShoulderY = 0.75;
    a.rightPresent = true;
    a.rightPoints = frame.right.points;
    const wrist = new ActivityTracker("wrist");
    const hand = new ActivityTracker("hand");
    let w = 0;
    let h = 0;
    for (let i = 0; i < 10; i += 1) {
      a.time = i * 100;
      // Wrist fixed at (0.5, 0.6); the other 20 points swing up and down.
      for (let p = 0; p < HAND_POINTS; p += 1) {
        frame.right.points[p * 3] = 0.5;
        frame.right.points[p * 3 + 1] = p === 0 ? 0.6 : 0.55 + (i % 2) * 0.03;
      }
      w = wrist.step(a).speed;
      h = hand.step(a).speed;
    }
    expect(w).toBe(0);
    expect(h).toBeGreaterThan(DEFAULT_SEGMENTER.stillSpeed);
  });
});

describe("live replay", () => {
  it("adds frames with the hands down before and after, keeping the recording and its timing", () => {
    const capture = syntheticCapture({ frames: 10, fps: 10, right: circling(0.4, 0.6) });
    const padded = withRest(capture, 4);
    expect(padded.frameCount).toBe(18);
    expect(frameTime(padded.frames, 0)).toBe(0);
    for (let i = 1; i < padded.frameCount; i += 1) expect(frameTime(padded.frames, i) - frameTime(padded.frames, i - 1)).toBeCloseTo(100, 3);
    for (const i of [0, 3, 14, 17]) expect(handPresent(padded.frames, i, "right")).toBe(false);
    expect([...padded.frames.subarray(4 * FRAME_STRIDE + FIELD.RIGHT, 4 * FRAME_STRIDE + FIELD.RIGHT + 6)]).toEqual([...capture.frames.subarray(FIELD.RIGHT, FIELD.RIGHT + 6)]);
  });

  it("finds one sign in a recording that moves throughout, covering it", () => {
    const capture = syntheticCapture({ frames: 40, fps: 20, right: circling(0.4, 0.6, 0.1) });
    const parts = replaySegments(capture);
    expect(parts).toHaveLength(1);
    expect(parts[0].reason).toBe("drop");
    expect(parts[0].first).toBe(0);
    expect(parts[0].last).toBe(39);
  });

  it("keeps a recording that waits before it signs as one sign, hands coming into view (Step 4)", () => {
    // 1 s held up and still, then 1 s of circling: replayed with the hands out of view around it.
    const capture = syntheticCapture({ frames: 40, fps: 20, right: (i) => (i < 20 ? circling(0.4, 0.6, 0.1)(0) : circling(0.4, 0.6, 0.1)(i - 20)) });
    const parts = replaySegments(capture, { restHands: "absent" });
    expect(parts).toHaveLength(1);
    expect(parts[0].first).toBe(0);
    expect(parts[0].last).toBe(39);
  });

  it("cuts a sign where the hands hold still, as live detection does", () => {
    // 1 s of circling, then 1.5 s held still with the hand up.
    const capture = syntheticCapture({ frames: 50, fps: 20, right: (i) => (i < 20 ? circling(0.4, 0.6, 0.1)(i) : circling(0.4, 0.6, 0.1)(20)) });
    const parts = replaySegments(capture);
    expect(parts).toHaveLength(1);
    expect(parts[0].reason).toBe("pause");
    // Cut a pause (+ a few frames while the smoothed speed settles) after the movement stops at frame 20.
    expect(parts[0].last).toBeLessThan(20 + DEFAULT_SEGMENTER.pauseMs / 50 + 6);
  });
});
