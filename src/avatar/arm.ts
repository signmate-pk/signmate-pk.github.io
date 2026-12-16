/**
 * An arm for a recording that has hands but no body (e.g. the alphabet pictures): where the elbow goes
 * so that the upper arm and forearm reach from the shoulder to the wrist with their real lengths, the
 * elbow hanging down and a little back, as when fingerspelling. Pure, so it is unit-tested.
 *
 * Avatar space (motion.ts): chest at the origin, 1 unit = shoulder width, x to the viewer's right,
 * y up, z towards the viewer.
 */

export interface Point3 {
  x: number;
  y: number;
  z: number;
}

/**
 * Segment lengths in shoulder widths, measured on the Rerun Set (21,101 arm views with a body): the
 * 90th percentile, because an arm pointing at the camera looks shorter than it is (median 0.66 and 0.49).
 */
export const UPPER_ARM = 0.78;
export const FOREARM = 0.74;

/**
 * A relaxed arm hanging at the side, for a recording without a body where this hand is not in view
 * (an alphabet picture shows one hand). Recordings with a body show the resting arm from the pose; this
 * gives letters the same look instead of a body with one arm missing. No hand is drawn at its end, as
 * for a resting arm in a recording with a body (the hand is not in the recording).
 * The arm leans out enough to clear the torso and hangs slightly forward.
 */
export function restingArm<T extends Point3>(shoulder: Point3, outward: 1 | -1, elbowOut: T, wristOut: T): void {
  const place = (from: Point3, dx: number, dy: number, dz: number, length: number, out: T) => {
    const n = Math.hypot(dx, dy, dz);
    out.x = from.x + (dx / n) * length;
    out.y = from.y + (dy / n) * length;
    out.z = from.z + (dz / n) * length;
  };
  place(shoulder, 0.25 * outward, -1, 0, UPPER_ARM, elbowOut);
  place(elbowOut, 0.08 * outward, -1, 0.15, FOREARM, wristOut);
}

/**
 * Elbow position for a shoulder and a wrist (written into `out`). `outward` is +1 for the arm on the
 * viewer's right (the signer's left) and −1 for the other. When the wrist is out of reach the arm points
 * straight at it.
 */
export function elbowPosition<T extends Point3>(shoulder: Point3, wrist: Point3, outward: 1 | -1, out: T): T {
  const a = UPPER_ARM;
  const b = FOREARM;
  let ux = wrist.x - shoulder.x;
  let uy = wrist.y - shoulder.y;
  let uz = wrist.z - shoulder.z;
  const reach = Math.hypot(ux, uy, uz);
  if (reach < 1e-6) {
    // Wrist at the shoulder: no direction to follow; hang the upper arm straight down.
    out.x = shoulder.x;
    out.y = shoulder.y - a;
    out.z = shoulder.z;
    return out;
  }
  ux /= reach;
  uy /= reach;
  uz /= reach;
  if (reach >= a + b) {
    // Out of reach: a straight arm pointing at the wrist.
    out.x = shoulder.x + ux * a;
    out.y = shoulder.y + uy * a;
    out.z = shoulder.z + uz * a;
    return out;
  }
  // Too close for the two segments to fold that far: the nearest reachable distance.
  const d = Math.max(Math.abs(a - b) + 1e-6, reach);
  const cosine = (a * a + d * d - b * b) / (2 * a * d);
  const along = a * cosine;
  const radius = a * Math.sqrt(Math.max(0, 1 - cosine * cosine));

  // Preferred elbow direction: down, a little outward and back (behind the hand, towards the body).
  let hx = 0.3 * outward;
  let hy = -1;
  let hz = -0.3;
  // Keep only its part perpendicular to shoulder → wrist.
  const dot = hx * ux + hy * uy + hz * uz;
  hx -= dot * ux;
  hy -= dot * uy;
  hz -= dot * uz;
  let length = Math.hypot(hx, hy, hz);
  if (length < 1e-6) {
    // Shoulder → wrist points straight along the preference: any perpendicular will do.
    hx = uy;
    hy = -ux;
    hz = 0;
    length = Math.hypot(hx, hy, hz) || 1;
  }
  out.x = shoulder.x + ux * along + (hx / length) * radius;
  out.y = shoulder.y + uy * along + (hy / length) * radius;
  out.z = shoulder.z + uz * along + (hz / length) * radius;
  return out;
}
