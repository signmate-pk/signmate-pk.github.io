/**
 * Recorded sample → avatar motion: every frame converted to the avatar's 3D space.
 *
 * Avatar space: origin at the chest, 1 unit = shoulder width, x to the VIEWER's right, y up, z towards
 * the viewer. The recordings are unmirrored camera frames, i.e. exactly what a viewer facing the signer
 * sees, so the signer's right hand appears on the viewer's left, as it should for someone watching.
 * Each recording is normalized by its own body, so every word plays at the same body size and place.
 */
import { isDatasetSample } from "../datasets/origin";
import { fillHandGaps, sequenceBody, type Sequence } from "../features/sequence";
import type { SampleRecord } from "../storage/types";
import { HAND_POINTS } from "../tracking/types";
import { decodeFrames, frameTime, handOffset, handPresent, poseOffset, posePresent, SAMPLE_POSE_POINTS } from "../training/sampleFormat";

export const HAND_FLOATS = HAND_POINTS * 3;
export const POSE_JOINTS = SAMPLE_POSE_POINTS.length;
export const POSE_FLOATS = POSE_JOINTS * 3;

/** Pose slots used by the avatar (see sampleFormat.SAMPLE_POSE_POINTS). */
export const SLOT = {
  NOSE: 0,
  LEFT_EYE: 1,
  RIGHT_EYE: 2,
  LEFT_SHOULDER: 7,
  RIGHT_SHOULDER: 8,
  LEFT_ELBOW: 9,
  RIGHT_ELBOW: 10,
  LEFT_WRIST: 11,
  RIGHT_WRIST: 12,
} as const;

export interface MotionFrame {
  /** ms from the start of the motion. */
  t: number;
  left: Float32Array | null;
  right: Float32Array | null;
  pose: Float32Array | null;
}

export interface Motion {
  frames: MotionFrame[];
  durationMs: number;
}

/**
 * A hand recorded without a body (e.g. the alphabet pictures) is drawn this far in front of the
 * shoulders, in shoulder widths, where a fingerspelling hand is: so its arm (arm.ts) can hang from
 * the shoulder and bend up to it. Display only: recognition does not use the wrist's depth.
 */
export const NO_BODY_HAND_DEPTH = 0.5;

export function motionFromSequence(input: Sequence): Motion {
  const sequence = fillHandGaps(input);
  const { frames, frameCount, width, height } = sequence;
  const aspect = height > 0 ? width / height : 16 / 9;
  const body = sequenceBody(sequence);
  const depth = body.fromHands ? NO_BODY_HAND_DEPTH : 0;
  const toX = (x: number) => (x * aspect - body.cx) / body.scale;
  const toY = (y: number) => -(y - body.cy) / body.scale;
  const out: MotionFrame[] = [];
  const t0 = frameCount > 0 ? frameTime(frames, 0) : 0;
  for (let i = 0; i < frameCount; i += 1) {
    const hand = (side: "left" | "right"): Float32Array | null => {
      if (!handPresent(frames, i, side)) return null;
      const o = handOffset(i, side);
      const points = new Float32Array(HAND_FLOATS);
      for (let p = 0; p < HAND_POINTS; p += 1) {
        points[p * 3] = toX(frames[o + p * 3]);
        points[p * 3 + 1] = toY(frames[o + p * 3 + 1]);
        // MediaPipe depth: smaller = closer to the camera; avatar z grows towards the viewer.
        points[p * 3 + 2] = depth - (frames[o + p * 3 + 2] * aspect) / body.scale;
      }
      return points;
    };
    let pose: Float32Array | null = null;
    if (posePresent(frames, i)) {
      pose = new Float32Array(POSE_FLOATS);
      for (let slot = 0; slot < POSE_JOINTS; slot += 1) {
        const o = poseOffset(i, slot);
        pose[slot * 3] = toX(frames[o]);
        pose[slot * 3 + 1] = toY(frames[o + 1]);
        pose[slot * 3 + 2] = 0; // body depth from a single camera is too noisy to use
      }
    }
    out.push({ t: frameTime(frames, i) - t0, left: hand("left"), right: hand("right"), pose });
  }
  return { frames: out, durationMs: out.length > 0 ? out[out.length - 1].t : 0 };
}

export function motionFromSample(sample: SampleRecord): Motion {
  return motionFromSequence({ frames: decodeFrames(sample.data), frameCount: sample.frameCount, width: sample.width, height: sample.height });
}

/**
 * The recording to show for a word: the user's own before the starter library's (it is how they sign
 * it), then the best quality, then the most recent.
 */
export function bestSample(samples: readonly SampleRecord[]): SampleRecord | null {
  const own = (sample: SampleRecord) => (isDatasetSample(sample.id) ? 0 : 1);
  // > 0 when a should be shown rather than b.
  const compare = (a: SampleRecord, b: SampleRecord) => own(a) - own(b) || a.quality.score - b.quality.score || a.createdAt - b.createdAt;
  let best: SampleRecord | null = null;
  for (const sample of samples) if (!best || compare(sample, best) > 0) best = sample;
  return best;
}
