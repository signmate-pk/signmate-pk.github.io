/**
 * Feature extraction: a sign (any length) → a fixed T × D matrix that both recognizers read.
 *
 * Per frame, for EACH hand (left slot, then right slot; a missing hand is all zeros with its
 * presence flag at 0):
 *   presence (1) · wrist position relative to the chest (2) · wrist relative to the face (2)
 *   · hand shape: 20 joints relative to the wrist, in hand-size units (40)
 *   · bend of all 15 finger joints (15) · wrist velocity (2) · palm direction (3)
 * plus, for both hands together: the vector and distance between the wrists (3).
 *
 * Positions use body coordinates (chest = origin, shoulder width = 1), so the numbers do not depend
 * on where the person stands, how tall they are, or how far from the camera.
 */
import { DEFAULT_GROUP_WEIGHTS } from "../config/engine";
import { HAND_POINTS } from "../tracking/types";
import { FIELD, FRAME_STRIDE } from "../training/sampleFormat";
import { fillHandGaps, resampleSequence, sequenceBody, type BodyReference, type Sequence } from "./sequence";

export const FEATURE_VERSION = 2; // 2: hands without a body in view are placed and scaled from measured body proportions
/** Frames per sign after resampling. */
export const SEQUENCE_LENGTH = 32;

export const HAND_FEATURES = 65;
export const FEATURES_PER_FRAME = HAND_FEATURES * 2 + 3; // 133

/** Offsets inside one hand's 65 features. */
export const HAND_LAYOUT = {
  present: 0,
  position: 1,
  face: 3,
  shape: 5,
  angles: 45,
  velocity: 60,
  palm: 62,
} as const;
const TWO_HANDS = HAND_FEATURES * 2;

/** The 15 bend angles: [before, joint, after] landmark triples per finger joint. */
const JOINTS: readonly [number, number, number][] = [
  [0, 1, 2], [1, 2, 3], [2, 3, 4], // thumb
  [0, 5, 6], [5, 6, 7], [6, 7, 8], // index
  [0, 9, 10], [9, 10, 11], [10, 11, 12], // middle
  [0, 13, 14], [13, 14, 15], [14, 15, 16], // ring
  [0, 17, 18], [17, 18, 19], [18, 19, 20], // pinky
];

/** Total weight of each feature group when two frames are compared (see FEATURE_WEIGHTS). */
export interface GroupWeights {
  present: number;
  position: number;
  face: number;
  shape: number;
  angles: number;
  velocity: number;
  palm: number;
  /** The 3 features relating the two hands. */
  between: number;
}

/**
 * face was 0.5 until 2026-12-09. Raising it to 1.5 was the only change that helped, measured on the
 * owner's backup (few-shot matcher, leave-one-out). Signs outside the vocabulary shown as a word fell
 * from 98 to 76 of 448 (from 66 to 47 with the owner's retrained network). The owner's 123 stayed at
 * 117 right and 0 wrong, and other people's recordings of starter-only words at 135 of 264. Halving or
 * doubling any other group changed nothing beyond noise. Where the hand is relative to the face is
 * part of what a sign is.
 *
 * angles was 1.5 until 2026-12-10. The finger bends use the depth MediaPipe guesses for each joint,
 * which changes with the camera angle and between days, while the 2D hand shape already describes
 * the fingers. Measured on the owner's 15:23 backup (live setup, the owner's network, threshold 75%):
 *
 *   angles | your 186 | live replay (out of view / lowered) | outside signs shown (whole / live-cut) | new-day test
 *    1.5   | 180      | 176 / 175                          | 55 of 1,353 / 64 of 1,332               | 10/42, 3 wrong
 *    1.0   | 180      | 176 / 175                          | 48 / 60                                 | 10/42, 3 wrong
 *    0.5   | 180      | 175 / 174                          | 44 / 52                                 | 11/42, 0 wrong
 *
 * 1.0 costs nothing anywhere. Below it, the owner's first CAR take of 2026-12-09 (right hand seen in
 * 60% of its frames) drops from 0.65 to "?" in the live replay, and one other person's TALK shows as
 * WATER; 0.5 stays an option for the owner to choose.
 *
 * The weights (DEFAULT_GROUP_WEIGHTS) live in config/engine.ts.
 */
export { DEFAULT_GROUP_WEIGHTS };

/**
 * Per-dimension weights for comparing two frames (DTW): each feature group gets a total weight,
 * spread over its dimensions, so 40 shape numbers do not drown out the 2 position numbers.
 */
export function featureWeights(groups: Readonly<GroupWeights>): Float32Array {
  const weights = new Float32Array(FEATURES_PER_FRAME);
  const layout: [number, number, number][] = [
    // [offset in hand, length, total group weight]
    [HAND_LAYOUT.present, 1, groups.present],
    [HAND_LAYOUT.position, 2, groups.position],
    [HAND_LAYOUT.face, 2, groups.face],
    [HAND_LAYOUT.shape, 40, groups.shape],
    [HAND_LAYOUT.angles, 15, groups.angles],
    [HAND_LAYOUT.velocity, 2, groups.velocity],
    [HAND_LAYOUT.palm, 3, groups.palm],
  ];
  for (const hand of [0, HAND_FEATURES]) {
    for (const [offset, length, total] of layout) {
      for (let k = 0; k < length; k += 1) weights[hand + offset + k] = total / length;
    }
  }
  for (let k = 0; k < 3; k += 1) weights[TWO_HANDS + k] = groups.between / 3;
  return weights;
}

export const FEATURE_WEIGHTS: Float32Array = featureWeights(DEFAULT_GROUP_WEIGHTS);

