/**
 * Operations on whole landmark sequences in the stored sample layout (sampleFormat.ts): mirroring,
 * filling short tracking drop-outs, and resampling to a fixed number of frames.
 */
import { POSE } from "../tracking/landmarks";
import { HAND_STRIDE } from "../tracking/types";
import {
  FIELD,
  FRAME_STRIDE,
  frameTime,
  handOffset,
  handPresent,
  poseOffset,
  posePresent,
  poseSlot,
  SAMPLE_POSE_POINTS,
} from "../training/sampleFormat";

export interface Sequence {
  /** frameCount × FRAME_STRIDE floats. */
  frames: Float32Array;
  frameCount: number;
  width: number;
  height: number;
}

/** Left/right pose slots that swap when mirroring. */
const MIRROR_PAIRS: readonly [number, number][] = [
  [POSE.LEFT_EYE, POSE.RIGHT_EYE],
  [POSE.LEFT_EAR, POSE.RIGHT_EAR],
  [POSE.MOUTH_LEFT, POSE.MOUTH_RIGHT],
  [POSE.LEFT_SHOULDER, POSE.RIGHT_SHOULDER],
  [POSE.LEFT_ELBOW, POSE.RIGHT_ELBOW],
  [POSE.LEFT_WRIST, POSE.RIGHT_WRIST],
  [POSE.LEFT_HIP, POSE.RIGHT_HIP],
].map(([a, b]) => [poseSlot(a), poseSlot(b)] as [number, number]);

/**
 * A one-handed sign made with the LEFT hand: the left hand is seen clearly more often than the right,
 * and the right hand in under a third of the frames. Two-handed signs are not (both hands sign). The
 * importers mirror such recordings so the library is right-handed (datasets/aslSigns.rightDominant),
 * and the recognizer shows the network the mirror image of such a sign (recognizer.ts).
 */
export function isLeftHanded(sequence: Sequence): boolean {
  let left = 0;
  let right = 0;
  for (let i = 0; i < sequence.frameCount; i += 1) {
    if (sequence.frames[i * FRAME_STRIDE + FIELD.LEFT_PRESENT] > 0.5) left += 1;
    if (sequence.frames[i * FRAME_STRIDE + FIELD.RIGHT_PRESENT] > 0.5) right += 1;
  }
  const n = Math.max(1, sequence.frameCount);
  return left > right * 1.5 && right / n < 0.35;
}

/**
 * The same movement made with the other hand (how a left-handed signer signs): x → 1 − x, the hands
 * swap slots, and left/right body points swap.
 */
export function mirrorSequence(sequence: Sequence): Sequence {
  const { frameCount } = sequence;
  const source = sequence.frames;
  const out = new Float32Array(source.length);
  for (let i = 0; i < frameCount; i += 1) {
    const base = i * FRAME_STRIDE;
    out[base + FIELD.TIME] = source[base + FIELD.TIME];
    out[base + FIELD.LEFT_PRESENT] = source[base + FIELD.RIGHT_PRESENT];
    out[base + FIELD.RIGHT_PRESENT] = source[base + FIELD.LEFT_PRESENT];
    out[base + FIELD.POSE_PRESENT] = source[base + FIELD.POSE_PRESENT];
    for (const [from, to] of [[FIELD.LEFT, FIELD.RIGHT], [FIELD.RIGHT, FIELD.LEFT]] as const) {
      const fromPresent = source[base + (from === FIELD.LEFT ? FIELD.LEFT_PRESENT : FIELD.RIGHT_PRESENT)] > 0.5;
      for (let k = 0; k < HAND_STRIDE; k += 3) {
        out[base + to + k] = fromPresent ? 1 - source[base + from + k] : 0;
        out[base + to + k + 1] = source[base + from + k + 1];
        out[base + to + k + 2] = source[base + from + k + 2];
      }
    }
    const posePresentHere = source[base + FIELD.POSE_PRESENT] > 0.5;
    for (let slot = 0; slot < SAMPLE_POSE_POINTS.length; slot += 1) {
      const o = base + FIELD.POSE + slot * 4;
      out[o] = posePresentHere ? 1 - source[o] : 0;
      out[o + 1] = source[o + 1];
      out[o + 2] = source[o + 2];
      out[o + 3] = source[o + 3];
    }
    for (const [a, b] of MIRROR_PAIRS) {
      const oa = base + FIELD.POSE + a * 4;
      const ob = base + FIELD.POSE + b * 4;
      for (let k = 0; k < 4; k += 1) {
        const temp = out[oa + k];
        out[oa + k] = out[ob + k];
        out[ob + k] = temp;
      }
    }
  }
  return { ...sequence, frames: out };
}

/**
 * Fills gaps of up to `maxGap` frames where a hand briefly disappears in the middle of a sign
 * (fast motion, motion blur) by linear interpolation. Returns a new sequence.
 */
