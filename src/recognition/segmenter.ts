/**
 * Automatic sign segmentation: finds where each sign starts and ends in the live stream, so nobody has
 * to press a button. Pure state machine (unit-tested); fed one activity sample per tracked frame.
 *
 *   start  hands raised into signing space for a few frames (after a pause, the hands must also move)
 *   end    hands dropped out of signing space, OR hands held still for a moment once they have signed
 *          (longer while they are still getting ready), OR the sign got too long
 */
import { DEFAULT_SEGMENTER, MIN_SIGN_FRAMES } from "../config/engine";

export interface ActivitySample {
  time: number;
  /** Hands present and raised into signing space (0, 1 or 2). */
  raised: number;
  /** Fastest wrist speed, in shoulder widths per second. */
  speed: number;
  /**
   * Fastest speed of the hands raised in this frame AND the one before, unsmoothed (activity.ts): the
   * hands moving in signing space, not coming up into it. Left out: `speed` is used instead.
   */
  raisedSpeed?: number;
}

export interface SegmenterOptions {
  /** Consecutive active frames before a sign starts. */
  startFrames: number;
  /** Frames kept before the detected start (the hand was already moving). */
  marginFrames: number;
  minSignMs: number;
  /** Hands still this long → the sign has ended. */
  pauseMs: number;
  /** Hands down this long → the sign has ended. */
  dropMs: number;
  maxSignMs: number;
  /** Below this speed the hands count as still. */
  stillSpeed: number;
  /** After a pause-ended sign, the hands must move this fast to start the next one. */
  restartSpeed: number;
  /** Hands still this long → the sign has probably ended: classify ahead of the confirmation. */
  speculateMs: number;
  /**
   * The hands must move in signing space this long in total (moving above `stillSpeed`) before holding
   * them still ends the sign after `pauseMs`. Until then a still hold is getting ready to sign.
   */
  moveMs: number;
  /** Before that movement, holding the hands still ends the sign only after this long (a held sign). */
  holdMs: number;
}

/**
 * Measured on the owner's 123 recordings replayed through live detection (liveReplay.ts), Stage 4:
 * with the old values (still below 0.35, restart 0.7, pause 260 ms, wrist speed) most signs were cut
 * after about half a second, because this signer's hands move at 0.1–0.5 shoulder widths a second
 * (WATER and MOTHER never reach 0.35): 8/123 right. With these values, the whole-hand speed
 * (activity.ts) and the sign core (signCore.ts): 93–102/123 right, 0 wrong. The price: a sign ended by
 * holding the hands up is confirmed 600 ms after they stop (was 260); lowering the hands still ends a
 * sign after 140 ms.
 *
 * moveMs / holdMs (Step 4, 2026-12-10; backup 15:23, 186 takes): hands that come into view already up
 * and wait there (0.5–1.5 s in the owner's takes) used to end the "sign" after 600 ms of that wait,
 * before the sign moved; the movement became a second sign or was lost. Live replay with the hands out
 * of view between signs: 161/186 right, 14 takes cut in two → 176/186, 2 cut in two (hands lowered:
 * 170 → 175); two takes in a row with a 1 s rest: both words 106 → 140 of 150 (hands out of view),
 * 114 → 140 (lowered); 0 wrong words throughout; signs outside the vocabulary shown 18 of 465 either
 * way. A wait of 1.6 s to 2.5 s measured the same (1.2 s: 174/186); 0.2–0.4 s of movement the same.
 * The price: a sign made without moving the hands (NO, for this signer) and held up ends after 1.6 s
 * instead of 0.6 s; lowering the hands ends it after 140 ms, as before.
 *
 * The values (DEFAULT_SEGMENTER) and MIN_SIGN_FRAMES (live recognition skips shorter signs) live in
 * config/engine.ts.
 */
export { DEFAULT_SEGMENTER, MIN_SIGN_FRAMES };

/** Where the sign in progress will end if the hands stay as they are (see Segmenter.likelyEnd). */
export interface LikelyEnd {
  endIndex: number;
  signEndedAt: number;
}

export type SegmentEnd = "drop" | "pause" | "max";

export type SegmentEvent =
  | {
      type: "start";
      startIndex: number;
      /**
       * The sign began while the hands were still up from the sign before (they did not go down in
       * between): its first frames are the move from that sign's end into this one (live.ts, late start).
       */
      fromHeld: boolean;
    }
  | {
      type: "end";
      startIndex: number;
      endIndex: number;
      reason: SegmentEnd;
      /** When the hands actually stopped / dropped (for latency: sign end → word). */
      signEndedAt: number;
      /** As on the "start" event. */
      fromHeld: boolean;
    }
  | { type: "cancel"; reason: "too-short" };

