// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import { DEFAULT_SETTINGS, SETTINGS_VERSION, sanitizeSettings } from "./settings";

describe("sanitizeSettings", () => {
  it("returns defaults for missing or broken data", () => {
    expect(sanitizeSettings(null)).toEqual(DEFAULT_SETTINGS);
    expect(sanitizeSettings("not an object")).toEqual(DEFAULT_SETTINGS);
  });

  it("keeps valid values", () => {
    const result = sanitizeSettings({ theme: "light", cameraQuality: "540p", mirror: false, cameraId: "abc" });
    expect(result.theme).toBe("light");
    expect(result.cameraQuality).toBe("540p");
    expect(result.mirror).toBe(false);
    expect(result.cameraId).toBe("abc");
  });

  it("drops unknown choices, wrong types and unknown keys", () => {
    const result = sanitizeSettings({ theme: "purple", delegate: "TPU", mirror: "yes", cameraId: 5, hacker: true });
    expect(result.theme).toBe(DEFAULT_SETTINGS.theme);
    expect(result.delegate).toBe(DEFAULT_SETTINGS.delegate);
    expect(result.mirror).toBe(DEFAULT_SETTINGS.mirror);
    expect(result.cameraId).toBe(DEFAULT_SETTINGS.cameraId);
    expect(result).not.toHaveProperty("hacker");
  });

  it("uses the threshold calibrated on held-out signers", () => {
    expect(DEFAULT_SETTINGS.recognitionThreshold).toBe(0.75);
  });

  it("replaces a retired default saved by an older version, once", () => {
    // Saved by version 1 or 2 with the old default 0.55: most likely never chosen, so the new default wins.
    expect(sanitizeSettings({ recognitionThreshold: 0.55 }).recognitionThreshold).toBe(0.75);
    expect(sanitizeSettings({ recognitionThreshold: 0.55, settingsVersion: 2 }).recognitionThreshold).toBe(0.75);
    // Version 3's default 0.6 is retired too, but 0.55 chosen in version 3 was the user's choice.
    expect(sanitizeSettings({ recognitionThreshold: 0.6, settingsVersion: 3 }).recognitionThreshold).toBe(0.75);
    expect(sanitizeSettings({ recognitionThreshold: 0.55, settingsVersion: 3 }).recognitionThreshold).toBe(0.55);
    // Saved by this version: the user's value is kept, even when it equals an old default.
    expect(sanitizeSettings({ recognitionThreshold: 0.6, settingsVersion: SETTINGS_VERSION }).recognitionThreshold).toBe(0.6);
    // A value the user changed is never touched.
    expect(sanitizeSettings({ recognitionThreshold: 0.7 }).recognitionThreshold).toBe(0.7);
  });
});
