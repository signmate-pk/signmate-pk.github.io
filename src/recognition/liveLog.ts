/**
 * Live log (developer tool, 2026-12-11). Records what live recognition saw and decided for each
 * two-handed sign, so a failed fast sign-and-drop on the camera can be inspected and replayed offline.
 * It changes nothing in recognition: live.ts hands it a trace of each sign after the word is decided,
 * and this file builds the entry later, off the decision path.
 *
 * On only in the dev server, and only when the app is opened with `?livelog`, for example
 * http://localhost:5180/?livelog#/translate. Each entry goes to the browser console (one line), to
 * `window.__signbridgeLiveLog`, and to the dev server (scripts/live-log-dev-plugin.mjs), which appends it
 * to <datasets>/personal/live-logs/live-<date>.jsonl, outside the project. The built app has none of it.
 *
 * Logged: signs where both hands were tracked in at least 2 frames of the logged stretch (from
 * LOG_LEAD_FRAMES before the sign to when its end was confirmed), or where a two-handed word of the
 * user's own was among the guesses. Other signs are not logged.
 *
 * An entry (v 1): outcome and word shown; the final scores (top 5, runner-up, the bar the top word had
 * to reach, 2-of-3 agreement); every "So far" guess and the peak; the late-start try; the fast
 * sign-and-drop plan (what was tried, or what stopped it: not-drop / one-handed / held-still /
 * nothing-to-retry) and each try's result; hand tracking (each hand's share of frames, gaps, where and
 * how fast it was going when it was lost, which hand was lost first, the exit speed); and the frames
 * themselves (16-bit, sampleFormat.ts encodeFrames, base64) for an exact offline replay.
 * Scores: { w: word, s: score, fs: few-shot, net: network (null: no network), cl: closeness, two: 1 when
 * a two-handed word of the user's own, bar: the bar for that word }.
 */
import type { Sequence } from "../features/sequence";
import { HAND_POINTS } from "../tracking/types";
import { encodeFrames, FIELD, FRAME_STRIDE } from "../training/sampleFormat";
import { OTHERS_ONLY_SHARE } from "../config/engine";
import { activityFrameOf, emptyActivityFrame, RAISED_LIMIT } from "./activity";
import type { Decision, WordScore } from "./combine";
import { bothHandsRaisedShare, EXIT_DOWN_SPEED, movingMs, withoutExit, type FastDropPlan } from "./fastDrop";
import type { SegmentEnd } from "./segmenter";
import { sliceSequence } from "./signCore";

/** Frames kept before the sign's first frame (the hands coming up). Not an engine setting. */
export const LOG_LEAD_FRAMES = 10;

/** A "So far" guess: its window ended `end` frames after the sign's first frame. */
export interface PreviewNote {
  end: number;
  ranked: WordScore[];
  /** It came back after the sign had ended (it then did not count as the peak). */
  late: boolean;
}

/** A second classification of the sign (late start, fast sign-and-drop). */
export interface TryNote {
  label: string;
  /** Null: the classification failed. */
  ranked: WordScore[] | null;
  agreement: number;
  decision: Decision | null;
  accepted: boolean;
}

export interface LiveRule {
  threshold: number;
  fewShotThreshold: number;
  minAgreement: number;
}

/** What live.ts hands over for one sign. */
export interface LiveTrace {
  serial: number;
  wallTime: number;
  outcome: "decided" | "cancelled" | "skipped-short";
  /** Frames from LOG_LEAD_FRAMES before the sign to when its end was confirmed (times from the first). */
  context: Sequence;
  /** The sign's first and last frame in `context`. */
  startOffset: number;
  endOffset: number;
  reason: SegmentEnd | "too-short";
  fromHeld: boolean;
  previews: PreviewNote[];
  /** live.ts's peak: the best "So far" window's end (frames after the sign's first frame) and score. */
  peak: { end: number; score: number } | null;
  rule: LiveRule;
  final?: { ranked: WordScore[]; agreement: number; ahead: boolean; decision: Decision };
  /** Undefined: not tried. */
  late?: TryNote;
  /** Undefined: not needed (the first decision was not "?"). */
  fastDrop?: { plan: Omit<FastDropPlan, "retries">; tries: TryNote[] };
  decision?: Decision;
  latencyMs?: number;
  inferenceMs?: number;
  error?: string;
}

export type LiveLogSink = (trace: LiveTrace) => void;

export type HandEnding =
  | "never-seen"
  | "still-tracked"
  | "left-picture-bottom"
  | "left-picture-side"
  | "lowered-then-lost"
  | "lost-dropping-fast"
  | "lost-mid-air";

