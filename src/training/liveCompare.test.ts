import { describe, expect, it } from "vitest";
import { extractFeatures } from "../features/extract";
import { circling, syntheticCapture } from "./testSamples";
import { compareLive, type Recording } from "./liveCompare";

const circle = (i: number, centreX = 0.42) => extractFeatures(syntheticCapture({ frames: 40 + Math.round(i), right: circling(centreX + i * 0.006, 0.55) }));
const dataset: Recording[] = [0, 1, 2, 3].map((i) => ({ id: `asl-signs-rerun-${i}`, wordId: "circle", signer: `s${i}`, features: circle(i) }));

describe("live recordings against dataset recordings", () => {
  it("finds a live sign that is just another signer", () => {
    const [result] = compareLive([{ id: "live-1", wordId: "circle", signer: "me", features: circle(1.5) }], dataset);
    expect(result.ratio).toBeLessThan(2);
    expect(result.datasetCount).toBe(4);
  });

  it("flags a sign that was converted differently, and says where", () => {
    // Same movement, but the hand sits far off to the side: what a wrong body reference would do.
    const [result] = compareLive([{ id: "live-2", wordId: "circle", signer: "me", features: circle(1, 0.12) }], dataset);
    expect(result.ratio).toBeGreaterThan(3);
    const worst = [...result.groups].sort((a, b) => b.live - b.betweenSigners - (a.live - a.betweenSigners))[0];
    expect(worst.name).toBe("hand position");
  });

  it("skips words with too few dataset recordings to compare", () => {
    expect(compareLive([{ id: "x", wordId: "other", signer: "me", features: circle(0) }], dataset)).toEqual([]);
  });
});
