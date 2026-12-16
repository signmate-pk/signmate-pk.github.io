/**
 * Webcam access with automatic recovery.
 *
 *  - Permission denied  → friendly message; starts again by itself as soon as permission is granted.
 *  - No camera / unplugged → keeps retrying (and retries instantly when a device is plugged in).
 *  - Camera busy (used by another app) → keeps retrying with back-off.
 *  - Resolution changes are applied to the live track (no black flash) when the driver allows it.
 */

export type CameraErrorKind =
  | "permission-denied"
  | "not-found"
  | "in-use"
  | "disconnected"
  | "insecure"
  | "unsupported"
  | "unknown";

export type CameraStatus =
  | { state: "idle" }
  | { state: "starting" }
  | { state: "live"; width: number; height: number; label: string; deviceId: string | null; muted: boolean }
  | { state: "error"; kind: CameraErrorKind; message: string; retrying: boolean };

export interface CameraRequest {
  deviceId: string | null;
  width: number;
  height: number;
}

const RETRYABLE: ReadonlySet<CameraErrorKind> = new Set(["not-found", "in-use", "disconnected", "unknown"]);
const MAX_RETRY_DELAY_MS = 5000;
/** A stream that shows no picture size after this long is stuck (some drivers never start): retry. */
const METADATA_TIMEOUT_MS = 6000;

export function classifyCameraError(error: unknown): CameraErrorKind {
  const name = error instanceof Error || error instanceof DOMException ? error.name : "";
  switch (name) {
    case "NotAllowedError":
    case "SecurityError":
    case "PermissionDeniedError":
      return "permission-denied";
    case "NotFoundError":
    case "DevicesNotFoundError":
    case "OverconstrainedError":
      return "not-found";
    case "NotReadableError":
    case "TrackStartError":
    case "AbortError":
      return "in-use";
    default:
      return "unknown";
  }
}

export const CAMERA_ERROR_TEXT: Record<CameraErrorKind, { title: string; detail: string }> = {
  "permission-denied": {
    title: "Camera permission is blocked",
    detail: "Click the camera icon at the right of the address bar, choose “Allow”, and SignBridge will start by itself.",
  },
  "not-found": {
    title: "No camera found",
    detail: "Plug in a webcam. SignBridge will start as soon as one is connected.",
  },
  "in-use": {
    title: "The camera is busy",
    detail: "Another app (Zoom, Teams, Camera…) is using it. Close that app; SignBridge keeps trying.",
  },
  disconnected: {
    title: "Camera disconnected",
    detail: "Reconnecting… If you unplugged it, plug it back in.",
  },
  insecure: {
    title: "Camera needs a secure address",
    detail: "Open SignBridge from http://localhost (npm run dev / npm run preview) or over https.",
  },
  unsupported: {
    title: "This browser cannot use a camera",
    detail: "Use an up-to-date Google Chrome or Microsoft Edge.",
  },
  unknown: {
    title: "The camera could not start",
    detail: "Retrying… If this continues, unplug and re-plug the camera or restart the browser.",
  },
};

type Listener = (status: CameraStatus) => void;

export class CameraController {
  readonly video: HTMLVideoElement;
  private stream: MediaStream | null = null;
  private status: CameraStatus = { state: "idle" };
  private readonly listeners = new Set<Listener>();
  private request: CameraRequest = { deviceId: null, width: 1280, height: 720 };
  private generation = 0;
  private retryTimer: number | undefined;
  private retryDelay = 1000;
  private wanted = false;
  private permission: PermissionStatus | null = null;

  constructor() {
    const video = document.createElement("video");
    video.muted = true;
    video.playsInline = true;
    video.autoplay = true;
    video.disablePictureInPicture = true;
    video.setAttribute("aria-hidden", "true");
    video.addEventListener("resize", this.onVideoResize);
    this.video = video;
    navigator.mediaDevices?.addEventListener?.("devicechange", this.onDeviceChange);
    document.addEventListener("visibilitychange", this.onVisibilityChange);
    this.watchPermission();
  }

