/**
 * Live sign recognition on the Translate screen:
 *   tracked frames → ring buffer → segmenter (start/end of each sign, no button)
 *   → worker (preview guesses while signing, final classification with stability check at the end)
 *   → decision (accept / "?" / repeat suppressed) → sentence.
 * Runs on the main thread but does almost nothing per frame (copy 190 numbers, a few distances).
 */
import { cropSequence } from "../features/sequence";
import { recordDiagnostic } from "../lib/diagnostics";
import { getEngine } from "../tracking/engine";
import { POSE } from "../tracking/landmarks";
import type { TrackingFrame } from "../tracking/types";
import { FRAME_STRIDE, packFrame } from "../training/sampleFormat";
import { ActivityTracker, emptyActivityFrame } from "./activity";
import { recognizer } from "./client";
import { bestGuess, decide, fewShotThreshold, type Decision, type WordScore } from "./combine";
import { EndGestureDetector, isEndGesturePose } from "./endGesture";
import { fastDropAccepts, fastDropPlan } from "./fastDrop";
import { defaultLiveLogSink, LOG_LEAD_FRAMES, type LiveLogSink, type LiveTrace, type PreviewNote, type TryNote } from "./liveLog";
import type { ClassifyResult, SignInput } from "./protocol";
import { DEFAULT_SEGMENTER, MIN_SIGN_FRAMES, Segmenter, type ActivitySample, type SegmentEnd, type SegmentEvent } from "./segmenter";
import {
  DEFAULT_THRESHOLD,
  LATE_START_SHARE,
  MIN_AGREEMENT,
  MIN_PREVIEW_FRAMES,
  PREVIEW_EVERY_MS,
  REPEAT_COOLDOWN_MS,
  SENTENCE_HOLD_MS,
} from "../config/engine";

const CAPACITY = 400; // ≈ 6.5 s at 60 fps, 13 s at 30 fps

/**
 * A raised hand that moved within this time keeps the sentence open (`busy`). This covers moving into
 * the next sign, which the segmenter only counts once the hands move fast enough after a held pause.
 * Measured on 150 pairs of the owner's takes replayed back to back (Stage 5), with the default 1.5 s
 * sentence pause: hands held up between the two signs, 0.3–1 s gap: 71–73 of about 135 pairs stayed in
 * one sentence before, 124–129 with this; hands lowered between them, 1 s rest: 138 → 145 of 150.
 * 1.5 s instead of 1 s changed little and would close a finished sentence later.
 * (SENTENCE_HOLD_MS, in config/engine.ts.)
 */
export { SENTENCE_HOLD_MS };

/**
 * Late start (plan B, 2026-12-10). A sign begun while the hands are still up from the sign before
 * starts with the move from that sign's end into this one, which no recording has. When such a sign
 * comes out "?", it is tried once more without this share of its start, and shown if it then passes the
 * same bar. Measured on the owner's 15:23 backup (live setup, the owner's network, threshold 75%), 150
 * pairs of the owner's takes back to back, hands held up between them, both words shown:
 *   held 0.3 s  22 → 28    0.7 s  47 → 76    1 s  58 → 125    1.5 s  58 → 127 of 150
 *   (hands lowered 0.7 s: 140 either way; single takes replayed: unchanged, 176 / 175 of 186).
 * The price: one pair more shown wrong (SEE then BROTHER, 0.7 s: BROTHER shown as HELP; was "?"), and a
 * sign outside the vocabulary made right after a held sign is shown as a word more often when nothing
 * like it is in the library: the owner's letters and MY, with their own takes taken out of the library,
 * 3 → 10 of 105 after a 0.7 s hold, 5 → 16 after 1 s (MY as PLEASE, Z as LOOK, B as HELLO); with the
 * owner's library as it is, 0 → 1 (Z after BROTHER as LOOK); other people's signs 4–5 of 150 either
 * way. Cutting 0.25 then 0.4 measured the same as 0.25; a higher bar for the late answer (×1.1, ×1.15)
 * changed nothing, and asking it to be the word ranked first before cost 7 pairs to save 2 of those 105.
 * It costs one more classification (about 20–40 ms) on such a sign only when it came out "?".
 * (LATE_START_SHARE, in config/engine.ts.)
 */
export { LATE_START_SHARE };

