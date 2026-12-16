/** Settings the tracking engine understands (kept separate so settings code does not load MediaPipe). */
import type { SmoothingLevel } from "./oneEuro";
import type { DelegatePreference } from "./tracker";

export type CameraQuality = "auto" | "720p" | "540p" | "360p";

export interface EngineSettings {
  cameraId: string | null;
  cameraQuality: CameraQuality;
  delegate: DelegatePreference;
  smoothing: SmoothingLevel;
  poseEnabled: boolean;
  mirror: boolean;
  showVideo: boolean;
  showSkeleton: boolean;
  showPose: boolean;
  keepCameraOn: boolean;
}

export const DEFAULT_ENGINE_SETTINGS: EngineSettings = {
  cameraId: null,
  cameraQuality: "auto",
  delegate: "auto",
  smoothing: "medium",
  poseEnabled: true,
  mirror: true,
  showVideo: true,
  showSkeleton: true,
  showPose: true,
  keepCameraOn: true,
};
