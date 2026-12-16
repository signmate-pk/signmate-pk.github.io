/**
 * Fast sign-and-drop (2026-12-10). A signer who brings the hands up, signs quickly and drops them at
 * once ends every sign with the hands on their way down. When the camera still tracks them for a frame
 * or two of that drop, the sign ends in a fast downward sweep that no recording has, and the final
 * score collapses, although the "So far" guesses made during the sign (before the drop) looked right.
 *
 * For two-handed signs only, a sign that came out "?" after the hands dropped is tried again (live.ts):
 *   1. without its exit: the trailing frames where the hands leave signing space or go down fast;
 *   2. as the window of the best "So far" guess made while signing (the peak).
 * Each try uses the same rule and bar as any sign (3 cuts, 2 of 3 agree, the Settings threshold). The
 * first that passes is shown, and only if its word is one of the user's two-handed words (knn.ts,
 * `twoHanded`). One-handed signs and one-handed words are never affected.
 *
 * Measured on the owner's 15:23 backup (live setup, threshold 75 %), with the owner's takes replayed as
 * fast sign-and-drop: the hands appear in signing space, the sign plays at 1×, 1.5× or 2× its speed,
 * then the hands drop with the last frame(s) of the drop still tracked. The owner's 50 takes of their
 * nine two-handed words, shown right (0 wrong throughout):
 *   one frame caught on the way down     34 → 49 (1×)   36 → 48 (1.5×)   37 → 47 (2×)
 *   tracked all the way down             31 → 49        32 → 48          32 → 48
 *   one hand lost first, the other lags  45 → 49        41 → 46          41 → 47
 *   hands vanish at once                 47 → 49        47 → 47          47 → 47
 * Live replay of the takes: two-handed 48 → 49 of 50; one-handed 128 of 136 either way, and the same in
 * every stand-in (by design). Signs outside the vocabulary (other people's 1,353 clips, live cut): 44
 * shown either way, 33 with the hands lowered; but only 1 of them shows two hands. Stress test with 150
 * two-handed movements that are no sign (one take's left hand with another word's right hand): a third
 * word shown 0–5 times before, 5–7 after. Committing the best "So far" guess at a lower bar instead (35 /
 * 40 / 45 %): 572 / 572 / 569 of the 600 fast two-handed tests right against 574, one wrong word at 35
 * and 40 %, and 18–21 / 10–14 / 6–8 third words in the stress test.
 */
import type { Sequence } from "../features/sequence";
import { FIELD, FRAME_STRIDE } from "../training/sampleFormat";
import { ActivityTracker, activityFrameOf, emptyActivityFrame, RAISED_LIMIT } from "./activity";
import type { Decision } from "./combine";
import { MIN_SIGN_FRAMES, type SegmentEnd } from "./segmenter";
import { DEFAULT_SIGN_CORE, sliceSequence } from "./signCore";
import { EXIT_DOWN_SPEED, FAST_DROP_BOTH_HANDS, FAST_DROP_MIN_MOVE_MS } from "../config/engine";

export { EXIT_DOWN_SPEED, FAST_DROP_BOTH_HANDS, FAST_DROP_MIN_MOVE_MS };

const aspectOf = (sign: Sequence) => (sign.height > 0 ? sign.width / sign.height : 16 / 9);

/** How long the raised hands moved (faster than the sign core's still speed), in ms. */
export function movingMs(sign: Sequence): number {
  const tracker = new ActivityTracker();
  const frame = emptyActivityFrame();
  const aspect = aspectOf(sign);
  let moved = 0;
  for (let i = 0; i < sign.frameCount; i += 1) {
    tracker.step(activityFrameOf(sign.frames, i, aspect, frame));
    if (i > 0 && tracker.rawRaisedSpeed >= DEFAULT_SIGN_CORE.stillSpeed) {
      moved += sign.frames[i * FRAME_STRIDE + FIELD.TIME] - sign.frames[(i - 1) * FRAME_STRIDE + FIELD.TIME];
    }
  }
  return moved;
}

/** Of the sign's frames with a hand raised into signing space, the share with both hands raised. */
export function bothHandsRaisedShare(sign: Sequence): number {
  const tracker = new ActivityTracker();
  const frame = emptyActivityFrame();
  const aspect = aspectOf(sign);
  let any = 0;
  let both = 0;
  for (let i = 0; i < sign.frameCount; i += 1) {
    const { raised } = tracker.step(activityFrameOf(sign.frames, i, aspect, frame));
    if (raised > 0) any += 1;
    if (raised === 2) both += 1;
  }
  return any === 0 ? 0 : both / any;
}

/**
 * The sign without its exit: trailing frames with no hand raised, then trailing frames where the lowest
 * hand goes down at least EXIT_DOWN_SPEED shoulder widths a second. Null when there is nothing to cut or
 * fewer than MIN_SIGN_FRAMES would be left.
 */