export interface LiveOptions {
  threshold: number;
  minAgreement: number;
  cooldownMs: number;
  endGesture: boolean;
  /**
   * A sign still "?" after the retries adds its top-ranked word anyway, however low its score
   * (combine.ts bestGuess). On for Translate and Conversation (useLiveTranslation.ts); off by default.
   */
  bestGuess?: boolean;
}

export interface LiveDecision {
  decision: Decision;
  at: number;
  /** When the hands stopped → when the word was decided. */
  latencyMs: number;
  inferenceMs: number;
}

export interface LiveState {
  running: boolean;
  phase: "idle" | "signing" | "thinking";
  /** Best guesses so far while a sign is in progress. */
  preview: WordScore[] | null;
  last: LiveDecision | null;
}

type DecisionListener = (decision: LiveDecision) => void;
type SignListener = (sign: SignInput, signEndedAt: number) => void;

/**
 * translate: each sign is classified and decided (Translate, Conversation).
 * capture:   each sign is handed to onSign listeners as-is (Learn mode scores it against one word).
 */
export type LiveMode = "translate" | "capture";

export class LiveRecognizer {
  private readonly ring = new Float32Array(CAPACITY * FRAME_STRIDE);
  private count = 0;
  private timeBase = 0;
  private width = 0;
  private height = 0;
  private readonly segmenter = new Segmenter();
  private readonly endGesture = new EndGestureDetector();
  private unsubscribe: (() => void) | null = null;
  private state: LiveState = { running: false, phase: "idle", preview: null, last: null };
  private readonly listeners = new Set<() => void>();
  private readonly decisionListeners = new Set<DecisionListener>();
  private readonly endListeners = new Set<() => void>();
  private readonly signListeners = new Set<SignListener>();
  mode: LiveMode = "translate";
  private lastAccepted: { wordId: string; at: number } | null = null;
  private readonly activityTracker = new ActivityTracker();
  /** Reused every frame (no per-frame allocation). */
  private readonly activityFrame = emptyActivityFrame();
  private segmentStart = -1;
  /** Hands raised into signing space in the latest frame, and when a raised hand last moved. */
  private handsRaised = false;
  private lastRaisedMoveAt = Number.NEGATIVE_INFINITY;
  private lastPreviewAt = 0;
  private previewBusy = false;
  /** Counts signs, so a "So far" guess that arrives late is not taken for the next sign. */
  private signSerial = 0;
  /** The best "So far" guess of the sign in progress: where its window ended and its score (fastDrop.ts). */
  private peak: { index: number; score: number } | null = null;
  /**
   * Developer live log (liveLog.ts): null unless the dev server app was opened with ?livelog. It only
   * observes: every decision is taken exactly as without it.
   */
  logSink: LiveLogSink | null = defaultLiveLogSink();
  /** The "So far" guesses of the sign in progress, for the live log only. */
  private previewNotes: PreviewNote[] = [];
  private finalsInFlight = 0;
  /**
   * Classification started ahead, as soon as the sign has probably ended (hands still or dropped). If
   * the end is then confirmed with no new movement, its result is used: the word appears right when
   * the end is confirmed instead of a classification later (target: < 300 ms after the sign ends).
   */
  private speculation: { key: string; result: Promise<ClassifyResult> } | null = null;
  // The Settings default (state/settings.ts); useLiveTranslation replaces it with the user's setting.
  options: LiveOptions = { threshold: DEFAULT_THRESHOLD, minAgreement: MIN_AGREEMENT, cooldownMs: REPEAT_COOLDOWN_MS, endGesture: true };

  readonly getState = (): LiveState => this.state;

  readonly subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  onDecision(listener: DecisionListener): () => void {
    this.decisionListeners.add(listener);
    return () => this.decisionListeners.delete(listener);
  }

  /** Capture mode: receives every complete sign. */
  onSign(listener: SignListener): () => void {
    this.signListeners.add(listener);
    return () => this.signListeners.delete(listener);
  }

  /** The end-of-sentence gesture was made. */
  onSentenceEnd(listener: () => void): () => void {
    this.endListeners.add(listener);
    return () => this.endListeners.delete(listener);
  }

  /**
   * True while someone is still signing, so the sentence must not be closed yet: in the middle of a
   * sign, a sign being classified, or raised hands that moved within SENTENCE_HOLD_MS (on the way to the
   * next sign). Hands held still or lowered let the sentence pause run.
   */
  get busy(): boolean {
    return (
      this.segmenter.active ||
      this.finalsInFlight > 0 ||
      (this.handsRaised && performance.now() - this.lastRaisedMoveAt < SENTENCE_HOLD_MS)
    );
  }

