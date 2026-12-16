import { describe, expect, it } from "vitest";
import { NO_BODY_WRIST } from "../features/sequence";
import { elbowPosition, FOREARM, restingArm, UPPER_ARM, type Point3 } from "./arm";
import { NO_BODY_HAND_DEPTH } from "./motion";

const distance = (p: Point3, q: Point3) => Math.hypot(p.x - q.x, p.y - q.y, p.z - q.z);
const elbow = (shoulder: Point3, wrist: Point3, outward: 1 | -1) => elbowPosition(shoulder, wrist, outward, { x: 0, y: 0, z: 0 });

describe("elbowPosition (arms for recordings without a body)", () => {
  // Default body: the signer's right shoulder on the viewer's left.
  const rightShoulder = { x: -0.5, y: 0, z: 0 };
  const leftShoulder = { x: 0.5, y: 0, z: 0 };

  it("keeps both segments at their real length when the wrist is within reach", () => {
    for (const wrist of [{ x: -0.6, y: -0.2, z: 0 }, { x: 0, y: 0.5, z: 0.1 }, { x: -0.9, y: -0.9, z: 0.2 }]) {
      const e = elbow(rightShoulder, wrist, -1);
      expect(distance(rightShoulder, e)).toBeCloseTo(UPPER_ARM, 5);
      expect(distance(e, wrist)).toBeCloseTo(FOREARM, 5);
    }
  });

  it("hangs the elbow down and outward when fingerspelling beside the shoulder", () => {
    // Where motion.ts puts a hand recorded without a body.
    const right = elbow(rightShoulder, { x: -NO_BODY_WRIST.x, y: -NO_BODY_WRIST.y, z: NO_BODY_HAND_DEPTH }, -1);
    expect(right.y).toBeLessThan(-0.5);
    expect(right.x).toBeLessThanOrEqual(rightShoulder.x);
    const left = elbow(leftShoulder, { x: NO_BODY_WRIST.x, y: -NO_BODY_WRIST.y, z: NO_BODY_HAND_DEPTH }, 1);
    expect(left.y).toBeLessThan(-0.5);
    expect(left.x).toBeGreaterThanOrEqual(leftShoulder.x);
  });

  it("points straight at a wrist that is out of reach", () => {
    const wrist = { x: -0.5, y: -3, z: 0 };
    const e = elbow(rightShoulder, wrist, -1);
    expect(e.x).toBeCloseTo(-0.5, 3);
    expect(e.y).toBeCloseTo(-UPPER_ARM, 3);
  });

  it("copes with a wrist exactly at the shoulder", () => {
    const e = elbow(rightShoulder, { ...rightShoulder }, -1);
    expect(Number.isFinite(e.x + e.y + e.z)).toBe(true);
  });
});

describe("restingArm (the other arm while one hand fingerspells)", () => {
  it("hangs down at the side with real segment lengths, clear of the torso", () => {
    for (const [shoulder, outward] of [[{ x: -0.5, y: 0, z: 0 }, -1], [{ x: 0.5, y: 0, z: 0 }, 1]] as const) {
      const e = { x: 0, y: 0, z: 0 };
      const w = { x: 0, y: 0, z: 0 };
      restingArm(shoulder, outward, e, w);
      expect(distance(shoulder, e)).toBeCloseTo(UPPER_ARM, 5);
      expect(distance(e, w)).toBeCloseTo(FOREARM, 5);
      expect(e.y).toBeLessThan(-0.7); // down, not raised
      expect(w.y).toBeLessThan(e.y);
      // Outward on its own side: further from the middle than the shoulder (the torso is about 0.61 wide each way).
      expect(Math.abs(e.x)).toBeGreaterThan(0.6);
      expect(Math.sign(e.x)).toBe(outward);
      expect(w.z).toBeGreaterThan(0); // hangs a little forward, not into the body
    }
  });
});
