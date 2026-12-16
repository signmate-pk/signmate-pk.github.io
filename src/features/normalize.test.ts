import { describe, expect, it } from "vitest";
import { POSE } from "../tracking/landmarks";
import { POSE_STRIDE } from "../tracking/types";
import { computeBodyFrame, toBodyCoordinates } from "./normalize";

const ASPECT = 16 / 9;

function pose(leftShoulder: [number, number], rightShoulder: [number, number], visibility = 1): Float32Array {
  const points = new Float32Array(POSE_STRIDE);
  points.set([...leftShoulder, 0, visibility], POSE.LEFT_SHOULDER * 4);
  points.set([...rightShoulder, 0, visibility], POSE.RIGHT_SHOULDER * 4);
  return points;
}

/** Transforms an image point the way the person moving would: shift and zoom around the image centre. */
function moved([x, y]: [number, number], shift: [number, number], zoom: number): [number, number] {
  return [0.5 + (x - 0.5) * zoom + shift[0], 0.5 + (y - 0.5) * zoom + shift[1]];
}

describe("computeBodyFrame", () => {
  it("centres on the shoulder midpoint and scales by shoulder width (aspect-correct)", () => {
    const body = computeBodyFrame(pose([0.6, 0.7], [0.4, 0.7]), ASPECT);
    expect(body.valid).toBe(true);
    expect(body.cx).toBeCloseTo(0.5 * ASPECT, 6);
    expect(body.cy).toBeCloseTo(0.7, 6);
    expect(body.scale).toBeCloseTo(0.2 * ASPECT, 6);
  });

  it("is invalid when the shoulders are not visible", () => {
    expect(computeBodyFrame(pose([0.6, 0.7], [0.4, 0.7], 0.2), ASPECT).valid).toBe(false);
  });
});

describe("toBodyCoordinates", () => {
  it("gives the same numbers when the person moves closer, further or sideways", () => {
    const leftShoulder: [number, number] = [0.6, 0.7];
    const rightShoulder: [number, number] = [0.4, 0.7];
    const handPoint: [number, number] = [0.45, 0.35];

    const reference = computeBodyFrame(pose(leftShoulder, rightShoulder), ASPECT);
    const expected = toBodyCoordinates(handPoint, 1, 2, reference, ASPECT, new Float32Array(2));

    for (const [shift, zoom] of [
      [[0.1, 0], 1],
      [[-0.05, 0.03], 0.6],
      [[0, -0.1], 1.3],
    ] as [[number, number], number][]) {
      const body = computeBodyFrame(pose(moved(leftShoulder, shift, zoom), moved(rightShoulder, shift, zoom)), ASPECT);
      const actual = toBodyCoordinates(moved(handPoint, shift, zoom), 1, 2, body, ASPECT, new Float32Array(2));
      expect(actual[0]).toBeCloseTo(expected[0], 5);
      expect(actual[1]).toBeCloseTo(expected[1], 5);
    }
  });

  it("puts a point one shoulder-width above the chest at (0, -1)", () => {
    const body = computeBodyFrame(pose([0.6, 0.7], [0.4, 0.7]), ASPECT);
    const shoulderWidthInY = 0.2 * ASPECT; // in frame-height units
    const out = toBodyCoordinates([0.5, 0.7 - shoulderWidthInY], 1, 2, body, ASPECT, new Float32Array(2));
    expect(out[0]).toBeCloseTo(0, 6);
    expect(out[1]).toBeCloseTo(-1, 6);
  });
});
