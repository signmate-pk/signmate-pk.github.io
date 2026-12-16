import { describe, expect, it } from "vitest";
import { FIELD, FRAME_STRIDE, frameTime, handPresent } from "../training/sampleFormat";
import { circling, syntheticCapture } from "../training/testSamples";
import { augmentSequence, mulberry32, randomAugment, thinToFrameRate, type AugmentOptions } from "./augment";
import { extractFeatures } from "./extract";
import { sequenceBody } from "./sequence";

const NONE: AugmentOptions = { mirror: false, rotation: 0, scale: 1, jitter: 0, warp: 0, cropStart: 0, cropEnd: 0 };
const sign = () => syntheticCapture({ frames: 40, right: circling(0.4, 0.55) });

describe("augmentation", () => {
  it("changes nothing with neutral options", () => {
    const original = sign();
    const same = augmentSequence(original, NONE, mulberry32(1));
    for (let k = 0; k < original.frames.length; k += 1) expect(same.frames[k]).toBeCloseTo(original.frames[k], 5);
  });

  it("mirrors to the other hand", () => {
    const mirrored = augmentSequence(sign(), { ...NONE, mirror: true }, mulberry32(1));
    expect(handPresent(mirrored.frames, 0, "left")).toBe(true);
    expect(handPresent(mirrored.frames, 0, "right")).toBe(false);
  });

  it("scales and rotates around the chest, so body-normalized features barely change", () => {
    const original = sign();
    const body = sequenceBody(original);
    const bigger = augmentSequence(original, { ...NONE, scale: 1.1, rotation: 0.05 }, mulberry32(1));
    // The wrist moved away from the chest by ~10 %...
    const aspect = original.width / original.height;
    const distance = (frames: Float32Array) => Math.hypot(frames[FIELD.RIGHT] * aspect - body.cx, frames[FIELD.RIGHT + 1] - body.cy);
    expect(distance(bigger.frames) / distance(original.frames)).toBeCloseTo(1.1, 2);
    // ...but the shoulders scaled with it, so the normalized features stay close.
    const a = extractFeatures(original);
    const b = extractFeatures(bigger);
    let diff = 0;
    for (let k = 0; k < a.length; k += 1) diff += Math.abs(a[k] - b[k]);
    expect(diff / a.length).toBeLessThan(0.05);
  });

  it("time-warps monotonically and keeps the duration", () => {
    const original = sign();
    const warped = augmentSequence(original, { ...NONE, warp: 1 }, mulberry32(1));
    for (let i = 1; i < warped.frameCount; i += 1) expect(frameTime(warped.frames, i)).toBeGreaterThan(frameTime(warped.frames, i - 1));
    expect(frameTime(warped.frames, warped.frameCount - 1)).toBeCloseTo(frameTime(original.frames, original.frameCount - 1), 3);
    // The middle moved: a real warp.
    expect(Math.abs(frameTime(warped.frames, 20) - frameTime(original.frames, 20))).toBeGreaterThan(20);
  });

  it("adds small landmark noise (jitter)", () => {
    const original = sign();
    const noisy = augmentSequence(original, { ...NONE, jitter: 0.004 }, mulberry32(7));
    let max = 0;
    for (let i = 0; i < original.frameCount; i += 1) {
      const o = i * FRAME_STRIDE + FIELD.RIGHT;
      max = Math.max(max, Math.abs(noisy.frames[o] - original.frames[o]));
    }
    expect(max).toBeGreaterThan(0);
    expect(max).toBeLessThan(0.03);
  });

  it("draws random options within the documented ranges, reproducibly", () => {
    const a = mulberry32(42);
    const b = mulberry32(42);
    for (let i = 0; i < 200; i += 1) {
      const options = randomAugment(a, 0.3);
      expect(options).toEqual(randomAugment(b, 0.3));
      expect(Math.abs(options.rotation)).toBeLessThanOrEqual((10 * Math.PI) / 180);
      expect(Math.abs(options.scale - 1)).toBeLessThanOrEqual(0.12);
      expect(options.cropStart).toBeLessThan(0.1);
      expect(Math.abs(options.warp)).toBeLessThanOrEqual(1);
    }
  });
});

