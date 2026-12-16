/**
 * One Euro filter (Casiez et al., CHI 2012) over a fixed-size vector, allocation-free.
 *
 * It removes landmark jitter when the hand is still (low cutoff) while staying responsive when the
 * hand moves fast (the cutoff rises with speed), which is exactly the trade-off signing needs.
 */

export interface OneEuroParams {
  /** Cutoff frequency (Hz) at rest. Lower = smoother but laggier. */
  minCutoff: number;
  /** Speed coefficient. Higher = less lag during fast movement. */
  beta: number;
  /** Cutoff (Hz) for the derivative estimate. */
  dCutoff: number;
}

export type SmoothingLevel = "off" | "low" | "medium" | "high";

/** Tuned for normalized image coordinates (0..1) at ~30 fps. */
export const SMOOTHING_PRESETS: Record<Exclude<SmoothingLevel, "off">, OneEuroParams> = {
  low: { minCutoff: 3.0, beta: 10, dCutoff: 1.0 },
  medium: { minCutoff: 1.7, beta: 8, dCutoff: 1.0 },
  high: { minCutoff: 1.0, beta: 5, dCutoff: 1.0 },
};

function alpha(cutoff: number, dtSeconds: number): number {
  const tau = 1 / (2 * Math.PI * cutoff);
  return 1 / (1 + tau / dtSeconds);
}

export class OneEuroVector {
  private readonly value: Float32Array;
  private readonly derivative: Float32Array;
  private initialized = false;
  private lastTime = 0;

  constructor(
    readonly size: number,
    public params: OneEuroParams | null,
  ) {
    this.value = new Float32Array(size);
    this.derivative = new Float32Array(size);
  }

  reset(): void {
    this.initialized = false;
  }

  /**
   * Filters `input` (timestamp in ms) into `out` and returns `out`. With params === null the filter is
   * a pass-through that still tracks state, so turning smoothing back on does not jump.
   */
  filter(input: ArrayLike<number>, timeMs: number, out: Float32Array): Float32Array {
    const n = this.size;
    if (!this.initialized || this.params === null) {
      for (let i = 0; i < n; i += 1) {
        this.value[i] = input[i];
        this.derivative[i] = 0;
        out[i] = input[i];
      }
      this.initialized = true;
      this.lastTime = timeMs;
      return out;
    }
    const dt = Math.max(1e-3, (timeMs - this.lastTime) / 1000);
    this.lastTime = timeMs;
    const { minCutoff, beta, dCutoff } = this.params;
    const aDerivative = alpha(dCutoff, dt);
    for (let i = 0; i < n; i += 1) {
      const raw = input[i];
      const rawDerivative = (raw - this.value[i]) / dt;
      const d = this.derivative[i] + aDerivative * (rawDerivative - this.derivative[i]);
      this.derivative[i] = d;
      const cutoff = minCutoff + beta * Math.abs(d);
      const v = this.value[i] + alpha(cutoff, dt) * (raw - this.value[i]);
      this.value[i] = v;
      out[i] = v;
    }
    return out;
  }
}
