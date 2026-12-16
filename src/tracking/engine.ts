/**
 * The tracking engine: camera → MediaPipe (hands + pose) → left/right assignment → smoothing →
 * guidance → listeners → drawing. One instance for the whole app (getEngine()), shared by every screen
 * that shows the camera, so switching screens never restarts the camera or reloads the models.
 *
 * Speed rules:
 *  - One pass per CAMERA frame (requestVideoFrameCallback), never per screen refresh.
 *  - Pose runs every Nth frame (it only anchors the body; hands run every frame).
 *  - When the laptop cannot keep up, resolution then pose rate step down (adaptive.ts) instead of lagging.
 *  - If the GPU turns out slower than the CPU (weak or software GPU drivers), switch to CPU once.
 *  - Per-frame work writes into preallocated buffers; the frame object is reused.
 * Privacy: only landmark numbers are kept, in memory. No image is stored or sent anywhere.
 */
import { errorMessage, recordDiagnostic } from "../lib/diagnostics";
import { AdaptiveController, QUALITY_LEVELS } from "./adaptive";
import { FrameAssembler } from "./assemble";
import { CameraController, type CameraRequest, type CameraStatus } from "./camera";
import { DEFAULT_ENGINE_SETTINGS, type CameraQuality, type EngineSettings } from "./engineSettings";
import { LuminanceSampler } from "./luminance";
import { SMOOTHING_PRESETS } from "./oneEuro";
import { OverlayRenderer, type OverlayOptions } from "./overlay";
import { CounterRate, jsHeapMb, RateMeter, RollingStat } from "./perf";
import { evaluateQuality, GuidanceDebouncer, type GuidanceCode } from "./quality";
import { LandmarkTracker, type Delegate } from "./tracker";
import type { TrackingFrame } from "./types";

export type ModelStatus =
  | { state: "idle" }
  | { state: "loading" }
  | { state: "ready"; delegate: Delegate; loadMs: number; note: string | null }
  | { state: "error"; message: string };

export interface EngineStatus {
  camera: CameraStatus;
  models: ModelStatus;
  /** A camera view is on screen and tracking runs. */
  attached: boolean;
  guidance: GuidanceCode | null;
  qualityLevel: number;
}

export interface PerfSnapshot {
  /** Frames tracked per second. */
  fps: number;
  /** Frames the camera delivers per second. */
  cameraFps: number;
  handMs: number;
  poseMs: number;
  /** Whole tracking step (hands + pose + assignment + smoothing + guidance). */
  trackMs: number;
  drawMs: number;
  /** Camera frame → skeleton drawn. */
  latencyMs: number | null;
  /** True when measured from the camera's capture time, false when from frame arrival. */
  latencyFromCapture: boolean;
  resolution: string;
  qualityLabel: string;
  adaptive: boolean;
  poseEvery: number;
  delegate: Delegate | null;
  hands: number;
  handScore: number | null;
  heapMb: number | null;
  frames: number;
  frameErrors: number;
}

export type FrameListener = (frame: TrackingFrame) => void;

const QUALITY_INDEX: Record<Exclude<CameraQuality, "auto">, number> = { "720p": 0, "540p": 1, "360p": 2 };
const GPU_CHECK_FRAMES = 40;
const GPU_SKIP_FRAMES = 10; // first frames include shader compilation
const GPU_SLOW_MS = 60;
const LUMINANCE_EVERY = 15;
const STALL_MS = 1500;
/** Hands MediaPipe may report live: the signer's two plus one spare (see handFilter.ts). */
const LIVE_MAX_HANDS = 3;
/** A hand lost for up to this long keeps its place (about two camera frames at 30 fps). */
const HAND_HOLD_MS = 90;

