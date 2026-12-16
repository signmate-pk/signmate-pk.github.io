import { describe, expect, it } from "vitest";
import { RollingSeries, slopePerHour, timingStats } from "./stats";

describe("timingStats", () => {
  it("summarizes measurements", () => {
    const stats = timingStats(Array.from({ length: 100 }, (_, i) => i + 1));
    expect(stats).toEqual({ count: 100, mean: 50.5, p50: 50, p95: 95, max: 100 });
    expect(timingStats([])).toBeNull();
    expect(timingStats([7])).toEqual({ count: 1, mean: 7, p50: 7, p95: 7, max: 7 });
  });
});

describe("RollingSeries", () => {
  it("keeps only the latest values in a fixed buffer", () => {
    const series = new RollingSeries(3);
    [1, 2, 3, 4, 5].forEach((value) => series.push(value));
    expect(series.toArray()).toEqual([3, 4, 5]);
    expect(series.length).toBe(3);
    series.push(Number.NaN); // ignored
    expect(series.stats()?.mean).toBe(4);
    series.clear();
    expect(series.stats()).toBeNull();
  });
});

describe("slopePerHour (memory trend)", () => {
  it("measures growth per hour, and none for a flat line", () => {
    const minute = 60_000;
    const growing = Array.from({ length: 30 }, (_, i) => ({ time: i * minute, value: 100 + i * 0.5 }));
    expect(slopePerHour(growing)).toBeCloseTo(30, 6); // 0.5 MB per minute
    const flat = Array.from({ length: 30 }, (_, i) => ({ time: i * minute, value: 120 + (i % 2 ? 1 : -1) }));
    expect(Math.abs(slopePerHour(flat) ?? 1)).toBeLessThan(2);
    expect(slopePerHour([{ time: 0, value: 1 }])).toBeNull();
  });
});
