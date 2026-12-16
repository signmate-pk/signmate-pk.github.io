/**
 * Turns a raw 2-second capture into a stored sample: trims the idle start/end, then grades it.
 * Pure functions (no DOM), so every rule is unit-tested.
 */
import { POSE } from "../tracking/landmarks";
import { HAND_POINTS, type HandSide } from "../tracking/types";
import type { Handedness } from "../vocabulary/types";
import {
  FIELD,
  FRAME_STRIDE,
  frameTime,
  handOffset,
  handPresent,
  poseOffset,
  posePresent,
  poseSlot,
} from "./sampleFormat";

export type SampleIssue =
  | "no-hands"
  | "too-short"
  | "missing-hand"
  | "no-body"
  | "dark"
  | "little-movement"
  | "hands-out";

export const SAMPLE_ISSUE_TEXT: Record<SampleIssue, string> = {
  "no-hands": "No hands were seen",
  "too-short": "The sign was too short",
  "missing-hand": "Only one hand was seen for a two-handed sign",
  "no-body": "Shoulders were not visible, so position is less accurate",
  dark: "The picture was dark",
  "little-movement": "Very little movement (fine for a still sign)",
  "hands-out": "Hands went out of the picture",
};

export type SampleGrade = "good" | "ok" | "poor";

export interface SampleQuality {
  score: number;
  grade: SampleGrade;
  issues: SampleIssue[];
  /** Hands actually used, measured from the recording. */
  handsUsed: Handedness | "none";
  leftRatio: number;
  rightRatio: number;
  bothRatio: number;
  anyRatio: number;
  poseRatio: number;
  edgeRatio: number;
  /** Hand movement in shoulder widths (largest of the two hands). */
  movement: number;
  /** Darkest picture brightness seen during the capture (0..255), or null. */
  luminance: number | null;
}

export interface RawCapture {
  frames: Float32Array;
  frameCount: number;
  width: number;
  height: number;
  luminance: number | null;
}

export interface FinalizeOptions {
  expectedHands: Handedness;
  /** Fingerspelling letters and numbers: little movement is expected. */
  isStatic: boolean;
}

export interface FinalizedSample {
  accepted: boolean;
  frames: Float32Array;
  frameCount: number;
  durationMs: number;
  fps: number;
  width: number;
  height: number;
  quality: SampleQuality;
}

const MARGIN_FRAMES = 3;
const MIN_SIGN_MS = 300;
const TWO_HANDS_RATIO = 0.6;
const EDGE_MARGIN = 0.012;
const DARK_LUMINANCE = 50;
const LITTLE_MOVEMENT = 0.25;
/** Below this many shoulder widths under the shoulders a hand counts as resting, not signing. */
const REST_DEPTH = 1.6;
const SHOULDER_VISIBILITY = 0.5;
const PENALTY: Partial<Record<SampleIssue, number>> = {
  "missing-hand": 35,
  "no-body": 20,
  dark: 15,
  "little-movement": 15,
  "hands-out": 15,
};

interface Body {
  valid: boolean;
  cx: number;
  cy: number;
  scale: number;
}

/** Average chest centre and shoulder width over the capture (the person barely moves in 2 s). */
export function averageBody(frames: Float32Array, frameCount: number, aspect: number): Body {
  const leftSlot = poseSlot(POSE.LEFT_SHOULDER);
  const rightSlot = poseSlot(POSE.RIGHT_SHOULDER);
  let cx = 0;
  let cy = 0;
  let scale = 0;
  let n = 0;
  for (let i = 0; i < frameCount; i += 1) {
    if (!posePresent(frames, i)) continue;
    const l = poseOffset(i, leftSlot);
    const r = poseOffset(i, rightSlot);
    if (Math.min(frames[l + 3], frames[r + 3]) < SHOULDER_VISIBILITY) continue;
    const lx = frames[l] * aspect;
    const rx = frames[r] * aspect;
    const width = Math.hypot(lx - rx, frames[l + 1] - frames[r + 1]);
    if (width < 1e-3) continue;
    cx += (lx + rx) / 2;
    cy += (frames[l + 1] + frames[r + 1]) / 2;
    scale += width;
    n += 1;
  }
  return n > 0 ? { valid: true, cx: cx / n, cy: cy / n, scale: scale / n } : { valid: false, cx: 0, cy: 0, scale: 1 };
}

/** Typical hand size (wrist → middle knuckle) in aspect-correct units; ≈0.4 shoulder widths. */
function averageHandSize(frames: Float32Array, frameCount: number, aspect: number): number {
  let total = 0;
  let n = 0;
  for (let i = 0; i < frameCount; i += 1) {
    for (const side of ["left", "right"] as const) {
      if (!handPresent(frames, i, side)) continue;
      const o = handOffset(i, side);
      total += Math.hypot((frames[o + 27] - frames[o]) * aspect, frames[o + 28] - frames[o + 1]);
      n += 1;
    }
  }
  return n > 0 ? total / n : 0.1;
}

/** Present and raised into signing space (a hand resting at the waist does not count). */
function handInUse(frames: Float32Array, index: number, side: HandSide, body: Body): boolean {
  if (!handPresent(frames, index, side)) return false;
  if (!body.valid) return true;
  const wristY = frames[handOffset(index, side) + 1];
  return (wristY - body.cy) / body.scale < REST_DEPTH;
}

