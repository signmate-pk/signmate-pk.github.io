/** Allocation-free rolling statistics for the live performance panel. */

export class RollingStat {
  private readonly values: Float64Array;
  private readonly scratch: Float64Array;
  private count = 0;
  private index = 0;

  constructor(readonly capacity = 30) {
    this.values = new Float64Array(capacity);
    this.scratch = new Float64Array(capacity);
  }

  push(value: number): void {
    this.values[this.index] = value;
    this.index = (this.index + 1) % this.capacity;
    if (this.count < this.capacity) this.count += 1;
  }

  get size(): number {
    return this.count;
  }

  clear(): void {
    this.count = 0;
    this.index = 0;
  }

  mean(): number {
    if (this.count === 0) return 0;
    let sum = 0;
    for (let i = 0; i < this.count; i += 1) sum += this.values[i];
    return sum / this.count;
  }

  median(): number {
    if (this.count === 0) return 0;
    const view = this.scratch.subarray(0, this.count);
    view.set(this.values.subarray(0, this.count));
    view.sort();
    return view[Math.floor(this.count / 2)];
  }

  max(): number {
    let best = 0;
    for (let i = 0; i < this.count; i += 1) best = Math.max(best, this.values[i]);
    return best;
  }
}

/** Events per second over the last `capacity` events. */
export class RateMeter {
  private readonly times: Float64Array;
  private count = 0;
  private index = 0;

  constructor(readonly capacity = 31) {
    this.times = new Float64Array(capacity);
  }

  tick(timeMs: number): void {
    this.times[this.index] = timeMs;
    this.index = (this.index + 1) % this.capacity;
    if (this.count < this.capacity) this.count += 1;
  }

  clear(): void {
    this.count = 0;
    this.index = 0;
  }

  /** Rate in events/second; 0 if fewer than two events or the newest is older than `staleMs`. */
  rate(nowMs: number, staleMs = 1000): number {
    if (this.count < 2) return 0;
    const newest = this.times[(this.index - 1 + this.capacity) % this.capacity];
    if (nowMs - newest > staleMs) return 0;
    const oldest = this.count < this.capacity ? this.times[0] : this.times[this.index];
    const span = newest - oldest;
    return span > 0 ? ((this.count - 1) * 1000) / span : 0;
  }
}

/**
 * Rate of an increasing counter, e.g. the video's `presentedFrames`. This measures what the CAMERA
 * delivers even when we are too busy to see every frame (a plain callback counter cannot tell).
 */
export class CounterRate {
  private readonly times: Float64Array;
  private readonly counts: Float64Array;
  private count = 0;
  private index = 0;

  constructor(readonly capacity = 31) {
    this.times = new Float64Array(capacity);
    this.counts = new Float64Array(capacity);
  }

  push(timeMs: number, counter: number): void {
    if (this.count > 0 && counter < this.counts[(this.index - 1 + this.capacity) % this.capacity]) this.clear();
    this.times[this.index] = timeMs;
    this.counts[this.index] = counter;
    this.index = (this.index + 1) % this.capacity;
    if (this.count < this.capacity) this.count += 1;
  }

  clear(): void {
    this.count = 0;
    this.index = 0;
  }

  rate(nowMs: number, staleMs = 1000): number {
    if (this.count < 2) return 0;
    const newest = (this.index - 1 + this.capacity) % this.capacity;
    const oldest = this.count < this.capacity ? 0 : this.index;
    if (nowMs - this.times[newest] > staleMs) return 0;
    const span = this.times[newest] - this.times[oldest];
    const frames = this.counts[newest] - this.counts[oldest];
    return span > 0 ? (frames * 1000) / span : 0;
  }
}

/** Chrome-only JS heap size in MB (null elsewhere). */
export function jsHeapMb(): number | null {
  const memory = (performance as Performance & { memory?: { usedJSHeapSize: number } }).memory;
  return memory ? memory.usedJSHeapSize / (1024 * 1024) : null;
}
