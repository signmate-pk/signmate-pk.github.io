import { describe, expect, it } from "vitest";
import { InactivityTimer } from "./inactivity";

describe("InactivityTimer", () => {
  it("fires once after the timeout without activity", () => {
    const timer = new InactivityTimer(60_000, 0);
    expect(timer.check(59_999)).toBe(false);
    expect(timer.check(60_000)).toBe(true);
    expect(timer.check(90_000)).toBe(false); // only once
  });

  it("starts counting again after activity", () => {
    const timer = new InactivityTimer(60_000, 0);
    timer.poke(50_000);
    expect(timer.check(100_000)).toBe(false);
    expect(timer.remaining(100_000)).toBe(10_000);
    expect(timer.check(110_000)).toBe(true);
    timer.poke(120_000); // a new visitor arms it again
    expect(timer.check(180_000)).toBe(true);
  });

  it("never reports negative time left", () => {
    expect(new InactivityTimer(1000, 0).remaining(5000)).toBe(0);
  });
});