export class TrackingEngine {
  readonly camera = new CameraController();
  private tracker: LandmarkTracker | null = null;
  private trackerGeneration = 0;
  private loadingModels = false;
  private renderer: OverlayRenderer | null = null;
  private resizeObserver: ResizeObserver | null = null;
  private slot: HTMLElement | null = null;
  private readonly parking: HTMLDivElement;
  /** Pose copy, left/right assignment and smoothing (shared with the dataset tool). */
  private readonly assembler = new FrameAssembler(undefined, SMOOTHING_PRESETS.medium, { holdMs: HAND_HOLD_MS, filterHands: true });
  private readonly frame = this.assembler.frame;
  private readonly frameListeners = new Set<FrameListener>();
  private readonly statusListeners = new Set<() => void>();
  private status: EngineStatus;
  private settings: EngineSettings = DEFAULT_ENGINE_SETTINGS;
  private overlay: OverlayOptions = TrackingEngine.overlayFrom(DEFAULT_ENGINE_SETTINGS);
  private readonly luminanceSampler = new LuminanceSampler();
  private luminance: number | null = null;
  private readonly debouncer = new GuidanceDebouncer();
  private activeIssues: readonly GuidanceCode[] = [];
  private requireBothHands = false;
  private readonly adaptive = new AdaptiveController(0);
  private frameIndex = 0;

  // Frame loop
  private looping = false;
  private loopToken = 0;
  private videoFrameHandle = 0;
  private animationHandle = 0;
  private useAnimationFrame = false;
  private fallbackFrames = 0;
  private lastMediaTime = -1;
  private lastFrameAt = 0;
  private stalls = 0;
  private watchdog: number | undefined;
  private gpuSamples: number[] = [];
  private gpuChecked = false;

  // Performance
  private readonly cameraRate = new CounterRate();
  private readonly processRate = new RateMeter();
  private readonly handStat = new RollingStat();
  private readonly poseStat = new RollingStat();
  private readonly trackStat = new RollingStat();
  private readonly drawStat = new RollingStat();
  private readonly latencyStat = new RollingStat();
  private latencyFromCapture = false;
  private frameErrors = 0;
  private readonly unsubscribeCamera: () => void;

  constructor() {
    // A hidden holder keeps the <video> in the document (so it keeps playing) when no screen shows it.
    const parking = document.createElement("div");
    parking.setAttribute("aria-hidden", "true");
    parking.style.cssText = "position:fixed;left:0;top:0;width:1px;height:1px;overflow:hidden;opacity:0;pointer-events:none;";
    document.body.appendChild(parking);
    parking.appendChild(this.camera.video);
    this.parking = parking;
    this.status = {
      camera: this.camera.getStatus(),
      models: { state: "idle" },
      attached: false,
      guidance: null,
      qualityLevel: 0,
    };
    this.unsubscribeCamera = this.camera.subscribe((camera) => {
      if (camera.state !== "live") this.cameraRate.clear();
      this.setStatus({ camera });
      // A new stream: make sure the frame callback is attached to it.
      if (camera.state === "live" && this.looping) this.reschedule();
    });
  }

  // ------------------------------------------------------------------ public API

  readonly getStatus = (): EngineStatus => this.status;

  readonly subscribe = (listener: () => void): (() => void) => {
    this.statusListeners.add(listener);
    return () => this.statusListeners.delete(listener);
  };

  /**
   * Called synchronously after every tracked frame. The frame object is reused: copy what you keep.
   */
  onFrame(listener: FrameListener): () => void {
    this.frameListeners.add(listener);
    return () => this.frameListeners.delete(listener);
  }

  /** Latest picture brightness 0..255 (sampled about twice a second), or null before the first sample. */
  getLuminance(): number | null {
    return this.luminance;
  }

  /** Every framing/lighting issue active right now (priority order), not only the one on screen. */
  getActiveIssues(): readonly GuidanceCode[] {
    return this.activeIssues;
  }

  /** The latest tracked frame (reused object: read it, do not keep or modify it). */
  getFrame(): Readonly<TrackingFrame> {
    return this.frame;
  }

