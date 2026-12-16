/**
 * Shared by the personal-data scripts: loads the app's own TypeScript modules through Vite, reads a
 * backup file, and decides where reports go. Reports and anything derived from the owner's recordings
 * are written NEXT TO THE BACKUP (default <backup folder>/reports), never inside the project.
 */
import { mkdir, readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createServer } from "vite";

export const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

export async function startLoader() {
  // Its own pre-bundled dependency folder: sharing node_modules/.vite with a running dev server made that
  // server serve deleted bundles ("504 Outdated Optimize Dep", a blank app) until it restarted.
  const server = await createServer({ root: projectRoot, appType: "custom", logLevel: "error", cacheDir: "node_modules/.vite-personal", server: { middlewareMode: true, hmr: false, ws: false } });
  return { load: (p) => server.ssrLoadModule(p), close: () => server.close() };
}

/** Reads and validates a .signbridge backup with the app's own decoder. */
export async function readBackupFile(load, file) {
  const { decodeBackup } = await load("/src/storage/backup.ts");
  return decodeBackup(new Blob([await readFile(file)]));
}

/** The reports folder: --out, else <backup folder>/reports. Refuses a folder inside the project. */
export async function reportsFolder(backupFile, outArgument) {
  const folder = path.resolve(outArgument ?? path.join(path.dirname(path.resolve(backupFile)), "reports"));
  const relative = path.relative(projectRoot, folder);
  if (!relative.startsWith("..") && !path.isAbsolute(relative)) {
    throw new Error(`Refusing to write personal reports inside the project (${folder}). Use a folder next to your backup.`);
  }
  await mkdir(folder, { recursive: true });
  return folder;
}

/**
 * TF.js for the scripts: the WebAssembly backend from node_modules (about 11x faster than the plain
 * JavaScript CPU backend for training: 6 s against 66 s for 2 epochs on 387 examples), else the CPU one.
 */
export async function startBackend(load) {
  const { initBackend } = await load("/src/recognition/model.ts");
  const wasmBase = `${path.join(projectRoot, "node_modules", "@tensorflow", "tfjs-backend-wasm", "dist").replace(/\\/g, "/")}/`;
  return initBackend(wasmBase, ["wasm", "cpu"]);
}

export function argument(name) {
  const i = process.argv.indexOf(name);
  return i > 0 ? process.argv[i + 1] : undefined;
}

export const stamp = () => new Date().toISOString().slice(0, 16).replace(/[:T]/g, "-");
