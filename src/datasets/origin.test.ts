import { describe, expect, it } from "vitest";
import { countPersonal, DATASET_TEMPLATE_FACTOR, isDatasetSample, PERSONAL_PRIORITY_FACTOR, PERSONAL_PRIORITY_MIN, templateFactor } from "./origin";

const OWN = "3f2b8c1e-0d4a-4c3e-9f6b-2a1d5e7c9b10"; // the user's recordings get random UUIDs
const STARTER = "asl-signs-rerun-1013899874";

describe("where a recording came from", () => {
  it("tells dataset recordings from the user's own by their id", () => {
    expect(isDatasetSample(STARTER)).toBe(true);
    expect(isDatasetSample("mendeley-Dataset_Original-Train-A-A1-mp4-img-0-jpg")).toBe(true);
    expect(isDatasetSample("wlasl-12345")).toBe(true);
    expect(isDatasetSample(OWN)).toBe(false);
  });

  it("counts the user's own recordings", () => {
    expect(countPersonal([OWN, STARTER, `${OWN}x`, "mendeley-a"])).toBe(2);
    expect(countPersonal([])).toBe(0);
  });

  it("lets the user's own recordings win, more clearly once a word has 3 of them", () => {
    expect(PERSONAL_PRIORITY_MIN).toBe(3);
    expect(templateFactor(OWN)).toBe(1);
    expect(templateFactor(OWN, 5)).toBe(1);
    expect(templateFactor(STARTER)).toBe(DATASET_TEMPLATE_FACTOR);
    expect(templateFactor(STARTER, 2)).toBe(DATASET_TEMPLATE_FACTOR);
    expect(templateFactor(STARTER, 3)).toBe(PERSONAL_PRIORITY_FACTOR);
    expect(PERSONAL_PRIORITY_FACTOR).toBeGreaterThan(DATASET_TEMPLATE_FACTOR);
  });
});