  /** Starts loading the trackers (call at app start so they are ready when the camera is). */
  preload(): void {
    this.loadModels(false);
  }

  retryModels(): void {
    if (!this.tracker) this.loadModels(true);
  }

  /** Shows the camera inside `slot` and draws onto `canvas`. Returns the detach function. */
  attach(slot: HTMLElement, canvas: HTMLCanvasElement): () => void {
    this.slot = slot;
    slot.appendChild(this.camera.video);
    this.camera.resume();

    const renderer = new OverlayRenderer(canvas);
    this.renderer = renderer;
    this.resizeObserver?.disconnect();
    this.resizeObserver = new ResizeObserver((entries) => {
      const box = entries[0]?.contentRect;
      if (box) renderer.resize(box.width, box.height);
    });
    this.resizeObserver.observe(canvas);
    const rect = canvas.getBoundingClientRect();
    renderer.resize(rect.width, rect.height);

    this.loadModels(false);
    if (this.camera.getStatus().state === "idle") void this.camera.start(this.cameraRequest());
    this.startLoop();
    this.setStatus({ attached: true });
    return () => this.detach(slot);
  }

  applySettings(next: EngineSettings): void {
    const previous = this.settings;
    this.settings = next;
    this.overlay = TrackingEngine.overlayFrom(next);

    if (previous.smoothing !== next.smoothing) {
      this.assembler.setSmoothing(next.smoothing === "off" ? null : SMOOTHING_PRESETS[next.smoothing]);
    }
    if (previous.delegate !== next.delegate && (this.tracker || this.loadingModels)) this.loadModels(true);
    if (previous.cameraQuality !== next.cameraQuality) {
      if (next.cameraQuality === "auto") {
        this.adaptive.reset(previous.cameraQuality === "auto" ? this.adaptive.level : QUALITY_INDEX[previous.cameraQuality]);
      }
      const level = QUALITY_LEVELS[this.currentLevel()];
      void this.camera.setResolution(level.width, level.height);
      this.setStatus({ qualityLevel: this.currentLevel() });
    }
    if (previous.cameraId !== next.cameraId && this.camera.getStatus().state !== "idle") {
      void this.camera.start(this.cameraRequest());
    }
    if (!next.keepCameraOn && previous.keepCameraOn && !this.slot) this.camera.stop();
  }

  /** Screens that need both hands (e.g. recording a two-handed sign) turn this on. */
  setRequireBothHands(required: boolean): void {
    this.requireBothHands = required;
  }

  getPerf(): PerfSnapshot {
    const now = performance.now();
    const camera = this.camera.getStatus();
    const level = QUALITY_LEVELS[this.currentLevel()];
    const { left, right } = this.frame;
    const present = (left.present ? 1 : 0) + (right.present ? 1 : 0);
    const scoreSum = (left.present ? left.score : 0) + (right.present ? right.score : 0);
    return {
      fps: this.looping ? this.processRate.rate(now) : 0,
      cameraFps: this.cameraRate.rate(now),
      handMs: this.handStat.mean(),
      poseMs: this.poseStat.mean(),
      trackMs: this.trackStat.mean(),
      drawMs: this.drawStat.mean(),
      latencyMs: this.latencyStat.size > 0 ? this.latencyStat.mean() : null,
      latencyFromCapture: this.latencyFromCapture,
      resolution: camera.state === "live" ? `${camera.width}×${camera.height}` : "—",
      qualityLabel: level.label,
      adaptive: this.settings.cameraQuality === "auto",
      poseEvery: this.settings.poseEnabled ? level.poseEvery : 0,
      delegate: this.tracker?.delegate ?? null,
      hands: present,
      handScore: present > 0 ? scoreSum / present : null,
      heapMb: jsHeapMb(),
      frames: this.frame.seq,
      frameErrors: this.frameErrors,
    };
  }

