import { describe, expect, it } from "vitest";
import { extractFeatures } from "../features/extract";
import { syntheticSign } from "../training/testSamples";
import { closenessOf, KnnIndex, makeTemplate, type Template } from "./knn";

const take = (wordId: string, sampleId: string, n: number, repetition: number, factor = 1): Template =>
  makeTemplate(wordId, sampleId, extractFeatures(syntheticSign(n, repetition)), factor);

/** Two consistent words (4 near-identical takes each) and "varied": 4 takes that differ a lot. */
function library(): KnnIndex {
  const index = new KnnIndex();
  index.setWord("steady", [0, 1, 2, 3].map((r) => take("steady", `steady-${r}`, 3, r)));
  index.setWord("calm", [0, 1, 2, 3].map((r) => take("calm", `calm-${r}`, 30, r)));
  index.setWord("varied", [8, 15, 22, 29].map((n, r) => take("varied", `varied-${r}`, n, 0)));
  index.calibrate();
  return index;
}

describe("a word's own room for variation", () => {
  it("widens the reference only for a word whose recordings differ from each other", () => {
    const index = library();
    expect(index.wordReference("steady")).toBe(index.reference);
    expect(index.wordReference("calm")).toBe(index.reference);
    expect(index.wordReference("varied")).toBeGreaterThan(2 * index.reference);
  });

  it("measures closeness against the word's own reference", () => {
    const index = library();
    // A new attempt like one of the varied takes, made a little differently.
    const attempt = extractFeatures(syntheticSign(15, 3));
    const result = index.classify([attempt]);
    const varied = result.words.find((w) => w.wordId === "varied");
    expect(varied).toBeDefined();
    expect(varied!.closeness).toBeCloseTo(index.closenessFor("varied", varied!.distance), 6);
    expect(varied!.closeness).toBeGreaterThanOrEqual(closenessOf(varied!.distance, index.reference));
  });

  it("leaves the tested recording out of the room it is tested against", () => {
    const index = new KnnIndex();
    index.setWord("steady", [0, 1, 2].map((r) => take("steady", `steady-${r}`, 3, r)));
    index.setWord("varied", [8, 15, 22].map((n, r) => take("varied", `varied-${r}`, n, 0)));
    index.calibrate();
    expect(index.wordReference("varied")).toBeGreaterThan(index.reference);
    // 2 recordings left: too few to measure a spread, so the library's reference.
    expect(index.wordReference("varied", "varied-1")).toBe(index.reference);
    // Leaving out a recording of another word changes nothing.
    expect(index.wordReference("varied", "steady-0")).toBe(index.wordReference("varied"));
  });

  it("gives no own room to words matched by dataset recordings, or after the word changed", () => {
    const index = new KnnIndex();
    index.setWord("steady", [0, 1, 2, 3].map((r) => take("steady", `steady-${r}`, 3, r)));
    index.setWord("dataset", [8, 15, 22, 29].map((n, r) => take("dataset", `asl-signs-${r}`, n, 0, 1.15)));
    index.calibrate();
    expect(index.wordReference("dataset")).toBe(index.reference);
    const varied = library();
    varied.setWord("varied", [8, 15, 22, 29].map((n, r) => take("varied", `varied-${r}`, n, 0)));
    expect(varied.wordReference("varied")).toBe(varied.reference);
  });
});

describe("calibration", () => {
  it("measures every recording, so one recording more does not move the reference", () => {
    // 80 words × 4 recordings: two close repetitions and two odd ones, in the order close, odd,
    // close, odd. Measuring every 2nd recording (the old sampling above 300) saw only the close ones;
    // one recording more in front shifted it to only the odd ones.
    const build = (extra: boolean) => {
      const index = new KnnIndex();
      if (extra) index.setWord("extra", [take("extra", "extra-0", 81, 0)]);
      for (let n = 0; n < 80; n += 1) {
        index.setWord(`w${n}`, [take(`w${n}`, `w${n}-a`, n, 0), take(`w${n}`, `w${n}-x`, n, 25), take(`w${n}`, `w${n}-b`, n, 1), take(`w${n}`, `w${n}-y`, n, 50)]);
      }
      index.calibrate();
      return index.reference;
    };
    const without = build(false);
    expect(Math.abs(build(true) - without) / without).toBeLessThan(0.05);
  });
});
