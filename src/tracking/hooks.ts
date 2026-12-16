/** React bindings for the tracking engine. */
import { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from "react";
import { getEngine, type EngineStatus, type FrameListener, type PerfSnapshot } from "./engine";
import type { AssignmentMethod } from "./types";

export function useEngineStatus(): EngineStatus {
  const engine = getEngine();
  return useSyncExternalStore(engine.subscribe, engine.getStatus);
}

/** Samples the performance numbers every `intervalMs` while `enabled`. */
export function usePerf(intervalMs = 250, enabled = true): PerfSnapshot | null {
  const [perf, setPerf] = useState<PerfSnapshot | null>(null);
  useEffect(() => {
    if (!enabled) return;
    const engine = getEngine();
    const tick = () => setPerf(engine.getPerf());
    tick();
    const id = window.setInterval(tick, intervalMs);
    return () => window.clearInterval(id);
  }, [intervalMs, enabled]);
  return perf;
}

/** Runs `listener` for every tracked frame (synchronously; keep it fast). */
export function useFrameListener(listener: FrameListener): void {
  const latest = useRef(listener);
  useLayoutEffect(() => {
    latest.current = listener;
  });
  useEffect(() => getEngine().onFrame((frame) => latest.current(frame)), []);
}

export interface TrackingSummary {
  left: { present: boolean; score: number };
  right: { present: boolean; score: number };
  body: boolean;
  assignment: AssignmentMethod;
}

/** No tracked frame for this long → show "not visible". */
const STALE_MS = 2000;

const EMPTY_SUMMARY: TrackingSummary = {
  left: { present: false, score: 0 },
  right: { present: false, score: 0 },
  body: false,
  assignment: "none",
};

function sameSummary(a: TrackingSummary, b: TrackingSummary): boolean {
  return (
    a.left.present === b.left.present &&
    a.right.present === b.right.present &&
    Math.abs(a.left.score - b.left.score) < 0.02 &&
    Math.abs(a.right.score - b.right.score) < 0.02 &&
    a.body === b.body &&
    a.assignment === b.assignment
  );
}

/** A low-rate (≈8 Hz) summary of what is tracked, for status displays (no re-render per frame). */
export function useTrackingSummary(intervalMs = 125): TrackingSummary {
  const [summary, setSummary] = useState<TrackingSummary>(EMPTY_SUMMARY);
  useEffect(() => {
    const engine = getEngine();
    const id = window.setInterval(() => {
      const frame = engine.getFrame();
      // Generous freshness: a slow laptop may track only a few frames per second.
      const fresh = engine.getStatus().attached && performance.now() - frame.time < STALE_MS;
      const next: TrackingSummary = fresh
        ? {
            left: { present: frame.left.present, score: frame.left.score },
            right: { present: frame.right.present, score: frame.right.score },
            body: frame.pose.present,
            assignment: frame.assignment,
          }
        : EMPTY_SUMMARY;
      setSummary((previous) => (sameSummary(previous, next) ? previous : next));
    }, intervalMs);
    return () => window.clearInterval(id);
  }, [intervalMs]);
  return summary;
}
