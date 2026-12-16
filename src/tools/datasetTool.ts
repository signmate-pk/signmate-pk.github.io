/**
 * Dataset tool (development only: open http://localhost:5180/tools/dataset-tool.html while
 * `npm run dev` runs). Turns dataset videos and pictures into landmark recordings with the app's OWN
 * MediaPipe models and the live engine's own steps (FrameAssembler: left/right assignment, smoothing;
 * pose every 2nd frame as at 720p), so they match live signing.
 *
 *  - WLASL videos (wlasl/_clips.json): each clip's frame range, frame by frame → processed/wlasl/<id>.json
 *  - Alphabet pictures: every picture searched anew (IMAGE mode) → processed/alphabet/<letter>.json
 *
 * Reads and writes through the dev server's /__datasets endpoints (scripts/datasets-dev-plugin.mjs).
 * Nothing leaves this computer. The output is raw landmark frames; scripts/build-dataset.mjs turns it
 * into samples.
 */
import type { HandLandmarkerResult } from "@mediapipe/tasks-vision";
import { letterOf } from "../datasets/sources";
import { QUALITY_LEVELS } from "../tracking/adaptive";
import { FrameAssembler } from "../tracking/assemble";
import { LandmarkTracker, type DelegatePreference } from "../tracking/tracker";
import { encodeFrames, FRAME_STRIDE, packFrame } from "../training/sampleFormat";

interface Clip {
  videoId: string;
  gloss: string;
  signer: string;
  path: string;
  frameStart: number;
  frameEnd: number;
  fps: number;
  split: string;
  source: string;
}

interface ToolState {
  phase: "idle" | "running" | "done" | "error";
  task: string;
  done: number;
  total: number;
  skipped: number;
  failed: string[];
  framesPerSecond: number;
  delegate: string | null;
  log: string[];
}

const state: ToolState = { phase: "idle", task: "", done: 0, total: 0, skipped: 0, failed: [], framesPerSecond: 0, delegate: null, log: [] };
(window as unknown as { __datasetTool: ToolState }).__datasetTool = state;

const logBox = document.getElementById("log") as HTMLPreElement;
const statusBox = document.getElementById("status") as HTMLElement;

function log(message: string): void {
  state.log.push(message);
  if (state.log.length > 400) state.log.shift();
  logBox.textContent = state.log.slice(-60).join("\n");
}

function render(): void {
  statusBox.textContent = `${state.task} · ${state.phase} · ${state.done}/${state.total} (skipped ${state.skipped}, failed ${state.failed.length}) · ${state.framesPerSecond.toFixed(1)} frames/s · ${state.delegate ?? "—"}`;
}

const fileUrl = (path: string) => `/__datasets/file?path=${encodeURIComponent(path)}`;

async function getJson<T>(path: string): Promise<T> {
  const response = await fetch(fileUrl(path));
  if (!response.ok) throw new Error(`${path}: ${response.status} ${await response.text()}`);
  return (await response.json()) as T;
}

async function listFolder(path: string): Promise<string[]> {
  const response = await fetch(`/__datasets/list?path=${encodeURIComponent(path)}`);
  return response.ok ? ((await response.json()) as string[]) : [];
}

async function save(path: string, data: unknown): Promise<void> {
  const response = await fetch(`/__datasets/save?path=${encodeURIComponent(path)}`, { method: "POST", body: JSON.stringify(data) });
  if (!response.ok) throw new Error(`Saving ${path}: ${response.status} ${await response.text()}`);
}

function toBase64(buffer: ArrayBuffer): string {
  const bytes = new Uint8Array(buffer);
  let text = "";
  for (let i = 0; i < bytes.length; i += 0x8000) text += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(text);
}