export function fillHandGaps(sequence: Sequence, maxGap = 4): Sequence {
  const frames = sequence.frames.slice();
  const n = sequence.frameCount;
  for (const side of ["left", "right"] as const) {
    const flag = side === "left" ? FIELD.LEFT_PRESENT : FIELD.RIGHT_PRESENT;
    let lastPresent = -1;
    for (let i = 0; i < n; i += 1) {
      if (!handPresent(frames, i, side)) continue;
      const gap = i - lastPresent - 1;
      if (lastPresent >= 0 && gap > 0 && gap <= maxGap) {
        const a = handOffset(lastPresent, side);
        const b = handOffset(i, side);
        for (let g = 1; g <= gap; g += 1) {
          const t = g / (gap + 1);
          const target = handOffset(lastPresent + g, side);
          for (let k = 0; k < HAND_STRIDE; k += 1) frames[target + k] = frames[a + k] + (frames[b + k] - frames[a + k]) * t;
          frames[(lastPresent + g) * FRAME_STRIDE + flag] = 1;
        }
      }
      lastPresent = i;
    }
  }
  return { ...sequence, frames };
}

/** Linear blend of two frames' landmark blocks into `out` (presence decided by the nearer frame). */
function blendFrames(source: Float32Array, a: number, b: number, t: number, out: Float32Array, target: number): void {
  const baseA = a * FRAME_STRIDE;
  const baseB = b * FRAME_STRIDE;
  const nearer = t < 0.5 ? baseA : baseB;
  const blocks: [number, number, number][] = [
    [FIELD.LEFT_PRESENT, FIELD.LEFT, HAND_STRIDE],
    [FIELD.RIGHT_PRESENT, FIELD.RIGHT, HAND_STRIDE],
    [FIELD.POSE_PRESENT, FIELD.POSE, SAMPLE_POSE_POINTS.length * 4],
  ];
  for (const [flag, start, length] of blocks) {
    const inA = source[baseA + flag] > 0.5;
    const inB = source[baseB + flag] > 0.5;
    const present = source[nearer + flag] > 0.5;
    out[target + flag] = present ? 1 : 0;
    if (!present) {
      out.fill(0, target + start, target + start + length);
    } else if (inA && inB) {
      for (let k = 0; k < length; k += 1) {
        const va = source[baseA + start + k];
        out[target + start + k] = va + (source[baseB + start + k] - va) * t;
      }
    } else {
      out.set(source.subarray(nearer + start, nearer + start + length), target + start);
    }
  }
}

/** Resamples a sequence to exactly `count` frames, evenly spaced in time. */
export function resampleSequence(sequence: Sequence, count: number): Sequence {
  const { frames, frameCount } = sequence;
  const out = new Float32Array(count * FRAME_STRIDE);
  if (frameCount === 0) return { ...sequence, frames: out, frameCount: count };
  const t0 = frameTime(frames, 0);
  const duration = frameTime(frames, frameCount - 1) - t0;
  let i = 0;
  for (let k = 0; k < count; k += 1) {
    const target = k * FRAME_STRIDE;
    const t = t0 + (count > 1 ? (duration * k) / (count - 1) : 0);
    while (i + 1 < frameCount - 1 && frameTime(frames, i + 1) < t) i += 1;
    const j = Math.min(i + 1, frameCount - 1);
    const ta = frameTime(frames, i);
    const tb = frameTime(frames, j);
    const alpha = tb > ta ? Math.min(1, Math.max(0, (t - ta) / (tb - ta))) : 0;
    blendFrames(frames, i, j, alpha, out, target);
    out[target + FIELD.TIME] = t - t0;
  }
  return { ...sequence, frames: out, frameCount: count };
}

/** Keeps the frames between two fractions of the duration (used for boundary variants and crops). */
export function cropSequence(sequence: Sequence, startFraction: number, endFraction: number): Sequence {
  const { frames, frameCount } = sequence;
  if (frameCount < 6 || (startFraction <= 0 && endFraction <= 0)) return sequence;
  const t0 = frameTime(frames, 0);
  const duration = frameTime(frames, frameCount - 1) - t0;
  const from = t0 + duration * startFraction;
  const to = t0 + duration * (1 - endFraction);
  let first = 0;
  while (first < frameCount - 1 && frameTime(frames, first) < from) first += 1;
  let last = frameCount - 1;
  while (last > first && frameTime(frames, last) > to) last -= 1;
  if (last - first + 1 < 4) return sequence;
  return { ...sequence, frames: frames.slice(first * FRAME_STRIDE, (last + 1) * FRAME_STRIDE), frameCount: last - first + 1 };
}

export interface BodyReference {
  /** Chest centre in aspect-correct units (x × width/height). */
  cx: number;
  cy: number;
  /** Shoulder width (same units). */
  scale: number;
  /** Nose in body coordinates. */
  noseX: number;
  noseY: number;
  /** No shoulders were in view: the body was placed from the hands (see NO_BODY_WRIST). */
  fromHands: boolean;
}

