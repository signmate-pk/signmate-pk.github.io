/**
 * The UI freeze (owner's rule, 2026-12-09): engine upgrades must not change any file that draws the
 * interface. Each UI file's SHA-256 is in uiFreeze.manifest.json; this test fails when one changes,
 * appears or disappears. After an APPROVED UI change only: `node scripts/ui-freeze.mjs --update`.
 */
import { describe, expect, it } from "vitest";
import manifest from "./uiFreeze.manifest.json";
import { fingerprints } from "../scripts/ui-freeze.mjs";

describe("UI freeze", () => {
  it("leaves every UI file exactly as it was", () => {
    const current = fingerprints();
    const saved = manifest as Record<string, string>;
    const changed = [...new Set([...Object.keys(saved), ...Object.keys(current)])].filter((file) => saved[file] !== current[file]).sort();
    expect(changed).toEqual([]);
    expect(Object.keys(current).length).toBeGreaterThan(40);
  });
});