  getStatus(): CameraStatus {
    return this.status;
  }

  getRequest(): CameraRequest {
    return { ...this.request };
  }

  subscribe(listener: Listener): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  /** Starts (or restarts) the camera. Safe to call repeatedly. */
  async start(request: Partial<CameraRequest> = {}): Promise<void> {
    this.wanted = true;
    this.request = { ...this.request, ...request };
    window.clearTimeout(this.retryTimer);
    const generation = ++this.generation;
    this.releaseStream();

    if (!window.isSecureContext) {
      this.setStatus({ state: "error", kind: "insecure", message: CAMERA_ERROR_TEXT.insecure.detail, retrying: false });
      return;
    }
    if (!navigator.mediaDevices?.getUserMedia) {
      this.setStatus({ state: "error", kind: "unsupported", message: CAMERA_ERROR_TEXT.unsupported.detail, retrying: false });
      return;
    }
    if (this.status.state !== "error") this.setStatus({ state: "starting" });

    let stream: MediaStream;
    try {
      stream = await navigator.mediaDevices.getUserMedia(this.constraints());
    } catch (error) {
      if (generation !== this.generation) return;
      const kind = classifyCameraError(error);
      // A remembered camera that is no longer there: fall back to the default camera.
      if (kind === "not-found" && this.request.deviceId) {
        this.request.deviceId = null;
        void this.start();
        return;
      }
      const retrying = RETRYABLE.has(kind);
      this.setStatus({ state: "error", kind, message: CAMERA_ERROR_TEXT[kind].detail, retrying });
      if (retrying) this.scheduleRetry();
      return;
    }
    if (generation !== this.generation) {
      stream.getTracks().forEach((track) => track.stop());
      return;
    }

    this.stream = stream;
    const track = stream.getVideoTracks()[0];
    track.addEventListener("ended", () => {
      if (generation === this.generation) this.handleLost();
    });
    track.addEventListener("mute", () => {
      if (generation === this.generation) this.updateLive({ muted: true });
    });
    track.addEventListener("unmute", () => {
      if (generation === this.generation) this.updateLive({ muted: false });
    });

    this.video.srcObject = stream;
    try {
      await this.video.play();
    } catch {
      // play() is interrupted when a newer start() replaces the stream; the newer call takes over.
    }
    if (generation !== this.generation) return;
    if (this.video.videoWidth === 0) {
      // Wait for the first picture size, but never forever: a driver that opens the camera and then
      // delivers nothing left the app on "Starting camera…" for good.
      const ready = await new Promise<boolean>((resolve) => {
        const timer = window.setTimeout(() => resolve(this.video.videoWidth > 0), METADATA_TIMEOUT_MS);
        this.video.addEventListener(
          "loadedmetadata",
          () => {
            window.clearTimeout(timer);
            resolve(true);
          },
          { once: true },
        );
      });
      if (generation !== this.generation) return;
      if (!ready) {
        this.releaseStream();
        this.setStatus({ state: "error", kind: "unknown", message: CAMERA_ERROR_TEXT.unknown.detail, retrying: true });
        this.scheduleRetry();
        return;
      }
    }
    this.retryDelay = 1000;
    const settings = track.getSettings();
    this.setStatus({
      state: "live",
      width: this.video.videoWidth,
      height: this.video.videoHeight,
      label: track.label || "Camera",
      deviceId: settings.deviceId ?? null,
      muted: track.muted,
    });
  }

  /** Changes resolution on the live track; restarts the stream if the driver refuses. */
  async setResolution(width: number, height: number): Promise<void> {
    this.request = { ...this.request, width, height };
    const track = this.stream?.getVideoTracks()[0];
    if (!track || this.status.state !== "live") return;
    try {
      await track.applyConstraints({ width: { ideal: width }, height: { ideal: height }, frameRate: { ideal: 30 } });
    } catch {
      await this.start();
    }
  }

