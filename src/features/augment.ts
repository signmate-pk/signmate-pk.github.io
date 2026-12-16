/**
 * Training data augmentation: new, realistic variants of each recorded sample, so the neural network
 * learns the sign rather than one exact recording. Applied to raw landmarks before feature extraction.
 *
 *   mirroring     the same sign by a left-handed signer
 *   scaling       larger/smaller signing, nearer/further person
 *   rotation      slightly tilted camera or body
 *   jitter        landmark noise
 *   time warp     faster start / slower end and vice versa (plus small crops at both ends)
 *
 * Version 2 adds two more:
 *   frame rate    the sign as a slower laptop tracks it (fewer frames per second)
 *   hand shift    both hands a little higher, lower or to one side of the body
 */
import { HAND_STRIDE } from "../tracking/types";
import { FIELD, FRAME_STRIDE, SAMPLE_POSE_POINTS } from "../training/sampleFormat";
import { cropSequence, mirrorSequence, sequenceBody, type Sequence } from "./sequence";

export interface AugmentOptions {
  mirror: boolean;
  /** Radians. */
  rotation: number;
  scale: number;
  /** Landmark noise (standard deviation, image units). */
  jitter: number;
  /** −1..1: strength and direction of the time warp. */
  warp: number;
  cropStart: number;
  cropEnd: number;
  /** Frames per second to thin the recording to (if it ran faster); absent = as recorded. */
  frameRate?: number;
  /** Offset of both hands (not the body), in shoulder widths: [x, y]; absent = none. */
  handShift?: [number, number];
}

/** The augmentation set training uses (model.ts TrainOptions.augmentation). */
export type AugmentVersion = 1 | 2;

/** Version 2: share of examples thinned to a lower frame rate, and the range of that rate. */
const FRAME_RATE_PROBABILITY = 0.5;
const FRAME_RATE_RANGE: [number, number] = [6, 15];
/** Version 2: largest hand shift, in shoulder widths. */
const HAND_SHIFT = 0.08;

/**
 * Keeps frames at least 1/fps apart (the first and the last always), as a laptop tracking at that
 * rate would have produced. Recordings already at or below the rate, or too short, are kept as they are.
 */
export function thinToFrameRate(sequence: Sequence, fps: number): Sequence {
  const { frames, frameCount } = sequence;
  if (frameCount < 6 || fps <= 0) return sequence;
  const duration = frames[(frameCount - 1) * FRAME_STRIDE + FIELD.TIME] - frames[FIELD.TIME];
  if (duration <= 0 || ((frameCount - 1) * 1000) / duration <= fps) return sequence;
  const step = 1000 / fps;
  const keep: number[] = [0];
  for (let i = 1; i < frameCount - 1; i += 1) {
    if (frames[i * FRAME_STRIDE + FIELD.TIME] - frames[keep[keep.length - 1] * FRAME_STRIDE + FIELD.TIME] >= step) keep.push(i);
  }
  keep.push(frameCount - 1);
  if (keep.length < 4) return sequence;
  const out = new Float32Array(keep.length * FRAME_STRIDE);
  keep.forEach((index, k) => out.set(frames.subarray(index * FRAME_STRIDE, (index + 1) * FRAME_STRIDE), k * FRAME_STRIDE));
  return { ...sequence, frames: out, frameCount: keep.length };
}

/** Small, fast, seedable random generator (deterministic tests and reproducible training). */
export function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function gaussian(random: () => number): number {
  const u = Math.max(1e-12, random());
  return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * random());
}

export function randomAugment(random: () => number, mirrorProbability = 0.3, version: AugmentVersion = 1): AugmentOptions {
  const options: AugmentOptions = {
    mirror: random() < mirrorProbability,
    rotation: (random() * 2 - 1) * ((10 * Math.PI) / 180),
    scale: 1 + (random() * 2 - 1) * 0.12,
    jitter: random() * 0.004,
    warp: random() * 2 - 1,
    cropStart: random() * 0.1,
    cropEnd: random() * 0.1,
  };
  if (version === 1) return options;
  const thin = random() < FRAME_RATE_PROBABILITY;
  const rate = FRAME_RATE_RANGE[0] + random() * (FRAME_RATE_RANGE[1] - FRAME_RATE_RANGE[0]);
  const shift: [number, number] = [(random() * 2 - 1) * HAND_SHIFT, (random() * 2 - 1) * HAND_SHIFT];
  return { ...options, ...(thin ? { frameRate: rate } : {}), handShift: shift };
}

export function augmentSequence(sequence: Sequence, options: AugmentOptions, random: () => number): Sequence {
  let current = options.mirror ? mirrorSequence(sequence) : sequence;
  current = cropSequence(current, options.cropStart, options.cropEnd);
  if (options.frameRate !== undefined) current = thinToFrameRate(current, options.frameRate);
  const frames = current.frames.slice();
  const n = current.frameCount;
  const aspect = current.height > 0 ? current.width / current.height : 16 / 9;
  const body = sequenceBody(current);
  const cos = Math.cos(options.rotation) * options.scale;
  const sin = Math.sin(options.rotation) * options.scale;
  // Hand shift in aspect-correct units (body.scale is the shoulder width).
  const shiftX = (options.handShift?.[0] ?? 0) * body.scale;
  const shiftY = (options.handShift?.[1] ?? 0) * body.scale;

  // Rotate and scale every landmark around the chest (aspect-correct), add noise to the hands.
  const transform = (offset: number, noise: number, dx = 0, dy = 0) => {
    const x = frames[offset] * aspect - body.cx + dx;
    const y = frames[offset + 1] - body.cy + dy;
    frames[offset] = (body.cx + x * cos - y * sin) / aspect + noise * gaussian(random);
    frames[offset + 1] = body.cy + x * sin + y * cos + noise * gaussian(random);
    frames[offset + 2] *= options.scale;
  };
  const t0 = frames[FIELD.TIME];
  const duration = n > 1 ? frames[(n - 1) * FRAME_STRIDE + FIELD.TIME] - t0 : 0;
  for (let i = 0; i < n; i += 1) {
    const base = i * FRAME_STRIDE;
    for (const [flag, field] of [[FIELD.LEFT_PRESENT, FIELD.LEFT], [FIELD.RIGHT_PRESENT, FIELD.RIGHT]] as const) {
      if (frames[base + flag] < 0.5) continue;
      for (let k = 0; k < HAND_STRIDE; k += 3) transform(base + field + k, options.jitter, shiftX, shiftY);
    }
    if (frames[base + FIELD.POSE_PRESENT] > 0.5) {
      for (let slot = 0; slot < SAMPLE_POSE_POINTS.length; slot += 1) transform(base + FIELD.POSE + slot * 4, options.jitter / 2);
    }
    // Monotonic time warp: t' = t + w·0.12·D·sin(π t / D).
    if (duration > 0) {
      const t = frames[base + FIELD.TIME] - t0;
      frames[base + FIELD.TIME] = t + options.warp * 0.12 * duration * Math.sin((Math.PI * t) / duration);
    }
  }
  return { ...current, frames };
}