  dispose(): void {
    this.stopLoop();
    this.unsubscribeCamera();
    this.camera.dispose();
    this.resizeObserver?.disconnect();
    this.parking.remove();
    this.frameListeners.clear();
    this.statusListeners.clear();
  }

  // ------------------------------------------------------------------ models

  private loadModels(force: boolean): void {
    if (!force && (this.tracker || this.loadingModels)) return;
    const generation = ++this.trackerGeneration;
    const previous = this.status.models;
    const started = performance.now();
    this.loadingModels = true;
    this.setStatus({ models: { state: "loading" } });
    LandmarkTracker.createWithFallback(this.settings.delegate, "VIDEO", LIVE_MAX_HANDS)
      .then((tracker) => {
        if (generation !== this.trackerGeneration) return;
        this.tracker = tracker;
        this.gpuSamples = [];
        this.gpuChecked = false;
        const note = this.settings.delegate !== "CPU" && tracker.delegate === "CPU" ? "GPU unavailable, using CPU" : null;
        const loadMs = performance.now() - started;
        recordDiagnostic("info", "tracking", `Trackers ready on ${tracker.delegate} in ${loadMs.toFixed(0)} ms`);
        this.setStatus({ models: { state: "ready", delegate: tracker.delegate, loadMs, note } });
      })
      .catch((error: unknown) => {
        if (generation !== this.trackerGeneration) return;
        const message = errorMessage(error);
        if (this.tracker && previous.state === "ready") {
          recordDiagnostic("warn", "tracking", `Could not switch trackers, keeping the current ones: ${message}`);
          this.setStatus({ models: previous });
          return;
        }
        recordDiagnostic("error", "tracking", `Hand tracking failed to load: ${message}`);
        this.setStatus({ models: { state: "error", message } });
      })
      .finally(() => {
        if (generation === this.trackerGeneration) this.loadingModels = false;
      });
  }

  /** Some laptops expose a GPU that is slower than their CPU; measure once and switch if so. */
  private checkGpuSpeed(tracker: LandmarkTracker, handMs: number): void {
    if (this.gpuChecked || tracker.delegate !== "GPU" || this.settings.delegate !== "auto") return;
    this.gpuSamples.push(handMs);
    if (this.gpuSamples.length < GPU_CHECK_FRAMES) return;
    this.gpuChecked = true;
    const sorted = this.gpuSamples.slice(GPU_SKIP_FRAMES).sort((a, b) => a - b);
    const median = sorted[Math.floor(sorted.length / 2)];
    if (median <= GPU_SLOW_MS) return;
    recordDiagnostic("warn", "tracking", `GPU hand tracking takes ${median.toFixed(0)} ms per frame; trying the CPU`);
    const started = performance.now();
    LandmarkTracker.create("CPU", "VIDEO", LIVE_MAX_HANDS).then(
      (cpu) => {
        if (this.tracker !== tracker) return;
        this.tracker = cpu;
        this.setStatus({
          models: { state: "ready", delegate: "CPU", loadMs: performance.now() - started, note: "GPU was slow on this device, switched to CPU" },
        });
      },
      (error: unknown) => recordDiagnostic("warn", "tracking", `CPU tracker failed, staying on GPU: ${errorMessage(error)}`),
    );
  }

  // ------------------------------------------------------------------ camera view

  private detach(slot: HTMLElement): void {
    if (this.slot !== slot) return;
    this.slot = null;
    this.stopLoop();
    this.renderer = null;
    this.resizeObserver?.disconnect();
    this.resizeObserver = null;
    this.parking.appendChild(this.camera.video);
    this.camera.resume();
    this.debouncer.reset();
    this.activeIssues = [];
    this.setStatus({ attached: false, guidance: null });
    if (!this.settings.keepCameraOn) this.camera.stop();
  }

  private currentLevel(): number {
    return this.settings.cameraQuality === "auto" ? this.adaptive.level : QUALITY_INDEX[this.settings.cameraQuality];
  }

