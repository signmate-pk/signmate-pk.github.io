import { describe, expect, it } from "vitest";
import { FIELD, FRAME_STRIDE, frameTime, handOffset, handPresent, poseSlot } from "../training/sampleFormat";
import { circling, still, syntheticCapture } from "../training/testSamples";
import { POSE } from "../tracking/landmarks";
import { cropSequence, fillHandGaps, mirrorSequence, NO_BODY_WRIST, PALM_PER_SHOULDER, resampleSequence, sequenceBody } from "./sequence";

const rightHanded = () => syntheticCapture({ frames: 30, right: circling(0.35, 0.5) });

describe("mirrorSequence (left-handed signers)", () => {
  it("moves a right-hand sign to the left hand, mirrored in x", () => {
    const original = rightHanded();
    const mirrored = mirrorSequence(original);
    for (let i = 0; i < original.frameCount; i += 1) {
      expect(handPresent(mirrored.frames, i, "left")).toBe(true);
      expect(handPresent(mirrored.frames, i, "right")).toBe(false);
      const wrist = original.frames[i * FRAME_STRIDE + FIELD.RIGHT];
      expect(mirrored.frames[i * FRAME_STRIDE + FIELD.LEFT]).toBeCloseTo(1 - wrist, 6);
      expect(mirrored.frames[i * FRAME_STRIDE + FIELD.LEFT + 1]).toBeCloseTo(original.frames[i * FRAME_STRIDE + FIELD.RIGHT + 1], 6);
    }
  });

  it("swaps the shoulders, so the body stays the same way round", () => {
    const mirrored = mirrorSequence(rightHanded());
    const left = FIELD.POSE + poseSlot(POSE.LEFT_SHOULDER) * 4;
    const right = FIELD.POSE + poseSlot(POSE.RIGHT_SHOULDER) * 4;
    // The person's left shoulder is on the image right (larger x), before and after mirroring.
    expect(mirrored.frames[left]).toBeGreaterThan(mirrored.frames[right]);
  });

  it("is undone by mirroring again", () => {
    const original = rightHanded();
    const twice = mirrorSequence(mirrorSequence(original));
    for (let k = 0; k < original.frames.length; k += 1) expect(twice.frames[k]).toBeCloseTo(original.frames[k], 5);
  });
});

describe("cropSequence (boundary variants)", () => {
  it("keeps the frames between two fractions of the duration", () => {
    const sign = syntheticCapture({ frames: 31, right: circling(0.4, 0.5) }); // 1 s at 30 fps
    const cut = cropSequence(sign, 0.1, 0.1);
    expect(frameTime(cut.frames, 0)).toBeGreaterThanOrEqual(frameTime(sign.frames, 0) + 100 - 1e-3);
    expect(frameTime(cut.frames, cut.frameCount - 1)).toBeLessThanOrEqual(frameTime(sign.frames, 30) - 100 + 1e-3);
    expect(cut.frameCount).toBe(25);
  });

  it("leaves very short signs and zero crops alone", () => {
    const short = syntheticCapture({ frames: 5, right: circling(0.4, 0.5) });
    expect(cropSequence(short, 0.2, 0.2)).toBe(short);
    const sign = rightHanded();
    expect(cropSequence(sign, 0, 0)).toBe(sign);
  });
});

describe("resampleSequence", () => {
  it("returns exactly the requested number of frames, evenly spaced over the same duration", () => {
    const sign = syntheticCapture({ frames: 47, right: circling(0.4, 0.5) });
    const resampled = resampleSequence(sign, 32);
    expect(resampled.frameCount).toBe(32);
    expect(resampled.frames.length).toBe(32 * FRAME_STRIDE);
    const duration = frameTime(sign.frames, 46) - frameTime(sign.frames, 0);
    expect(frameTime(resampled.frames, 0)).toBe(0);
    expect(frameTime(resampled.frames, 31)).toBeCloseTo(duration, 3);
    // The first and last frames are the original first and last positions.
    expect(resampled.frames[FIELD.RIGHT]).toBeCloseTo(sign.frames[FIELD.RIGHT], 5);
    expect(resampled.frames[31 * FRAME_STRIDE + FIELD.RIGHT]).toBeCloseTo(sign.frames[46 * FRAME_STRIDE + FIELD.RIGHT], 5);
  });
});

