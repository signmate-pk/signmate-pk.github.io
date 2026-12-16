/**
 * Decides which detected hand is the person's LEFT and which is their RIGHT.
 *
 * Getting this right matters: a sign made with the right hand at the chin is a different sign from the
 * left hand at the chin. Three sources, most reliable first:
 *   1. pose  — each hand's wrist is matched to the nearest pose wrist (pose knows the whole body, so this
 *              survives crossed hands and MediaPipe's occasional handedness flips);
 *   2. label — MediaPipe's handedness label. MediaPipe assumes a MIRRORED (selfie) image, and our camera
 *              frames are not mirrored, so the label is swapped;
 *   3. position — in an unmirrored image the person's right hand appears on the image's left side.
 */
import type { AssignmentMethod, HandSide } from "./types";

export interface DetectedHand {
  /** Wrist position in normalized image coordinates. */
  wristX: number;
  wristY: number;
  /** MediaPipe's raw handedness label ("Left" | "Right"), or null when missing. */
  label: string | null;
}

/** Pose wrists (person's anatomical left/right) in normalized image coordinates. */
export interface PoseWrists {
  leftX: number;
  leftY: number;
  rightX: number;
  rightY: number;
  /**
   * False when the pose model only guessed this wrist (low visibility: out of the picture or hidden).
   * A guessed wrist can sit anywhere, and matching hands to it swapped left and right. Default: true.
   */
  leftVisible?: boolean;
  rightVisible?: boolean;
}

export interface HandAssignment {
  /** Index into the detected hands array, or -1. */
  left: number;
  right: number;
  method: AssignmentMethod;
}

/** A single hand further than this (in frame-height units) from both pose wrists ignores the pose. */
const MAX_POSE_DISTANCE = 0.6;
/** With only one visible pose wrist, a single hand this close to it (frame-height units) is that hand. */
const NEAR_VISIBLE_WRIST = 0.22;

/** MediaPipe label → anatomical side, for an unmirrored (inputMirrored = false) or mirrored image. */
export function anatomicalSide(label: string | null, inputMirrored: boolean): HandSide | null {
  if (!label) return null;
  const lower = label.toLowerCase();
  if (lower !== "left" && lower !== "right") return null;
  if (inputMirrored) return lower;
  return lower === "left" ? "right" : "left";
}

export function assignHands(
  hands: readonly DetectedHand[],
  wrists: PoseWrists | null,
  aspect: number,
  inputMirrored = false,
): HandAssignment {
  if (hands.length === 0) return { left: -1, right: -1, method: "none" };
  // Distances in an aspect-correct space (x scaled to frame-height units).
  const distance = (hand: DetectedHand, x: number, y: number) => Math.hypot((hand.wristX - x) * aspect, hand.wristY - y);

  const leftVisible = wrists?.leftVisible !== false;
  const rightVisible = wrists?.rightVisible !== false;
  if (wrists && leftVisible !== rightVisible) {
    // Only one wrist is really seen (typical: one hand signs, the other rests below the picture).
    const side: HandSide = leftVisible ? "left" : "right";
    const other: HandSide = leftVisible ? "right" : "left";
    const x = leftVisible ? wrists.leftX : wrists.rightX;
    const y = leftVisible ? wrists.leftY : wrists.rightY;
    if (hands.length >= 2) {
      const first = distance(hands[0], x, y) <= distance(hands[1], x, y) ? 0 : 1;
      const result: HandAssignment = { left: -1, right: -1, method: "pose" };
      result[side] = first;
      result[other] = 1 - first;
      return result;
    }
    if (distance(hands[0], x, y) <= NEAR_VISIBLE_WRIST) {
      const result: HandAssignment = { left: -1, right: -1, method: "pose" };
      result[side] = 0;
      return result;
    }
  }

  if (wrists && leftVisible && rightVisible) {
    if (hands.length >= 2) {
      const [a, b] = hands;
      const straight = distance(a, wrists.leftX, wrists.leftY) + distance(b, wrists.rightX, wrists.rightY);
      const crossed = distance(a, wrists.rightX, wrists.rightY) + distance(b, wrists.leftX, wrists.leftY);
      return straight <= crossed ? { left: 0, right: 1, method: "pose" } : { left: 1, right: 0, method: "pose" };
    }
    const toLeft = distance(hands[0], wrists.leftX, wrists.leftY);
    const toRight = distance(hands[0], wrists.rightX, wrists.rightY);
    if (Math.min(toLeft, toRight) <= MAX_POSE_DISTANCE) {
      return toLeft <= toRight ? { left: 0, right: -1, method: "pose" } : { left: -1, right: 0, method: "pose" };
    }
  }

  const sides = hands.slice(0, 2).map((hand) => anatomicalSide(hand.label, inputMirrored));
  const labelsUsable = sides.every((side) => side !== null) && (sides.length === 1 || sides[0] !== sides[1]);
  if (labelsUsable) {
    const result: HandAssignment = { left: -1, right: -1, method: "label" };
    sides.forEach((side, index) => { result[side as HandSide] = index; });
    return result;
  }

  // Position: unmirrored image → the person's right hand is the one further left in the picture.
  const imageLeftIsRight = !inputMirrored;
  if (hands.length === 1) {
    const onImageLeft = hands[0].wristX < 0.5;
    const isRight = onImageLeft === imageLeftIsRight;
    return isRight ? { left: -1, right: 0, method: "position" } : { left: 0, right: -1, method: "position" };
  }
  const firstOnImageLeft = hands[0].wristX <= hands[1].wristX;
  const firstIsRight = firstOnImageLeft === imageLeftIsRight;
  return firstIsRight ? { left: 1, right: 0, method: "position" } : { left: 0, right: 1, method: "position" };
}
