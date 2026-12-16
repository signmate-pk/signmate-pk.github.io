/**
 * Draws the camera picture and the landmark skeleton onto ONE canvas, in the same frame, so the
 * skeleton never trails behind fast hands (an overlay on top of a <video> would lag by the tracking time).
 */
import { FACE_POINTS, FINGERTIPS, HAND_CONNECTIONS, POSE, UPPER_BODY_CONNECTIONS } from "./landmarks";
import type { HandSide, HandState, TrackingFrame } from "./types";

/** Left hand = teal, right hand = amber (also labelled L / R, so colour is never the only cue). */
export const HAND_COLORS: Record<HandSide, string> = { left: "#19E3CF", right: "#FFB547" };
const HAND_INK: Record<HandSide, string> = { left: "#03211E", right: "#2B1A00" };
const POSE_COLOR = "rgba(232, 238, 244, 0.75)";
const ORIGIN_COLOR = "rgba(25, 227, 207, 0.9)";
const BACKDROP = "#06090D";
const MIN_VISIBILITY = 0.5;

export interface OverlayOptions {
  mirror: boolean;
  showVideo: boolean;
  showSkeleton: boolean;
  showPose: boolean;
}

export class OverlayRenderer {
  private readonly context: CanvasRenderingContext2D | null;
  /** Image → canvas mapping ("cover" fit), recomputed on every draw. */
  private offsetX = 0;
  private offsetY = 0;
  private drawWidth = 1;
  private drawHeight = 1;

  constructor(readonly canvas: HTMLCanvasElement) {
    this.context = canvas.getContext("2d", { alpha: false });
  }

  /** Matches the canvas backing store to its on-screen size (crisp lines on a TV or projector). */
  resize(cssWidth: number, cssHeight: number): void {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    let width = Math.round(cssWidth * dpr);
    let height = Math.round(cssHeight * dpr);
    const maxWidth = 2560;
    if (width > maxWidth) {
      height = Math.round((height * maxWidth) / width);
      width = maxWidth;
    }
    if (width > 0 && height > 0 && (this.canvas.width !== width || this.canvas.height !== height)) {
      this.canvas.width = width;
      this.canvas.height = height;
    }
  }

  draw(video: HTMLVideoElement, frame: TrackingFrame | null, options: OverlayOptions): void {
    const ctx = this.context;
    const W = this.canvas.width;
    const H = this.canvas.height;
    if (!ctx || W === 0 || H === 0) return;

    const videoWidth = video.videoWidth || W;
    const videoHeight = video.videoHeight || H;
    const scale = Math.max(W / videoWidth, H / videoHeight);
    this.drawWidth = videoWidth * scale;
    this.drawHeight = videoHeight * scale;
    this.offsetX = (W - this.drawWidth) / 2;
    this.offsetY = (H - this.drawHeight) / 2;
    const mirrorTransform = (): void => {
      if (options.mirror) ctx.setTransform(-1, 0, 0, 1, W, 0);
      else ctx.setTransform(1, 0, 0, 1, 0, 0);
    };

    ctx.setTransform(1, 0, 0, 1, 0, 0);
    if (options.showVideo && video.readyState >= 2) {
      mirrorTransform();
      ctx.drawImage(video, this.offsetX, this.offsetY, this.drawWidth, this.drawHeight);
    } else {
      this.drawBackdrop(ctx, W, H);
    }
    if (!frame) return;

    const unit = Math.max(1, Math.min(W, H) / 360);
    mirrorTransform();
    if (options.showPose && frame.pose.present) this.drawPose(ctx, frame.pose.points, unit);
    if (options.showSkeleton) {
      if (frame.left.present) this.drawHand(ctx, frame.left, HAND_COLORS.left, unit);
      if (frame.right.present) this.drawHand(ctx, frame.right, HAND_COLORS.right, unit);
    }
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    if (options.showSkeleton) {
      if (frame.left.present) this.drawLabel(ctx, frame.left, "left", unit, options.mirror, W);
      if (frame.right.present) this.drawLabel(ctx, frame.right, "right", unit, options.mirror, W);
    }
  }

  private x(value: number): number {
    return this.offsetX + value * this.drawWidth;
  }

  private y(value: number): number {
    return this.offsetY + value * this.drawHeight;
  }

  /** Privacy view: a dark stage with a faint grid instead of the camera picture. */
  private drawBackdrop(ctx: CanvasRenderingContext2D, W: number, H: number): void {
    ctx.fillStyle = BACKDROP;
    ctx.fillRect(0, 0, W, H);
    const step = Math.max(24, Math.round(Math.min(W, H) / 12));
    ctx.strokeStyle = "rgba(255, 255, 255, 0.045)";
    ctx.lineWidth = 1;
    ctx.beginPath();
    for (let x = (W % step) / 2; x < W; x += step) {
      ctx.moveTo(x, 0);
      ctx.lineTo(x, H);
    }
    for (let y = (H % step) / 2; y < H; y += step) {
      ctx.moveTo(0, y);
      ctx.lineTo(W, y);
    }
    ctx.stroke();
  }

