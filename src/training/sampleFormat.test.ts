import { describe, expect, it } from "vitest";
import { POSE } from "../tracking/landmarks";
import {
  decodeFrames,
  encodeFrames,
  FIELD,
  FRAME_STRIDE,
  frameTime,
  handOffset,
  handPresent,
  poseOffset,
  poseSlot,
} from "./sampleFormat";
import { circling, syntheticCapture } from "./testSamples";

describe("sample format", () => {
  it("uses 190 numbers per frame (time, 3 flags, 2 hands, 15 pose points)", () => {
    expect(FRAME_STRIDE).toBe(4 + 2 * 63 + 15 * 4);
    expect(FIELD.POSE + 15 * 4).toBe(FRAME_STRIDE);
  });

  it("packs time, presence flags and landmarks", () => {
    const capture = syntheticCapture({ frames: 3, left: () => [0.4, 0.5], right: () => null });
    const { frames } = capture;
    expect(frameTime(frames, 2)).toBeCloseTo(66.67, 1);
    expect(handPresent(frames, 0, "left")).toBe(true);
    expect(handPresent(frames, 0, "right")).toBe(false);
    expect(frames[handOffset(0, "left")]).toBeCloseTo(0.4 - 2 * 0.008, 5);
    const shoulder = poseOffset(0, poseSlot(POSE.LEFT_SHOULDER));
    expect(frames[shoulder + 3]).toBe(1);
  });

  it("zero-fills a missing hand (with its mask flag at 0)", () => {
    const { frames } = syntheticCapture({ frames: 1, left: () => null, right: () => [0.6, 0.5] });
    const left = frames.subarray(handOffset(0, "left"), handOffset(0, "left") + 63);
    expect(Array.from(left).every((value) => value === 0)).toBe(true);
    expect(frames[FIELD.LEFT_PRESENT]).toBe(0);
  });

  it("round-trips through 16-bit storage with sub-pixel error", () => {
    const { frames } = syntheticCapture({ frames: 40, left: circling(0.4, 0.5), right: circling(0.6, 0.5) });
    const buffer = encodeFrames(frames);
    expect(buffer.byteLength).toBe(frames.length * 2);
    const decoded = decodeFrames(buffer);
    let worst = 0;
    for (let i = 0; i < frames.length; i += 1) {
      const field = i % FRAME_STRIDE;
      const tolerance = field === FIELD.TIME ? 0.5 : 1 / 8000;
      worst = Math.max(worst, Math.abs(decoded[i] - frames[i]) / tolerance);
    }
    expect(worst).toBeLessThanOrEqual(1);
  });

  it("clamps out-of-range values instead of wrapping around", () => {
    const frames = new Float32Array(FRAME_STRIDE);
    frames[FIELD.LEFT] = 99; // far outside the picture
    frames[FIELD.LEFT + 1] = -99;
    const decoded = decodeFrames(encodeFrames(frames));
    expect(decoded[FIELD.LEFT]).toBeCloseTo(32767 / 8000, 3);
    expect(decoded[FIELD.LEFT + 1]).toBeCloseTo(-32768 / 8000, 3);
  });
});