  private setState(patch: Partial<LiveState>): void {
    this.state = { ...this.state, ...patch };
    for (const listener of this.listeners) listener();
  }

  start(): void {
    if (this.unsubscribe) return;
    recognizer.start();
    this.timeBase = performance.now();
    this.count = 0;
    this.segmenter.reset();
    this.activityTracker.reset();
    this.endGesture.reset();
    this.handsRaised = false;
    this.lastRaisedMoveAt = Number.NEGATIVE_INFINITY;
    this.unsubscribe = getEngine().onFrame((frame) => this.onFrame(frame));
    this.setState({ running: true, phase: "idle", preview: null });
  }

  stop(): void {
    this.unsubscribe?.();
    this.unsubscribe = null;
    this.segmenter.reset();
    this.handsRaised = false;
    this.setState({ running: false, phase: "idle", preview: null });
  }

  private onFrame(frame: TrackingFrame): void {
    const index = this.count;
    this.count += 1;
    packFrame(frame, this.timeBase, this.ring, index % CAPACITY);
    this.width = frame.width;
    this.height = frame.height;

    const activity = this.activity(frame);
    const { raised, speed } = activity;
    this.handsRaised = raised > 0;
    if (raised > 0 && speed >= DEFAULT_SEGMENTER.stillSpeed) this.lastRaisedMoveAt = frame.time;
    if (this.options.endGesture) {
      const fired = this.endGesture.update(isEndGesturePose(frame), frame.time);
      if (this.endGesture.holding && this.segmenter.active) {
        this.segmenter.cancel();
        this.setState({ phase: "idle", preview: null });
      }
      if (fired) for (const listener of this.endListeners) listener();
      if (this.endGesture.holding) return;
    }

    const event = this.segmenter.push(index, { ...activity, time: frame.time });
    if (event) this.handle(event);
    if (this.segmenter.active) {
      this.maybePreview(index, frame.time);
      this.maybeSpeculate(index, frame.time);
    }
  }

  private maybeSpeculate(index: number, now: number): void {
    if (this.mode !== "translate" || this.segmentStart < 0) return;
    const end = this.segmenter.likelyEnd(index, now);
    if (!end) return;
    const key = `${this.segmentStart}|${end.signEndedAt}`;
    if (this.speculation?.key === key) return;
    const result = recognizer.classify(this.extract(this.segmentStart, end.endIndex), true);
    result.catch(() => undefined); // an unused speculation may fail quietly; the final path retries
    this.speculation = { key, result };
  }

  /** Raised hands and the hands' speed (activity.ts, shared with the offline replay). */
  private activity(frame: TrackingFrame): ActivitySample {
    const f = this.activityFrame;
    const pose = frame.pose.points;
    const l = POSE.LEFT_SHOULDER * 4;
    const r = POSE.RIGHT_SHOULDER * 4;
    f.time = frame.time;
    f.aspect = frame.height > 0 ? frame.width / frame.height : 16 / 9;
    f.body = frame.pose.present && Math.min(pose[l + 3], pose[r + 3]) >= 0.5;
    f.leftShoulderX = pose[l];
    f.leftShoulderY = pose[l + 1];
    f.rightShoulderX = pose[r];
    f.rightShoulderY = pose[r + 1];
    f.leftPresent = frame.left.present;
    f.leftPoints = frame.left.points;
    f.rightPresent = frame.right.present;
    f.rightPoints = frame.right.points;
    return this.activityTracker.step(f);
  }