  private cameraRequest(): CameraRequest {
    const level = QUALITY_LEVELS[this.currentLevel()];
    return { deviceId: this.settings.cameraId, width: level.width, height: level.height };
  }

  private static overlayFrom(settings: EngineSettings): OverlayOptions {
    return {
      mirror: settings.mirror,
      showVideo: settings.showVideo,
      showSkeleton: settings.showSkeleton,
      showPose: settings.showPose && settings.poseEnabled,
    };
  }

  // ------------------------------------------------------------------ frame loop

  private startLoop(): void {
    if (this.looping) return;
    this.looping = true;
    const token = ++this.loopToken;
    this.lastFrameAt = performance.now();
    this.stalls = 0;
    this.schedule(token);
    window.clearInterval(this.watchdog);
    this.watchdog = window.setInterval(() => this.checkStall(token), 1000);
  }

  private stopLoop(): void {
    this.looping = false;
    this.loopToken += 1;
    this.cancelScheduled();
    window.clearInterval(this.watchdog);
    this.processRate.clear();
  }

  private cancelScheduled(): void {
    if (this.videoFrameHandle) {
      this.camera.video.cancelVideoFrameCallback(this.videoFrameHandle);
      this.videoFrameHandle = 0;
    }
    if (this.animationHandle) {
      cancelAnimationFrame(this.animationHandle);
      this.animationHandle = 0;
    }
  }

  private reschedule(): void {
    if (!this.looping) return;
    this.cancelScheduled();
    this.schedule(this.loopToken);
  }

  private schedule(token: number): void {
    if (token !== this.loopToken) return;
    const video = this.camera.video;
    if (!this.useAnimationFrame && typeof video.requestVideoFrameCallback === "function") {
      this.videoFrameHandle = video.requestVideoFrameCallback((now, metadata) => {
        this.videoFrameHandle = 0;
        this.onVideoFrame(token, now, metadata.captureTime ?? null, metadata.presentedFrames);
      });
      return;
    }
    // Fallback: poll once per screen refresh and work only when the video shows a new frame.
    this.animationHandle = requestAnimationFrame((now) => {
      this.animationHandle = 0;
      if (video.readyState >= 2 && video.currentTime !== this.lastMediaTime) {
        this.lastMediaTime = video.currentTime;
        this.fallbackFrames += 1;
        this.onVideoFrame(token, now, null, this.fallbackFrames);
      } else {
        this.schedule(token);
      }
    });
  }

  private checkStall(token: number): void {
    if (token !== this.loopToken || document.hidden) return;
    const camera = this.camera.getStatus();
    const now = performance.now();
    if (camera.state !== "live" || camera.muted) {
      this.lastFrameAt = now;
      return;
    }
    if (now - this.lastFrameAt < STALL_MS) return;
    this.stalls += 1;
    this.lastFrameAt = now;
    this.camera.resume();
    if (this.stalls >= 3 && !this.useAnimationFrame) {
      this.useAnimationFrame = true;
      recordDiagnostic("warn", "tracking", "Video frame callbacks stalled; switched to animation-frame polling");
    }
    this.reschedule();
  }

  private onVideoFrame(token: number, now: number, captureTime: number | null, presentedFrames: number): void {
    if (token !== this.loopToken) return;
    this.lastFrameAt = now;
    this.stalls = 0;
    // Ask for the next frame before working, so a frame that arrives meanwhile is not missed.
    this.schedule(token);
    try {
      this.processFrame(now, captureTime, presentedFrames);
    } catch (error) {
      this.frameErrors += 1;
      if (this.frameErrors <= 5 || this.frameErrors % 100 === 0) {
        recordDiagnostic("error", "tracking", `Frame ${this.frame.seq} failed (${this.frameErrors} so far): ${errorMessage(error)}`);
      }
    }
  }

