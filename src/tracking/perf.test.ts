import { describe, expect, it } from "vitest";
import { CounterRate, RateMeter, RollingStat } from "./perf";

describe("RollingStat", () => {
  it("computes mean, median and max over the last N values", () => {
    const stat = new RollingStat(4);
    [10, 20, 30, 40, 50].forEach((value) => stat.push(value)); // 10 falls out
    expect(stat.size).toBe(4);
    expect(stat.mean()).toBe(35);
    expect(stat.median()).toBe(40);
    expect(stat.max()).toBe(50);
  });

  it("returns 0 when empty", () => {
    expect(new RollingStat().mean()).toBe(0);
    expect(new RollingStat().median()).toBe(0);
  });
});

describe("RateMeter", () => {
  it("measures events per second", () => {
    const meter = new RateMeter(31);
    for (let i = 0; i < 60; i += 1) meter.tick(i * (1000 / 30));
    expect(meter.rate(59 * (1000 / 30))).toBeCloseTo(30, 5);
  });

  it("reports 0 when events stopped", () => {
    const meter = new RateMeter();
    for (let i = 0; i < 10; i += 1) meter.tick(i * 33);
    expect(meter.rate(10_000)).toBe(0);
  });
});

describe("CounterRate", () => {
  it("measures what the camera delivers even when frames are skipped", () => {
    const rate = new CounterRate();
    // We only see every 2nd camera frame (busy), but presentedFrames counts all of them.
    for (let i = 0; i < 20; i += 1) rate.push(i * (2000 / 30), i * 2);
    expect(rate.rate(19 * (2000 / 30))).toBeCloseTo(30, 5);
  });

  it("restarts when the counter goes backwards (new camera stream)", () => {
    const rate = new CounterRate();
    rate.push(0, 500);
    rate.push(33, 501);
    rate.push(66, 0);
    rate.push(100, 1);
    expect(rate.rate(100)).toBeCloseTo(1000 / 34, 5);
  });
});