  private handle(event: SegmentEvent): void {
    if (event.type === "start") {
      this.segmentStart = event.startIndex;
      this.lastPreviewAt = performance.now();
      this.speculation = null;
      this.signSerial += 1;
      this.peak = null;
      this.previewNotes = [];
      this.setState({ phase: "signing", preview: null });
    } else if (event.type === "cancel") {
      if (this.segmentStart >= 0) {
        const trace = this.traceOf(this.segmentStart, this.count - 1, event.reason, false);
        if (trace) this.emitTrace({ ...trace, outcome: "cancelled" });
      }
      this.segmentStart = -1;
      this.speculation = null;
      this.peak = null;
      this.setState({ phase: "idle", preview: null });
    } else {
      const ahead = this.speculation?.key === `${this.segmentStart}|${event.signEndedAt}` ? this.speculation.result : null;
      this.speculation = null;
      this.segmentStart = -1;
      const sign = this.extract(event.startIndex, event.endIndex);
      // The best "So far" window, copied now: the ring buffer moves on while the sign is classified.
      const peakWindow = this.peak ? this.extract(event.startIndex, Math.min(this.peak.index, event.endIndex)) : null;
      const trace = this.traceOf(event.startIndex, event.endIndex, event.reason, event.fromHeld);
      this.peak = null;
      if (sign.frameCount < MIN_SIGN_FRAMES) {
        this.setState({ phase: "idle", preview: null });
        if (trace) this.emitTrace({ ...trace, outcome: "skipped-short" });
      } else if (this.mode === "capture") {
        this.setState({ phase: "idle", preview: null });
        for (const listener of this.signListeners) listener(sign, event.signEndedAt);
      } else {
        void this.classifyFinal(sign, event.signEndedAt, ahead, event.fromHeld, event.reason, peakWindow, trace);
      }
    }
  }

  /** The live log's record of the sign that ran from `startIndex` (null when the log is off or in capture mode). */
  private traceOf(startIndex: number, endIndex: number, reason: LiveTrace["reason"], fromHeld: boolean): LiveTrace | null {
    if (!this.logSink || this.mode !== "translate") return null;
    const from = Math.max(0, startIndex - LOG_LEAD_FRAMES, this.count - CAPACITY);
    const to = this.count - 1;
    return {
      serial: this.signSerial,
      wallTime: Date.now(),
      outcome: "decided",
      context: this.extract(from, to),
      startOffset: Math.max(0, startIndex - from),
      endOffset: Math.min(endIndex, to) - from,
      reason,
      fromHeld,
      previews: this.previewNotes,
      peak: this.peak ? { end: this.peak.index - startIndex, score: this.peak.score } : null,
      rule: { threshold: this.options.threshold, fewShotThreshold: fewShotThreshold(this.options.threshold), minAgreement: this.options.minAgreement },
    };
  }

  /** Hands a trace to the live log; a failing log never disturbs recognition. */
  private emitTrace(trace: LiveTrace): void {
    try {
      this.logSink?.(trace);
    } catch {
      // The log is a developer aid only.
    }
  }

  /** Copies frames [from, to] (global indices) out of the ring, with times relative to the first one. */
  private extract(from: number, to: number): SignInput {
    const first = Math.max(from, this.count - CAPACITY, 0);
    const last = Math.min(to, this.count - 1);
    const frameCount = Math.max(0, last - first + 1);
    const frames = new Float32Array(frameCount * FRAME_STRIDE);
    for (let i = 0; i < frameCount; i += 1) {
      const slot = (first + i) % CAPACITY;
      frames.set(this.ring.subarray(slot * FRAME_STRIDE, (slot + 1) * FRAME_STRIDE), i * FRAME_STRIDE);
    }
    const t0 = frameCount > 0 ? frames[0] : 0;
    for (let i = 0; i < frameCount; i += 1) frames[i * FRAME_STRIDE] -= t0;
    return { frames, frameCount, width: this.width, height: this.height };
  }

  private maybePreview(index: number, now: number): void {
    if (this.mode !== "translate" || this.previewBusy || this.segmentStart < 0 || index - this.segmentStart < MIN_PREVIEW_FRAMES) return;
    if (now - this.lastPreviewAt < PREVIEW_EVERY_MS) return;
    this.lastPreviewAt = now;
    this.previewBusy = true;
    const serial = this.signSerial;
    const start = this.segmentStart;
    recognizer
      .classify(this.extract(this.segmentStart, index), false)
      .then((result) => {
        const best = result.ranked[0];
        if (best && serial === this.signSerial && this.segmenter.active && (this.peak === null || best.score > this.peak.score)) {
          this.peak = { index, score: best.score };
        }
        if (this.logSink && serial === this.signSerial) {
          this.previewNotes.push({ end: index - start, ranked: result.ranked.slice(0, 3), late: !this.segmenter.active });
        }
        if (this.segmenter.active) this.setState({ preview: result.ranked.slice(0, 3) });
      })
      .catch(() => undefined)
      .finally(() => {
        this.previewBusy = false;
      });
  }

