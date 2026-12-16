/**
 * Replays a stored recording through live recognition's sign detection (activity.ts + segmenter.ts),
 * to see which piece of it the Translate screen would classify. A stored recording is a 2-second
 * capture trimmed only where the hands were down (sampleQuality.ts), so it can hold still moments that
 * live detection cuts away: the same sign can then look different live and on record.
 */
import type { Sequence } from "../features/sequence";
import { HAND_STRIDE } from "../tracking/types";
import { FIELD, FRAME_STRIDE } from "../training/sampleFormat";
import { ActivityTracker, activityFrameOf, emptyActivityFrame, LIVE_SPEED_POINT, RAISED_LIMIT, type SpeedPoint } from "./activity";
import { DEFAULT_SEGMENTER, MIN_SIGN_FRAMES, Segmenter, type SegmentEnd, type SegmenterOptions } from "./segmenter";
import { sliceSequence } from "./signCore";

/** [presence flag, first field, length] of each hand in a packed frame. */
const HAND_FIELDS: readonly [number, number, number][] = [
  [FIELD.LEFT_PRESENT, FIELD.LEFT, HAND_STRIDE],
  [FIELD.RIGHT_PRESENT, FIELD.RIGHT, HAND_STRIDE],
];

export interface ReplaySegment {
  /** Frames of the original recording (without the rest padding), first and last. */
  first: number;
  last: number;
  reason: SegmentEnd;
  /** The sign as live recognition would classify it (rest padding included where live keeps it). */
  sign: Sequence;
}

/**
 * The hands in the rest frames added around a recording: out of view ("absent"), lowered to the waist
 * ("low", in view), or held where the recording starts / ends ("still": no lowering at all).
 */
export type RestHands = "absent" | "low" | "still";

export interface ReplayOptions {
  /** Frames with the hands down added before and after the recording (default 6). */
  restFrames?: number;
  /** Where the hands are during those frames (default "absent"). */
  restHands?: RestHands;
  segmenter?: SegmenterOptions;
  /** Which point's speed the segmenter follows (activity.ts; default the live one). */
  speedPoint?: SpeedPoint;
}

/** Median time between frames (ms), or 100 for fewer than two frames. */
function frameInterval(sequence: Sequence): number {
  const gaps: number[] = [];
  for (let i = 1; i < sequence.frameCount; i += 1) gaps.push(sequence.frames[i * FRAME_STRIDE + FIELD.TIME] - sequence.frames[(i - 1) * FRAME_STRIDE + FIELD.TIME]);
  if (gaps.length === 0) return 100;
  gaps.sort((a, b) => a - b);
  return Math.max(1, gaps[Math.floor(gaps.length / 2)]);
}

/** How far below the chest lowered hands rest, in shoulder widths (below RAISED_LIMIT: not signing). */
const LOW_HANDS = RAISED_LIMIT + 0.4;

/**
 * The recording with `rest` frames before and after where the hands are down and the body stays as in
 * its first / last frame, as when someone raises their hands, signs and lowers them.
 */
export function withRest(sequence: Sequence, rest: number, hands: RestHands = "absent"): Sequence {
  const n = sequence.frameCount;
  if (n === 0 || rest <= 0) return sequence;
  const step = frameInterval(sequence);
  const total = n + 2 * rest;
  const frames = new Float32Array(total * FRAME_STRIDE);
  const t0 = sequence.frames[FIELD.TIME];
  const tEnd = sequence.frames[(n - 1) * FRAME_STRIDE + FIELD.TIME];
  const aspect = sequence.height > 0 ? sequence.width / sequence.height : 16 / 9;
  const scratch = emptyActivityFrame();
  const copy = (source: number, target: number, time: number, rest: boolean) => {
    const base = target * FRAME_STRIDE;
    frames.set(sequence.frames.subarray(source * FRAME_STRIDE, (source + 1) * FRAME_STRIDE), base);
    frames[base + FIELD.TIME] = time;
    if (!rest || hands === "still") return;
    if (hands === "absent") {
      for (const [flag, start, length] of HAND_FIELDS) {
        frames[base + flag] = 0;
        frames.fill(0, base + start, base + start + length);
      }
      return;
    }
    // "low": each visible hand moved straight down until its wrist is LOW_HANDS below the chest.
    const body = activityFrameOf(sequence.frames, source, aspect, scratch);
    const scale = body.body ? Math.hypot((body.leftShoulderX - body.rightShoulderX) * aspect, body.leftShoulderY - body.rightShoulderY) : 0.3;
    const chestY = body.body ? (body.leftShoulderY + body.rightShoulderY) / 2 : 0.5;
    for (const [flag, start, length] of HAND_FIELDS) {
      if (frames[base + flag] < 0.5) continue;
      const dy = chestY + LOW_HANDS * scale - frames[base + start + 1];
      for (let k = 1; k < length; k += 3) frames[base + start + k] += dy;
    }
  };
  for (let i = 0; i < rest; i += 1) copy(0, i, (i - rest) * step, true);
  for (let i = 0; i < n; i += 1) copy(i, rest + i, sequence.frames[i * FRAME_STRIDE + FIELD.TIME] - t0, false);
  for (let i = 0; i < rest; i += 1) copy(n - 1, rest + n + i, tEnd - t0 + (i + 1) * step, true);
  // Times start at 0, as in a stored recording.
  const first = frames[FIELD.TIME];
  for (let i = 0; i < total; i += 1) frames[i * FRAME_STRIDE + FIELD.TIME] -= first;
  return { ...sequence, frames, frameCount: total };
}

/** The signs live recognition would classify in this recording, in order. */
export function replaySegments(sequence: Sequence, options: ReplayOptions = {}): ReplaySegment[] {
  const rest = options.restFrames ?? 6;
  const stream = withRest(sequence, rest, options.restHands ?? "absent");
  const aspect = stream.height > 0 ? stream.width / stream.height : 16 / 9;
  const tracker = new ActivityTracker(options.speedPoint ?? LIVE_SPEED_POINT);
  const segmenter = new Segmenter(options.segmenter ?? DEFAULT_SEGMENTER);
  const scratch = emptyActivityFrame();
  const out: ReplaySegment[] = [];
  for (let index = 0; index < stream.frameCount; index += 1) {
    const event = segmenter.push(index, tracker.step(activityFrameOf(stream.frames, index, aspect, scratch)));
    if (event?.type !== "end") continue;
    const to = Math.min(event.endIndex, stream.frameCount - 1);
    if (to - event.startIndex + 1 < MIN_SIGN_FRAMES) continue;
    out.push({
      first: Math.max(0, event.startIndex - rest),
      last: Math.min(sequence.frameCount - 1, to - rest),
      reason: event.reason,
      sign: sliceSequence(stream, event.startIndex, to),
    });
  }
  return out;
}
