import { describe, expect, it } from "vitest";
import { FIELD, FRAME_STRIDE, frameTime } from "../training/sampleFormat";
import { circling, still, syntheticCapture } from "../training/testSamples";
import { ActivityTracker, activityFrameOf, emptyActivityFrame } from "./activity";
import { DEFAULT_SIGN_CORE, signCore, signCoreRange } from "./signCore";

/** Shoulders at y 0.75, 0.24 wide in a 16:9 picture: one shoulder width ≈ 0.427 (picture heights). */
const SHOULDER = 0.24 * (16 / 9);
/** A wrist this low is resting (below RAISED_LIMIT 1.3 shoulder widths under the chest). */
const LAP_Y = 0.75 + 1.6 * SHOULDER;
const move = circling(0.4, 0.6, 0.1);

describe("sign core", () => {
  it("drops raised-but-still frames before and after the movement, keeping the margin frames", () => {
    // 0.5 s held still, 1 s moving, 1 s held still (20 fps).
    const capture = syntheticCapture({ frames: 50, fps: 20, right: (i) => (i < 10 ? move(0) : i < 30 ? move(i - 10) : move(20)) });
    // Movement shows from frame 11 (it began at frame 10) to frame 30; 2 margin frames each side.
    expect(signCoreRange(capture)).toEqual([8, 32]);
    expect(signCoreRange(capture, { ...DEFAULT_SIGN_CORE, marginFrames: 1 })).toEqual([9, 31]);
    const core = signCore(capture);
    expect(core.frameCount).toBe(25);
    expect(frameTime(core.frames, 0)).toBe(0);
    expect(core.frames[FIELD.RIGHT]).toBeCloseTo(capture.frames[8 * FRAME_STRIDE + FIELD.RIGHT], 6);
  });

  it("does not count the hands coming up from the lap or going down as the sign", () => {
    // Hand in the lap, jumps up into signing space, signs, held, then drops back to the lap.
    const capture = syntheticCapture({
      frames: 50,
      fps: 20,
      right: (i) => (i < 8 ? still(0.4, LAP_Y)() : i < 12 ? move(0) : i < 32 ? move(i - 12) : i < 40 ? move(20) : still(0.4, LAP_Y)()),
    });
    const range = signCoreRange(capture);
    expect(range).not.toBeNull();
    const [from, to] = range as [number, number];
    // No frame with the hand in the lap is kept.
    expect(from).toBeGreaterThanOrEqual(8);
    expect(to).toBeLessThanOrEqual(39);
    expect(from).toBeLessThanOrEqual(12);
    expect(to).toBeGreaterThanOrEqual(32);
  });

  it("keeps a held sign (no movement) and a brief twitch whole", () => {
    const held = syntheticCapture({ frames: 30, fps: 20, right: still(0.4, 0.6) });
    expect(signCoreRange(held)).toBeNull();
    expect(signCore(held)).toBe(held);
    // Moves for 0.15 s only (shorter than minMs 300).
    const twitch = syntheticCapture({ frames: 30, fps: 20, right: (i) => (i >= 10 && i < 13 ? move(i - 9) : i < 10 ? move(0) : move(3)) });
    expect(signCoreRange(twitch)).toBeNull();
  });

  it("leaves a sign that moves throughout unchanged", () => {
    const capture = syntheticCapture({ frames: 30, fps: 20, right: move });
    expect(signCore(capture)).toBe(capture);
  });
});

describe("raised-hand speed", () => {
  it("ignores a hand moving up from the lap, counts it once it is raised", () => {
    const capture = syntheticCapture({ frames: 6, fps: 20, right: (i) => (i < 2 ? [0.4, LAP_Y] : [0.4 + 0.05 * i, 0.6]) });
    const tracker = new ActivityTracker("hand");
    const frame = emptyActivityFrame();
    const raw: number[] = [];
    for (let i = 0; i < capture.frameCount; i += 1) {
      tracker.step(activityFrameOf(capture.frames, i, 16 / 9, frame));
      raw.push(tracker.rawRaisedSpeed);
    }
    // Frame 2 is the jump up (from a resting hand): not counted. Frames 3+ move while raised.
    expect(raw.slice(0, 3)).toEqual([0, 0, 0]);
    expect(raw[3]).toBeGreaterThan(0.5);
  });
});
