/** Small statistics helpers for measurements (pure; used by the app, the worker and the tests). */

export interface TimingStats {
  count: number;
  mean: number;
  p50: number;
  p95: number;
  max: number;
}

/** Mean, median, 95th percentile and maximum; null for no values. */
export function timingStats(values: readonly number[]): TimingStats | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const at = (q: number) => sorted[Math.min(sorted.length - 1, Math.max(0, Math.ceil(q * sorted.length) - 1))];
  return {
    count: sorted.length,
    mean: sorted.reduce((sum, value) => sum + value, 0) / sorted.length,
    p50: at(0.5),
    p95: at(0.95),
    max: sorted[sorted.length - 1],
  };
}

/** The last `capacity` values of a measurement, in a fixed-size buffer (no growth over long sessions). */
export class RollingSeries {
  private readonly values: Float64Array;
  private next = 0;
  private size = 0;

  constructor(readonly capacity: number) {
    this.values = new Float64Array(capacity);
  }

  push(value: number): void {
    if (!Number.isFinite(value)) return;
    this.values[this.next] = value;
    this.next = (this.next + 1) % this.capacity;
    this.size = Math.min(this.capacity, this.size + 1);
  }

  get length(): number {
    return this.size;
  }

  toArray(): number[] {
    const out: number[] = [];
    for (let i = 0; i < this.size; i += 1) out.push(this.values[(this.next - this.size + i + this.capacity) % this.capacity]);
    return out;
  }

  stats(): TimingStats | null {
    return timingStats(this.toArray());
  }

  clear(): void {
    this.next = 0;
    this.size = 0;
  }
}

/** Least-squares slope of value over time, per hour (time in ms). Null with fewer than 2 points. */
export function slopePerHour(points: readonly { time: number; value: number }[]): number | null {
  if (points.length < 2) return null;
  const n = points.length;
  const meanT = points.reduce((sum, p) => sum + p.time, 0) / n;
  const meanV = points.reduce((sum, p) => sum + p.value, 0) / n;
  let numerator = 0;
  let denominator = 0;
  for (const p of points) {
    numerator += (p.time - meanT) * (p.value - meanV);
    denominator += (p.time - meanT) ** 2;
  }
  return denominator === 0 ? 0 : (numerator / denominator) * 3_600_000;
}
