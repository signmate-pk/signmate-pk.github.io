/**
 * On-screen guidance: turns tracking data into plain advice ("Move back", "Need more light", ...).
 * Pure functions + a small debouncer so messages never flicker.
 */
import { POSE } from "./landmarks";
import type { TrackingFrame } from "./types";
import { HAND_POINTS } from "./types";

export type GuidanceCode = "no-person" | "low-light" | "too-close" | "too-far" | "hands-out" | "show-both-hands";

/**
 * Most important first: only the top active issue is shown. Light comes first because a dark picture
 * is often the reason the person is not found at all.
 */
export const GUIDANCE_PRIORITY: readonly GuidanceCode[] = [
  "low-light",
  "no-person",
  "too-close",
  "too-far",
  "hands-out",
  "show-both-hands",
];

export const GUIDANCE_TEXT: Record<GuidanceCode, { title: string; hint: string }> = {
  "no-person": { title: "Step into the frame", hint: "Face the camera with your head and shoulders visible." },
  "low-light": { title: "Need more light", hint: "Face a window or lamp. Avoid a bright light behind you." },
  "too-close": { title: "Move back a little", hint: "Your shoulders and chest should be in view." },
  "too-far": { title: "Move closer", hint: "Stand about 1 to 1.5 metres from the camera." },
  "hands-out": { title: "Hands out of frame", hint: "Keep both hands inside the picture while signing." },
  "show-both-hands": { title: "Show both hands", hint: "This sign uses two hands. Raise both into view." },
};

export interface QualityThresholds {
  /** Mean luminance (0..255) below which the picture is too dark. */
  darkLuminance: number;
  /** Below this luminance a camera that dropped its frame rate is also treated as "too dark". */
  dimLuminance: number;
  /** Camera frame rate under which a dim picture counts as too dark (webcams slow down in the dark). */
  slowCameraFps: number;
  /** Shoulder width as a fraction of frame width. */
  tooCloseShoulders: number;
  tooFarShoulders: number;
  /** A hand landmark closer than this to the picture edge counts as "cut off". */
  edgeMargin: number;
}

export const DEFAULT_THRESHOLDS: QualityThresholds = {
  darkLuminance: 50,
  dimLuminance: 80,
  slowCameraFps: 20,
  tooCloseShoulders: 0.62,
  tooFarShoulders: 0.13,
  edgeMargin: 0.012,
};

export interface QualityInput {
  frame: TrackingFrame;
  /** Mean luminance 0..255 of the latest sampled picture, or null when not measured yet. */
  luminance: number | null;
  cameraFps: number;
  /** Whether pose tracking is running (if not, framing checks are skipped). */
  poseEnabled: boolean;
  /** Set by screens that need both hands (e.g. recording a two-handed sign). */
  requireBothHands: boolean;
}

/** Shoulder width as a fraction of the frame width (aspect-correct). */
export function shoulderWidthFraction(pose: Float32Array, aspect: number): number {
  const l = POSE.LEFT_SHOULDER * 4;
  const r = POSE.RIGHT_SHOULDER * 4;
  return Math.hypot(pose[l] - pose[r], (pose[l + 1] - pose[r + 1]) / aspect);
}

function handTouchesEdge(points: Float32Array, margin: number): boolean {
  for (let i = 0; i < HAND_POINTS; i += 1) {
    const x = points[i * 3];
    const y = points[i * 3 + 1];
    if (x < margin || x > 1 - margin || y < margin || y > 1 - margin) return true;
  }
  return false;
}

/** Every active issue, in priority order. */
export function evaluateQuality(input: QualityInput, t: QualityThresholds = DEFAULT_THRESHOLDS): GuidanceCode[] {
  const { frame, luminance, cameraFps, poseEnabled, requireBothHands } = input;
  const issues = new Set<GuidanceCode>();
  const aspect = frame.height > 0 ? frame.width / frame.height : 16 / 9;

  if (luminance !== null) {
    if (luminance < t.darkLuminance) issues.add("low-light");
    else if (luminance < t.dimLuminance && cameraFps > 0 && cameraFps < t.slowCameraFps) issues.add("low-light");
  }

  if (poseEnabled) {
    // `present` reflects the latest pose run (pose may run every Nth frame; in between it is kept).
    // Judging by age instead would falsely report "no person" on a slow laptop.
    if (!frame.pose.present) {
      issues.add("no-person");
    } else {
      const pose = frame.pose.points;
      const width = shoulderWidthFraction(pose, aspect);
      const lowestShoulderY = Math.max(pose[POSE.LEFT_SHOULDER * 4 + 1], pose[POSE.RIGHT_SHOULDER * 4 + 1]);
      if (width > t.tooCloseShoulders || lowestShoulderY > 0.97) issues.add("too-close");
      else if (width < t.tooFarShoulders) issues.add("too-far");
    }
  }

  if ((frame.left.present && handTouchesEdge(frame.left.points, t.edgeMargin)) ||
      (frame.right.present && handTouchesEdge(frame.right.points, t.edgeMargin))) {
    issues.add("hands-out");
  }

  if (requireBothHands && !(frame.left.present && frame.right.present)) issues.add("show-both-hands");

  return GUIDANCE_PRIORITY.filter((code) => issues.has(code));
}

/**
 * Shows an issue only after it has lasted `showAfterMs`, keeps a shown message for at least
 * `minVisibleMs`, and hides it once it has been gone for `hideAfterMs`.
 */
export class GuidanceDebouncer {
  private candidate: GuidanceCode | null = null;
  private candidateSince = 0;
  private shown: GuidanceCode | null = null;
  private shownSince = 0;
  private lastSeenShown = 0;

  constructor(
    private readonly showAfterMs = 700,
    private readonly minVisibleMs = 1200,
    private readonly hideAfterMs = 500,
  ) {}

  get current(): GuidanceCode | null {
    return this.shown;
  }

  reset(): void {
    this.candidate = null;
    this.shown = null;
  }

  /** Feed the active issues (priority order); returns the message to show (or null). */
  update(active: readonly GuidanceCode[], now: number): GuidanceCode | null {
    const top = active[0] ?? null;
    if (this.shown && active.includes(this.shown)) this.lastSeenShown = now;

    if (top !== this.candidate) {
      this.candidate = top;
      this.candidateSince = now;
    }

    const shownExpired = this.shown === null ||
      (now - this.shownSince >= this.minVisibleMs && now - this.lastSeenShown >= this.hideAfterMs);
    const candidateReady = top !== null && now - this.candidateSince >= this.showAfterMs;
    const outranksShown = top !== null && this.shown !== null &&
      GUIDANCE_PRIORITY.indexOf(top) < GUIDANCE_PRIORITY.indexOf(this.shown);

    if (candidateReady && top !== this.shown && (shownExpired || outranksShown)) {
      this.shown = top;
      this.shownSince = now;
      this.lastSeenShown = now;
    } else if (top === null && shownExpired) {
      this.shown = null;
    }
    return this.shown;
  }
}
