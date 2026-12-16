import { describe, expect, it } from "vitest";
import { selectSignerHands, type BodyAnchor, type HandCandidate } from "./handFilter";

/** A hand: wrist at (x, y), knuckles `size` above it, every other point between. */
function hand(x: number, y: number, score = 0.9, size = 0.08): HandCandidate {
  const points: number[] = [];
  for (let i = 0; i < 21; i += 1) {
    const spread = ((i % 5) - 2) * size * 0.25;
    points.push(x + (i === 0 ? 0 : spread), y - (i === 0 ? 0 : size * (1 + Math.floor(i / 5) * 0.3)));
  }
  return { points, score };
}

/** A signer close to the camera: shoulders 0.3 apart at y = 0.75. */
const BODY: BodyAnchor = {
  leftShoulderX: 0.65,
  leftShoulderY: 0.75,
  rightShoulderX: 0.35,
  rightShoulderY: 0.75,
  leftWrist: [0.62, 0.45],
  rightWrist: [0.38, 0.45],
};

describe("selectSignerHands", () => {
  it("returns nothing for no hands", () => {
    expect(selectSignerHands([], BODY, 1)).toEqual([]);
  });

  it("keeps two ordinary hands in MediaPipe's order", () => {
    expect(selectSignerHands([hand(0.38, 0.45), hand(0.62, 0.45)], BODY, 1)).toEqual([0, 1]);
  });

  it("drops a duplicate box on the same hand, keeping the better score", () => {
    const result = selectSignerHands([hand(0.5, 0.5, 0.7), hand(0.505, 0.5, 0.95)], null, 1);
    expect(result).toEqual([1]);
  });

  it("drops a small hand far behind the signer", () => {
    const visitor = hand(0.1, 0.2, 0.99, 0.006);
    const result = selectSignerHands([visitor, hand(0.38, 0.45), hand(0.62, 0.45)], BODY, 1);
    expect(result).toEqual([1, 2]);
  });

  it("prefers the hands at the signer's wrists when there are too many", () => {
    const result = selectSignerHands([hand(0.95, 0.1, 0.99), hand(0.38, 0.45, 0.6), hand(0.62, 0.46, 0.6)], BODY, 1);
    expect(result).toEqual([1, 2]);
  });

  it("never drops every hand on the pose's word alone", () => {
    expect(selectSignerHands([hand(0.02, 0.02, 0.9, 0.004)], BODY, 1)).toEqual([0]);
  });

  it("ranks by score without a body", () => {
    expect(selectSignerHands([hand(0.2, 0.5, 0.5), hand(0.5, 0.5, 0.9), hand(0.8, 0.5, 0.7)], null, 1)).toEqual([1, 2]);
  });
});
