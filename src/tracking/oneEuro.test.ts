import { describe, expect, it } from "vitest";
import { OneEuroVector, SMOOTHING_PRESETS } from "./oneEuro";

const FRAME_MS = 1000 / 30;

function run(filter: OneEuroVector, values: number[]): number[] {
  const out = new Float32Array(1);
  return values.map((value, index) => filter.filter([value], index * FRAME_MS, out)[0]);
}

describe("OneEuroVector", () => {
  it("passes the first sample through unchanged", () => {
    const filter = new OneEuroVector(3, SMOOTHING_PRESETS.medium);
    const out = new Float32Array(3);
    filter.filter([0.1, 0.2, 0.3], 0, out);
    expect(Array.from(out)).toEqual([expect.closeTo(0.1, 6), expect.closeTo(0.2, 6), expect.closeTo(0.3, 6)]);
  });

  it("keeps a constant signal constant", () => {
    const filter = new OneEuroVector(1, SMOOTHING_PRESETS.high);
    const result = run(filter, Array(30).fill(0.42));
    for (const value of result) expect(value).toBeCloseTo(0.42, 6);
  });

  it("reduces jitter on a hand held still", () => {
    const filter = new OneEuroVector(1, SMOOTHING_PRESETS.medium);
    // Deterministic ±0.004 jitter around 0.5 (typical landmark noise).
    const noisy = Array.from({ length: 120 }, (_, i) => 0.5 + (i % 2 === 0 ? 0.004 : -0.004));
    const smooth = run(filter, noisy).slice(20);
    const spread = (values: number[]) => Math.max(...values) - Math.min(...values);
    expect(spread(smooth)).toBeLessThan(spread(noisy) * 0.5);
  });

  it("follows a fast movement quickly", () => {
    const filter = new OneEuroVector(1, SMOOTHING_PRESETS.medium);
    // Hand moves 0.3 of the frame in 6 frames, then stops.
    const path = [...Array(10).fill(0.2), 0.25, 0.3, 0.35, 0.4, 0.45, 0.5, ...Array(10).fill(0.5)];
    const result = run(filter, path);
    expect(result[20]).toBeGreaterThan(0.49); // within 0.01 of the target 5 frames after stopping
  });

  it("is a pass-through when smoothing is off", () => {
    const filter = new OneEuroVector(1, null);
    expect(run(filter, [0.1, 0.9, 0.3])).toEqual([expect.closeTo(0.1, 6), expect.closeTo(0.9, 6), expect.closeTo(0.3, 6)]);
  });

  it("starts fresh after reset", () => {
    const filter = new OneEuroVector(1, SMOOTHING_PRESETS.high);
    run(filter, [0.1, 0.1, 0.1]);
    filter.reset();
    const out = new Float32Array(1);
    expect(filter.filter([0.8], 1000, out)[0]).toBeCloseTo(0.8, 6);
  });
});
