/**
 * Per-frame signing activity for the segmenter (segmenter.ts): how many hands are raised into signing
 * space, and how fast the hands move. One implementation for live recognition (live.ts, from tracked
 * frames) and for replaying stored recordings offline (liveReplay.ts, from packed frames), so the
 * replay cuts signs exactly as the Translate screen does.
 */
import { POSE } from "../tracking/landmarks";
import { HAND_POINTS } from "../tracking/types";
import { FIELD, FRAME_STRIDE, handOffset, handPresent, poseOffset, posePresent, poseSlot } from "../training/sampleFormat";
import type { ActivitySample } from "./segmenter";
import { LIVE_SPEED_POINT, RAISED_LIMIT } from "../config/engine";

/** A hand this far below the chest (in shoulder widths) is resting, not signing (config/engine.ts). */
export { RAISED_LIMIT };
const SHOULDER_VISIBILITY = 0.5;
/** Shoulder width assumed when no body is in view (image units). */
const NO_BODY_SCALE = 0.3;

/**
 * Which point's movement counts: the wrist, or the centre of all 21 hand points. The centre also
 * moves when the hand turns or bends at the wrist (YES nods the fist; the wrist barely moves).
 */
export type SpeedPoint = "wrist" | "hand";

/**
 * The point live recognition follows. The whole hand (Stage 4): the wrist missed small movements of
 * this signer (the YES nod reaches 1.7 shoulder widths a second at the hand's centre, little at the
 * wrist); on the live replay it gave 1 wrong word instead of 2 at the same right count. The value lives
 * in config/engine.ts.
 */
export { LIVE_SPEED_POINT };

/** What the tracker needs from one frame (reused between frames: fill it, then call step). */
export interface ActivityFrame {
  time: number;
  /** width / height of the camera picture. */
  aspect: number;
  /** Shoulders visible enough to measure (then the shoulder fields are set). */
  body: boolean;
  leftShoulderX: number;
  leftShoulderY: number;
  rightShoulderX: number;
  rightShoulderY: number;
  leftPresent: boolean;
  rightPresent: boolean;
  /** Each hand's 21 points (x, y, z), starting at the offset. */
  leftPoints: ArrayLike<number>;
  leftOffset: number;
  rightPoints: ArrayLike<number>;
  rightOffset: number;
}

const NO_POINTS = new Float32Array(HAND_POINTS * 3);

export function emptyActivityFrame(): ActivityFrame {
  return {
    time: 0,
    aspect: 16 / 9,
    body: false,
    leftShoulderX: 0,
    leftShoulderY: 0,
    rightShoulderX: 0,
    rightShoulderY: 0,
    leftPresent: false,
    rightPresent: false,
    leftPoints: NO_POINTS,
    leftOffset: 0,
    rightPoints: NO_POINTS,
    rightOffset: 0,
  };
}

/** Raised hands and the fastest hand speed (shoulder widths per second, smoothed), frame by frame. */
export class ActivityTracker {
  /** Previous x, y of the left then right hand's tracked point (NaN = not seen). */
  private readonly previous = new Float64Array([NaN, NaN, NaN, NaN]);
  private previousTime = 0;
  private speed = 0;
  /**
   * The last step's speed before smoothing, counting only hands that were raised in this frame AND
   * the one before (so the hands coming up from the lap or going down do not count as signing).
   */
  rawRaisedSpeed = 0;
  private readonly wasRaised = [false, false];

  constructor(private readonly point: SpeedPoint = LIVE_SPEED_POINT) {}

  reset(): void {
    this.previous.fill(NaN);
    this.previousTime = 0;
    this.speed = 0;
    this.rawRaisedSpeed = 0;
    this.wasRaised[0] = this.wasRaised[1] = false;
  }

  step(frame: ActivityFrame): ActivitySample {
    const { aspect } = frame;
    const scale = frame.body
      ? Math.max(1e-3, Math.hypot((frame.leftShoulderX - frame.rightShoulderX) * aspect, frame.leftShoulderY - frame.rightShoulderY))
      : NO_BODY_SCALE;
    const chestY = frame.body ? (frame.leftShoulderY + frame.rightShoulderY) / 2 : 0;
    let raised = 0;
    let fastest = 0;
    let raisedFastest = 0;
    const dt = Math.max(1, frame.time - this.previousTime) / 1000;
    const previous = this.previous;
    for (let s = 0; s < 2; s += 1) {
      const present = s === 0 ? frame.leftPresent : frame.rightPresent;
      const slot = s * 2;
      if (!present) {
        previous[slot] = NaN;
        previous[slot + 1] = NaN;
        this.wasRaised[s] = false;
        continue;
      }
      const points = s === 0 ? frame.leftPoints : frame.rightPoints;
      const offset = s === 0 ? frame.leftOffset : frame.rightOffset;
      // Raised or resting is judged by the wrist, whatever point the speed follows.
      const isRaised = !frame.body || (points[offset + 1] - chestY) / scale < RAISED_LIMIT;
      if (isRaised) raised += 1;
      let x = points[offset];
      let y = points[offset + 1];
      if (this.point === "hand") {
        x = 0;
        y = 0;
        for (let p = 0; p < HAND_POINTS; p += 1) {
          x += points[offset + p * 3];
          y += points[offset + p * 3 + 1];
        }
        x /= HAND_POINTS;
        y /= HAND_POINTS;
      }
      x *= aspect;
      if (!Number.isNaN(previous[slot])) {
        const speed = Math.hypot(x - previous[slot], y - previous[slot + 1]) / scale / dt;
        fastest = Math.max(fastest, speed);
        if (isRaised && this.wasRaised[s]) raisedFastest = Math.max(raisedFastest, speed);
      }
      previous[slot] = x;
      previous[slot + 1] = y;
      this.wasRaised[s] = isRaised;
    }
    this.previousTime = frame.time;
    this.rawRaisedSpeed = raisedFastest;
    this.speed = 0.5 * this.speed + 0.5 * fastest;
    return { time: frame.time, raised, speed: this.speed, raisedSpeed: raisedFastest };
  }
}

const LEFT_SHOULDER_SLOT = poseSlot(POSE.LEFT_SHOULDER);
const RIGHT_SHOULDER_SLOT = poseSlot(POSE.RIGHT_SHOULDER);

/** Fills `out` from frame `index` of a packed recording (sampleFormat.ts). */
export function activityFrameOf(frames: Float32Array, index: number, aspect: number, out: ActivityFrame): ActivityFrame {
  out.time = frames[index * FRAME_STRIDE + FIELD.TIME];
  out.aspect = aspect;
  const l = poseOffset(index, LEFT_SHOULDER_SLOT);
  const r = poseOffset(index, RIGHT_SHOULDER_SLOT);
  out.body = posePresent(frames, index) && Math.min(frames[l + 3], frames[r + 3]) >= SHOULDER_VISIBILITY;
  out.leftShoulderX = frames[l];
  out.leftShoulderY = frames[l + 1];
  out.rightShoulderX = frames[r];
  out.rightShoulderY = frames[r + 1];
  out.leftPresent = handPresent(frames, index, "left");
  out.rightPresent = handPresent(frames, index, "right");
  out.leftPoints = frames;
  out.leftOffset = handOffset(index, "left");
  out.rightPoints = frames;
  out.rightOffset = handOffset(index, "right");
  return out;
}