  private processFrame(now: number, captureTime: number | null, presentedFrames: number): void {
    const video = this.camera.video;
    const width = video.videoWidth;
    const height = video.videoHeight;
    const renderer = this.renderer;
    if (!width || !height || !renderer) return;
    this.cameraRate.push(now, presentedFrames);

    const frame = this.frame;
    const tracker = this.tracker;
    let tracked = false;
    if (tracker) {
      const started = performance.now();
      frame.width = width;
      frame.height = height;
      const timestamp = tracker.timestamp(now);
      const hands = tracker.detectHands(video, timestamp);
      const handsDone = performance.now();
      this.handStat.push(handsDone - started);
      this.checkGpuSpeed(tracker, handsDone - started);

      const poseEvery = this.settings.poseEnabled ? QUALITY_LEVELS[this.currentLevel()].poseEvery : 0;
      if (poseEvery > 0 && (this.frameIndex % poseEvery === 0 || !frame.pose.present)) {
        const pose = tracker.detectPose(video, timestamp);
        this.poseStat.push(performance.now() - handsDone);
        this.assembler.applyPose(pose, now);
      } else if (poseEvery === 0) {
        frame.pose.present = false;
      }

      this.assembler.applyHands(hands, now, width / height);
      frame.seq += 1;
      frame.time = now;
      this.frameIndex += 1;
      if (this.frameIndex % LUMINANCE_EVERY === 1) this.luminance = this.luminanceSampler.sample(video);
      this.updateGuidance(now);
      this.trackStat.push(performance.now() - started);
      this.processRate.tick(now);
      tracked = true;

      for (const listener of this.frameListeners) {
        try {
          listener(frame);
        } catch (error) {
          recordDiagnostic("error", "tracking", `A frame listener failed: ${errorMessage(error)}`);
        }
      }
    }

    const drawStart = performance.now();
    renderer.draw(video, tracked ? frame : null, this.overlay);
    const done = performance.now();
    this.drawStat.push(done - drawStart);

    if (tracked) {
      const fromCapture = captureTime !== null && captureTime > 0 && done - captureTime < 1000;
      this.latencyFromCapture = fromCapture;
      this.latencyStat.push(done - (fromCapture ? (captureTime as number) : now));
      this.adapt(now);
    }
  }

  private updateGuidance(now: number): void {
    const active = evaluateQuality({
      frame: this.frame,
      luminance: this.luminance,
      cameraFps: this.cameraRate.rate(now),
      poseEnabled: this.settings.poseEnabled,
      requireBothHands: this.requireBothHands,
    });
    this.activeIssues = active;
    const shown = this.debouncer.update(active, now);
    if (shown !== this.status.guidance) this.setStatus({ guidance: shown });
  }

  private adapt(now: number): void {
    if (this.settings.cameraQuality !== "auto") return;
    const next = this.adaptive.update(now, {
      fps: this.processRate.rate(now),
      cameraFps: this.cameraRate.rate(now),
      trackMs: this.trackStat.median(),
    });
    if (next === null) return;
    const level = QUALITY_LEVELS[next];
    recordDiagnostic("info", "performance", `Adaptive quality → ${level.label}`);
    const request = this.camera.getRequest();
    if (request.width !== level.width || request.height !== level.height) {
      void this.camera.setResolution(level.width, level.height);
    }
    this.setStatus({ qualityLevel: next });
  }

  private setStatus(patch: Partial<EngineStatus>): void {
    this.status = { ...this.status, ...patch };
    for (const listener of this.statusListeners) listener();
  }
}

let instance: TrackingEngine | null = null;

export function getEngine(): TrackingEngine {
  instance ??= new TrackingEngine();
  return instance;
}

// During development, a hot-reloaded engine module must release the camera held by the old one.
if (import.meta.hot) {
  import.meta.hot.dispose(() => {
    instance?.dispose();
    instance = null;
  });
}