function once(target: EventTarget, event: string): Promise<void> {
  return new Promise((resolve, reject) => {
    const ok = () => {
      target.removeEventListener("error", bad);
      resolve();
    };
    const bad = () => {
      target.removeEventListener(event, ok);
      reject(new Error(`${event} failed`));
    };
    target.addEventListener(event, ok, { once: true });
    target.addEventListener("error", bad, { once: true });
  });
}

function seek(video: HTMLVideoElement, time: number): Promise<void> {
  const done = once(video, "seeked");
  video.currentTime = time;
  return done;
}

const POSE_EVERY = QUALITY_LEVELS[0].poseEvery;

/**
 * A blank frame between clips, so the VIDEO-mode trackers lose the previous clip's hands. It must be
 * the size of the clip: the hand tracker projects its last hand box onto the next picture, and on a
 * tiny picture that box can round to zero pixels, which breaks the MediaPipe graph for good.
 */
const blankCanvas = document.createElement("canvas");
function blankFrame(width: number, height: number): HTMLCanvasElement {
  if (blankCanvas.width !== width || blankCanvas.height !== height) {
    blankCanvas.width = Math.max(16, width);
    blankCanvas.height = Math.max(16, height);
  }
  const context = blankCanvas.getContext("2d");
  if (context) {
    context.fillStyle = "#000";
    context.fillRect(0, 0, blankCanvas.width, blankCanvas.height);
  }
  return blankCanvas;
}

async function processWlasl(delegate: DelegatePreference, limit: number): Promise<void> {
  state.task = "WLASL videos";
  const clips = await getJson<Clip[]>("wlasl/_clips.json");
  const finished = new Set((await listFolder("processed/wlasl")).map((file) => file.split("/").at(-1)?.replace(/\.json$/, "")));
  const todo = clips.filter((clip) => !finished.has(clip.videoId)).slice(0, limit);
  state.total = clips.length;
  state.skipped = clips.length - todo.length;
  state.done = state.skipped;
  render();

  let tracker = await LandmarkTracker.createWithFallback(delegate);
  state.delegate = tracker.delegate;
  const video = document.createElement("video");
  video.muted = true;
  video.playsInline = true;
  video.preload = "auto";
  (document.getElementById("stage") as HTMLElement).appendChild(video);

  const clock = { now: 0 };
  let frames = 0;
  const started = performance.now();
  for (const clip of todo) {
    for (let attempt = 1; attempt <= 2; attempt += 1) {
      try {
        const result = await processClip(clip, tracker, video, clock);
        frames += result.count;
        state.done += 1;
        state.framesPerSecond = frames / ((performance.now() - started) / 1000);
        if (state.done % 10 === 0) log(`${state.done}/${state.total} ${clip.gloss} (${clip.videoId}): ${result.count} frames, hands in ${result.handFrames}`);
        break;
      } catch (error) {
        const message = error instanceof Error ? error.message.split("\n")[0] : String(error);
        // A MediaPipe graph error leaves the trackers unusable: start fresh ones and try this clip again.
        try {
          tracker.close();
        } catch {
          // already broken
        }
        tracker = await LandmarkTracker.createWithFallback(delegate);
        clock.now += 5000;
        if (attempt === 2) {
          state.failed.push(clip.videoId);
          log(`FAILED ${clip.videoId} (${clip.gloss}): ${message}`);
        } else {
          log(`retrying ${clip.videoId} (${clip.gloss}) with fresh trackers: ${message.slice(0, 120)}`);
        }
      }
    }
    render();
  }
  tracker.close();
  video.remove();
}

