/**
 * Body-relative normalization: the foundation of signer-independent recognition.
 *
 * Raw landmark positions depend on where the person stands and how far they are from the camera.
 * Re-expressing every point relative to the chest (shoulder midpoint) and in units of shoulder width
 * makes the same sign produce the same numbers for a tall or short person, near or far, left or right
 * in the picture.
 *
 * Body coordinates (bx, by): origin at the chest, 1 unit = shoulder width, x towards the image's
 * right (= the person's LEFT in an unmirrored camera frame), y downwards.
 */
import { POSE } from "../tracking/landmarks";

export interface BodyFrame {
  valid: boolean;
  /** Chest centre in aspect-corrected image units (x multiplied by width/height). */
  cx: number;
  cy: number;
  /** Shoulder width in the same units. */
  scale: number;
}

/** Shoulders less visible than this (MediaPipe visibility) do not define a body frame. */
export const MIN_SHOULDER_VISIBILITY = 0.5;

export function createBodyFrame(): BodyFrame {
  return { valid: false, cx: 0, cy: 0, scale: 1 };
}

/** Reads the shoulders from a pose array (33 × x,y,z,visibility). */
export function computeBodyFrame(pose: Float32Array, aspect: number, out: BodyFrame = createBodyFrame()): BodyFrame {
  const l = POSE.LEFT_SHOULDER * 4;
  const r = POSE.RIGHT_SHOULDER * 4;
  const lx = pose[l] * aspect;
  const ly = pose[l + 1];
  const rx = pose[r] * aspect;
  const ry = pose[r + 1];
  const scale = Math.hypot(lx - rx, ly - ry);
  out.cx = (lx + rx) / 2;
  out.cy = (ly + ry) / 2;
  out.scale = scale;
  out.valid = Math.min(pose[l + 3], pose[r + 3]) >= MIN_SHOULDER_VISIBILITY && scale > 1e-3;
  return out;
}

/**
 * Converts `count` points (stride floats each, x and y first) from image coordinates to body
 * coordinates, writing (bx, by) pairs into `out`. Returns `out`.
 */
export function toBodyCoordinates(
  points: ArrayLike<number>,
  count: number,
  stride: number,
  body: BodyFrame,
  aspect: number,
  out: Float32Array,
): Float32Array {
  const inv = 1 / body.scale;
  for (let i = 0; i < count; i += 1) {
    const x = points[i * stride] * aspect;
    const y = points[i * stride + 1];
    out[i * 2] = (x - body.cx) * inv;
    out[i * 2 + 1] = (y - body.cy) * inv;
  }
  return out;
}
