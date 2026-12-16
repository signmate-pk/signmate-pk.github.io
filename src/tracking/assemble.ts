/**
 * MediaPipe results → one TrackingFrame: pose copied, each detected hand put in the person's
 * anatomical left/right slot (handedness.ts), then smoothed (One Euro). Shared by the live engine and
 * the dataset tool (tools/dataset-tool.html), so samples made from dataset videos go through exactly
 * the same steps as a live recording: no domain gap from the conversion itself.
 */
import type { HandLandmarkerResult, PoseLandmarkerResult } from "@mediapipe/tasks-vision";
import { selectSignerHands, type BodyAnchor, type HandCandidate } from "./handFilter";
import { assignHands, type DetectedHand, type PoseWrists } from "./handedness";
import { POSE } from "./landmarks";
import { OneEuroVector, SMOOTHING_PRESETS, type OneEuroParams } from "./oneEuro";
import { createFrame, HAND_POINTS, HAND_STRIDE, POSE_POINTS, type HandSide, type TrackingFrame } from "./types";

/** A pose older than this is too stale to decide left/right. */
const POSE_FOR_HANDEDNESS_MS = 500;
/** A wrist jump larger than this (normalized) is a different hand: restart its smoothing. */
const JUMP_RESET = 0.15;
/** Pose points below this visibility were guessed by the model, not seen. */
const MIN_POSE_VISIBILITY = 0.5;

export interface AssemblerOptions {
  /**
   * Keep a hand that vanishes for at most this long (ms) where it was, instead of dropping it at once.
   * MediaPipe loses a hand for a frame or two during fast movement or motion blur; without this the
   * skeleton flickered and one sign could be cut in two. 0 = off (the dataset tool keeps it off).
   */
  holdMs?: number;
  /** Remove duplicate detections and other people's hands before assignment (live camera). */
  filterHands?: boolean;
}

export class FrameAssembler {
  private readonly filters: Record<HandSide, OneEuroVector>;
  private readonly rawHand = new Float32Array(HAND_STRIDE);

  private readonly lastSeen: Record<HandSide, number> = { left: -Infinity, right: -Infinity };
  private readonly holdMs: number;
  private readonly filterHands: boolean;

  constructor(
    readonly frame: TrackingFrame = createFrame(),
    smoothing: OneEuroParams | null = SMOOTHING_PRESETS.medium,
    options: AssemblerOptions = {},
  ) {
    this.filters = { left: new OneEuroVector(HAND_STRIDE, smoothing), right: new OneEuroVector(HAND_STRIDE, smoothing) };
    this.holdMs = options.holdMs ?? 0;
    this.filterHands = options.filterHands ?? false;
  }

  setSmoothing(params: OneEuroParams | null): void {
    this.filters.left.params = params;
    this.filters.right.params = params;
  }

  /** Forgets the hands and their smoothing (a new, unrelated video starts). */
  reset(): void {
    for (const side of ["left", "right"] as const) {
      this.frame[side].present = false;
      this.frame[side].score = 0;
      this.filters[side].reset();
      this.lastSeen[side] = -Infinity;
    }
    this.frame.pose.present = false;
    this.frame.pose.updatedAt = 0;
    this.frame.assignment = "none";
  }

  applyPose(result: PoseLandmarkerResult, now: number): void {
    const pose = this.frame.pose;
    const landmarks = result.landmarks[0];
    if (!landmarks || landmarks.length < POSE_POINTS) {
      pose.present = false;
      return;
    }
    const points = pose.points;
    for (let i = 0; i < POSE_POINTS; i += 1) {
      const landmark = landmarks[i];
      points[i * 4] = landmark.x;
      points[i * 4 + 1] = landmark.y;
      points[i * 4 + 2] = landmark.z;
      points[i * 4 + 3] = landmark.visibility ?? 1;
    }
    pose.present = true;
    pose.updatedAt = now;
  }

