// Prepares public/ so SignBridge runs 100% offline. Runs automatically before `npm run dev` and
// `npm run build`; run it by hand with `npm run setup`.
//
//  1. Copies MediaPipe's WebAssembly runtime from node_modules into public/mediapipe/wasm.
//  2. Makes sure both MediaPipe model files are in public/models and are the exact official files
//     (size + SHA-256 pinned below). A missing model is taken from a local folder first
//     (`--from <dir>` or the SIGNBRIDGE_MODELS_DIR environment variable, e.g. a USB stick) and only
//     then downloaded once from Google's official MediaPipe model storage.
//
// Once this has run, nothing in the app touches the network.
//
// Flags:  --quiet       print only problems
//         --from <dir>  folder that holds hand_landmarker.task / pose_landmarker_lite.task
import { access, copyFile, mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import { createHash } from "node:crypto";
import { fileURLToPath } from "node:url";
import path from "node:path";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const publicDir = path.join(root, "public");
const args = process.argv.slice(2);
const quiet = args.includes("--quiet");
const fromIndex = args.indexOf("--from");
const localSource = fromIndex >= 0 ? args[fromIndex + 1] : process.env.SIGNBRIDGE_MODELS_DIR;

const log = (message) => { if (!quiet) console.log(message); };

/** The official MediaPipe models (Apache-2.0). Hashes checked against Google's servers on 2026-11-30. */
const MODELS = [
  {
    file: "hand_landmarker.task",
    url: "https://storage.googleapis.com/mediapipe-models/hand_landmarker/hand_landmarker/float16/1/hand_landmarker.task",
    bytes: 7819105,
    sha256: "fbc2a30080c3c557093b5ddfc334698132eb341044ccee322ccf8bcf3607cde1",
  },
  {
    file: "pose_landmarker_lite.task",
    url: "https://storage.googleapis.com/mediapipe-models/pose_landmarker/pose_landmarker_lite/float16/1/pose_landmarker_lite.task",
    bytes: 5777746,
    sha256: "59929e1d1ee95287735ddd833b19cf4ac46d29bc7afddbbf6753c459690d574a",
  },
];

/** The WASM runtime files the app loads (FilesetResolver.forVisionTasks, non-module build). */
const WASM_FILES = ["vision_wasm_internal.js", "vision_wasm_internal.wasm"];

/** TensorFlow.js WASM backend binaries (plain, SIMD, threaded SIMD). */
const TFJS_WASM_FILES = ["tfjs-backend-wasm.wasm", "tfjs-backend-wasm-simd.wasm", "tfjs-backend-wasm-threaded-simd.wasm"];

async function exists(file) {
  try { await access(file); return true; } catch { return false; }
}

const sha256 = (bytes) => createHash("sha256").update(bytes).digest("hex");

async function matches(file, model) {
  if (!(await exists(file))) return false;
  const bytes = await readFile(file);
  return bytes.length === model.bytes && sha256(bytes) === model.sha256;
}

async function copyWasm() {
  const source = path.join(root, "node_modules", "@mediapipe", "tasks-vision", "wasm");
  const target = path.join(publicDir, "mediapipe", "wasm");
  await mkdir(target, { recursive: true });
  for (const name of WASM_FILES) {
    const from = path.join(source, name);
    if (!(await exists(from))) {
      throw new Error(`${from} is missing. Run "npm install" first.`);
    }
    await copyFile(from, path.join(target, name));
  }
  log(`MediaPipe runtime copied to public/mediapipe/wasm (${WASM_FILES.length} files).`);

  // TensorFlow.js WebAssembly backend (used by the recognition worker when WebGL is unavailable).
  const tfSource = path.join(root, "node_modules", "@tensorflow", "tfjs-backend-wasm", "dist");
  const tfTarget = path.join(publicDir, "tfjs");
  await mkdir(tfTarget, { recursive: true });
  for (const name of TFJS_WASM_FILES) {
    const from = path.join(tfSource, name);
    if (!(await exists(from))) throw new Error(`${from} is missing. Run "npm install" first.`);
    await copyFile(from, path.join(tfTarget, name));
  }
  log(`TensorFlow.js WebAssembly runtime copied to public/tfjs (${TFJS_WASM_FILES.length} files).`);
}

async function ensureModel(model) {
  const target = path.join(publicDir, "models", model.file);
  if (await matches(target, model)) {
    log(`${model.file}: OK`);
    return;
  }
  if (await exists(target)) {
    await rename(target, `${target}.bad`);
    console.warn(`${model.file} was not the official file; moved it to ${model.file}.bad`);
  }
  if (localSource) {
    const candidate = path.join(localSource, model.file);
    if (await matches(candidate, model)) {
      await copyFile(candidate, target);
      log(`${model.file}: copied from ${localSource}`);
      return;
    }
  }
  console.log(`Downloading ${model.file} (${(model.bytes / 1e6).toFixed(1)} MB) from Google's MediaPipe model storage...`);
  try {
    const response = await fetch(model.url, { signal: AbortSignal.timeout(180_000) });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const bytes = Buffer.from(await response.arrayBuffer());
    if (bytes.length !== model.bytes || sha256(bytes) !== model.sha256) {
      throw new Error(`downloaded file does not match the pinned size/SHA-256 (${bytes.length} bytes)`);
    }
    await writeFile(`${target}.download`, bytes);
    await rename(`${target}.download`, target);
    console.log(`${model.file}: downloaded and verified`);
  } catch (error) {
    await rm(`${target}.download`, { force: true });
    throw new Error(
      `Could not get ${model.file}: ${error.message}\n` +
      `  Connect to the internet once and run "npm run setup", or copy the file into public/models,\n` +
      `  or run "npm run setup -- --from <folder that contains ${model.file}>".`,
    );
  }
}

try {
  await mkdir(path.join(publicDir, "models"), { recursive: true });
  await copyWasm();
  for (const model of MODELS) await ensureModel(model);
  log("Offline assets ready.");
} catch (error) {
  console.error(`\nSignBridge setup failed:\n  ${error.message}\n`);
  process.exit(1);
}