/** One WLASL clip, frame by frame through the live engine's steps → processed/wlasl/<id>.json. */
async function processClip(clip: Clip, tracker: LandmarkTracker, video: HTMLVideoElement, clock: { now: number }): Promise<{ count: number; handFrames: number }> {
  const blob = await (await fetch(fileUrl(`wlasl/${clip.path}`))).blob();
  const url = URL.createObjectURL(blob);
  try {
    video.src = url;
    await once(video, "loadeddata");
    const fps = clip.fps > 0 ? clip.fps : 25;
    const available = Math.max(1, Math.floor(video.duration * fps + 1e-6));
    const first = Math.min(Math.max(1, clip.frameStart), available);
    const last = clip.frameEnd > 0 ? Math.min(clip.frameEnd, available) : available;
    const count = Math.max(1, last - first + 1);
    const width = video.videoWidth;
    const height = video.videoHeight;
    if (!(width > 0 && height > 0)) throw new Error("the video has no picture size");

    // Forget the previous clip: a gap in time, one blank frame of the clip's size, fresh smoothing.
    clock.now += 2000;
    const blank = blankFrame(width, height) as unknown as HTMLVideoElement;
    tracker.detectHands(blank, tracker.timestamp(clock.now));
    tracker.detectPose(blank, tracker.timestamp(clock.now + 1));
    clock.now += 1000;
    const assembler = new FrameAssembler();
    assembler.frame.width = width;
    assembler.frame.height = height;
    const buffer = new Float32Array(count * FRAME_STRIDE);
    const startTime = clock.now;
    let handFrames = 0;
    for (let i = 0; i < count; i += 1) {
      await seek(video, (first - 1 + i + 0.5) / fps);
      const now = startTime + (i * 1000) / fps;
      const timestamp = tracker.timestamp(now);
      const hands: HandLandmarkerResult = tracker.detectHands(video, timestamp);
      if (i % POSE_EVERY === 0 || !assembler.frame.pose.present) assembler.applyPose(tracker.detectPose(video, timestamp), now);
      assembler.applyHands(hands, now, width / height);
      assembler.frame.time = now;
      assembler.frame.seq += 1;
      if (assembler.frame.left.present || assembler.frame.right.present) handFrames += 1;
      packFrame(assembler.frame, startTime, buffer, i);
    }
    clock.now = startTime + (count * 1000) / fps;
    await save(`processed/wlasl/${clip.videoId}.json`, {
      format: "signbridge-raw-capture",
      dataset: "wlasl",
      tool: { delegate: tracker.delegate, poseEvery: POSE_EVERY, mediapipe: "@mediapipe/tasks-vision (app copy)" },
      ...clip,
      fps,
      width,
      height,
      frameCount: count,
      handFrames,
      frames: toBase64(encodeFrames(buffer)),
    });
    return { count, handFrames };
  } finally {
    URL.revokeObjectURL(url);
  }
}

/**
 * `out`: where the per-letter files go, so a held-out picture set (e.g. Mendeley's "Controlled
 * Evaluation Dataset") is kept apart from the training pictures.
 */
