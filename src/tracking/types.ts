/**
 * Core data contract of the tracking layer. Every later phase (recording, recognition, avatar
 * playback) reads these structures, so they are deliberately plain and allocation-free.
 *
 * Coordinates are MediaPipe normalized image coordinates of the UNMIRRORED camera frame:
 * x grows to the right, y grows downwards, both in 0..1 (they can leave that range when a point is
 * outside the picture). Mirroring for display happens only when drawing.
 */

export const HAND_POINTS = 21;
export const POSE_POINTS = 33;
/** Floats per hand: 21 landmarks × (x, y, z). */
export const HAND_STRIDE = HAND_POINTS * 3;
/** Floats per pose: 33 landmarks × (x, y, z, visibility). */
export const POSE_STRIDE = POSE_POINTS * 4;

export type HandSide = "left" | "right";

/** How a detected hand was put in the person's anatomical left/right slot. */
export type AssignmentMethod = "none" | "pose" | "label" | "position";

export interface HandState {
  present: boolean;
  /** MediaPipe handedness confidence, 0..1 (0 when absent). */
  score: number;
  /** 21 × (x, y, z), smoothed. z is MediaPipe's relative depth (wrist = 0, same scale as x). */
  points: Float32Array;
}

export interface PoseState {
  present: boolean;
  /** 33 × (x, y, z, visibility). */
  points: Float32Array;
  /** performance.now() of the last real pose detection (pose may run every N frames). */
  updatedAt: number;
}

/**
 * One processed camera frame. The engine REUSES a single instance for every frame to avoid garbage;
 * a listener that wants to keep data must copy it synchronously (see copyFrame).
 */
export interface TrackingFrame {
  /** Increments with every processed frame. */
  seq: number;
  /** performance.now() when the camera frame became available. */
  time: number;
  /** Camera frame size in pixels. */
  width: number;
  height: number;
  left: HandState;
  right: HandState;
  pose: PoseState;
  assignment: AssignmentMethod;
}

export function createHandState(): HandState {
  return { present: false, score: 0, points: new Float32Array(HAND_STRIDE) };
}

export function createFrame(): TrackingFrame {
  return {
    seq: 0,
    time: 0,
    width: 0,
    height: 0,
    left: createHandState(),
    right: createHandState(),
    pose: { present: false, points: new Float32Array(POSE_STRIDE), updatedAt: 0 },
    assignment: "none",
  };
}

/** Deep copy into `target` (allocates a new frame when no target is given). */
export function copyFrame(source: TrackingFrame, target: TrackingFrame = createFrame()): TrackingFrame {
  target.seq = source.seq;
  target.time = source.time;
  target.width = source.width;
  target.height = source.height;
  target.assignment = source.assignment;
  for (const side of ["left", "right"] as const) {
    target[side].present = source[side].present;
    target[side].score = source[side].score;
    target[side].points.set(source[side].points);
  }
  target.pose.present = source.pose.present;
  target.pose.updatedAt = source.pose.updatedAt;
  target.pose.points.set(source.pose.points);
  return target;
}
