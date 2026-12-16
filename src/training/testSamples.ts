/** Builders for synthetic recordings used by the unit tests (no camera needed). */
import { POSE } from "../tracking/landmarks";
import { createFrame, HAND_POINTS, type TrackingFrame } from "../tracking/types";
import { FRAME_STRIDE, packFrame } from "./sampleFormat";
import type { RawCapture } from "./sampleQuality";

export interface SyntheticOptions {
  frames: number;
  fps?: number;
  width?: number;
  height?: number;
  /** Wrist position of each hand per frame, or null when the hand is not visible. */
  left?: (i: number) => [number, number] | null;
  right?: (i: number) => [number, number] | null;
  /** Shoulders: centre y, half width (image x units). null = no person. */
  body?: { y: number; halfWidth: number } | null;
  luminance?: number | null;
}

function placeHand(frame: TrackingFrame, side: "left" | "right", position: [number, number] | null): void {
  const hand = frame[side];
  hand.present = position !== null;
  if (!position) return;
  hand.score = 0.95;
  for (let p = 0; p < HAND_POINTS; p += 1) {
    // A small fan of points above the wrist, roughly hand-shaped.
    hand.points[p * 3] = position[0] + ((p % 5) - 2) * 0.008;
    hand.points[p * 3 + 1] = position[1] - Math.floor(p / 5) * 0.012;
    hand.points[p * 3 + 2] = 0;
  }
}

export function syntheticCapture(options: SyntheticOptions): RawCapture {
  const { frames, fps = 30, width = 1280, height = 720, body = { y: 0.75, halfWidth: 0.12 } } = options;
  const buffer = new Float32Array(frames * FRAME_STRIDE);
  const frame = createFrame();
  frame.width = width;
  frame.height = height;
  for (let i = 0; i < frames; i += 1) {
    frame.time = 1000 + (i * 1000) / fps;
    placeHand(frame, "left", options.left?.(i) ?? null);
    placeHand(frame, "right", options.right?.(i) ?? null);
    frame.pose.present = body !== null;
    if (body) {
      const set = (index: number, x: number, y: number) => {
        frame.pose.points[index * 4] = x;
        frame.pose.points[index * 4 + 1] = y;
        frame.pose.points[index * 4 + 3] = 1;
      };
      set(POSE.LEFT_SHOULDER, 0.5 + body.halfWidth, body.y);
      set(POSE.RIGHT_SHOULDER, 0.5 - body.halfWidth, body.y);
      set(POSE.NOSE, 0.5, body.y - body.halfWidth * 2);
    }
    packFrame(frame, 1000, buffer, i);
  }
  return { frames: buffer, frameCount: frames, width, height, luminance: options.luminance ?? 120 };
}

/** A hand moving in a circle: plenty of movement. */
export const circling =
  (cx: number, cy: number, radius = 0.08) =>
  (i: number): [number, number] => [cx + radius * Math.cos(i / 4), cy + radius * Math.sin(i / 4)];

/** A hand held still. */
export const still =
  (x: number, y: number) =>
  (): [number, number] => [x, y];

/**
 * A distinct synthetic sign for word number `n` (place, size, speed and one/two hands vary with n);
 * `take` is the repetition, which shifts and stretches it slightly like a real re-recording.
 * Used to build library-sized benchmarks and tests (hundreds of words).
 */
export function syntheticSign(n: number, take: number): RawCapture {
  const cx = 0.3 + (n % 7) * 0.06;
  const cy = 0.3 + (Math.floor(n / 7) % 6) * 0.07;
  const radius = 0.03 + (Math.floor(n / 42) % 4) * 0.025;
  const speed = 3 + (n % 3) * 1.5;
  const twoHands = Math.floor(n / 168) % 2 === 1;
  const shift = take * 0.004;
  const path =
    (x0: number, y0: number) =>
    (i: number): [number, number] => [x0 + shift + radius * Math.cos(i / speed), y0 + radius * Math.sin(i / speed)];
  return syntheticCapture({ frames: 36 + take * 2, right: path(cx, cy), left: twoHands ? path(1 - cx, cy) : undefined });
}
