import { describe, expect, it } from "vitest";
import { AdaptiveController, DEFAULT_ADAPTIVE, QUALITY_LEVELS, type AdaptiveSample } from "./adaptive";

/** Feeds the same sample every 100 ms from `from` to `to` and returns every level change. */
function feed(controller: AdaptiveController, sample: AdaptiveSample, from: number, to: number): number[] {
  const changes: number[] = [];
  for (let t = from; t <= to; t += 100) {
    const next = controller.update(t, sample);
    if (next !== null) changes.push(next);
  }
  return changes;
}

const SLOW: AdaptiveSample = { fps: 17, cameraFps: 30, trackMs: 55 };
const FAST: AdaptiveSample = { fps: 30, cameraFps: 30, trackMs: 9 };

describe("AdaptiveController", () => {
  it("steps down after two compute-bound windows", () => {
    const controller = new AdaptiveController(0);
    const changes = feed(controller, SLOW, 0, 2 * DEFAULT_ADAPTIVE.windowMs);
    expect(changes).toEqual([1]);
  });

  it("keeps stepping down to the lightest level but not beyond", () => {
    const controller = new AdaptiveController(0);
    feed(controller, SLOW, 0, 60_000);
    expect(controller.level).toBe(QUALITY_LEVELS.length - 1);
  });

  it("does not step down when the camera itself is slow (a lighting problem)", () => {
    const controller = new AdaptiveController(0);
    expect(feed(controller, { fps: 15, cameraFps: 15, trackMs: 12 }, 0, 30_000)).toEqual([]);
  });

  it("steps back up after a long stretch of headroom", () => {
    const controller = new AdaptiveController(2);
    const changes = feed(controller, FAST, 0, DEFAULT_ADAPTIVE.upAfterMs + 2 * DEFAULT_ADAPTIVE.windowMs);
    expect(changes).toEqual([1]);
  });

  it("waits longer before trying again when a step up failed", () => {
    const controller = new AdaptiveController(1);
    // Up after the first headroom stretch...
    let t = 0;
    const up = feed(controller, FAST, t, (t += DEFAULT_ADAPTIVE.upAfterMs + 4000));
    expect(up).toEqual([0]);
    // ...too slow at the higher level, so it steps back down...
    expect(feed(controller, SLOW, t + 100, (t += 5000))).toEqual([1]);
    // ...and the next attempt needs more than the normal wait.
    expect(feed(controller, FAST, t + 100, (t += DEFAULT_ADAPTIVE.upAfterMs + 4000))).toEqual([]);
    expect(feed(controller, FAST, t + 100, (t += DEFAULT_ADAPTIVE.upAfterMs + 4000))).toEqual([0]);
  });
});
