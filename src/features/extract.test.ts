import { describe, expect, it } from "vitest";
import { FRAME_STRIDE, FIELD, handOffset } from "../training/sampleFormat";
import { circling, still, syntheticCapture } from "../training/testSamples";
import { augmentSequence, mulberry32, randomAugment } from "./augment";
import { extractFeatures, FEATURES_PER_FRAME, HAND_FEATURES, HAND_LAYOUT, SEQUENCE_LENGTH } from "./extract";
import { fillHandGaps, mirrorSequence, resampleSequence, type Sequence } from "./sequence";

const D = FEATURES_PER_FRAME;
const T = SEQUENCE_LENGTH;

/** Shifts and zooms a whole recording as if the person stood elsewhere. */
function moved(sequence: Sequence, dx: number, dy: number, zoom: number): Sequence {
  const frames = sequence.frames.slice();
  const aspect = sequence.width / sequence.height;
  const shift = (o: number) => {
    frames[o] = 0.5 + ((frames[o] - 0.5) * zoom) + dx / aspect;
    frames[o + 1] = 0.5 + (frames[o + 1] - 0.5) * zoom + dy;
    frames[o + 2] *= zoom;
  };
  for (let i = 0; i < sequence.frameCount; i += 1) {
    const base = i * FRAME_STRIDE;
    for (const [flag, field] of [[FIELD.LEFT_PRESENT, FIELD.LEFT], [FIELD.RIGHT_PRESENT, FIELD.RIGHT]] as const) {
      if (frames[base + flag] > 0.5) for (let k = 0; k < 63; k += 3) shift(base + field + k);
    }
    if (frames[base + FIELD.POSE_PRESENT] > 0.5) for (let s = 0; s < 15; s += 1) shift(base + FIELD.POSE + s * 4);
  }
  return { ...sequence, frames };
}

const maxDiff = (a: Float32Array, b: Float32Array) => a.reduce((worst, value, i) => Math.max(worst, Math.abs(value - b[i])), 0);

describe("extractFeatures", () => {
  it("produces a T × 133 matrix", () => {
    const features = extractFeatures(syntheticCapture({ frames: 40, right: circling(0.45, 0.55) }));
    expect(features).toHaveLength(T * D);
    expect(D).toBe(133);
    expect(features.every(Number.isFinite)).toBe(true);
  });

  it("gives the same numbers when the person moves or is nearer/further (body normalization)", () => {
    const sign = syntheticCapture({ frames: 40, right: circling(0.45, 0.55), left: still(0.6, 0.7) });
    const reference = extractFeatures(sign);
    expect(maxDiff(extractFeatures(moved(sign, 0.1, -0.05, 1)), reference)).toBeLessThan(1e-3);
    expect(maxDiff(extractFeatures(moved(sign, -0.05, 0.02, 0.7)), reference)).toBeLessThan(1e-3);
  });

  it("does not depend on how fast the sign was made", () => {
    // The same path in 60 frames and in 40 frames (only interpolation error may differ).
    const slow = syntheticCapture({ frames: 60, fps: 30, right: (i) => circling(0.45, 0.55)((i * 39) / 59) });
    const fast = syntheticCapture({ frames: 40, fps: 30, right: circling(0.45, 0.55) });
    expect(maxDiff(extractFeatures(slow), extractFeatures(fast))).toBeLessThan(0.1);
  });

  it("zero-fills a missing hand with its presence flag at 0", () => {
    const features = extractFeatures(syntheticCapture({ frames: 30, right: circling(0.45, 0.55) }));
    for (let t = 0; t < T; t += 1) {
      const left = features.subarray(t * D, t * D + HAND_FEATURES);
      expect(left.every((value) => value === 0)).toBe(true);
      expect(features[t * D + HAND_FEATURES + HAND_LAYOUT.present]).toBe(1);
    }
  });
});

describe("sequence helpers", () => {
  it("mirroring twice gives back the original", () => {
    const sign = syntheticCapture({ frames: 20, right: circling(0.4, 0.5), left: still(0.6, 0.6) });
    const twice = mirrorSequence(mirrorSequence(sign));
    expect(maxDiff(twice.frames, sign.frames)).toBeLessThan(1e-6);
  });

  it("mirroring turns a right-hand sign into the same left-hand sign", () => {
    const right = syntheticCapture({ frames: 30, right: circling(0.4, 0.5) });
    const mirrored = mirrorSequence(right);
    expect(mirrored.frames[FIELD.LEFT_PRESENT]).toBe(1);
    expect(mirrored.frames[FIELD.RIGHT_PRESENT]).toBe(0);
    // Every landmark of the right hand reappears in the left slot at x → 1 − x, same y.
    for (let i = 0; i < 30; i += 1) {
      for (let k = 0; k < 63; k += 3) {
        expect(mirrored.frames[handOffset(i, "left") + k]).toBeCloseTo(1 - right.frames[handOffset(i, "right") + k], 5);
        expect(mirrored.frames[handOffset(i, "left") + k + 1]).toBeCloseTo(right.frames[handOffset(i, "right") + k + 1], 5);
      }
    }
  });

  it("fills a short drop-out of a hand but not a long absence", () => {
    const short = syntheticCapture({ frames: 20, right: (i) => (i >= 8 && i <= 10 ? null : still(0.5, 0.5)()) });
    const filled = fillHandGaps(short);
    expect(filled.frames[9 * FRAME_STRIDE + FIELD.RIGHT_PRESENT]).toBe(1);
    const long = syntheticCapture({ frames: 20, right: (i) => (i >= 5 && i <= 14 ? null : still(0.5, 0.5)()) });
    expect(fillHandGaps(long).frames[9 * FRAME_STRIDE + FIELD.RIGHT_PRESENT]).toBe(0);
  });

  it("resamples to the requested number of frames, evenly in time", () => {
    const resampled = resampleSequence(syntheticCapture({ frames: 45, right: circling(0.45, 0.55) }), 32);
    expect(resampled.frameCount).toBe(32);
    expect(resampled.frames[31 * FRAME_STRIDE + FIELD.TIME]).toBeCloseTo((44 * 1000) / 30, 3);
  });
});

describe("augmentation", () => {
  it("changes the recording but keeps it plausible and deterministic", () => {
    const sign = syntheticCapture({ frames: 40, right: circling(0.45, 0.55) });
    const options = randomAugment(mulberry32(3));
    const a = augmentSequence(sign, options, mulberry32(9));
    const b = augmentSequence(sign, options, mulberry32(9));
    expect(maxDiff(a.frames, b.frames)).toBe(0);
    const fa = extractFeatures(a);
    const original = extractFeatures(sign);
    const diff = maxDiff(fa, original);
    expect(diff).toBeGreaterThan(0);
    expect(fa.every(Number.isFinite)).toBe(true);
  });
});