export function withoutExit(sign: Sequence): Sequence | null {
  const n = sign.frameCount;
  const aspect = aspectOf(sign);
  const frame = emptyActivityFrame();
  const raised: boolean[] = [];
  const lowest: number[] = [];
  for (let i = 0; i < n; i += 1) {
    const f = activityFrameOf(sign.frames, i, aspect, frame);
    const scale = f.body ? Math.max(1e-3, Math.hypot((f.leftShoulderX - f.rightShoulderX) * aspect, f.leftShoulderY - f.rightShoulderY)) : 0.3;
    const chestY = f.body ? (f.leftShoulderY + f.rightShoulderY) / 2 : 0;
    let low = Number.NaN;
    let up = false;
    if (f.leftPresent) {
      const y = (f.leftPoints[f.leftOffset + 1] - chestY) / scale;
      low = y;
      up ||= !f.body || y < RAISED_LIMIT;
    }
    if (f.rightPresent) {
      const y = (f.rightPoints[f.rightOffset + 1] - chestY) / scale;
      low = Number.isNaN(low) ? y : Math.max(low, y);
      up ||= !f.body || y < RAISED_LIMIT;
    }
    raised.push(up);
    lowest.push(low);
  }
  const time = (i: number) => sign.frames[i * FRAME_STRIDE + FIELD.TIME];
  let last = n - 1;
  while (last > 0 && !raised[last]) last -= 1;
  while (last > 0 && raised[last - 1] && (lowest[last] - lowest[last - 1]) / (Math.max(1, time(last) - time(last - 1)) / 1000) >= EXIT_DOWN_SPEED) last -= 1;
  if (last === n - 1 || last + 1 < MIN_SIGN_FRAMES) return null;
  return sliceSequence(sign, 0, last);
}

/** Why a "?" sign is not tried again (fastDropPlan). */
export type FastDropBlock = "not-drop" | "one-handed" | "held-still" | "nothing-to-retry";

/** What fastDropRetries decided, with the measurements behind it (also read by the live log, liveLog.ts). */
export interface FastDropPlan {
  /** The tries, best first. */
  retries: Sequence[];
  /** What each try is, in the same order. */
  labels: ("without-exit" | "peak-window")[];
  /** Why there is nothing to try (null when there is). */
  blocked: FastDropBlock | null;
  /** bothHandsRaisedShare of the sign (NaN: not measured, the sign did not end in a drop). */
  bothHands: number;
  /** movingMs before the exit (NaN: not measured). */
  movedMs: number;
  /** Frames the exit cut leaves out (0: nothing cut). */
  exitFrames: number;
}

/**
 * What to try again when a sign came out "?" (best first): nothing unless the hands dropped, the sign
 * was two-handed (FAST_DROP_BOTH_HANDS) and the hands moved before the exit (FAST_DROP_MIN_MOVE_MS: a
 * pose held still and dropped is not a sign); then the sign without its exit, and the peak window.
 */
export function fastDropPlan(sign: Sequence, reason: SegmentEnd, peakWindow: Sequence | null): FastDropPlan {
  const none = (blocked: FastDropBlock, bothHands = Number.NaN, movedMs = Number.NaN, exitFrames = 0): FastDropPlan => ({ retries: [], labels: [], blocked, bothHands, movedMs, exitFrames });
  if (reason !== "drop") return none("not-drop");
  const bothHands = bothHandsRaisedShare(sign);
  if (bothHands < FAST_DROP_BOTH_HANDS) return none("one-handed", bothHands);
  const cut = withoutExit(sign);
  const exitFrames = cut ? sign.frameCount - cut.frameCount : 0;
  const movedMs = movingMs(cut ?? sign);
  if (movedMs < FAST_DROP_MIN_MOVE_MS) return none("held-still", bothHands, movedMs, exitFrames);
  const plan: FastDropPlan = { retries: [], labels: [], blocked: null, bothHands, movedMs, exitFrames };
  if (cut) {
    plan.retries.push(cut);
    plan.labels.push("without-exit");
  }
  if (peakWindow && peakWindow.frameCount >= MIN_SIGN_FRAMES) {
    plan.retries.push(peakWindow);
    plan.labels.push("peak-window");
  }
  if (plan.retries.length === 0) plan.blocked = "nothing-to-retry";
  return plan;
}

/** The tries of fastDropPlan. */
export function fastDropRetries(sign: Sequence, reason: SegmentEnd, peakWindow: Sequence | null): Sequence[] {
  return fastDropPlan(sign, reason, peakWindow).retries;
}

/** A retry is shown only when it passes the usual rule and its word is a two-handed word of the user's own. */
export function fastDropAccepts(decision: Decision): boolean {
  return decision.kind !== "unsure" && decision.top[0]?.wordId === decision.wordId && decision.top[0].twoHanded === true;
}