export class Segmenter {
  private signing = false;
  private activeRun = 0;
  private startIndex = 0;
  private startTime = 0;
  private lastRaisedIndex = 0;
  private lastRaisedTime = 0;
  private lastMovingTime = 0;
  private lastSampleRaised = false;
  /** The previous sign ended by a pause while the hands stayed up. */
  private needsMotion = false;
  /** The sign in progress began while the hands were still up from the one before (see SegmentEvent). */
  private fromHeld = false;
  /** Time the raised hands have moved in signing space since the sign started (see moveMs). */
  private movedMs = 0;
  private previousTime = 0;

  constructor(private readonly options: SegmenterOptions = DEFAULT_SEGMENTER) {}

  get active(): boolean {
    return this.signing;
  }

  reset(): void {
    this.signing = false;
    this.activeRun = 0;
    this.needsMotion = false;
  }

  /** Cancels the sign in progress (e.g. it turned out to be the end-of-sentence gesture). */
  cancel(): void {
    this.signing = false;
    this.activeRun = 0;
    this.needsMotion = true;
  }

  /**
   * Where the sign in progress will end if the hands stay as they are, or null while they still move.
   *  - Dropped hands: exactly the end the "drop" event will report (same frames, same time).
   *  - Hands held still for `speculateMs`: the same sign end time as the coming "pause" event, cut at
   *    the current frame (the confirmed cut only adds more of the same still hold).
   * The live recognizer classifies this ahead, so the word is ready the moment the end is confirmed.
   */
  likelyEnd(index: number, time: number): LikelyEnd | null {
    if (!this.signing) return null;
    const o = this.options;
    if (!this.lastSampleRaised) {
      const endIndex = this.lastRaisedIndex + o.marginFrames;
      if (index < endIndex || this.lastRaisedTime - this.startTime < o.minSignMs) return null;
      return { endIndex, signEndedAt: this.lastRaisedTime };
    }
    // As long before the confirmation as for a pause: later while the hands have not moved yet.
    const wait = o.speculateMs + this.stillLimit() - o.pauseMs;
    if (time - this.lastMovingTime < wait || time - this.startTime < o.minSignMs) return null;
    return { endIndex: index, signEndedAt: this.lastMovingTime };
  }

  /** How long the raised hands may hold still before the sign ends (see moveMs, holdMs). */
  private stillLimit(): number {
    const o = this.options;
    return this.movedMs >= o.moveMs ? o.pauseMs : Math.max(o.pauseMs, o.holdMs);
  }

  push(index: number, sample: ActivitySample): SegmentEvent | null {
    const o = this.options;
    const raised = sample.raised > 0;
    this.lastSampleRaised = raised;
    if (!this.signing) {
      if (!raised) {
        this.activeRun = 0;
        this.needsMotion = false;
        return null;
      }
      const ready = !this.needsMotion || sample.speed >= o.restartSpeed;
      this.activeRun = ready ? this.activeRun + 1 : 0;
      if (this.activeRun < o.startFrames) return null;
      this.signing = true;
      this.fromHeld = this.needsMotion;
      this.needsMotion = false;
      this.startIndex = Math.max(0, index - (o.startFrames - 1) - o.marginFrames);
      this.startTime = sample.time;
      this.lastRaisedIndex = index;
      this.lastRaisedTime = sample.time;
      this.lastMovingTime = sample.time;
      this.movedMs = 0;
      this.previousTime = sample.time;
      return { type: "start", startIndex: this.startIndex, fromHeld: this.fromHeld };
    }

    const step = sample.time - this.previousTime;
    this.previousTime = sample.time;
    if (raised) {
      this.lastRaisedIndex = index;
      this.lastRaisedTime = sample.time;
      if (sample.speed >= o.stillSpeed) this.lastMovingTime = sample.time;
      if ((sample.raisedSpeed ?? sample.speed) >= o.stillSpeed) this.movedMs += step;
    }
    const elapsed = sample.time - this.startTime;

    if (!raised && sample.time - this.lastRaisedTime >= o.dropMs) {
      this.signing = false;
      this.activeRun = 0;
      if (this.lastRaisedTime - this.startTime < o.minSignMs) return { type: "cancel", reason: "too-short" };
      return {
        type: "end",
        startIndex: this.startIndex,
        endIndex: Math.min(index, this.lastRaisedIndex + o.marginFrames),
        reason: "drop",
        signEndedAt: this.lastRaisedTime,
        fromHeld: this.fromHeld,
      };
    }
    if (raised && sample.time - this.lastMovingTime >= this.stillLimit() && elapsed >= o.minSignMs) {
      this.signing = false;
      this.activeRun = 0;
      this.needsMotion = true;
      return { type: "end", startIndex: this.startIndex, endIndex: index, reason: "pause", signEndedAt: this.lastMovingTime, fromHeld: this.fromHeld };
    }
    if (elapsed >= o.maxSignMs) {
      this.signing = false;
      this.activeRun = 0;
      this.needsMotion = true;
      return { type: "end", startIndex: this.startIndex, endIndex: index, reason: "max", signEndedAt: sample.time, fromHeld: this.fromHeld };
    }
    return null;
  }
}