export interface HandTrack {
  /** Share of the sign's frames with this hand tracked. */
  seen: number;
  /** Times it vanished and came back during the sign. */
  gaps: number;
  /** First / last tracked frame in the logged stretch, ms from the sign's first frame. */
  firstMs: number | null;
  lastMs: number | null;
  /** At its last tracked frame: wrist height in the picture (0 top, 1 bottom), wrist below the shoulder line (shoulder widths), lowest hand point in the picture. */
  lastY: number | null;
  lastBelow: number | null;
  lowestPoint: number | null;
  /** How fast its wrist was going down between its last two tracked frames (shoulder widths a second). */
  lastDownSpeed: number | null;
  ending: HandEnding;
}

export interface TrackingSummary {
  fps: number;
  signFrames: number;
  signMs: number;
  /** Share of the sign's frames with both hands tracked. */
  bothSeen: number;
  /** Frames with both hands tracked in the whole logged stretch. */
  bothFrames: number;
  left: HandTrack;
  right: HandTrack;
  /** The hand lost first while the other was still tracked, and by how many ms. */
  lostFirst: { hand: "left" | "right"; byMs: number } | null;
  /** Fastest downward wrist speed from 3 frames before the sign's last frame on (shoulder widths a second). */
  exitDownSpeed: number | null;
  /** Per frame: ms from the sign's first frame, left / right wrist below the shoulder line (null: not tracked), hands raised. */
  perFrame: [number, number | null, number | null, number][];
}

const round = (x: number, digits = 3): number => {
  const f = 10 ** digits;
  return Math.round(x * f) / f;
};
const maybe = (x: number | null | undefined, digits = 3): number | null => (x === null || x === undefined || !Number.isFinite(x) ? null : round(x, digits));