describe("augmentation version 2", () => {
  it("keeps version 1 exactly as it was (no new options, same random draws)", () => {
    const a = mulberry32(5);
    const b = mulberry32(5);
    for (let i = 0; i < 50; i += 1) {
      const options = randomAugment(a, 0.3, 1);
      expect(options).toEqual(randomAugment(b, 0.3));
      expect(options.frameRate).toBeUndefined();
      expect(options.handShift).toBeUndefined();
    }
  });

  it("draws a lower frame rate for about half the examples, and a small hand shift for all", () => {
    const random = mulberry32(11);
    let thinned = 0;
    for (let i = 0; i < 400; i += 1) {
      const options = randomAugment(random, 0.3, 2);
      if (options.frameRate !== undefined) {
        thinned += 1;
        expect(options.frameRate).toBeGreaterThanOrEqual(6);
        expect(options.frameRate).toBeLessThanOrEqual(15);
      }
      for (const value of options.handShift ?? [1, 1]) expect(Math.abs(value)).toBeLessThanOrEqual(0.08);
    }
    expect(thinned / 400).toBeGreaterThan(0.4);
    expect(thinned / 400).toBeLessThan(0.6);
  });

  it("thins a 30 fps recording to about 10 fps, keeping the first and the last frame", () => {
    const original = syntheticCapture({ frames: 61, fps: 30, right: circling(0.4, 0.55) });
    const thin = thinToFrameRate(original, 10);
    expect(thin.frameCount).toBeGreaterThanOrEqual(19);
    expect(thin.frameCount).toBeLessThanOrEqual(22);
    expect(frameTime(thin.frames, 0)).toBe(frameTime(original.frames, 0));
    expect(frameTime(thin.frames, thin.frameCount - 1)).toBe(frameTime(original.frames, original.frameCount - 1));
    for (let i = 1; i < thin.frameCount - 1; i += 1) expect(frameTime(thin.frames, i) - frameTime(thin.frames, i - 1)).toBeGreaterThanOrEqual(99);
    // Each kept frame is an original frame, unchanged.
    const k = 5 * FRAME_STRIDE;
    const source = [...Array(original.frameCount).keys()].find((i) => frameTime(original.frames, i) === frameTime(thin.frames, 5)) as number;
    expect([...thin.frames.subarray(k, k + FRAME_STRIDE)]).toEqual([...original.frames.subarray(source * FRAME_STRIDE, (source + 1) * FRAME_STRIDE)]);
  });

  it("leaves slow or short recordings as they are", () => {
    const slow = syntheticCapture({ frames: 20, fps: 8, right: circling(0.4, 0.55) });
    expect(thinToFrameRate(slow, 10)).toBe(slow);
    const short = syntheticCapture({ frames: 5, fps: 30, right: circling(0.4, 0.55) });
    expect(thinToFrameRate(short, 6)).toBe(short);
  });

  it("shifts the hands, not the body", () => {
    const original = sign();
    const body = sequenceBody(original);
    const shifted = augmentSequence(original, { ...NONE, handShift: [0.05, -0.05] }, mulberry32(1));
    const aspect = original.width / original.height;
    expect((shifted.frames[FIELD.RIGHT] - original.frames[FIELD.RIGHT]) * aspect).toBeCloseTo(0.05 * body.scale, 4);
    expect(shifted.frames[FIELD.RIGHT + 1] - original.frames[FIELD.RIGHT + 1]).toBeCloseTo(-0.05 * body.scale, 4);
    for (let k = FIELD.POSE; k < FIELD.POSE + 8; k += 1) expect(shifted.frames[k]).toBeCloseTo(original.frames[k], 6);
  });
});
