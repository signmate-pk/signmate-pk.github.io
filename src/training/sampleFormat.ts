/**
 * How a recorded sign is stored: a flat array of frames, FRAME_STRIDE numbers per frame.
 *
 *   [0]        time since the sample start (ms)
 *   [1] [2]    left / right hand present (1) or missing (0)   ← the "mask flag"
 *   [3]        pose present
 *   [4..66]    left hand, 21 × (x, y, z)   zero-filled when missing
 *   [67..129]  right hand, 21 × (x, y, z)  zero-filled when missing
 *   [130..189] 15 pose points × (x, y, z, visibility): face, shoulders, elbows, wrists, hips
 *
 * Raw (unmirrored, image-normalized) landmarks are stored, not features, so later phases can change
 * feature extraction without re-recording, and the avatar can replay the exact movement.
 * In IndexedDB and backup files the floats are quantized to 16-bit integers (≈23 KB per 2 s sample);
 * the step (1/8000 of the frame) is far below MediaPipe's own landmark noise.
 */
import { POSE } from "../tracking/landmarks";
import { HAND_STRIDE, type HandSide, type TrackingFrame } from "../tracking/types";

export const SAMPLE_LAYOUT_VERSION = 1;

/** Pose landmarks kept in samples (MediaPipe indices), in slot order. */
export const SAMPLE_POSE_POINTS: readonly number[] = [
  POSE.NOSE,
  POSE.LEFT_EYE,
  POSE.RIGHT_EYE,
  POSE.LEFT_EAR,
  POSE.RIGHT_EAR,
  POSE.MOUTH_LEFT,
  POSE.MOUTH_RIGHT,
  POSE.LEFT_SHOULDER,
  POSE.RIGHT_SHOULDER,
  POSE.LEFT_ELBOW,
  POSE.RIGHT_ELBOW,
  POSE.LEFT_WRIST,
  POSE.RIGHT_WRIST,
  POSE.LEFT_HIP,
  POSE.RIGHT_HIP,
];

/** MediaPipe pose index → slot in a sample frame (-1 when not stored). */
export function poseSlot(poseIndex: number): number {
  return SAMPLE_POSE_POINTS.indexOf(poseIndex);
}

export const FIELD = {
  TIME: 0,
  LEFT_PRESENT: 1,
  RIGHT_PRESENT: 2,
  POSE_PRESENT: 3,
  LEFT: 4,
  RIGHT: 4 + HAND_STRIDE,
  POSE: 4 + 2 * HAND_STRIDE,
} as const;

export const FRAME_STRIDE = FIELD.POSE + SAMPLE_POSE_POINTS.length * 4; // 190

const COORDINATE_SCALE = 8000;
const INT16_MIN = -32768;
const INT16_MAX = 32767;

/** A decoded sample, ready for replay or feature extraction. */
export interface SampleFrames {
  /** frameCount × FRAME_STRIDE floats. */
  frames: Float32Array;
  frameCount: number;
  /** Camera frame size, for aspect-correct geometry. */
  width: number;
  height: number;
}

/** Writes one tracked frame into `out` at frame slot `index`. */
export function packFrame(frame: TrackingFrame, startTime: number, out: Float32Array, index: number): void {
  const base = index * FRAME_STRIDE;
  out[base + FIELD.TIME] = frame.time - startTime;
  out[base + FIELD.LEFT_PRESENT] = frame.left.present ? 1 : 0;
  out[base + FIELD.RIGHT_PRESENT] = frame.right.present ? 1 : 0;
  out[base + FIELD.POSE_PRESENT] = frame.pose.present ? 1 : 0;
  for (const [side, field] of [["left", FIELD.LEFT], ["right", FIELD.RIGHT]] as const) {
    if (frame[side].present) out.set(frame[side].points, base + field);
    else out.fill(0, base + field, base + field + HAND_STRIDE);
  }
  for (let slot = 0; slot < SAMPLE_POSE_POINTS.length; slot += 1) {
    const target = base + FIELD.POSE + slot * 4;
    if (!frame.pose.present) {
      out.fill(0, target, target + 4);
      continue;
    }
    const source = SAMPLE_POSE_POINTS[slot] * 4;
    out[target] = frame.pose.points[source];
    out[target + 1] = frame.pose.points[source + 1];
    out[target + 2] = frame.pose.points[source + 2];
    out[target + 3] = frame.pose.points[source + 3];
  }
}

function scaleOf(field: number): number {
  return field <= FIELD.POSE_PRESENT ? 1 : COORDINATE_SCALE;
}

/** Float frames → compact 16-bit buffer for storage. */
export function encodeFrames(frames: Float32Array): ArrayBuffer {
  const out = new Int16Array(frames.length);
  for (let i = 0; i < frames.length; i += 1) {
    const value = Math.round(frames[i] * scaleOf(i % FRAME_STRIDE));
    out[i] = value < INT16_MIN ? INT16_MIN : value > INT16_MAX ? INT16_MAX : value;
  }
  return out.buffer;
}

/** Stored 16-bit buffer → float frames. */
export function decodeFrames(buffer: ArrayBuffer): Float32Array {
  const input = new Int16Array(buffer);
  const out = new Float32Array(input.length);
  for (let i = 0; i < input.length; i += 1) out[i] = input[i] / scaleOf(i % FRAME_STRIDE);
  return out;
}

export function frameTime(frames: Float32Array, index: number): number {
  return frames[index * FRAME_STRIDE + FIELD.TIME];
}

export function handPresent(frames: Float32Array, index: number, side: HandSide): boolean {
  return frames[index * FRAME_STRIDE + (side === "left" ? FIELD.LEFT_PRESENT : FIELD.RIGHT_PRESENT)] > 0.5;
}

export function posePresent(frames: Float32Array, index: number): boolean {
  return frames[index * FRAME_STRIDE + FIELD.POSE_PRESENT] > 0.5;
}

/** Offset of a hand's 63 floats inside `frames`. */
export function handOffset(index: number, side: HandSide): number {
  return index * FRAME_STRIDE + (side === "left" ? FIELD.LEFT : FIELD.RIGHT);
}

/** Offset of a pose slot's 4 floats inside `frames`. */
export function poseOffset(index: number, slot: number): number {
  return index * FRAME_STRIDE + FIELD.POSE + slot * 4;
}