describe("fillHandGaps", () => {
  const withGap = (gap: number) =>
    syntheticCapture({ frames: 30, right: (i) => (i >= 10 && i < 10 + gap ? null : ([0.3 + i * 0.01, 0.5] as [number, number])) });

  it("bridges a hand lost for a couple of frames (motion blur) by interpolation", () => {
    const filled = fillHandGaps(withGap(2));
    expect(handPresent(filled.frames, 10, "right")).toBe(true);
    expect(handPresent(filled.frames, 11, "right")).toBe(true);
    // Halfway along the straight line between the frames on either side of the gap.
    const before = filled.frames[9 * FRAME_STRIDE + FIELD.RIGHT];
    expect(filled.frames[10 * FRAME_STRIDE + FIELD.RIGHT]).toBeCloseTo(before + 0.01, 4);
  });

  it("does not invent a hand that was really gone", () => {
    const filled = fillHandGaps(withGap(10));
    expect(handPresent(filled.frames, 14, "right")).toBe(false);
  });
});

describe("sequenceBody", () => {
  it("finds the chest centre and shoulder width", () => {
    const body = sequenceBody(syntheticCapture({ frames: 10, right: circling(0.4, 0.5), body: { y: 0.7, halfWidth: 0.1 } }));
    const aspect = 1280 / 720;
    expect(body.cx).toBeCloseTo(0.5 * aspect, 3);
    expect(body.cy).toBeCloseTo(0.7, 3);
    expect(body.scale).toBeCloseTo(0.2 * aspect, 3);
  });

  describe("without a body in view (close crops of a hand)", () => {
    const aspect = 1280 / 720;
    // Wrist position in body units (y down), as the features see it.
    const wristIn = (capture: ReturnType<typeof syntheticCapture>, side: "left" | "right") => {
      const body = sequenceBody(capture);
      const o = handOffset(0, side);
      return { x: (capture.frames[o] * aspect - body.cx) / body.scale, y: (capture.frames[o + 1] - body.cy) / body.scale, body };
    };

    it("puts one right hand beside the right shoulder, where fingerspelling happens", () => {
      const capture = syntheticCapture({ frames: 10, right: still(0.5, 0.5), body: null });
      const { x, y, body } = wristIn(capture, "right");
      // The camera is not mirrored: the signer's right side is the image's left (negative x).
      expect(x).toBeCloseTo(-NO_BODY_WRIST.x, 5);
      expect(y).toBeCloseTo(NO_BODY_WRIST.y, 5);
      const o = handOffset(0, "right");
      const palm = Math.hypot((capture.frames[o + 27] - capture.frames[o]) * aspect, capture.frames[o + 28] - capture.frames[o + 1]);
      expect(body.scale).toBeCloseTo(palm / PALM_PER_SHOULDER, 5);
    });

    it("puts one left hand beside the left shoulder", () => {
      const { x, y } = wristIn(syntheticCapture({ frames: 10, left: still(0.3, 0.6), body: null }), "left");
      expect(x).toBeCloseTo(NO_BODY_WRIST.x, 5);
      expect(y).toBeCloseTo(NO_BODY_WRIST.y, 5);
    });

    it("centres two hands at the same height", () => {
      const capture = syntheticCapture({ frames: 10, left: still(0.6, 0.5), right: still(0.4, 0.5), body: null });
      const left = wristIn(capture, "left");
      const right = wristIn(capture, "right");
      expect(left.x + right.x).toBeCloseTo(0, 5);
      expect(left.y).toBeCloseTo(NO_BODY_WRIST.y, 5);
    });
  });
});
