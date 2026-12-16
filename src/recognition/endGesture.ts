/**
 * The "end of sentence" gesture: BOTH hands open, fingers up, palms toward the camera, held still for
 * about half a second (like "stop"). Detected from geometry alone, so it needs no recordings.
 *
 * Palm vs back of the hand in an unmirrored camera frame: with the palm facing the camera, the person's
 * RIGHT thumb points to their left, which is the image's right (thumb x > little-finger x); the LEFT
 * hand is the mirror image.
 */
import { HAND } from "../tracking/landmarks";
import type { HandSide, HandState, TrackingFrame } from "../tracking/types";
import { END_GESTURE_HOLD_MS, EXTENDED_RATIO } from "../config/engine";

const FINGERS: readonly [number, number][] = [
  [HAND.INDEX_MCP, HAND.INDEX_TIP],
  [HAND.MIDDLE_MCP, HAND.MIDDLE_TIP],
  [13, HAND.RING_TIP],
  [HAND.PINKY_MCP, HAND.PINKY_TIP],
];

// An extended finger's tip is much further from the wrist than its knuckle is (EXTENDED_RATIO).

function distance(points: Float32Array, a: number, b: number, aspect: number): number {
  return Math.hypot((points[a * 3] - points[b * 3]) * aspect, points[a * 3 + 1] - points[b * 3 + 1]);
}

export function isOpenPalmForward(hand: HandState, side: HandSide, aspect: number): boolean {
  if (!hand.present) return false;
  const p = hand.points;
  for (const [knuckle, tip] of FINGERS) {
    if (distance(p, tip, HAND.WRIST, aspect) < EXTENDED_RATIO * distance(p, knuckle, HAND.WRIST, aspect)) return false;
    if (p[tip * 3 + 1] >= p[HAND.WRIST * 3 + 1]) return false; // fingers must point up
  }
  const thumbX = p[HAND.THUMB_TIP * 3];
  const pinkyX = p[HAND.PINKY_TIP * 3];
  return side === "right" ? thumbX > pinkyX : thumbX < pinkyX;
}

export function isEndGesturePose(frame: TrackingFrame): boolean {
  const aspect = frame.height > 0 ? frame.width / frame.height : 16 / 9;
  return isOpenPalmForward(frame.left, "left", aspect) && isOpenPalmForward(frame.right, "right", aspect);
}

/** Fires once when the pose has been held for `holdMs`; re-arms after the hands leave the pose. */
export class EndGestureDetector {
  private since: number | null = null;
  private fired = false;

  constructor(private readonly holdMs = END_GESTURE_HOLD_MS) {}

  /** True while the pose is being held (the sign in progress should be ignored). */
  get holding(): boolean {
    return this.since !== null;
  }

  reset(): void {
    this.since = null;
    this.fired = false;
  }

  update(pose: boolean, now: number): boolean {
    if (!pose) {
      this.since = null;
      this.fired = false;
      return false;
    }
    this.since ??= now;
    if (!this.fired && now - this.since >= this.holdMs) {
      this.fired = true;
      return true;
    }
    return false;
  }
}
