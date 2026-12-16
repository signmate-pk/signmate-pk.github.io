/** Captures a fixed-length window of tracked frames from the engine. */
import type { TrackingEngine } from "../tracking/engine";
import { FRAME_STRIDE, packFrame } from "./sampleFormat";
import type { RawCapture } from "./sampleQuality";

/** Highest frame rate we size the buffer for (cameras deliver ≤ 60 fps). */
const MAX_FPS = 60;

/**
 * Records every tracked frame for `durationMs`, starting with the next frame. Resolves with the raw
 * frames; rejects with an AbortError when `signal` aborts, or an Error when the camera sends nothing.
 */
export function captureSample(engine: TrackingEngine, durationMs: number, signal: AbortSignal): Promise<RawCapture> {
  return new Promise((resolve, reject) => {
    const capacity = Math.ceil((durationMs / 1000) * MAX_FPS) + 10;
    const buffer = new Float32Array(capacity * FRAME_STRIDE);
    let count = 0;
    let startTime = -1;
    let width = 0;
    let height = 0;
    let luminance: number | null = null;
    let settled = false;

    const finish = () => {
      if (settled) return;
      settled = true;
      cleanup();
      resolve({ frames: buffer.slice(0, count * FRAME_STRIDE), frameCount: count, width, height, luminance });
    };
    const fail = (error: Error) => {
      if (settled) return;
      settled = true;
      cleanup();
      reject(error);
    };

    const unsubscribe = engine.onFrame((frame) => {
      if (startTime < 0) startTime = frame.time;
      if (frame.time - startTime > durationMs || count >= capacity) {
        finish();
        return;
      }
      packFrame(frame, startTime, buffer, count);
      count += 1;
      width = frame.width;
      height = frame.height;
      const current = engine.getLuminance();
      if (current !== null) luminance = luminance === null ? current : Math.min(luminance, current);
    });

    // Safety net: a camera that stops delivering frames must not hang the recorder.
    const timeout = window.setTimeout(() => {
      if (count > 0) finish();
      else fail(new Error("The camera is not sending pictures. Check the camera view and try again."));
    }, durationMs + 2500);

    const onAbort = () => fail(new DOMException("Recording cancelled", "AbortError"));
    signal.addEventListener("abort", onAbort);

    function cleanup() {
      unsubscribe();
      window.clearTimeout(timeout);
      signal.removeEventListener("abort", onAbort);
    }

    if (signal.aborted) onAbort();
  });
}

/** Waits `ms`, or rejects with an AbortError when `signal` aborts. */
export function wait(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal.aborted) {
      reject(new DOMException("Cancelled", "AbortError"));
      return;
    }
    const id = window.setTimeout(() => {
      signal.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      window.clearTimeout(id);
      reject(new DOMException("Cancelled", "AbortError"));
    };
    signal.addEventListener("abort", onAbort, { once: true });
  });
}