  private drawPose(ctx: CanvasRenderingContext2D, pose: Float32Array, unit: number): void {
    const visible = (i: number) => pose[i * 4 + 3] >= MIN_VISIBILITY;
    ctx.lineCap = "round";
    ctx.beginPath();
    for (const [a, b] of UPPER_BODY_CONNECTIONS) {
      if (!visible(a) || !visible(b)) continue;
      ctx.moveTo(this.x(pose[a * 4]), this.y(pose[a * 4 + 1]));
      ctx.lineTo(this.x(pose[b * 4]), this.y(pose[b * 4 + 1]));
    }
    // Dark under-stroke so the lines stay visible on white clothes and bright walls.
    ctx.strokeStyle = "rgba(0, 0, 0, 0.35)";
    ctx.lineWidth = 3.2 * unit;
    ctx.stroke();
    ctx.strokeStyle = POSE_COLOR;
    ctx.lineWidth = 1.6 * unit;
    ctx.stroke();

    ctx.fillStyle = POSE_COLOR;
    ctx.beginPath();
    for (const i of FACE_POINTS) {
      if (!visible(i)) continue;
      const px = this.x(pose[i * 4]);
      const py = this.y(pose[i * 4 + 1]);
      ctx.moveTo(px + 2.2 * unit, py);
      ctx.arc(px, py, 2.2 * unit, 0, Math.PI * 2);
    }
    ctx.fill();

    // The chest origin used to normalize every sign (centre of the shoulders).
    const l = POSE.LEFT_SHOULDER;
    const r = POSE.RIGHT_SHOULDER;
    if (visible(l) && visible(r)) {
      const cx = this.x((pose[l * 4] + pose[r * 4]) / 2);
      const cy = this.y((pose[l * 4 + 1] + pose[r * 4 + 1]) / 2);
      const radius = 5 * unit;
      ctx.strokeStyle = ORIGIN_COLOR;
      ctx.lineWidth = 1.4 * unit;
      ctx.beginPath();
      ctx.arc(cx, cy, radius, 0, Math.PI * 2);
      ctx.moveTo(cx - radius * 1.8, cy);
      ctx.lineTo(cx - radius * 0.5, cy);
      ctx.moveTo(cx + radius * 0.5, cy);
      ctx.lineTo(cx + radius * 1.8, cy);
      ctx.stroke();
    }
  }

  private drawHand(ctx: CanvasRenderingContext2D, hand: HandState, color: string, unit: number): void {
    const p = hand.points;
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    ctx.beginPath();
    for (const [a, b] of HAND_CONNECTIONS) {
      ctx.moveTo(this.x(p[a * 3]), this.y(p[a * 3 + 1]));
      ctx.lineTo(this.x(p[b * 3]), this.y(p[b * 3 + 1]));
    }
    // Dark outline first so the bones read on any background or skin tone, then the colour.
    ctx.strokeStyle = "rgba(0, 0, 0, 0.45)";
    ctx.lineWidth = 4 * unit;
    ctx.stroke();
    ctx.strokeStyle = color;
    ctx.lineWidth = 2.4 * unit;
    ctx.stroke();

    const radius = 2.6 * unit;
    ctx.beginPath();
    for (let i = 0; i < 21; i += 1) {
      const px = this.x(p[i * 3]);
      const py = this.y(p[i * 3 + 1]);
      ctx.moveTo(px + radius, py);
      ctx.arc(px, py, radius, 0, Math.PI * 2);
    }
    ctx.fillStyle = "#0A0E13";
    ctx.fill();
    ctx.lineWidth = 1.4 * unit;
    ctx.strokeStyle = color;
    ctx.stroke();

    const tipRadius = 3.4 * unit;
    ctx.beginPath();
    for (const i of FINGERTIPS) {
      const px = this.x(p[i * 3]);
      const py = this.y(p[i * 3 + 1]);
      ctx.moveTo(px + tipRadius, py);
      ctx.arc(px, py, tipRadius, 0, Math.PI * 2);
    }
    ctx.fillStyle = color;
    ctx.fill();
  }

  /** "L" / "R" chip under the wrist, drawn unmirrored so the text reads correctly. */
  private drawLabel(
    ctx: CanvasRenderingContext2D,
    hand: HandState,
    side: HandSide,
    unit: number,
    mirror: boolean,
    W: number,
  ): void {
    let px = this.x(hand.points[0]);
    if (mirror) px = W - px;
    const py = this.y(hand.points[1]) + 16 * unit;
    const text = side === "left" ? "L" : "R";
    ctx.font = `700 ${Math.round(10 * unit)}px "Inter Variable", system-ui, sans-serif`;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    const width = 18 * unit;
    const height = 15 * unit;
    ctx.fillStyle = HAND_COLORS[side];
    ctx.beginPath();
    ctx.roundRect(px - width / 2, py - height / 2, width, height, height / 2);
    ctx.fill();
    ctx.fillStyle = HAND_INK[side];
    ctx.fillText(text, px, py + 0.5 * unit);
  }
}
