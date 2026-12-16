/**
 * Draws "what the model sees": both hands and the upper body in body coordinates (chest at the
 * centre, shoulder width = 1). Walk closer, further, or sideways and this picture barely moves —
 * that invariance is why recognition works for different people and positions.
 */
import { computeBodyFrame, createBodyFrame, toBodyCoordinates } from "../features/normalize";
import { bodyLayout, drawBodyGrid, drawBodyHand, drawBodyOutline, fitCanvas } from "../render/bodyView";
import { POSE } from "../tracking/landmarks";
import { HAND_COLORS } from "../tracking/overlay";
import { HAND_POINTS, POSE_POINTS, type HandSide, type TrackingFrame } from "../tracking/types";

/** How long the last good body frame is reused while the pose is briefly lost. */
const HOLD_MS = 1000;
const MIN_VISIBILITY = 0.5;

export class BodySpaceRenderer {
  private readonly context: CanvasRenderingContext2D | null;
  private readonly current = createBodyFrame();
  private readonly held = createBodyFrame();
  private heldAt = -Infinity;
  private readonly pose = new Float32Array(POSE_POINTS * 2);
  private readonly hands: Record<HandSide, Float32Array> = {
    left: new Float32Array(HAND_POINTS * 2),
    right: new Float32Array(HAND_POINTS * 2),
  };

  constructor(private readonly canvas: HTMLCanvasElement) {
    this.context = canvas.getContext("2d");
  }

  resize(cssWidth: number, cssHeight: number): void {
    fitCanvas(this.canvas, cssWidth, cssHeight);
  }

  /** Returns whether a body frame was available (false → the caller shows a hint). */
  draw(frame: TrackingFrame, mirror: boolean): boolean {
    const ctx = this.context;
    if (!ctx || this.canvas.width === 0 || frame.height === 0) return false;
    const aspect = frame.width / frame.height;
    if (frame.pose.present) {
      computeBodyFrame(frame.pose.points, aspect, this.current);
      if (this.current.valid) {
        Object.assign(this.held, this.current);
        this.heldAt = frame.time;
      }
    }
    const layout = bodyLayout(this.canvas.width, this.canvas.height, mirror);
    drawBodyGrid(ctx, layout);
    if (frame.time - this.heldAt > HOLD_MS) return false;

    toBodyCoordinates(frame.pose.points, POSE_POINTS, 4, this.held, aspect, this.pose);
    const posePoints = frame.pose.points;
    drawBodyOutline(
      ctx,
      layout,
      (i) => (posePoints[i * 4 + 3] >= MIN_VISIBILITY ? [this.pose[i * 2], this.pose[i * 2 + 1]] : null),
      POSE.NOSE,
    );
    for (const side of ["left", "right"] as const) {
      if (!frame[side].present) continue;
      toBodyCoordinates(frame[side].points, HAND_POINTS, 3, this.held, aspect, this.hands[side]);
      drawBodyHand(ctx, layout, this.hands[side], 0, HAND_COLORS[side]);
    }
    return true;
  }
}
