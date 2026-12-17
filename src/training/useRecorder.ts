/** React state machine for recording one sample: idle → countdown 3-2-1 → recording → saving → idle. */
import { useCallback, useEffect, useRef, useState } from "react";
import { isMotionLetter } from "../recognition/letters";
import { library } from "../storage/useLibrary";
import type { SampleRecord } from "../storage/types";
import { getEngine } from "../tracking/engine";
import { STATIC_CATEGORIES, type WordRecord } from "../vocabulary/types";
import { captureSample, wait } from "./recorder";
import { finalizeCapture, type SampleIssue } from "./sampleQuality";

export type RecorderPhase = "idle" | "countdown" | "recording" | "saving";

export type RecorderResult =
  | { kind: "saved"; sample: SampleRecord; wordId: string }
  | { kind: "rejected"; issues: SampleIssue[] }
  | { kind: "error"; message: string };

export interface RecorderOptions {
  word: WordRecord | null;
  durationMs: number;
  countdownStepMs: number;
  onFinished?: (result: RecorderResult) => void;
}

const isAbort = (error: unknown) => error instanceof DOMException && error.name === "AbortError";

export function useRecorder({ word, durationMs, countdownStepMs, onFinished }: RecorderOptions) {
  const [phase, setPhase] = useState<RecorderPhase>("idle");
  const [count, setCount] = useState(3);
  const [result, setResult] = useState<RecorderResult | null>(null);
  const controller = useRef<AbortController | null>(null);
  const latest = useRef({ word, durationMs, countdownStepMs, onFinished });
  useEffect(() => {
    latest.current = { word, durationMs, countdownStepMs, onFinished };
  });

  const cancel = useCallback(() => controller.current?.abort(), []);

  const start = useCallback(async () => {
    const { word: target, durationMs: duration, countdownStepMs: step } = latest.current;
    if (!target || controller.current) return;
    const abort = new AbortController();
    controller.current = abort;
    setResult(null);
    try {
      setPhase("countdown");
      for (let n = 3; n >= 1; n -= 1) {
        setCount(n);
        await wait(step, abort.signal);
      }
      setPhase("recording");
      const raw = await captureSample(getEngine(), duration, abort.signal);
      setPhase("saving");
      const finalized = finalizeCapture(raw, {
        expectedHands: target.oneOrTwoHanded,
        // J and Z are drawn in the air: a take without movement gets the "little movement" warning.
        isStatic: STATIC_CATEGORIES.has(target.category) && !isMotionLetter(target.id),
      });
      const outcome: RecorderResult = finalized.accepted
        ? { kind: "saved", sample: await library.addSample(target.id, finalized), wordId: target.id }
        : { kind: "rejected", issues: finalized.quality.issues };
      setResult(outcome);
      latest.current.onFinished?.(outcome);
    } catch (error) {
      if (!isAbort(error)) {
        const outcome: RecorderResult = { kind: "error", message: error instanceof Error ? error.message : String(error) };
        setResult(outcome);
        latest.current.onFinished?.(outcome);
      }
    } finally {
      controller.current = null;
      setPhase("idle");
    }
  }, []);

  // Switching word or leaving the screen cancels a recording in progress.
  useEffect(() => cancel, [word?.id, cancel]);

  const clearResult = useCallback(() => setResult(null), []);

  return { phase, count, result, start, cancel, clearResult };
}