async function processAlphabet(delegate: DelegatePreference, folder: string, perLetter: number, out = "processed/alphabet"): Promise<void> {
  if (!/^processed\/[\w-]+$/.test(out)) throw new Error(`The output folder must be processed/<name>, not ${out}`);
  state.task = `Alphabet pictures → ${out}`;
  const files = (await listFolder(folder)).filter((file) => /\.(jpe?g|png)$/i.test(file));
  const byLetter = new Map<string, string[]>();
  for (const file of files) {
    const letter = letterOf(file.slice(folder.length + 1));
    if (!letter) continue;
    const list = byLetter.get(letter);
    if (list) list.push(file);
    else byLetter.set(letter, [file]);
  }
  const finished = new Set((await listFolder(out)).map((file) => file.split("/").at(-1)?.replace(/\.json$/, "")));
  // An even spread over each letter's pictures (they are often consecutive video frames of one person).
  const letters = [...byLetter.keys()].sort().filter((letter) => !finished.has(letter));
  state.total = letters.reduce((sum, letter) => sum + Math.min(perLetter, byLetter.get(letter)?.length ?? 0), 0);
  state.done = 0;
  state.skipped = finished.size;
  log(`${files.length} pictures; letters: ${[...byLetter.keys()].sort().map((l) => `${l}:${byLetter.get(l)?.length}`).join(" ")}`);
  render();

  const tracker = await LandmarkTracker.createWithFallback(delegate, "IMAGE");
  state.delegate = tracker.delegate;
  const started = performance.now();
  for (const letter of letters) {
    const all = (byLetter.get(letter) ?? []).sort();
    const step = Math.max(1, all.length / perLetter);
    const chosen = Array.from({ length: Math.min(perLetter, all.length) }, (_, i) => all[Math.floor(i * step)]);
    const pictures: unknown[] = [];
    for (const file of chosen) {
      try {
        const blob = await (await fetch(fileUrl(file))).blob();
        const bitmap = await createImageBitmap(blob);
        const hands = tracker.detectHandsInImage(bitmap);
        const pose = tracker.detectPoseInImage(bitmap);
        pictures.push({
          file,
          width: bitmap.width,
          height: bitmap.height,
          hands: hands.landmarks.map((landmarks, i) => ({
            label: hands.handedness[i]?.[0]?.categoryName ?? null,
            score: hands.handedness[i]?.[0]?.score ?? 0,
            points: landmarks.flatMap((p) => [p.x, p.y, p.z]),
          })),
          pose: pose.landmarks[0] ? pose.landmarks[0].flatMap((p) => [p.x, p.y, p.z, p.visibility ?? 1]) : null,
        });
        bitmap.close();
      } catch (error) {
        state.failed.push(file);
        log(`FAILED ${file}: ${error instanceof Error ? error.message : String(error)}`);
      }
      state.done += 1;
      state.framesPerSecond = state.done / ((performance.now() - started) / 1000);
      if (state.done % 25 === 0) render();
    }
    await save(`${out}/${letter}.json`, {
      format: "signbridge-alphabet-landmarks",
      source: folder,
      tool: { delegate: tracker.delegate, mode: "IMAGE", mediapipe: "@mediapipe/tasks-vision (app copy)" },
      letter,
      available: all.length,
      pictures,
    });
    const found = pictures.filter((p) => (p as { hands: unknown[] }).hands.length > 0).length;
    log(`${letter}: ${pictures.length} pictures, a hand found in ${found}`);
    render();
  }
  tracker.close();
}

async function run(task: () => Promise<void>): Promise<void> {
  if (state.phase === "running") return;
  state.phase = "running";
  state.failed = [];
  render();
  try {
    await task();
    state.phase = "done";
  } catch (error) {
    state.phase = "error";
    log(`ERROR: ${error instanceof Error ? error.message : String(error)}`);
  }
  render();
}

const delegateInput = document.getElementById("delegate") as HTMLSelectElement;
const limitInput = document.getElementById("limit") as HTMLInputElement;
const folderInput = document.getElementById("folder") as HTMLInputElement;
const perLetterInput = document.getElementById("per-letter") as HTMLInputElement;
const delegate = () => delegateInput.value as DelegatePreference;

document.getElementById("wlasl")?.addEventListener("click", () => void run(() => processWlasl(delegate(), Number(limitInput.value) || Infinity)));
document.getElementById("alphabet")?.addEventListener("click", () =>
  void run(() => processAlphabet(delegate(), folderInput.value.trim(), Number(perLetterInput.value) || 200)),
);
/** For scripted runs: window.__runDatasetTool("wlasl" | "alphabet", options). */
(window as unknown as { __runDatasetTool: (task: string, options?: Record<string, unknown>) => void }).__runDatasetTool = (task, options = {}) => {
  const d = (options.delegate as DelegatePreference) ?? "auto";
  if (task === "wlasl") void run(() => processWlasl(d, Number(options.limit) || Infinity));
  else if (task === "alphabet") {
    const out = options.out === undefined ? undefined : String(options.out);
    void run(() => processAlphabet(d, String(options.folder), Number(options.perLetter) || 200, out));
  }
};
render();
