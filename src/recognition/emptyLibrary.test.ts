import { describe, expect, it } from "vitest";
import { EMPTY_LETTERS_NOTICE, EMPTY_LIBRARY_NOTICE, emptyLettersNotice, emptyLibraryNotice } from "./emptyLibrary";

describe("emptyLibraryNotice", () => {
  it("warns when the recognizer is ready but has no samples", () => {
    expect(emptyLibraryNotice({ state: "ready", templates: 0 })).toBe(EMPTY_LIBRARY_NOTICE);
  });

  it("stays quiet once any sample is loaded", () => {
    expect(emptyLibraryNotice({ state: "ready", templates: 1 })).toBeNull();
  });

  it("stays quiet while loading or after an error (those states have their own message)", () => {
    expect(emptyLibraryNotice({ state: "starting", templates: 0 })).toBeNull();
    expect(emptyLibraryNotice({ state: "error", templates: 0 })).toBeNull();
  });

  it("warns in Letters mode only when no letter has recordings", () => {
    expect(emptyLettersNotice({ state: "ready", letterTemplates: 0 })).toBe(EMPTY_LETTERS_NOTICE);
    expect(emptyLettersNotice({ state: "ready", letterTemplates: 288 })).toBeNull();
    expect(emptyLettersNotice({ state: "starting", letterTemplates: 0 })).toBeNull();
  });

  it("says why nothing is recognized and how to fix it", () => {
    expect(EMPTY_LIBRARY_NOTICE.title).toMatch(/no signs loaded/i);
    expect(EMPTY_LIBRARY_NOTICE.why).toMatch(/recorded examples/i);
    expect(EMPTY_LIBRARY_NOTICE.steps.some((step) => /import/i.test(step))).toBe(true);
    expect(EMPTY_LIBRARY_NOTICE.steps.some((step) => /record/i.test(step))).toBe(true);
  });
});