function touchesEdge(frames: Float32Array, index: number, side: HandSide): boolean {
  const o = handOffset(index, side);
  for (let p = 0; p < HAND_POINTS; p += 1) {
    const x = frames[o + p * 3];
    const y = frames[o + p * 3 + 1];
    if (x < EDGE_MARGIN || x > 1 - EDGE_MARGIN || y < EDGE_MARGIN || y > 1 - EDGE_MARGIN) return true;
  }
  return false;
}

/** Path length of the hand's mean point (translation + finger motion), in shoulder widths. */
function handMovement(frames: Float32Array, frameCount: number, side: HandSide, aspect: number, scale: number): number {
  let total = 0;
  let previous = -1;
  for (let i = 0; i < frameCount; i += 1) {
    if (!handPresent(frames, i, side)) {
      previous = -1;
      continue;
    }
    if (previous >= 0) {
      const a = handOffset(previous, side);
      const b = handOffset(i, side);
      let step = 0;
      for (let p = 0; p < HAND_POINTS; p += 1) {
        step += Math.hypot((frames[b + p * 3] - frames[a + p * 3]) * aspect, frames[b + p * 3 + 1] - frames[a + p * 3 + 1]);
      }
      total += step / HAND_POINTS;
    }
    previous = i;
  }
  return total / scale;
}

export function gradeOf(score: number): SampleGrade {
  if (score >= 80) return "good";
  if (score >= 55) return "ok";
  return "poor";
}

/** Trims the idle start and end of a capture and grades what is left. */
export function finalizeCapture(capture: RawCapture, options: FinalizeOptions): FinalizedSample {
  const { frames, frameCount, width, height } = capture;
  const aspect = height > 0 ? width / height : 16 / 9;
  const body = averageBody(frames, frameCount, aspect);

  let first = -1;
  let last = -1;
  for (let i = 0; i < frameCount; i += 1) {
    if (handInUse(frames, i, "left", body) || handInUse(frames, i, "right", body)) {
      if (first < 0) first = i;
      last = i;
    }
  }

  const emptyQuality = (issue: SampleIssue): SampleQuality => ({
    score: 0,
    grade: "poor",
    issues: [issue],
    handsUsed: "none",
    leftRatio: 0,
    rightRatio: 0,
    bothRatio: 0,
    anyRatio: 0,
    poseRatio: 0,
    edgeRatio: 0,
    movement: 0,
    luminance: capture.luminance,
  });
  const rejected = (issue: SampleIssue): FinalizedSample => ({
    accepted: false,
    frames: new Float32Array(0),
    frameCount: 0,
    durationMs: 0,
    fps: 0,
    width,
    height,
    quality: emptyQuality(issue),
  });

  if (first < 0) return rejected("no-hands");
  if (frameTime(frames, last) - frameTime(frames, first) < MIN_SIGN_MS) return rejected("too-short");

  const start = Math.max(0, first - MARGIN_FRAMES);
  const end = Math.min(frameCount - 1, last + MARGIN_FRAMES);
  const kept = end - start + 1;
  const out = frames.slice(start * FRAME_STRIDE, (end + 1) * FRAME_STRIDE);
  const t0 = out[FIELD.TIME];
  for (let i = 0; i < kept; i += 1) out[i * FRAME_STRIDE + FIELD.TIME] -= t0;
  const durationMs = out[(kept - 1) * FRAME_STRIDE + FIELD.TIME];

  let left = 0;
  let right = 0;
  let both = 0;
  let any = 0;
  let pose = 0;
  let edge = 0;
  for (let i = 0; i < kept; i += 1) {
    const l = handInUse(out, i, "left", body);
    const r = handInUse(out, i, "right", body);
    if (l) left += 1;
    if (r) right += 1;
    if (l && r) both += 1;
    if (l || r) any += 1;
    if (posePresent(out, i)) pose += 1;
    if ((handPresent(out, i, "left") && touchesEdge(out, i, "left")) || (handPresent(out, i, "right") && touchesEdge(out, i, "right"))) {
      edge += 1;
    }
  }
  const scale = body.valid ? body.scale : averageHandSize(out, kept, aspect) / 0.4;
  const movement = Math.max(handMovement(out, kept, "left", aspect, scale), handMovement(out, kept, "right", aspect, scale));

  const quality: SampleQuality = {
    score: 100,
    grade: "good",
    issues: [],
    handsUsed: both / kept >= TWO_HANDS_RATIO ? "two" : "one",
    leftRatio: left / kept,
    rightRatio: right / kept,
    bothRatio: both / kept,
    anyRatio: any / kept,
    poseRatio: pose / kept,
    edgeRatio: edge / kept,
    movement,
    luminance: capture.luminance,
  };
  if (options.expectedHands === "two" && quality.bothRatio < TWO_HANDS_RATIO) quality.issues.push("missing-hand");
  if (quality.poseRatio < 0.5) quality.issues.push("no-body");
  if (capture.luminance !== null && capture.luminance < DARK_LUMINANCE) quality.issues.push("dark");
  if (!options.isStatic && movement < LITTLE_MOVEMENT) quality.issues.push("little-movement");
  if (quality.edgeRatio > 0.25) quality.issues.push("hands-out");
  quality.score = Math.max(0, 100 - quality.issues.reduce((sum, issue) => sum + (PENALTY[issue] ?? 0), 0));
  quality.grade = gradeOf(quality.score);

  return {
    accepted: true,
    frames: out,
    frameCount: kept,
    durationMs,
    fps: durationMs > 0 ? ((kept - 1) * 1000) / durationMs : 0,
    width,
    height,
    quality,
  };
}