  /** `aspect` = frame width ÷ height. */
  applyHands(result: HandLandmarkerResult, now: number, aspect: number): void {
    const pose = this.frame.pose;
    const poseFresh = pose.present && now - pose.updatedAt < POSE_FOR_HANDEDNESS_MS;
    const p = pose.points;
    const seen = (index: number) => p[index * 4 + 3] >= MIN_POSE_VISIBILITY;

    // Which MediaPipe hands to use (indices into result.landmarks).
    let chosen: number[];
    if (this.filterHands) {
      const candidates: HandCandidate[] = result.landmarks.map((landmarks, i) => ({
        points: landmarks.flatMap((landmark) => [landmark.x, landmark.y]),
        score: result.handedness[i]?.[0]?.score ?? 0,
      }));
      let body: BodyAnchor | null = null;
      if (poseFresh && seen(POSE.LEFT_SHOULDER) && seen(POSE.RIGHT_SHOULDER)) {
        body = {
          leftShoulderX: p[POSE.LEFT_SHOULDER * 4],
          leftShoulderY: p[POSE.LEFT_SHOULDER * 4 + 1],
          rightShoulderX: p[POSE.RIGHT_SHOULDER * 4],
          rightShoulderY: p[POSE.RIGHT_SHOULDER * 4 + 1],
          leftWrist: seen(POSE.LEFT_WRIST) ? [p[POSE.LEFT_WRIST * 4], p[POSE.LEFT_WRIST * 4 + 1]] : null,
          rightWrist: seen(POSE.RIGHT_WRIST) ? [p[POSE.RIGHT_WRIST * 4], p[POSE.RIGHT_WRIST * 4 + 1]] : null,
        };
      }
      chosen = selectSignerHands(candidates, body, aspect, 2);
    } else {
      chosen = result.landmarks.slice(0, 2).map((_, i) => i);
    }

    const detected: DetectedHand[] = chosen.map((i) => {
      const wrist = result.landmarks[i][0];
      return { wristX: wrist.x, wristY: wrist.y, label: result.handedness[i]?.[0]?.categoryName ?? null };
    });
    let wrists: PoseWrists | null = null;
    if (poseFresh) {
      wrists = {
        leftX: p[POSE.LEFT_WRIST * 4],
        leftY: p[POSE.LEFT_WRIST * 4 + 1],
        rightX: p[POSE.RIGHT_WRIST * 4],
        rightY: p[POSE.RIGHT_WRIST * 4 + 1],
      };
      // The live camera ignores wrists the pose model only guessed. The dataset tool keeps the old rule,
      // so samples rebuilt from dataset videos stay identical to the ones the shipped model learned from.
      if (this.filterHands) {
        wrists.leftVisible = seen(POSE.LEFT_WRIST);
        wrists.rightVisible = seen(POSE.RIGHT_WRIST);
      }
    }
    const assignment = assignHands(detected, wrists, aspect);
    this.frame.assignment = assignment.method;
    this.fillHand("left", assignment.left < 0 ? -1 : chosen[assignment.left], result, now);
    this.fillHand("right", assignment.right < 0 ? -1 : chosen[assignment.right], result, now);
  }

  private fillHand(side: HandSide, index: number, result: HandLandmarkerResult, now: number): void {
    const hand = this.frame[side];
    const filter = this.filters[side];
    if (index < 0) {
      // A hand lost for a frame or two keeps its last position (see AssemblerOptions.holdMs).
      if (hand.present && now - this.lastSeen[side] <= this.holdMs) return;
      if (hand.present) {
        hand.present = false;
        hand.score = 0;
        filter.reset();
      }
      return;
    }
    const landmarks = result.landmarks[index];
    const raw = this.rawHand;
    for (let i = 0; i < HAND_POINTS; i += 1) {
      const landmark = landmarks[i];
      raw[i * 3] = landmark.x;
      raw[i * 3 + 1] = landmark.y;
      raw[i * 3 + 2] = landmark.z;
    }
    if (!hand.present || Math.hypot(raw[0] - hand.points[0], raw[1] - hand.points[1]) > JUMP_RESET) filter.reset();
    filter.filter(raw, now, hand.points);
    hand.present = true;
    hand.score = result.handedness[index]?.[0]?.score ?? 0;
    this.lastSeen[side] = now;
  }
}
