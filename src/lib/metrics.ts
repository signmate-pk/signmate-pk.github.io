/**
 * Measured performance, for the "Performance targets" check on the Accuracy Test page. Everything is
 * recorded while the app runs normally, in fixed-size buffers, so measuring costs (almost) nothing and
 * never grows:
 *  - startup: page opened → screen shown, hand tracking ready, first tracked frame, recognizer ready;
 *  - tracking FPS once a second while the camera runs;
 *  - recognition time per window, and sign end → word, for every sign;
 *  - memory once a minute (JavaScript heap baseline + live TensorFlow.js tensors in the worker), so a
 *    long session shows whether anything grows.
 */
import { recognizer } from "../recognition/client";
import { live } from "../recognition/live";
import { getEngine } from "../tracking/engine";
import { jsHeapMb } from "../tracking/perf";
import { RollingSeries, slopePerHour } from "./stats";

export interface StartupTimes {
  /** Times since the page started opening (ms). */
  screenMs: number | null;
  trackerMs: number | null;
  firstFrameMs: number | null;
  recognizerMs: number | null;
}

export interface MemoryPoint {
  /** ms since the page opened. */
  time: number;
  /** Lowest heap seen in that minute (the baseline after garbage collection), MB. */
  heapMb: number | null;
  tensors: number | null;
}

export interface MemoryTrend {
  minutes: number;
  latest: MemoryPoint | null;
  /** Heap growth per hour, from minute 3 on (null until 10 minutes are measured). */
  growthMbPerHour: number | null;
  tensorsFirst: number | null;
  tensorsLatest: number | null;
}

const SAMPLE_MS = 1000;
const MEMORY_POINTS = 6 * 60; // six hours of minutes
const WARM_UP_MINUTES = 2;
const MIN_TREND_MINUTES = 10;

class Metrics {
  readonly fps = new RollingSeries(900); // last 15 minutes of camera time
  readonly windowMs = new RollingSeries(500);
  readonly wordLatencyMs = new RollingSeries(500);
  readonly startup: StartupTimes = { screenMs: null, trackerMs: null, firstFrameMs: null, recognizerMs: null };
  private readonly memory: MemoryPoint[] = [];
  private minuteHeap: number | null = null;
  private ticks = 0;
  private started = false;

  start(): void {
    if (this.started) return;
    this.started = true;
    const engine = getEngine();

    const offStatus = engine.subscribe(() => {
      if (this.startup.trackerMs === null && engine.getStatus().models.state === "ready") {
        this.startup.trackerMs = performance.now();
        offStatus();
      }
    });
    const offFrame = engine.onFrame(() => {
      this.startup.firstFrameMs ??= performance.now();
      offFrame();
    });
    const offRecognizer = recognizer.subscribe(() => {
      if (this.startup.recognizerMs === null && recognizer.getStatus().state === "ready") {
        this.startup.recognizerMs = performance.now();
        offRecognizer();
      }
    });
    recognizer.onResult((result) => this.windowMs.push(result.ms / Math.max(1, result.windows)));
    live.onDecision((decision) => {
      // Only plausible measurements: frames from a source with its own clock (a test harness, a
      // replayed file) would otherwise produce meaningless, even negative, latencies.
      if (decision.latencyMs >= 0 && decision.latencyMs < 10_000) this.wordLatencyMs.push(decision.latencyMs);
    });

    window.setInterval(() => this.tick(), SAMPLE_MS);
  }

  /** The first screen has been drawn. */
  markScreen(): void {
    this.startup.screenMs ??= performance.now();
  }

  private tick(): void {
    this.ticks += 1;
    const engine = getEngine();
    const status = engine.getStatus();
    if (status.attached && status.camera.state === "live" && status.models.state === "ready") {
      const { fps } = engine.getPerf();
      if (fps > 0) this.fps.push(fps);
    }
    const heap = jsHeapMb();
    if (heap !== null) this.minuteHeap = this.minuteHeap === null ? heap : Math.min(this.minuteHeap, heap);
    if (this.ticks % 60 === 0) void this.closeMinute();
  }

  private async closeMinute(): Promise<void> {
    const heapMb = this.minuteHeap;
    this.minuteHeap = null;
    const tensors = recognizer.started ? await recognizer.tensorCount() : null;
    this.memory.push({ time: performance.now(), heapMb, tensors });
    if (this.memory.length > MEMORY_POINTS) this.memory.shift();
  }

  memoryTrend(): MemoryTrend {
    const usable = this.memory.slice(WARM_UP_MINUTES).filter((point) => point.heapMb !== null);
    const withTensors = this.memory.filter((point) => point.tensors !== null);
    return {
      minutes: this.memory.length,
      latest: this.memory.at(-1) ?? null,
      growthMbPerHour:
        usable.length >= MIN_TREND_MINUTES - WARM_UP_MINUTES ? slopePerHour(usable.map((p) => ({ time: p.time, value: p.heapMb as number }))) : null,
      tensorsFirst: withTensors[0]?.tensors ?? null,
      tensorsLatest: withTensors.at(-1)?.tensors ?? null,
    };
  }
}

export const metrics = new Metrics();
