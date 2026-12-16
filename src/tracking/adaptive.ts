/**
 * Adaptive quality: when the laptop cannot keep up, step down the camera resolution (and then the pose
 * rate) instead of letting the picture lag. Steps back up after a long stretch of headroom, with a
 * growing back-off so it never oscillates.
 *
 * "Can't keep up" means compute-bound: we process fewer frames than the camera delivers, or a frame
 * takes nearly the whole frame budget. A camera that is slow by itself (e.g. 15 fps in a dark room)
 * is NOT a reason to step down — that is a lighting problem, reported by the guidance instead.
 */

export interface QualityLevel {
  width: number;
  height: number;
  /** Run pose detection on every Nth frame. */
  poseEvery: number;
  label: string;
}

export const QUALITY_LEVELS: readonly QualityLevel[] = [
  { width: 1280, height: 720, poseEvery: 2, label: "720p" },
  { width: 960, height: 540, poseEvery: 2, label: "540p" },
  { width: 640, height: 360, poseEvery: 2, label: "360p" },
  { width: 640, height: 360, poseEvery: 3, label: "360p · light pose" },
];

export interface AdaptiveSample {
  /** Frames processed per second. */
  fps: number;
  /** Frames delivered by the camera per second. */
  cameraFps: number;
  /** Median tracking cost per frame (ms). */
  trackMs: number;
}

export interface AdaptiveOptions {
  /** FPS below which a compute-bound window counts as "too slow". */
  minFps: number;
  /** Evaluation window length (ms). */
  windowMs: number;
  /** Consecutive slow windows before stepping down. */
  slowWindows: number;
  /** Headroom time (ms) before trying one level up. */
  upAfterMs: number;
  /** Tracking cost below this fraction of the frame budget counts as headroom. */
  headroom: number;
}

export const DEFAULT_ADAPTIVE: AdaptiveOptions = {
  minFps: 24,
  windowMs: 2000,
  slowWindows: 2,
  upAfterMs: 20_000,
  headroom: 0.45,
};

export class AdaptiveController {
  private windowStart = -1;
  private slowCount = 0;
  private headroomSince = -1;
  private upBackoffMs: number;
  private lastUpAt = -Infinity;

  constructor(
    public level: number,
    private readonly levels: readonly QualityLevel[] = QUALITY_LEVELS,
    private readonly options: AdaptiveOptions = DEFAULT_ADAPTIVE,
  ) {
    this.upBackoffMs = options.upAfterMs;
  }

  reset(level: number): void {
    this.level = level;
    this.windowStart = -1;
    this.slowCount = 0;
    this.headroomSince = -1;
  }

  /** Call on every processed frame; returns the new level index when it should change, else null. */
  update(now: number, sample: AdaptiveSample): number | null {
    if (this.windowStart < 0) {
      this.windowStart = now;
      return null;
    }
    if (now - this.windowStart < this.options.windowMs) return null;
    this.windowStart = now;

    const cameraFps = Math.max(1, sample.cameraFps);
    const budgetMs = 1000 / cameraFps;
    const computeBound = sample.fps < cameraFps * 0.85 || sample.trackMs > budgetMs * 0.9;
    const tooSlow = computeBound && sample.fps < this.options.minFps;

    if (tooSlow) {
      this.slowCount += 1;
      this.headroomSince = -1;
      if (this.slowCount >= this.options.slowWindows && this.level < this.levels.length - 1) {
        this.slowCount = 0;
        // Stepping down soon after stepping up means the higher level was too much: wait longer next time.
        if (now - this.lastUpAt < this.upBackoffMs) this.upBackoffMs = Math.min(this.upBackoffMs * 2, 10 * 60_000);
        this.level += 1;
        return this.level;
      }
      return null;
    }

    this.slowCount = 0;
    const hasHeadroom = sample.trackMs < budgetMs * this.options.headroom && sample.fps >= cameraFps * 0.95;
    if (!hasHeadroom || this.level === 0) {
      this.headroomSince = -1;
      return null;
    }
    if (this.headroomSince < 0) this.headroomSince = now;
    if (now - this.headroomSince >= this.upBackoffMs) {
      this.headroomSince = -1;
      this.lastUpAt = now;
      this.level -= 1;
      return this.level;
    }
    return null;
  }
}