const SHOULDER_VISIBILITY = 0.5;

/**
 * Palm length (wrist → middle-finger knuckle) in shoulder widths: median 0.27 over 11,714 frames of the
 * Rerun Set that show a body (10% 0.19, 90% 0.35). Gives the body scale when only hands are in view.
 */
export const PALM_PER_SHOULDER = 0.27;

/**
 * Where the wrist of a hand recorded WITHOUT a body is placed, in body units (x away from the chest
 * towards the signing hand's side, y down from the shoulder line): beside the shoulder and a little
 * below it, where one hand signs and fingerspells. Measured with a body in view: the dominant wrist sits
 * at x 0.54, y 0.12 (median, Rerun Set words) and x 0.61, y 0.23 (median, 60 WLASL letter clips; a local
 * check only, nothing from WLASL ships). Before this, such hands sat at the chest centre, where nobody
 * fingerspells, so letter pictures did not look like live fingerspelling.
 */
export const NO_BODY_WRIST = { x: 0.6, y: 0.2 } as const;

/**
 * The body frame for a whole sign: average chest centre and shoulder width over the frames where the
 * shoulders are visible. Without shoulders, falls back to the hands: scale from palm size, and the body
 * placed so one hand sits at NO_BODY_WRIST on its own side (two hands: centred, at the same height), so
 * a sign is still recognized when the body is out of view (e.g. the alphabet pictures, close crops).
 */
export function sequenceBody(sequence: Sequence): BodyReference {
  const { frames, frameCount, width, height } = sequence;
  const aspect = height > 0 ? width / height : 16 / 9;
  const ls = poseSlot(POSE.LEFT_SHOULDER);
  const rs = poseSlot(POSE.RIGHT_SHOULDER);
  const nose = poseSlot(POSE.NOSE);
  let cx = 0;
  let cy = 0;
  let scale = 0;
  let n = 0;
  let noseX = 0;
  let noseY = 0;
  let noseN = 0;
  for (let i = 0; i < frameCount; i += 1) {
    if (!posePresent(frames, i)) continue;
    const l = poseOffset(i, ls);
    const r = poseOffset(i, rs);
    if (Math.min(frames[l + 3], frames[r + 3]) >= SHOULDER_VISIBILITY) {
      const lx = frames[l] * aspect;
      const rx = frames[r] * aspect;
      const width = Math.hypot(lx - rx, frames[l + 1] - frames[r + 1]);
      if (width > 1e-3) {
        cx += (lx + rx) / 2;
        cy += (frames[l + 1] + frames[r + 1]) / 2;
        scale += width;
        n += 1;
      }
    }
    const o = poseOffset(i, nose);
    if (frames[o + 3] >= SHOULDER_VISIBILITY) {
      noseX += frames[o] * aspect;
      noseY += frames[o + 1];
      noseN += 1;
    }
  }
  let body: { cx: number; cy: number; scale: number };
  if (n > 0) {
    body = { cx: cx / n, cy: cy / n, scale: scale / n };
  } else {
    // No shoulders: scale from palm size, wrists placed where one hand signs (see NO_BODY_WRIST).
    const wrists = { left: { x: 0, y: 0, n: 0 }, right: { x: 0, y: 0, n: 0 } };
    let size = 0;
    let m = 0;
    for (let i = 0; i < frameCount; i += 1) {
      for (const side of ["left", "right"] as const) {
        if (!handPresent(frames, i, side)) continue;
        const o = handOffset(i, side);
        wrists[side].x += frames[o] * aspect;
        wrists[side].y += frames[o + 1];
        wrists[side].n += 1;
        size += Math.hypot((frames[o + 27] - frames[o]) * aspect, frames[o + 28] - frames[o + 1]);
        m += 1;
      }
    }
    if (m === 0) {
      body = { cx: aspect / 2, cy: 0.5, scale: 0.4 };
    } else {
      const scale = Math.max(1e-3, size / m / PALM_PER_SHOULDER);
      const { left, right } = wrists;
      const mean = (w: { x: number; y: number; n: number }) => ({ x: w.x / w.n, y: w.y / w.n });
      // The camera is not mirrored: the signer's right hand is on the image's left (smaller x).
      const shift = NO_BODY_WRIST.x * scale;
      const place =
        left.n === 0
          ? { x: mean(right).x + shift, y: mean(right).y }
          : right.n === 0
            ? { x: mean(left).x - shift, y: mean(left).y }
            : { x: (mean(left).x + mean(right).x) / 2, y: (mean(left).y + mean(right).y) / 2 };
      body = { cx: place.x, cy: place.y - NO_BODY_WRIST.y * scale, scale };
    }
  }
  return {
    ...body,
    noseX: noseN > 0 ? (noseX / noseN - body.cx) / body.scale : 0,
    noseY: noseN > 0 ? (noseY / noseN - body.cy) / body.scale : -0.9,
    fromHands: n === 0,
  };
}
