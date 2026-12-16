/**
 * MediaPipe HandLandmarker (2 hands) + PoseLandmarker (lite), loaded from local files only.
 * Tries the GPU delegate first and falls back to CPU if the GPU cannot be used.
 */
import {
  FilesetResolver,
  HandLandmarker,
  PoseLandmarker,
  type HandLandmarkerResult,
  type PoseLandmarkerResult,
} from "@mediapipe/tasks-vision";

/** The resolved WASM file set (the type is not exported by the package). */
type WasmFileset = Awaited<ReturnType<typeof FilesetResolver.forVisionTasks>>;

export type Delegate = "GPU" | "CPU";
export type DelegatePreference = Delegate | "auto";

/** Absolute URL of a file in public/ (works with the relative base used for offline builds). */
export function assetUrl(path: string): string {
  return new URL(path, document.baseURI).href;
}

let filesetPromise: Promise<WasmFileset> | null = null;

function loadFileset(): Promise<WasmFileset> {
  filesetPromise ??= FilesetResolver.forVisionTasks(assetUrl("mediapipe/wasm")).catch((error: unknown) => {
    filesetPromise = null;
    throw error;
  });
  return filesetPromise;
}

export class LandmarkTracker {
  private lastTimestamp = 0;

  private constructor(
    private readonly hands: HandLandmarker,
    private readonly pose: PoseLandmarker,
    readonly delegate: Delegate,
  ) {}

  /**
   * VIDEO: the live camera (and dataset videos); landmarks are tracked from frame to frame.
   * IMAGE: unrelated still pictures (the dataset tool's alphabet photos); every picture is searched anew.
   * Same models and thresholds either way.
   */
  static async create(delegate: Delegate, runningMode: "VIDEO" | "IMAGE" = "VIDEO", numHands = 2): Promise<LandmarkTracker> {
    const files = await loadFileset();
    const [hands, pose] = await Promise.all([
      HandLandmarker.createFromOptions(files, {
        baseOptions: { modelAssetPath: assetUrl("models/hand_landmarker.task"), delegate },
        runningMode,
        // The live camera asks for one extra hand so a duplicate box or a passer-by's hand cannot take
        // the signer's second hand's place (handFilter.ts keeps the right two). Datasets keep 2.
        numHands,
        minHandDetectionConfidence: 0.5,
        minHandPresenceConfidence: 0.5,
        minTrackingConfidence: 0.5,
      }),
      PoseLandmarker.createFromOptions(files, {
        baseOptions: { modelAssetPath: assetUrl("models/pose_landmarker_lite.task"), delegate },
        runningMode,
        numPoses: 1,
        minPoseDetectionConfidence: 0.5,
        minPosePresenceConfidence: 0.5,
        minTrackingConfidence: 0.5,
        outputSegmentationMasks: false,
      }),
    ]);
    return new LandmarkTracker(hands, pose, delegate);
  }

  /**
   * GPU first (unless CPU is requested), CPU as the fallback. A failed GPU attempt is not closed:
   * closing a task while another one is starting on the same WASM runtime can abort the runtime.
   */
  static async createWithFallback(
    preference: DelegatePreference,
    runningMode: "VIDEO" | "IMAGE" = "VIDEO",
    numHands = 2,
  ): Promise<LandmarkTracker> {
    if (preference === "CPU") return LandmarkTracker.create("CPU", runningMode, numHands);
    try {
      return await LandmarkTracker.create("GPU", runningMode, numHands);
    } catch (gpuError) {
      if (preference === "GPU") throw gpuError;
      return LandmarkTracker.create("CPU", runningMode, numHands);
    }
  }

  /** MediaPipe needs strictly increasing timestamps (ms). */
  timestamp(now: number): number {
    const next = Math.max(now, this.lastTimestamp + 1);
    this.lastTimestamp = next;
    return next;
  }

  detectHands(video: HTMLVideoElement, timestamp: number): HandLandmarkerResult {
    return this.hands.detectForVideo(video, timestamp);
  }

  detectPose(video: HTMLVideoElement, timestamp: number): PoseLandmarkerResult {
    return this.pose.detectForVideo(video, timestamp);
  }

  /** IMAGE mode only. */
  detectHandsInImage(image: HTMLImageElement | HTMLCanvasElement | ImageBitmap): HandLandmarkerResult {
    return this.hands.detect(image);
  }

  /** IMAGE mode only. */
  detectPoseInImage(image: HTMLImageElement | HTMLCanvasElement | ImageBitmap): PoseLandmarkerResult {
    return this.pose.detect(image);
  }

  close(): void {
    this.hands.close();
    this.pose.close();
  }
}