  /** Re-plays the video after it was moved in the DOM (moving can pause it in some browsers). */
  resume(): void {
    if (this.stream && this.video.paused) this.video.play().catch(() => undefined);
  }

  retryNow(): void {
    void this.start();
  }

  stop(): void {
    this.wanted = false;
    this.generation += 1;
    window.clearTimeout(this.retryTimer);
    this.releaseStream();
    this.setStatus({ state: "idle" });
  }

  dispose(): void {
    this.stop();
    navigator.mediaDevices?.removeEventListener?.("devicechange", this.onDeviceChange);
    document.removeEventListener("visibilitychange", this.onVisibilityChange);
    this.video.removeEventListener("resize", this.onVideoResize);
    if (this.permission) this.permission.onchange = null;
    this.listeners.clear();
  }

  async listDevices(): Promise<MediaDeviceInfo[]> {
    if (!navigator.mediaDevices?.enumerateDevices) return [];
    const devices = await navigator.mediaDevices.enumerateDevices();
    return devices.filter((device) => device.kind === "videoinput");
  }

  private constraints(): MediaStreamConstraints {
    const { deviceId, width, height } = this.request;
    return {
      audio: false,
      video: {
        ...(deviceId ? { deviceId: { exact: deviceId } } : { facingMode: "user" }),
        width: { ideal: width },
        height: { ideal: height },
        frameRate: { ideal: 30 },
      },
    };
  }

  private releaseStream(): void {
    this.stream?.getTracks().forEach((track) => track.stop());
    this.stream = null;
    this.video.srcObject = null;
  }

  private handleLost(): void {
    this.releaseStream();
    this.setStatus({ state: "error", kind: "disconnected", message: CAMERA_ERROR_TEXT.disconnected.detail, retrying: true });
    this.scheduleRetry();
  }

  private scheduleRetry(): void {
    window.clearTimeout(this.retryTimer);
    const delay = this.retryDelay;
    this.retryDelay = Math.min(this.retryDelay * 2, MAX_RETRY_DELAY_MS);
    this.retryTimer = window.setTimeout(() => {
      if (this.wanted) void this.start();
    }, delay);
  }

  private updateLive(patch: Partial<Extract<CameraStatus, { state: "live" }>>): void {
    if (this.status.state === "live") this.setStatus({ ...this.status, ...patch });
  }

  private setStatus(status: CameraStatus): void {
    this.status = status;
    for (const listener of this.listeners) listener(status);
  }

  private readonly onVideoResize = () => {
    if (this.status.state === "live" && this.video.videoWidth > 0) {
      this.updateLive({ width: this.video.videoWidth, height: this.video.videoHeight });
    }
  };

  private readonly onDeviceChange = () => {
    // A camera was plugged in: retry immediately instead of waiting for the back-off timer.
    if (this.wanted && this.status.state === "error" && RETRYABLE.has(this.status.kind)) {
      this.retryDelay = 1000;
      void this.start();
    }
  };

  private readonly onVisibilityChange = () => {
    if (document.hidden || !this.wanted) return;
    // Back on screen (another app or a screen saver had the front): the browser may have paused the
    // video, or the camera may have been taken meanwhile.
    if (this.status.state === "live") {
      const track = this.stream?.getVideoTracks()[0];
      if (!track || track.readyState === "ended") this.handleLost();
      else this.resume();
    } else if (this.status.state === "error" && this.status.kind !== "insecure" && this.status.kind !== "unsupported") {
      this.retryDelay = 1000;
      void this.start();
    }
  };

  private watchPermission(): void {
    if (!navigator.permissions?.query) return;
    navigator.permissions
      .query({ name: "camera" as PermissionName })
      .then((permission) => {
        this.permission = permission;
        permission.onchange = () => {
          if (permission.state === "granted" && this.wanted && this.status.state === "error") void this.start();
        };
      })
      .catch(() => undefined); // Not every browser can query camera permission; manual retry still works.
  }
}