/** Hand tracking over the logged stretch (pure; exported for tests). */
export function analyzeTracking(seq: Sequence, startOffset: number, endOffset: number): TrackingSummary {
  const n = seq.frameCount;
  const aspect = seq.height > 0 ? seq.width / seq.height : 16 / 9;
  const scratch = emptyActivityFrame();
  const time = (i: number) => seq.frames[i * FRAME_STRIDE + FIELD.TIME];
  const t0 = n > 0 ? time(Math.min(startOffset, n - 1)) : 0;
  const sides = ["left", "right"] as const;
  type Obs = { y: number; below: number; lowest: number; minX: number; maxX: number } | null;
  const obs: Record<"left" | "right", Obs[]> = { left: [], right: [] };
  const perFrame: TrackingSummary["perFrame"] = [];
  let bothFrames = 0;
  for (let i = 0; i < n; i += 1) {
    const f = activityFrameOf(seq.frames, i, aspect, scratch);
    const scale = f.body ? Math.max(1e-3, Math.hypot((f.leftShoulderX - f.rightShoulderX) * aspect, f.leftShoulderY - f.rightShoulderY)) : 0.3;
    const chestY = f.body ? (f.leftShoulderY + f.rightShoulderY) / 2 : 0;
    let raised = 0;
    for (const side of sides) {
      const present = side === "left" ? f.leftPresent : f.rightPresent;
      if (!present) {
        obs[side].push(null);
        continue;
      }
      const points = side === "left" ? f.leftPoints : f.rightPoints;
      const offset = side === "left" ? f.leftOffset : f.rightOffset;
      let lowest = 0;
      let minX = 1;
      let maxX = 0;
      for (let p = 0; p < HAND_POINTS; p += 1) {
        lowest = Math.max(lowest, points[offset + p * 3 + 1]);
        minX = Math.min(minX, points[offset + p * 3]);
        maxX = Math.max(maxX, points[offset + p * 3]);
      }
      const y = points[offset + 1];
      const below = (y - chestY) / scale;
      if (!f.body || below < RAISED_LIMIT) raised += 1;
      obs[side].push({ y, below, lowest, minX, maxX });
    }
    if (obs.left[i] && obs.right[i]) bothFrames += 1;
    perFrame.push([Math.round(time(i) - t0), maybe(obs.left[i]?.below, 2), maybe(obs.right[i]?.below, 2), raised]);
  }

  const last = Math.min(endOffset, n - 1);
  const signFrames = Math.max(0, last - startOffset + 1);
  const steps: number[] = [];
  for (let i = startOffset + 1; i <= last; i += 1) steps.push(time(i) - time(i - 1));
  steps.sort((a, b) => a - b);
  const step = steps.length ? steps[Math.floor(steps.length / 2)] : 0;

  const downSpeed = (side: "left" | "right", i: number): number | null => {
    const a = obs[side][i - 1];
    const b = obs[side][i];
    if (!a || !b) return null;
    return (b.below - a.below) / (Math.max(1, time(i) - time(i - 1)) / 1000);
  };

  const track = (side: "left" | "right"): HandTrack => {
    const o = obs[side];
    let seen = 0;
    let gaps = 0;
    for (let i = startOffset; i <= last; i += 1) {
      if (o[i]) seen += 1;
      if (i > startOffset && o[i] && !o[i - 1] && o.slice(startOffset, i).some(Boolean)) gaps += 1;
    }
    const first = o.findIndex(Boolean);
    let lastIdx = -1;
    for (let i = n - 1; i >= 0; i -= 1) if (o[i]) { lastIdx = i; break; }
    if (first < 0) {
      return { seen: 0, gaps: 0, firstMs: null, lastMs: null, lastY: null, lastBelow: null, lowestPoint: null, lastDownSpeed: null, ending: "never-seen" };
    }
    const at = o[lastIdx]!;
    const speed = lastIdx > 0 ? downSpeed(side, lastIdx) : null;
    let ending: HandEnding;
    if (lastIdx === n - 1) ending = "still-tracked";
    else if (at.y >= 0.9 || at.lowest >= 0.98) ending = "left-picture-bottom";
    else if (at.minX <= 0.02 || at.maxX >= 0.98) ending = "left-picture-side";
    else if (at.below >= RAISED_LIMIT) ending = "lowered-then-lost";
    else if (speed !== null && speed >= EXIT_DOWN_SPEED) ending = "lost-dropping-fast";
    else ending = "lost-mid-air";
    return {
      seen: signFrames ? round(seen / signFrames) : 0,
      gaps,
      firstMs: Math.round(time(first) - t0),
      lastMs: Math.round(time(lastIdx) - t0),
      lastY: round(at.y),
      lastBelow: round(at.below),
      lowestPoint: round(at.lowest),
      lastDownSpeed: maybe(speed, 2),
      ending,
    };
  };

  const left = track("left");
  const right = track("right");
  let lostFirst: TrackingSummary["lostFirst"] = null;
  if (left.lastMs !== null && right.lastMs !== null && left.lastMs !== right.lastMs) {
    const hand = left.lastMs < right.lastMs ? "left" : "right";
    lostFirst = { hand, byMs: Math.abs(left.lastMs - right.lastMs) };
  }
  let exitDownSpeed: number | null = null;
  for (let i = Math.max(1, last - 3); i < n; i += 1) {
    for (const side of sides) {
      const s = downSpeed(side, i);
      if (s !== null && (exitDownSpeed === null || s > exitDownSpeed)) exitDownSpeed = s;
    }
  }
  let bothSign = 0;
  for (let i = startOffset; i <= last; i += 1) if (obs.left[i] && obs.right[i]) bothSign += 1;
  return {
    fps: step > 0 ? round(1000 / step, 1) : 0,
    signFrames,
    signMs: signFrames > 1 ? Math.round(time(last) - time(startOffset)) : 0,
    bothSeen: signFrames ? round(bothSign / signFrames) : 0,
    bothFrames,
    left,
    right,
    lostFirst,
    exitDownSpeed: maybe(exitDownSpeed, 2),
    perFrame,
  };
}

/** The bar the word had to reach (the same rule as combine.ts decide). */
export function barOf(word: WordScore, rule: LiveRule): number {
  const usual = word.network === null ? rule.fewShotThreshold : rule.threshold * (word.barShare ?? 1);
  return word.othersOnly ? Math.max(usual, rule.threshold * OTHERS_ONLY_SHARE) : usual;
}

const scoreOf = (word: WordScore, rule: LiveRule) => ({
  w: word.wordId,
  s: round(word.score),
  fs: round(word.fewShot),
  net: maybe(word.network),
  cl: round(word.closeness),
  two: word.twoHanded ? 1 : 0,
  bar: round(barOf(word, rule)),
});

const decisionOf = (d: Decision | null | undefined) =>
  d ? { kind: d.kind, word: d.kind === "unsure" ? null : d.wordId, conf: round(d.confidence), ...(d.kind === "unsure" ? { why: d.reason } : {}) } : null;

const tryOf = (t: TryNote, rule: LiveRule) => ({
  label: t.label,
  failed: t.ranked === null,
  top: (t.ranked ?? []).slice(0, 3).map((w) => scoreOf(w, rule)),
  agree: round(t.agreement),
  decision: decisionOf(t.decision),
  accepted: t.accepted,
});

