/**
 * Replays a recorded sample as a skeleton in body coordinates. All frames are normalized once when the
 * sample is set, so each drawn frame is just a few lines.
 */
import { averageBody } from "../training/sampleQuality";
import {
  decodeFrames,
  FRAME_STRIDE,
  frameTime,
  handOffset,
  handPresent,
  poseOffset,
  posePresent,
  poseSlot,
  SAMPLE_POSE_POINTS,
} from "../training/sampleFormat";
import type { SampleRecord } from "../storage/types";
import { HAND_COLORS } from "../tracking/overlay";
import { POSE } from "../tracking/landmarks";
import { HAND_POINTS } from "../tracking/types";
import { bodyLayout, drawBodyGrid, drawBodyHand, drawBodyOutline } from "./bodyView";

const HAND_FLOATS = HAND_POINTS * 2;
const POSE_FLOATS = SAMPLE_POSE_POINTS.length * 2;
const MIN_VISIBILITY = 0.5;

export interface PreparedSample {
  frameCount: number;
  /** Frame times (ms from the start). */
  times: Float32Array;
  /** Per frame: left hand (42), right hand (42), pose slots (30), all in body coordinates. */
  body: Float32Array;
  left: Uint8Array;
  right: Uint8Array;
  pose: Uint8Array;
  poseVisible: Uint8Array;
  durationMs: number;
}

const PER_FRAME = HAND_FLOATS * 2 + POSE_FLOATS;

/** Decodes a stored sample and converts every frame to body coordinates. */
export function prepareSample(sample: SampleRecord): PreparedSample {
  const frames = decodeFrames(sample.data);
  const count = Math.min(sample.frameCount, Math.floor(frames.length / FRAME_STRIDE));
  const aspect = sample.height > 0 ? sample.width / sample.height : 16 / 9;
  let body = averageBody(frames, count, aspect);
  if (!body.valid) {
    // No shoulders in this sample: centre on the hands instead so the replay still fits.
    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
    for (let i = 0; i < count; i += 1) {
      for (const side of ["left", "right"] as const) {
        if (!handPresent(frames, i, side)) continue;
        const o = handOffset(i, side);
        for (let p = 0; p < HAND_POINTS; p += 1) {
          minX = Math.min(minX, frames[o + p * 3] * aspect);
          maxX = Math.max(maxX, frames[o + p * 3] * aspect);
          minY = Math.min(minY, frames[o + p * 3 + 1]);
          maxY = Math.max(maxY, frames[o + p * 3 + 1]);
        }
      }
    }
    const extent = Number.isFinite(minX) ? Math.max(maxX - minX, maxY - minY, 0.05) : 1;
    body = { valid: true, cx: (minX + maxX) / 2 || 0, cy: (minY + maxY) / 2 || 0, scale: extent / 2.5 };
  }

  const out = new Float32Array(count * PER_FRAME);
  const times = new Float32Array(count);
  const left = new Uint8Array(count);
  const right = new Uint8Array(count);
  const pose = new Uint8Array(count);
  const poseVisible = new Uint8Array(count * SAMPLE_POSE_POINTS.length);
  const toBody = (x: number, y: number, target: number) => {
    out[target] = (x * aspect - body.cx) / body.scale;
    out[target + 1] = (y - body.cy) / body.scale;
  };
  for (let i = 0; i < count; i += 1) {
    const base = i * PER_FRAME;
    times[i] = frameTime(frames, i);
    for (const [side, flags, start] of [["left", left, 0], ["right", right, HAND_FLOATS]] as const) {
      if (!handPresent(frames, i, side)) continue;
      flags[i] = 1;
      const o = handOffset(i, side);
      for (let p = 0; p < HAND_POINTS; p += 1) toBody(frames[o + p * 3], frames[o + p * 3 + 1], base + start + p * 2);
    }
    if (posePresent(frames, i)) {
      pose[i] = 1;
      for (let slot = 0; slot < SAMPLE_POSE_POINTS.length; slot += 1) {
        const o = poseOffset(i, slot);
        toBody(frames[o], frames[o + 1], base + HAND_FLOATS * 2 + slot * 2);
        poseVisible[i * SAMPLE_POSE_POINTS.length + slot] = frames[o + 3] >= MIN_VISIBILITY ? 1 : 0;
      }
    }
  }
  return { frameCount: count, times, body: out, left, right, pose, poseVisible, durationMs: count > 0 ? times[count - 1] : 0 };
}

/** Index of the frame shown at `elapsedMs` into the sample. */
export function frameAt(prepared: PreparedSample, elapsedMs: number): number {
  const { times, frameCount } = prepared;
  let index = 0;
  while (index + 1 < frameCount && times[index + 1] <= elapsedMs) index += 1;
  return index;
}

/** The most informative still frame: the middle of the frames with the most hands visible. */
export function posterFrame(prepared: PreparedSample): number {
  let best = 0;
  let bestScore = -1;
  for (let i = 0; i < prepared.frameCount; i += 1) {
    const score = prepared.left[i] + prepared.right[i] - Math.abs(i - prepared.frameCount / 2) / (prepared.frameCount + 1);
    if (score > bestScore) {
      bestScore = score;
      best = i;
    }
  }
  return best;
}

export function drawSampleFrame(canvas: HTMLCanvasElement, prepared: PreparedSample, index: number, mirror: boolean): void {
  const ctx = canvas.getContext("2d");
  if (!ctx || canvas.width === 0) return;
  const layout = bodyLayout(canvas.width, canvas.height, mirror);
  drawBodyGrid(ctx, layout, true);
  if (prepared.frameCount === 0) return;
  const i = Math.max(0, Math.min(prepared.frameCount - 1, index));
  const base = i * PER_FRAME;
  if (prepared.pose[i]) {
    const slotCount = SAMPLE_POSE_POINTS.length;
    drawBodyOutline(
      ctx,
      layout,
      (poseIndex) => {
        const slot = poseSlot(poseIndex);
        if (slot < 0 || !prepared.poseVisible[i * slotCount + slot]) return null;
        const o = base + HAND_FLOATS * 2 + slot * 2;
        return [prepared.body[o], prepared.body[o + 1]];
      },
      POSE.NOSE,
    );
  }
  if (prepared.left[i]) drawBodyHand(ctx, layout, prepared.body, base, HAND_COLORS.left);
  if (prepared.right[i]) drawBodyHand(ctx, layout, prepared.body, base + HAND_FLOATS, HAND_COLORS.right);
}
