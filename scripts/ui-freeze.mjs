/**
 * The UI freeze: every file that draws the interface is fingerprinted (SHA-256) in
 * src/uiFreeze.manifest.json, and src/uiFreeze.test.ts fails when any of them changes, appears or
 * disappears. Engine upgrades must never touch the UI (the owner's rule, 2026-12-09).
 *
 *   node scripts/ui-freeze.mjs            check (exit code 1 when the UI changed)
 *   node scripts/ui-freeze.mjs --update   re-fingerprint, only after an approved UI change
 */
import { createHash } from "node:crypto";
import { readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const MANIFEST = path.join(root, "src", "uiFreeze.manifest.json");

/** Folders and files that make up the UI (keep in sync with src/uiFreeze.test.ts). */
export const UI_PATHS = [
  "index.html",
  "src/App.tsx",
  "src/main.tsx",
  "src/pages",
  "src/components",
  "src/styles",
  "src/render",
  "src/tracking/overlay.ts",
  "src/avatar/renderer.ts",
];

function walk(relative) {
  const full = path.join(root, relative);
  if (statSync(full).isFile()) return [relative];
  return readdirSync(full)
    .sort()
    .flatMap((name) => walk(path.posix.join(relative, name)));
}

export function fingerprints() {
  const out = {};
  for (const file of UI_PATHS.flatMap(walk).sort()) {
    // Line endings are normalized so a checkout with other line endings is not "a UI change".
    const text = readFileSync(path.join(root, file), "utf8").replace(/\r\n/g, "\n");
    out[file] = createHash("sha256").update(text).digest("hex");
  }
  return out;
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  const current = fingerprints();
  if (process.argv.includes("--update")) {
    writeFileSync(MANIFEST, `${JSON.stringify(current, null, 1)}\n`);
    console.log(`UI fingerprints written: ${Object.keys(current).length} files.`);
  } else {
    const saved = JSON.parse(readFileSync(MANIFEST, "utf8"));
    const changed = [...new Set([...Object.keys(saved), ...Object.keys(current)])].filter((file) => saved[file] !== current[file]);
    if (changed.length) {
      console.error(`UI files changed:\n  ${changed.join("\n  ")}`);
      process.exit(1);
    }
    console.log(`UI unchanged (${Object.keys(current).length} files).`);
  }
}