function toBase64(bytes: Uint8Array): string {
  let binary = "";
  for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(binary);
}

/** Why the fast sign-and-drop retry did not show a word, in words. */
function fastDropStory(trace: LiveTrace): string {
  if (trace.outcome !== "decided") return "not reached (no classification)";
  if (!trace.fastDrop) return trace.final?.decision.kind === "unsure" ? "not needed (late start found the word)" : "not needed (first decision was not ?)";
  const { plan, tries } = trace.fastDrop;
  if (plan.blocked === "not-drop") return `blocked: sign ended by ${trace.reason}, not a drop`;
  if (plan.blocked === "one-handed") return `blocked: both hands raised in only ${Math.round(plan.bothHands * 100)}% of the sign (needs 35%)`;
  if (plan.blocked === "held-still") return `blocked: hands moved only ${Math.round(plan.movedMs)} ms (needs 200)`;
  if (plan.blocked === "nothing-to-retry") return "blocked: no exit to cut and no So-far window";
  const parts = tries.map((t) => {
    if (!t.ranked || !t.decision) return `${t.label} failed`;
    const top = t.ranked[0];
    if (t.accepted) return `${t.label} → ${top?.wordId} ${round(top?.score ?? 0, 2)} shown`;
    if (top && t.decision.kind !== "unsure" && !top.twoHanded) return `${t.label} → ${top.wordId} not a two-handed word`;
    return `${t.label} → ${top?.wordId ?? "-"} ${round(top?.score ?? 0, 2)} (${t.decision.kind === "unsure" ? t.decision.reason : t.decision.kind})`;
  });
  return `tried ${parts.join("; ")}`;
}

/** The entry for one sign, or null when it is not a two-handed sign. */
export function buildLiveLogEntry(trace: LiveTrace) {
  const { rule } = trace;
  const tracking = analyzeTracking(trace.context, trace.startOffset, trace.endOffset);
  const guesses = [
    ...(trace.final?.ranked.slice(0, 3) ?? []),
    ...trace.previews.map((p) => p.ranked[0]).filter((w): w is WordScore => Boolean(w)),
    ...(trace.late?.ranked?.slice(0, 1) ?? []),
    ...(trace.fastDrop?.tries.flatMap((t) => t.ranked?.slice(0, 1) ?? []) ?? []),
  ];
  if (tracking.bothFrames < 2 && !guesses.some((w) => w.twoHanded)) return null;

  const end = Math.min(trace.endOffset, trace.context.frameCount - 1);
  const sign = sliceSequence(trace.context, trace.startOffset, Math.max(trace.startOffset, end));
  const plan = trace.fastDrop?.plan;
  const bothHands = plan && Number.isFinite(plan.bothHands) ? plan.bothHands : bothHandsRaisedShare(sign);
  const movedMs = plan && Number.isFinite(plan.movedMs) ? plan.movedMs : movingMs(withoutExit(sign) ?? sign);
  const time = (i: number) => trace.context.frames[i * FRAME_STRIDE + FIELD.TIME];
  const msOf = (frame: number) => Math.round(time(Math.min(trace.startOffset + frame, trace.context.frameCount - 1)) - time(trace.startOffset));
  const peakNote = trace.peak ? trace.previews.find((p) => !p.late && p.end === trace.peak!.end) : undefined;
  const final = trace.final;
  const top = final?.ranked[0];
  const runnerUp = final?.ranked[1];
  const shown = trace.decision && trace.decision.kind !== "unsure" ? trace.decision.wordId : null;
  const fastDrop = fastDropStory(trace);
  const hand = (h: HandTrack) => `${h.ending}${h.lastY !== null ? ` (y ${h.lastY.toFixed(2)}, ${h.lastDownSpeed ?? "-"} sw/s down)` : ""}`;
  const summary = [
    `#${trace.serial} ${trace.outcome === "decided" ? `shown ${shown ?? "?"}${trace.decision?.kind === "repeat" ? " (repeat)" : ""}` : trace.outcome}`,
    top ? `final ${top.wordId} ${top.score.toFixed(2)} / bar ${barOf(top, rule).toFixed(2)}, agree ${final!.agreement.toFixed(2)}` : "no final",
    runnerUp ? `runner-up ${runnerUp.wordId} ${runnerUp.score.toFixed(2)}` : "no runner-up",
    trace.peak ? `peak ${peakNote?.ranked[0]?.wordId ?? "?"} ${trace.peak.score.toFixed(2)} at ${msOf(trace.peak.end)} ms` : "no peak",
    `fast-drop ${fastDrop}`,
    `hands L ${hand(tracking.left)}, R ${hand(tracking.right)}; both seen ${Math.round(tracking.bothSeen * 100)}%, exit ${tracking.exitDownSpeed ?? "-"} sw/s`,
    `${tracking.signFrames} frames, ${tracking.signMs} ms, ${tracking.fps} fps, ended by ${trace.reason}`,
  ].join(" | ");

  return {
    v: 1 as const,
    at: new Date(trace.wallTime).toISOString(),
    serial: trace.serial,
    summary,
    outcome: trace.outcome,
    shown,
    decision: decisionOf(trace.decision),
    end: { reason: trace.reason, fromHeld: trace.fromHeld, latencyMs: maybe(trace.latencyMs, 0), inferenceMs: maybe(trace.inferenceMs, 0) },
    rule: { threshold: rule.threshold, fewShotThreshold: round(rule.fewShotThreshold), minAgreement: rule.minAgreement },
    final: final
      ? { top: final.ranked.slice(0, 5).map((w) => scoreOf(w, rule)), agree: round(final.agreement), ahead: final.ahead, decision: decisionOf(final.decision) }
      : null,
    runnerUp: runnerUp ? scoreOf(runnerUp, rule) : null,
    peak: trace.peak ? { w: peakNote?.ranked[0]?.wordId ?? null, s: round(trace.peak.score), frames: trace.peak.end + 1, ms: msOf(trace.peak.end) } : null,
    previews: trace.previews.map((p) => ({ frames: p.end + 1, ms: msOf(p.end), late: p.late, top: p.ranked.slice(0, 3).map((w) => scoreOf(w, rule)) })),
    lateStart: trace.late ? tryOf(trace.late, rule) : null,
    fastDrop: {
      story: fastDrop,
      ran: Boolean(trace.fastDrop),
      blocked: plan?.blocked ?? null,
      labels: plan?.labels ?? [],
      bothHands: round(bothHands),
      movedMs: Math.round(movedMs),
      exitFrames: plan?.exitFrames ?? null,
      tries: (trace.fastDrop?.tries ?? []).map((t) => tryOf(t, rule)),
    },
    tracking,
    error: trace.error ?? null,
    frames: {
      count: trace.context.frameCount,
      width: trace.context.width,
      height: trace.context.height,
      startOffset: trace.startOffset,
      endOffset: trace.endOffset,
      encoding: "int16 sampleFormat.encodeFrames, base64",
      data: toBase64(new Uint8Array(encodeFrames(trace.context.frames))),
    },
  };
}

