import { describe, expect, it } from "vitest";
import { isInsideFolder, localOnlySamples } from "./localOnly";
import type { StoreSample } from "./sources";

const sample = (id: string, wordId: string, shippable: boolean) => ({ id, wordId, shippable, source: "wlasl", signer: "wlasl:1" }) as unknown as StoreSample;

describe("the local-only WLASL file", () => {
  it("takes only non-shippable samples of known words", () => {
    const result = localOnlySamples([sample("wlasl-1", "help", false), sample("wlasl-2", "name", false), sample("wlasl-3", "zebra", false)], new Set(["help", "name"]));
    expect(result.samples.map((s) => s.id)).toEqual(["wlasl-1", "wlasl-2"]);
    expect(result.unknownWords).toEqual(["zebra"]);
  });

  it("refuses a store with samples that may ship (the wrong store)", () => {
    expect(() => localOnlySamples([sample("wlasl-1", "help", false), sample("asl-signs-1", "hello", true)], new Set(["help", "hello"]))).toThrow(/Not a local-only store/);
  });

  it("knows when a path is inside the project folder", () => {
    expect(isInsideFolder("D:\\SignMate\\public\\starter\\x.signbridge", "D:\\SignMate")).toBe(true);
    expect(isInsideFolder("d:/signmate/x.signbridge", "D:\\SignMate\\")).toBe(true);
    expect(isInsideFolder("D:\\SignMate", "D:\\SignMate")).toBe(true);
    expect(isInsideFolder("D:\\datasets\\local-only\\x.signbridge", "D:\\SignMate")).toBe(false);
    // A sibling folder whose name starts the same is not inside.
    expect(isInsideFolder("D:\\SignMate-old\\x.signbridge", "D:\\SignMate")).toBe(false);
  });
});
