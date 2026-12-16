/**
 * Dynamic Time Warping between two T × D feature sequences: the distance after the best alignment
 * in time, so the same sign made faster, slower, or with a pause still matches.
 * A Sakoe–Chiba band limits how far the alignment may stretch (and keeps it fast).
 */

/** Weighted squared distance between frame i of `a` and frame j of `b`. */
function frameCost(a: Float32Array, i: number, b: Float32Array, j: number, d: number, weights: Float32Array): number {
  const oa = i * d;
  const ob = j * d;
  let sum = 0;
  for (let k = 0; k < d; k += 1) {
    const diff = a[oa + k] - b[ob + k];
    sum += weights[k] * diff * diff;
  }
  return sum;
}

/** Plain squared distance (for features already multiplied by √weight: same value, less work). */
function plainCost(a: Float32Array, i: number, b: Float32Array, j: number, d: number): number {
  const oa = i * d;
  const ob = j * d;
  let sum = 0;
  for (let k = 0; k < d; k += 1) {
    const diff = a[oa + k] - b[ob + k];
    sum += diff * diff;
  }
  return sum;
}

/**
 * Plain squared distance that skips a hand absent in BOTH frames. Each frame starts with two hand
 * blocks of `block` numbers (features/extract.ts: left hand, right hand), each beginning with its
 * presence flag, and an absent hand is all zeros. So when both flags are 0, every number of that block
 * is 0 in both frames and contributes exactly nothing: the sum is the same, and a one-handed sign
 * costs about half as much to compare.
 */
function handSkippingCost(a: Float32Array, i: number, b: Float32Array, j: number, d: number, block: number): number {
  const oa = i * d;
  const ob = j * d;
  let sum = 0;
  for (let start = 0; start < 2 * block; start += block) {
    if (a[oa + start] === 0 && b[ob + start] === 0) continue;
    for (let k = start; k < start + block; k += 1) {
      const diff = a[oa + k] - b[ob + k];
      sum += diff * diff;
    }
  }
  for (let k = 2 * block; k < d; k += 1) {
    const diff = a[oa + k] - b[ob + k];
    sum += diff * diff;
  }
  return sum;
}

/**
 * Average aligned cost per step. `scratch` must hold at least 2 × (T + 1) numbers. Returns Infinity
 * early when the distance is certain to exceed `abandonAbove`. `weights` null means the features are
 * pre-scaled by √weight (the recognizer's fast path); with `handBlock` > 0 that fast path also skips
 * hands absent in both frames (see handSkippingCost; same result).
 */
export function dtwDistance(
  a: Float32Array,
  b: Float32Array,
  length: number,
  dims: number,
  weights: Float32Array | null,
  band: number,
  scratch: Float64Array,
  abandonAbove = Infinity,
  handBlock = 0,
): number {
  const width = length + 1;
  let previous = scratch.subarray(0, width);
  let current = scratch.subarray(width, 2 * width);
  previous.fill(Infinity);
  previous[0] = 0;
  const limit = abandonAbove * length * 2;
  for (let i = 1; i <= length; i += 1) {
    current.fill(Infinity);
    const from = Math.max(1, i - band);
    const to = Math.min(length, i + band);
    let rowMin = Infinity;
    for (let j = from; j <= to; j += 1) {
      const best = Math.min(previous[j], previous[j - 1], current[j - 1]);
      const value =
        best +
        (weights
          ? frameCost(a, i - 1, b, j - 1, dims, weights)
          : handBlock > 0
            ? handSkippingCost(a, i - 1, b, j - 1, dims, handBlock)
            : plainCost(a, i - 1, b, j - 1, dims));
      current[j] = value;
      if (value < rowMin) rowMin = value;
    }
    if (rowMin > limit) return Infinity;
    const swap = previous;
    previous = current;
    current = swap;
  }
  // A diagonal path has `length` steps; warped paths are longer, so normalize by 2 × length.
  return previous[length] / (2 * length);
}

/**
 * Plain frame-by-frame distance on the same scale (used for cheap pre-filtering). Returns early (a
 * value above `abandonAbove`) as soon as the running sum passes it: most templates are rejected after
 * the first of the 4 time chunks.
 */
export function summaryDistance(
  a: Float32Array,
  b: Float32Array,
  weights: Float32Array | null,
  dims: number,
  abandonAbove = Infinity,
  handBlock = 0,
): number {
  let sum = 0;
  if (!weights && handBlock > 0) {
    // Pre-scaled, skipping hands absent in both (a summary chunk is laid out like a frame; a hand absent
    // in every frame of the chunk averages to all zeros). The bound is checked once per chunk.
    for (let i = 0; i < a.length / dims; i += 1) {
      sum += handSkippingCost(a, i, b, i, dims, handBlock);
      if (sum > abandonAbove) return sum;
    }
    return sum;
  }
  if (weights) {
    for (let offset = 0; offset < a.length; offset += dims) {
      for (let k = 0; k < dims; k += 1) {
        const diff = a[offset + k] - b[offset + k];
        sum += weights[k] * diff * diff;
      }
      if (sum > abandonAbove) return sum;
    }
    return sum;
  }
  // Unweighted (pre-scaled) fast path: check the bound every 32 numbers.
  const n = a.length;
  for (let start = 0; start < n; start += 32) {
    const end = Math.min(n, start + 32);
    for (let k = start; k < end; k += 1) {
      const diff = a[k] - b[k];
      sum += diff * diff;
    }
    if (sum > abandonAbove) return sum;
  }
  return sum;
}
