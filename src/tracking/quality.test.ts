import { describe, expect, it } from "vitest";
import { POSE } from "./landmarks";
import { evaluateQuality, GuidanceDebouncer, type QualityInput } from "./quality";
import { createFrame, HAND_POINTS, type TrackingFrame } from "./types";

const NOW = 10_000;

/** A person facing the camera at a good distance: shoulders 30% of the frame width. */
function personFrame(shoulderLeftX = 0.65, shoulderRightX = 0.35, shoulderY = 0.75): TrackingFrame {
  const frame = createFrame();
  frame.width = 1280;
  frame.height = 720;
  frame.pose.present = true;
  frame.pose.updatedAt = NOW;
  const set = (index: number, x: number, y: number) => {
    frame.pose.points[index * 4] = x;
    frame.pose.points[index * 4 + 1] = y;
    frame.pose.points[index * 4 + 3] = 1;
  };
  set(POSE.LEFT_SHOULDER, shoulderLeftX, shoulderY);
  set(POSE.RIGHT_SHOULDER, shoulderRightX, shoulderY);
  return frame;
}

function placeHand(frame: TrackingFrame, side: "left" | "right", x: number, y: number): void {
  frame[side].present = true;
  for (let i = 0; i < HAND_POINTS; i += 1) {
    frame[side].points[i * 3] = x + (i % 5) * 0.01;
    frame[side].points[i * 3 + 1] = y - Math.floor(i / 5) * 0.01;
  }
}

function input(frame: TrackingFrame, patch: Partial<QualityInput> = {}): QualityInput {
  return { frame, luminance: 120, cameraFps: 30, poseEnabled: true, requireBothHands: false, ...patch };
}

describe("evaluateQuality", () => {
  it("reports nothing for a well-framed, well-lit person", () => {
    expect(evaluateQuality(input(personFrame()))).toEqual([]);
  });

  it("asks the person to step in when no body is found", () => {
    const frame = createFrame();
    frame.width = 1280;
    frame.height = 720;
    expect(evaluateQuality(input(frame))).toEqual(["no-person"]);
  });

  it("does not report 'no person' just because frames arrive slowly", () => {
    const frame = personFrame();
    frame.pose.updatedAt = NOW - 5000; // a very slow laptop: the last pose run was long ago, but it found a person
    expect(evaluateQuality(input(frame))).toEqual([]);
  });

  it("skips framing checks when pose tracking is off", () => {
    expect(evaluateQuality(input(createFrame(), { poseEnabled: false }))).toEqual([]);
  });

  it("detects too close and too far", () => {
    expect(evaluateQuality(input(personFrame(0.95, 0.15)))).toEqual(["too-close"]);
    expect(evaluateQuality(input(personFrame(0.6, 0.5, 0.995)))).toEqual(["too-close"]); // shoulders below the frame
    expect(evaluateQuality(input(personFrame(0.53, 0.47)))).toEqual(["too-far"]);
  });

  it("detects a dark picture, and a dim one when the camera slowed down", () => {
    expect(evaluateQuality(input(personFrame(), { luminance: 30 }))).toEqual(["low-light"]);
    expect(evaluateQuality(input(personFrame(), { luminance: 70, cameraFps: 14 }))).toEqual(["low-light"]);
    expect(evaluateQuality(input(personFrame(), { luminance: 70, cameraFps: 30 }))).toEqual([]);
  });

  it("puts low light before 'no person' (darkness is usually the cause)", () => {
    expect(evaluateQuality(input(createFrame(), { luminance: 20 }))).toEqual(["low-light", "no-person"]);
  });

  it("detects a hand touching the edge of the picture", () => {
    const frame = personFrame();
    placeHand(frame, "left", 0.005, 0.6);
    expect(evaluateQuality(input(frame))).toEqual(["hands-out"]);
  });

  it("asks for both hands only when the screen requires it", () => {
    const frame = personFrame();
    placeHand(frame, "right", 0.4, 0.6);
    expect(evaluateQuality(input(frame))).toEqual([]);
    expect(evaluateQuality(input(frame, { requireBothHands: true }))).toEqual(["show-both-hands"]);
  });
});

describe("GuidanceDebouncer", () => {
  it("shows an issue only after it lasts long enough", () => {
    const debouncer = new GuidanceDebouncer(700, 1200, 500);
    expect(debouncer.update(["too-far"], 0)).toBeNull();
    expect(debouncer.update(["too-far"], 600)).toBeNull();
    expect(debouncer.update(["too-far"], 700)).toBe("too-far");
  });

  it("ignores a brief flicker", () => {
    const debouncer = new GuidanceDebouncer(700, 1200, 500);
    debouncer.update(["hands-out"], 0);
    debouncer.update([], 300);
    expect(debouncer.update(["hands-out"], 900)).toBeNull();
  });

  it("keeps a message visible for a minimum time, then hides it", () => {
    const debouncer = new GuidanceDebouncer(700, 1200, 500);
    debouncer.update(["too-far"], 0);
    debouncer.update(["too-far"], 700); // shown at 700
    expect(debouncer.update([], 800)).toBe("too-far");
    expect(debouncer.update([], 1800)).toBe("too-far"); // still within the 1200 ms minimum
    expect(debouncer.update([], 1950)).toBeNull();
  });

  it("lets a more important issue replace the current one", () => {
    const debouncer = new GuidanceDebouncer(700, 1200, 500);
    debouncer.update(["hands-out"], 0);
    debouncer.update(["hands-out"], 700);
    debouncer.update(["low-light", "hands-out"], 800);
    expect(debouncer.update(["low-light", "hands-out"], 1500)).toBe("low-light");
  });
});