function handFeatures(
  frames: Float32Array,
  frame: number,
  handField: number,
  presentField: number,
  body: BodyReference,
  aspect: number,
  previousWrist: [number, number] | null,
  stepScale: number,
  out: Float32Array,
  offset: number,
): [number, number] | null {
  const base = frame * FRAME_STRIDE;
  if (frames[base + presentField] < 0.5) {
    out.fill(0, offset, offset + HAND_FEATURES);
    return null;
  }
  const h = base + handField;
  // Isotropic coordinates: x and z scaled by the aspect ratio so all three axes share one unit.
  const X = (p: number) => frames[h + p * 3] * aspect;
  const Y = (p: number) => frames[h + p * 3 + 1];
  const Z = (p: number) => frames[h + p * 3 + 2] * aspect;

  const wristX = (X(0) - body.cx) / body.scale;
  const wristY = (Y(0) - body.cy) / body.scale;
  out[offset + HAND_LAYOUT.present] = 1;
  out[offset + HAND_LAYOUT.position] = wristX;
  out[offset + HAND_LAYOUT.position + 1] = wristY;
  out[offset + HAND_LAYOUT.face] = wristX - body.noseX;
  out[offset + HAND_LAYOUT.face + 1] = wristY - body.noseY;

  // Hand shape relative to the wrist, in units of the palm length (wrist → middle knuckle).
  const handSize = Math.max(1e-4, Math.hypot(X(9) - X(0), Y(9) - Y(0), Z(9) - Z(0)));
  for (let p = 1; p < HAND_POINTS; p += 1) {
    out[offset + HAND_LAYOUT.shape + (p - 1) * 2] = (X(p) - X(0)) / handSize;
    out[offset + HAND_LAYOUT.shape + (p - 1) * 2 + 1] = (Y(p) - Y(0)) / handSize;
  }

  // Finger bends: cosine of the angle at each joint (−1 = straight, towards 1 = folded).
  JOINTS.forEach(([a, b, c], index) => {
    const ux = X(a) - X(b);
    const uy = Y(a) - Y(b);
    const uz = Z(a) - Z(b);
    const vx = X(c) - X(b);
    const vy = Y(c) - Y(b);
    const vz = Z(c) - Z(b);
    const norm = Math.hypot(ux, uy, uz) * Math.hypot(vx, vy, vz);
    out[offset + HAND_LAYOUT.angles + index] = norm > 1e-9 ? (ux * vx + uy * vy + uz * vz) / norm : -1;
  });

  // Wrist velocity over the (normalized-time) sign.
  if (previousWrist) {
    out[offset + HAND_LAYOUT.velocity] = (wristX - previousWrist[0]) * stepScale;
    out[offset + HAND_LAYOUT.velocity + 1] = (wristY - previousWrist[1]) * stepScale;
  } else {
    out[offset + HAND_LAYOUT.velocity] = 0;
    out[offset + HAND_LAYOUT.velocity + 1] = 0;
  }

  // Palm direction: normal of the plane wrist / index knuckle / pinky knuckle.
  const ax = X(5) - X(0);
  const ay = Y(5) - Y(0);
  const az = Z(5) - Z(0);
  const bx = X(17) - X(0);
  const by = Y(17) - Y(0);
  const bz = Z(17) - Z(0);
  const nx = ay * bz - az * by;
  const ny = az * bx - ax * bz;
  const nz = ax * by - ay * bx;
  const length = Math.hypot(nx, ny, nz);
  out[offset + HAND_LAYOUT.palm] = length > 1e-9 ? nx / length : 0;
  out[offset + HAND_LAYOUT.palm + 1] = length > 1e-9 ? ny / length : 0;
  out[offset + HAND_LAYOUT.palm + 2] = length > 1e-9 ? nz / length : 0;
  return [wristX, wristY];
}

/**
 * Extracts the T × D feature matrix of a sign. `out` may be passed to avoid allocation.
 */
export function extractFeatures(
  sequence: Sequence,
  length = SEQUENCE_LENGTH,
  out = new Float32Array(length * FEATURES_PER_FRAME),
): Float32Array {
  const filled = fillHandGaps(sequence);
  const body = sequenceBody(filled);
  const resampled = resampleSequence(filled, length);
  const aspect = sequence.height > 0 ? sequence.width / sequence.height : 16 / 9;
  const stepScale = length - 1;
  let leftWrist: [number, number] | null = null;
  let rightWrist: [number, number] | null = null;
  for (let t = 0; t < length; t += 1) {
    const o = t * FEATURES_PER_FRAME;
    leftWrist = handFeatures(resampled.frames, t, FIELD.LEFT, FIELD.LEFT_PRESENT, body, aspect, leftWrist, stepScale, out, o);
    rightWrist = handFeatures(
      resampled.frames,
      t,
      FIELD.RIGHT,
      FIELD.RIGHT_PRESENT,
      body,
      aspect,
      rightWrist,
      stepScale,
      out,
      o + HAND_FEATURES,
    );
    if (leftWrist && rightWrist) {
      const dx = leftWrist[0] - rightWrist[0];
      const dy = leftWrist[1] - rightWrist[1];
      out[o + TWO_HANDS] = dx;
      out[o + TWO_HANDS + 1] = dy;
      out[o + TWO_HANDS + 2] = Math.hypot(dx, dy);
    } else {
      out[o + TWO_HANDS] = 0;
      out[o + TWO_HANDS + 1] = 0;
      out[o + TWO_HANDS + 2] = 0;
    }
  }
  return out;
}
