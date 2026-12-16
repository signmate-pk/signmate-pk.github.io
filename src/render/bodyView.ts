/**
 * Drawing helpers for the body-coordinate view (chest at the centre, shoulder width = 1), shared by
 * the live "What the model sees" card and the recorded-sample replays.
 */
import { HAND_CONNECTIONS, UPPER_BODY_CONNECTIONS } from "../tracking/landmarks";

export interface BodyLayout {
  width: number;
  height: number;
  originX: number;
  originY: number;
  /** Pixels per shoulder width. */
  scale: number;
  /** Line-width unit. */
  unit: number;
  mirror: boolean;
}

export const BODY_VIEW_BACKGROUND = "#06090d";
const GRID_COLOR = "rgba(255, 255, 255, 0.06)";
const ORIGIN_COLOR = "rgba(25, 227, 207, 0.85)";
const BODY_COLOR = "rgba(232, 238, 244, 0.45)";

/** Fits roughly ±2.5 shoulder widths across and the head to the hips vertically. */
export function bodyLayout(width: number, height: number, mirror: boolean): BodyLayout {
  return {
    width,
    height,
    originX: width / 2,
    originY: height * 0.4,
    scale: Math.min(width / 5, height / 4.4),
    unit: Math.max(1, Math.min(width, height) / 220),
    mirror,
  };
}

export function bodyX(layout: BodyLayout, bx: number): number {
  return layout.originX + (layout.mirror ? -bx : bx) * layout.scale;
}

export function bodyY(layout: BodyLayout, by: number): number {
  return layout.originY + by * layout.scale;
}

export function drawBodyGrid(ctx: CanvasRenderingContext2D, layout: BodyLayout, background = false): void {
  const { width, height, originX, originY, scale, unit } = layout;
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  if (background) {
    ctx.fillStyle = BODY_VIEW_BACKGROUND;
    ctx.fillRect(0, 0, width, height);
  } else {
    ctx.clearRect(0, 0, width, height);
  }
  ctx.strokeStyle = GRID_COLOR;
  ctx.lineWidth = 1;
  ctx.beginPath();
  for (let k = -3; k <= 3; k += 1) {
    const x = originX + k * scale * 0.5;
    ctx.moveTo(x, 0);
    ctx.lineTo(x, height);
    const y = originY + k * scale * 0.5;
    ctx.moveTo(0, y);
    ctx.lineTo(width, y);
  }
  ctx.stroke();
  ctx.strokeStyle = ORIGIN_COLOR;
  ctx.lineWidth = 1.4 * unit;
  ctx.beginPath();
  ctx.arc(originX, originY, 4 * unit, 0, Math.PI * 2);
  ctx.stroke();
}

/**
 * Upper body from body-coordinate points. `point(poseIndex)` returns [bx, by] for a MediaPipe pose
 * index, or null when that point is missing or not visible.
 */
export function drawBodyOutline(
  ctx: CanvasRenderingContext2D,
  layout: BodyLayout,
  point: (poseIndex: number) => readonly [number, number] | null,
  noseIndex: number,
): void {
  ctx.strokeStyle = BODY_COLOR;
  ctx.lineWidth = 1.5 * layout.unit;
  ctx.lineCap = "round";
  ctx.beginPath();
  for (const [a, b] of UPPER_BODY_CONNECTIONS) {
    const pa = point(a);
    const pb = point(b);
    if (!pa || !pb) continue;
    ctx.moveTo(bodyX(layout, pa[0]), bodyY(layout, pa[1]));
    ctx.lineTo(bodyX(layout, pb[0]), bodyY(layout, pb[1]));
  }
  ctx.stroke();
  const nose = point(noseIndex);
  if (nose) {
    ctx.beginPath();
    ctx.arc(bodyX(layout, nose[0]), bodyY(layout, nose[1]), 0.36 * layout.scale, 0, Math.PI * 2);
    ctx.stroke();
  }
}

/** A hand from 21 × (bx, by) body coordinates starting at `offset`. */
export function drawBodyHand(
  ctx: CanvasRenderingContext2D,
  layout: BodyLayout,
  points: Float32Array,
  offset: number,
  color: string,
): void {
  const x = (i: number) => bodyX(layout, points[offset + i * 2]);
  const y = (i: number) => bodyY(layout, points[offset + i * 2 + 1]);
  ctx.strokeStyle = color;
  ctx.lineWidth = 1.8 * layout.unit;
  ctx.lineJoin = "round";
  ctx.lineCap = "round";
  ctx.beginPath();
  for (const [a, b] of HAND_CONNECTIONS) {
    ctx.moveTo(x(a), y(a));
    ctx.lineTo(x(b), y(b));
  }
  ctx.stroke();
  ctx.fillStyle = color;
  ctx.beginPath();
  ctx.arc(x(0), y(0), 2.6 * layout.unit, 0, Math.PI * 2);
  ctx.fill();
}

/** Matches a canvas backing store to its on-screen size (device-pixel sharp). */
export function fitCanvas(canvas: HTMLCanvasElement, cssWidth: number, cssHeight: number): void {
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  const width = Math.round(cssWidth * dpr);
  const height = Math.round(cssHeight * dpr);
  if (width > 0 && height > 0 && (canvas.width !== width || canvas.height !== height)) {
    canvas.width = width;
    canvas.height = height;
  }
}
