import { describe, expect, it } from "vitest";
import { anatomicalSide, assignHands, type DetectedHand, type PoseWrists } from "./handedness";

const ASPECT = 16 / 9;
// Unmirrored camera: the person's LEFT wrist appears on the image's RIGHT side.
const WRISTS: PoseWrists = { leftX: 0.7, leftY: 0.6, rightX: 0.3, rightY: 0.6 };
const hand = (x: number, y: number, label: string | null = null): DetectedHand => ({ wristX: x, wristY: y, label });

describe("anatomicalSide", () => {
  it("swaps MediaPipe's label for an unmirrored camera frame", () => {
    expect(anatomicalSide("Left", false)).toBe("right");
    expect(anatomicalSide("Right", false)).toBe("left");
  });
  it("keeps the label for a mirrored frame", () => {
    expect(anatomicalSide("Left", true)).toBe("left");
  });
  it("rejects unknown labels", () => {
    expect(anatomicalSide(null, false)).toBeNull();
    expect(anatomicalSide("Unknown", false)).toBeNull();
  });
});

describe("assignHands", () => {
  it("returns nothing for no hands", () => {
    expect(assignHands([], WRISTS, ASPECT)).toEqual({ left: -1, right: -1, method: "none" });
  });

  it("matches two hands to the pose wrists", () => {
    const result = assignHands([hand(0.69, 0.61), hand(0.31, 0.59)], WRISTS, ASPECT);
    expect(result).toEqual({ left: 0, right: 1, method: "pose" });
  });

  it("uses the pose even when MediaPipe's labels are wrong", () => {
    // Both labels claim the same hand; the pose still separates them.
    const result = assignHands([hand(0.31, 0.6, "Right"), hand(0.7, 0.6, "Right")], WRISTS, ASPECT);
    expect(result).toEqual({ left: 1, right: 0, method: "pose" });
  });

  it("handles crossed hands through the pose", () => {
    const crossed: PoseWrists = { leftX: 0.4, leftY: 0.6, rightX: 0.6, rightY: 0.6 };
    const result = assignHands([hand(0.41, 0.6), hand(0.59, 0.6)], crossed, ASPECT);
    expect(result).toEqual({ left: 0, right: 1, method: "pose" });
  });

  it("puts a single hand in the slot of the nearest pose wrist", () => {
    expect(assignHands([hand(0.32, 0.55)], WRISTS, ASPECT)).toEqual({ left: -1, right: 0, method: "pose" });
  });

  it("ignores the pose for a single hand far from both wrists", () => {
    const result = assignHands([hand(0.5, 0.0, "Left")], { leftX: 0.9, leftY: 1.4, rightX: 0.1, rightY: 1.4 }, ASPECT);
    expect(result).toEqual({ left: -1, right: 0, method: "label" });
  });

  it("falls back to swapped labels without a pose", () => {
    expect(assignHands([hand(0.3, 0.5, "Left"), hand(0.7, 0.5, "Right")], null, ASPECT)).toEqual({
      left: 1,
      right: 0,
      method: "label",
    });
  });

  it("falls back to position when labels are missing or equal", () => {
    // Unmirrored: the hand further left in the image is the person's right hand.
    expect(assignHands([hand(0.7, 0.5, "Left"), hand(0.3, 0.5, "Left")], null, ASPECT)).toEqual({
      left: 0,
      right: 1,
      method: "position",
    });
    expect(assignHands([hand(0.2, 0.5)], null, ASPECT)).toEqual({ left: -1, right: 0, method: "position" });
  });
});

describe("assignHands with a wrist the pose only guessed", () => {
  const ASPECT_ = 4 / 3;
  it("matches a single hand to the one wrist that is really seen", () => {
    // The right wrist is out of the picture (guessed); the hand sits on the seen left wrist.
    const wrists: PoseWrists = { leftX: 0.7, leftY: 0.6, rightX: 0.69, rightY: 0.62, leftVisible: true, rightVisible: false };
    expect(assignHands([{ wristX: 0.7, wristY: 0.6, label: "Left" }], wrists, ASPECT_)).toEqual({ left: 0, right: -1, method: "pose" });
  });

  it("does not trust a guessed wrist for a hand far from the seen one", () => {
    const wrists: PoseWrists = { leftX: 0.8, leftY: 0.6, rightX: 0.3, rightY: 0.6, leftVisible: true, rightVisible: false };
    expect(assignHands([{ wristX: 0.3, wristY: 0.6, label: "Left" }], wrists, ASPECT_)).toEqual({ left: -1, right: 0, method: "label" });
  });

  it("gives two hands the seen side and the other side", () => {
    const wrists: PoseWrists = { leftX: 0.3, leftY: 0.6, rightX: 0.3, rightY: 0.6, leftVisible: false, rightVisible: true };
    const result = assignHands([{ wristX: 0.7, wristY: 0.6, label: null }, { wristX: 0.31, wristY: 0.6, label: null }], wrists, ASPECT_);
    expect(result).toEqual({ left: 0, right: 1, method: "pose" });
  });

  it("falls back to labels when neither wrist is seen", () => {
    const wrists: PoseWrists = { leftX: 0.1, leftY: 0.6, rightX: 0.9, rightY: 0.6, leftVisible: false, rightVisible: false };
    expect(assignHands([{ wristX: 0.2, wristY: 0.5, label: "Left" }], wrists, ASPECT_)).toEqual({ left: -1, right: 0, method: "label" });
  });
});
