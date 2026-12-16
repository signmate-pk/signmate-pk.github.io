import { describe, expect, it } from "vitest";
import { FRAME_STRIDE, FIELD } from "./sampleFormat";
import { finalizeCapture, gradeOf } from "./sampleQuality";
import { circling, still, syntheticCapture } from "./testSamples";

const ONE = { expectedHands: "one", isStatic: false } as const;
const TWO = { expectedHands: "two", isStatic: false } as const;

describe("finalizeCapture", () => {
  it("accepts a clear moving one-handed sign as good", () => {
    const result = finalizeCapture(syntheticCapture({ frames: 60, right: circling(0.45, 0.55) }), ONE);
    expect(result.accepted).toBe(true);
    expect(result.quality.grade).toBe("good");
    expect(result.quality.issues).toEqual([]);
    expect(result.quality.handsUsed).toBe("one");
    expect(result.fps).toBeCloseTo(30, 0);
  });

  it("trims the idle start and end, keeping a small margin", () => {
    const signing = (i: number) => (i >= 20 && i < 40 ? circling(0.45, 0.55)(i) : null);
    const result = finalizeCapture(syntheticCapture({ frames: 60, right: signing }), ONE);
    expect(result.frameCount).toBe(20 + 2 * 3);
    expect(result.frames[FIELD.TIME]).toBe(0); // re-based to start at 0
    expect(result.frames.length).toBe(result.frameCount * FRAME_STRIDE);
    expect(result.durationMs).toBeCloseTo((25 * 1000) / 30, 0);
  });

  it("rejects a recording without hands", () => {
    const result = finalizeCapture(syntheticCapture({ frames: 60 }), ONE);
    expect(result.accepted).toBe(false);
    expect(result.quality.issues).toEqual(["no-hands"]);
  });

  it("rejects a sign shorter than 0.3 s", () => {
    const blip = (i: number) => (i >= 10 && i < 15 ? still(0.5, 0.5)() : null);
    const result = finalizeCapture(syntheticCapture({ frames: 60, right: blip }), ONE);
    expect(result.accepted).toBe(false);
    expect(result.quality.issues).toEqual(["too-short"]);
  });

  it("flags a two-handed sign recorded with one hand", () => {
    const result = finalizeCapture(syntheticCapture({ frames: 60, right: circling(0.45, 0.55) }), TWO);
    expect(result.quality.issues).toContain("missing-hand");
    expect(result.quality.grade).not.toBe("good");
  });

  it("measures two hands in use", () => {
    const result = finalizeCapture(syntheticCapture({ frames: 60, left: circling(0.6, 0.55), right: circling(0.4, 0.55) }), TWO);
    expect(result.quality.handsUsed).toBe("two");
    expect(result.quality.issues).toEqual([]);
  });

  it("flags little movement, except for still signs like letters and numbers", () => {
    const capture = syntheticCapture({ frames: 60, right: still(0.45, 0.55) });
    expect(finalizeCapture(capture, ONE).quality.issues).toContain("little-movement");
    expect(finalizeCapture(capture, { expectedHands: "one", isStatic: true }).quality.issues).toEqual([]);
  });

  it("flags a dark picture and a missing body", () => {
    const dark = finalizeCapture(syntheticCapture({ frames: 60, right: circling(0.45, 0.55), luminance: 30 }), ONE);
    expect(dark.quality.issues).toContain("dark");
    const noBody = finalizeCapture(syntheticCapture({ frames: 60, right: circling(0.45, 0.55), body: null }), ONE);
    expect(noBody.quality.issues).toContain("no-body");
    expect(noBody.accepted).toBe(true); // still saved: only position accuracy suffers
  });

  it("flags hands at the edge of the picture", () => {
    const result = finalizeCapture(syntheticCapture({ frames: 60, right: circling(0.04, 0.5, 0.03) }), ONE);
    expect(result.quality.issues).toContain("hands-out");
  });

  it("does not count a hand resting at the waist as a second hand", () => {
    // Person further away (small shoulders high in the picture), left hand hanging low.
    const capture = syntheticCapture({
      frames: 60,
      body: { y: 0.3, halfWidth: 0.05 },
      right: circling(0.47, 0.35, 0.04),
      left: still(0.56, 0.95),
    });
    expect(finalizeCapture(capture, ONE).quality.handsUsed).toBe("one");
  });
});

describe("gradeOf", () => {
  it("maps scores to grades", () => {
    expect(gradeOf(100)).toBe("good");
    expect(gradeOf(80)).toBe("good");
    expect(gradeOf(65)).toBe("ok");
    expect(gradeOf(40)).toBe("poor");
  });
});
