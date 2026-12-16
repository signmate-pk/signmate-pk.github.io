/**
 * Recordings whose licence forbids redistribution (WLASL, C-UDA) may still be used on the owner's own
 * computer. scripts/build-local-wlasl.mjs turns them into a backup file the owner imports into their
 * own library. These helpers keep that file local: only non-shippable samples go in, and the file is
 * never written inside the project folder (so it can never end up in public/ or in a build).
 */
import type { StoreSample } from "./sources";

/**
 * The samples for a local-only file: every one must be non-shippable (a shippable sample means the
 * wrong store was given), and words the app does not know are left out and listed.
 */
export function localOnlySamples(samples: readonly StoreSample[], knownWords: ReadonlySet<string>): { samples: StoreSample[]; unknownWords: string[] } {
  const shippable = samples.filter((sample) => sample.shippable !== false);
  if (shippable.length) throw new Error(`Not a local-only store: ${shippable.length} samples may ship (e.g. ${shippable[0].id}). Use the normal starter build for those.`);
  const unknown = new Set<string>();
  const kept = samples.filter((sample) => {
    if (knownWords.has(sample.wordId)) return true;
    unknown.add(sample.wordId);
    return false;
  });
  return { samples: kept, unknownWords: [...unknown].sort() };
}

const normalize = (p: string) => p.replace(/[\\/]+/g, "/").replace(/\/$/, "").toLowerCase();

/** Whether `file` lies inside `folder` (absolute paths; Windows-style: case and slashes ignored). */
export function isInsideFolder(file: string, folder: string): boolean {
  const f = normalize(file);
  const d = normalize(folder);
  return f === d || f.startsWith(`${d}/`);
}
