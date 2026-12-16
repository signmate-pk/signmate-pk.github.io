/**
 * The starter library: recordings from openly licensed datasets (Rerun Set, CC0; Mendeley ASL
 * alphabet, CC BY 4.0) and a network trained on them, shipped with the app in public/starter/ and
 * added to the user's library on first launch (scripts/build-starter.mjs builds it).
 *
 * It is a static file next to the app, so it loads offline. If the app was built without one
 * (no manifest), nothing happens and the app starts empty as before.
 */
import type { Library, StarterSummary } from "./library";

export const STARTER_FOLDER = "starter/";

export interface StarterManifest {
  format: "signbridge-starter";
  version: number;
  file: string;
}

/** Checks the manifest (it decides which file is read, so only a plain file name is accepted). */
export function parseStarterManifest(value: unknown): StarterManifest | null {
  if (typeof value !== "object" || value === null) return null;
  const { format, version, file } = value as Record<string, unknown>;
  if (format !== "signbridge-starter") return null;
  if (typeof version !== "number" || !Number.isInteger(version) || version < 1) return null;
  if (typeof file !== "string" || !/^[\w.-]+\.signbridge$/.test(file)) return null;
  return { format, version, file };
}

type Fetcher = (url: string) => Promise<Response>;

/**
 * Adds the shipped starter library if this browser does not have it (or has an older one).
 * Returns null when there is nothing to do.
 */
export async function loadStarterIfNeeded(
  library: Library,
  base: string = document.baseURI,
  fetcher: Fetcher = (url) => fetch(url),
): Promise<StarterSummary | null> {
  const folder = new URL(STARTER_FOLDER, base);
  let response: Response;
  try {
    response = await fetcher(new URL("manifest.json", folder).href);
  } catch {
    return null; // no starter shipped with this build
  }
  if (!response.ok) return null;
  const manifest = parseStarterManifest(await response.json().catch(() => null));
  if (!manifest) throw new Error("The starter library's manifest is damaged.");
  if (manifest.version <= (await library.installedStarterVersion())) return null;

  const file = await fetcher(new URL(manifest.file, folder).href);
  if (!file.ok) throw new Error(`The starter library could not be read (${file.status}).`);
  const content = await library.readBackup(await file.blob());
  return library.installStarter(content, manifest.version);
}
