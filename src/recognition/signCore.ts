/**
 * The core of a sign: the stretch where the hands are raised and moving. Leading and trailing frames
 * where no hand is raised, or where the raised hands are held still, are dropped (a few margin frames
 * are kept). Applied in the same way to stored recordings and to live signs, so both are compared from
 * the same start to the same end: a recording that holds still before the sign, or a live sign that
 * includes the hands coming up, no longer looks different from the same sign made without.
 */
import type { Sequence } from "../features/sequence";
import { FIELD, FRAME_STRIDE } from "../training/sampleFormat";
import { ActivityTracker, activityFrameOf, emptyActivityFrame, type SpeedPoint } from "./activity";
import { DEFAULT_SIGN_CORE } from "../config/engine";

export interface SignCoreOptions {
  /** Below this hand speed (shoulder widths per second) a raised hand counts as held still. */
  stillSpeed: number;
  /** Frames kept on each side of the moving stretch. */
  marginFrames: number;
  /** A moving stretch shorter than this is not trusted: the sign is kept whole (a held sign). */
  minMs: number;
  speedPoint: SpeedPoint;
}

/**
 * Measured on the live replay of the owner's 123 recordings (Stage 4, with DEFAULT_SEGMENTER): without
 * the core 39/123 right; with it 93/123 (hands out of view between signs) and 102/123 (hands lowered
 * in view), 0 wrong. Whole recordings: 113/123 (was 117). A still speed of 0.15 lost 3–5 more.
 * The values live in config/engine.ts.
 */
export { DEFAULT_SIGN_CORE };

/** Frames [from, to] of a sequence, with times relative to the first (as live.ts extracts a sign). */
export function sliceSequence(sequence: Sequence, from: number, to: number): Sequence {
  const frames = sequence.frames.slice(from * FRAME_STRIDE, (to + 1) * FRAME_STRIDE);
  const count = to - from + 1;
  const t0 = frames[FIELD.TIME];
  for (let i = 0; i < count; i += 1) frames[i * FRAME_STRIDE + FIELD.TIME] -= t0;
  return { ...sequence, frames, frameCount: count };
}

/** [first, last] frame of the core, or null when the sign should be kept whole. */
export function signCoreRange(sequence: Sequence, options: SignCoreOptions = DEFAULT_SIGN_CORE): [number, number] | null {
  const n = sequence.frameCount;
  if (n < 4) return null;
  const aspect = sequence.height > 0 ? sequence.width / sequence.height : 16 / 9;
  const tracker = new ActivityTracker(options.speedPoint);
  const scratch = emptyActivityFrame();
  let first = -1;
  let last = -1;
  const raised: boolean[] = [];
  for (let i = 0; i < n; i += 1) {
    const activity = tracker.step(activityFrameOf(sequence.frames, i, aspect, scratch));
    raised.push(activity.raised > 0);
    // Movement of hands raised in this frame and the one before (not the hands coming up or going
    // down). It is the movement from frame i - 1: the motion began one frame earlier.
    if (tracker.rawRaisedSpeed >= options.stillSpeed) {
      if (first < 0) first = i - 1;
      last = i;
    }
  }
  if (first < 0) return null;
  const time = (i: number) => sequence.frames[i * FRAME_STRIDE + FIELD.TIME];
  if (time(last) - time(first) < options.minMs) return null;
  // Margin frames only where the hands are still raised.
  let from = first;
  while (from > 0 && first - from < options.marginFrames && raised[from - 1]) from -= 1;
  let to = last;
  while (to < n - 1 && to - last < options.marginFrames && raised[to + 1]) to += 1;
  return from === 0 && to === n - 1 ? null : [from, to];
}

/** The sign's core (see the file comment), or the sign itself when it has no clear moving stretch. */
export function signCore(sequence: Sequence, options: SignCoreOptions = DEFAULT_SIGN_CORE): Sequence {
  const range = signCoreRange(sequence, options);
  return range ? sliceSequence(sequence, range[0], range[1]) : sequence;
}