export type LiveLogEntry = NonNullable<ReturnType<typeof buildLiveLogEntry>>;

const KEEP = 100;
let announced = false;
let warned = false;

/** Console line, window.__signbridgeLiveLog, and the dev server's file. */
export function sendLiveLogEntry(entry: LiveLogEntry): void {
  console.info(`[live-log] ${entry.summary}`);
  const store = globalThis as { __signbridgeLiveLog?: LiveLogEntry[] };
  store.__signbridgeLiveLog = [...(store.__signbridgeLiveLog ?? []).slice(-(KEEP - 1)), entry];
  void fetch("/__livelog/append", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(entry) })
    .then(async (response) => {
      if (!response.ok) throw new Error(await response.text());
      if (!announced) {
        announced = true;
        console.info(`[live-log] saved to ${await response.text()}`);
      }
    })
    .catch((error: unknown) => {
      if (warned) return;
      warned = true;
      console.warn(`[live-log] the dev server did not save the entry (${error instanceof Error ? error.message : String(error)}); entries are kept in window.__signbridgeLiveLog`);
    });
}

/** The app was opened with ?livelog in the dev server. */
export function liveLogRequested(): boolean {
  if (!import.meta.env.DEV || typeof location === "undefined") return false;
  return new URLSearchParams(location.search).has("livelog");
}

/** The sink live.ts uses: null (no logging) unless liveLogRequested(). */
export function defaultLiveLogSink(): LiveLogSink | null {
  if (!liveLogRequested()) return null;
  console.info("[live-log] on: two-handed signs are logged (scripts/live-log-dev-plugin.mjs saves them)");
  return (trace) => {
    // Off the decision path: the word is already shown when this runs.
    setTimeout(() => {
      try {
        const entry = buildLiveLogEntry(trace);
        if (entry) sendLiveLogEntry(entry);
      } catch (error) {
        console.warn("[live-log] could not log a sign", error);
      }
    }, 0);
  };
}
