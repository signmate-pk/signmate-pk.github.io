import { describe, expect, it } from "vitest";
import { isSafeRelativePath } from "../../scripts/datasets-dev-plugin.mjs";

describe("dataset tool paths (dev server only)", () => {
  it("accepts plain relative paths inside the datasets folder, spaces included", () => {
    expect(isSafeRelativePath("processed/alphabet/A.json")).toBe(true);
    expect(isSafeRelativePath("mendeley-asl-alphabet/extracted/Controlled Evaluation Dataset/A/A.MOV-img-0.jpg")).toBe(true);
  });

  it("refuses anything that could leave the folder or name another drive", () => {
    for (const path of ["../secret.txt", "processed/../../x", "/etc/passwd", "C:/Windows/win.ini", "D:x", "processed\\x.json", "a//b", "./a", "", "a/b?c"]) {
      expect(isSafeRelativePath(path), path).toBe(false);
    }
    expect(isSafeRelativePath("a/".repeat(201))).toBe(false); // too long
  });
});