  private async classifyFinal(
    sign: SignInput,
    signEndedAt: number,
    ahead: Promise<ClassifyResult> | null,
    fromHeld: boolean,
    reason: SegmentEnd,
    peakWindow: SignInput | null,
    trace: LiveTrace | null = null,
  ): Promise<void> {
    this.finalsInFlight += 1;
    this.setState({ phase: "thinking" });
    try {
      let result: ClassifyResult;
      let usedAhead = ahead !== null;
      try {
        result = ahead ? await ahead : await recognizer.classify(sign, true);
      } catch (error) {
        if (!ahead) throw error;
        usedAhead = false;
        result = await recognizer.classify(sign, true);
      }
      const decideNow = (ranked: WordScore[], agreement: number, now: number) =>
        decide(ranked, agreement, {
          ...this.options,
          fewShotThreshold: fewShotThreshold(this.options.threshold),
          lastAccepted: this.lastAccepted,
          now,
        });
      let now = performance.now();
      let decision = decideNow(result.ranked, result.agreement, now);
      let inferenceMs = result.ms;
      const note = (label: string, retry: ClassifyResult | null, second: Decision | null, accepted: boolean): TryNote => ({
        label,
        ranked: retry ? retry.ranked.slice(0, 5) : null,
        agreement: retry?.agreement ?? 0,
        decision: second,
        accepted,
      });
      if (trace) trace.final = { ranked: result.ranked.slice(0, 5), agreement: result.agreement, ahead: usedAhead, decision };
      const late = decision.kind === "unsure" && fromHeld ? lateStart(sign) : null;
      if (late) {
        // A failed second try keeps the "?" of the first.
        const retry = await recognizer.classify(late, true).catch(() => null);
        now = performance.now();
        if (retry) {
          inferenceMs += retry.ms;
          const second = decideNow(retry.ranked, retry.agreement, now);
          if (trace) trace.late = note("late-start", retry, second, second.kind !== "unsure");
          if (second.kind !== "unsure") decision = second;
        } else if (trace) trace.late = note("late-start", null, null, false);
      }
      // Fast sign-and-drop (fastDrop.ts): a two-handed "?" sign that ended with the hands dropping is tried
      // without its exit, then as its best "So far" window; same rule and bar, two-handed words only.
      if (decision.kind === "unsure") {
        const plan = fastDropPlan(sign, reason, peakWindow);
        const tries: TryNote[] = [];
        if (trace) trace.fastDrop = { plan: { labels: plan.labels, blocked: plan.blocked, bothHands: plan.bothHands, movedMs: plan.movedMs, exitFrames: plan.exitFrames }, tries };
        for (let i = 0; i < plan.retries.length; i += 1) {
          const retry = await recognizer.classify(plan.retries[i], true).catch(() => null);
          now = performance.now();
          if (!retry) {
            if (trace) tries.push(note(plan.labels[i], null, null, false));
            continue;
          }
          inferenceMs += retry.ms;
          const second = decideNow(retry.ranked, retry.agreement, now);
          const accepted = fastDropAccepts(second);
          if (trace) tries.push(note(plan.labels[i], retry, second, accepted));
          if (accepted) {
            decision = second;
            break;
          }
        }
      }
      // Late start and fast drop above still get their chance to find a confident word first.
      if (this.options.bestGuess) decision = bestGuess(decision, this.lastAccepted, this.options.cooldownMs, now);
      if (decision.kind === "accepted") this.lastAccepted = { wordId: decision.wordId, at: now };
      const live: LiveDecision = { decision, at: now, latencyMs: now - signEndedAt, inferenceMs };
      this.setState({ last: live, preview: null });
      for (const listener of this.decisionListeners) listener(live);
      if (trace) this.emitTrace({ ...trace, decision, latencyMs: live.latencyMs, inferenceMs });
    } catch (error) {
      recordDiagnostic("error", "recognizer", `Could not classify a sign: ${error instanceof Error ? error.message : String(error)}`);
      if (trace) this.emitTrace({ ...trace, error: error instanceof Error ? error.message : String(error) });
    } finally {
      this.finalsInFlight -= 1;
      this.setState({ phase: this.segmenter.active ? "signing" : "idle" });
    }
  }
}

/** The sign without the first LATE_START_SHARE of its duration, or null when too short to cut. */
function lateStart(sign: SignInput): SignInput | null {
  const cut = cropSequence(sign, LATE_START_SHARE, 0);
  return cut === sign ? null : cut;
}

export const live = new LiveRecognizer();
