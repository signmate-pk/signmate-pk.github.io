import { describe, expect, it } from "vitest";
import { decodeFrames, FIELD, FRAME_STRIDE } from "../training/sampleFormat";
import { circling, syntheticCapture } from "../training/testSamples";
import type { Decision, WordScore } from "./combine";
import { analyzeTracking, barOf, buildLiveLogEntry, type LiveTrace } from "./liveLog";

/** Shoulders at y 0.75, 0.24 wide in a 16:9 picture: one shoulder width ≈ 0.427 picture heights (20 fps: 50 ms a frame). */
const SHOULDER = 0.24 * (16 / 9);
const right = circling(0.4, 0.6, 0.06);
const left = circling(0.6, 0.6, 0.06);
const rule = { threshold: 0.75, fewShotThreshold: 0.4875, minAgreement: 2 / 3 };
const word = (wordId: string, score: number, extra: Partial<WordScore> = {}): WordScore => ({ wordId, score, fewShot: score, network: null, closeness: 1, ...extra });
const unsure = (top: WordScore[]): Decision => ({ kind: "unsure", confidence: top[0]?.score ?? 0, top, reason: "low-confidence" });

/**
 * 25 frames: the left hand sinks to the bottom edge and is lost after frame 14; the right hand signs,
 * goes down fast in its last frame (19) and is lost; frames 20–24 have no hands.
 */
const fastDrop = () =>
  syntheticCapture({
    frames: 25,
    fps: 20,
    left: (i) => (i < 10 ? left(i) : i < 15 ? [0.6, 0.6 + (i - 9) * 0.07] : null),
    right: (i) => (i < 19 ? right(i) : i === 19 ? [right(18)[0], right(18)[1] + 0.3 * SHOULDER] : null),
  });

const traceOf = (context: LiveTrace["context"], ranked: WordScore[], extra: Partial<LiveTrace> = {}): LiveTrace => ({
  serial: 3,
  wallTime: Date.UTC(2026, 11, 11, 10, 0, 0),
  outcome: "decided",
  context,
  startOffset: 2,
  endOffset: 19,
  reason: "drop",
  fromHeld: false,
  previews: [{ end: 8, ranked: [word("help", 0.62, { twoHanded: true })], late: false }],
  peak: { end: 8, score: 0.62 },
  rule,
  final: { ranked, agreement: 1, ahead: true, decision: unsure(ranked) },
  decision: unsure(ranked),
  ...extra,
});

describe("live log", () => {
  it("tells a hand that left the picture from one lost while dropping fast, and which went first", () => {
    const t = analyzeTracking(fastDrop(), 0, 19);
    expect(t).toMatchObject({ signFrames: 20, fps: 20, signMs: 950, bothSeen: 0.75, bothFrames: 15 });
    expect(t.left).toMatchObject({ seen: 0.75, gaps: 0, firstMs: 0, lastMs: 700, ending: "left-picture-bottom" });
    expect(t.right).toMatchObject({ seen: 1, lastMs: 950, ending: "lost-dropping-fast" });
    expect(t.right.lastDownSpeed).toBeCloseTo(6, 1);
    expect(t.lostFirst).toEqual({ hand: "left", byMs: 250 });
    expect(t.exitDownSpeed).toBeCloseTo(6, 1);
    expect(t.perFrame[20]).toEqual([1000, null, null, 0]);
  });

  it("counts tracking gaps and a hand lost in mid-air", () => {
    const capture = syntheticCapture({ frames: 20, fps: 20, right: (i) => (i === 5 || i === 6 ? null : right(i)), left: (i) => (i < 12 ? left(i) : null) });
    const t = analyzeTracking(capture, 0, 19);
    expect(t.right).toMatchObject({ gaps: 1, seen: 0.9, ending: "still-tracked" });
    expect(t.left.ending).toBe("lost-mid-air");
    expect(analyzeTracking(syntheticCapture({ frames: 10, fps: 20, right }), 0, 9).left.ending).toBe("never-seen");
  });

  it("gives the bar the top word had to reach, as decide does", () => {
    expect(barOf(word("help", 0.5), rule)).toBe(0.4875);
    expect(barOf(word("help", 0.5, { network: 0.4, barShare: 0.65 }), rule)).toBeCloseTo(0.4875, 6);
    expect(barOf(word("tv", 0.5, { network: 0.4 }), rule)).toBe(0.75);
    expect(barOf(word("tv", 0.5, { othersOnly: true }), rule)).toBeCloseTo(0.585, 6);
  });

  it("logs a two-handed sign with its scores, runner-up, fast-drop story and frames", () => {
    const context = fastDrop();
    const ranked = [word("help", 0.31, { twoHanded: true }), word("talk", 0.05)];
    const entry = buildLiveLogEntry(
      traceOf(context, ranked, {
        fastDrop: {
          plan: { labels: ["without-exit", "peak-window"], blocked: null, bothHands: 0.8, movedMs: 700, exitFrames: 1 },
          tries: [
            { label: "without-exit", ranked: [word("help", 0.44, { twoHanded: true })], agreement: 1, decision: unsure([word("help", 0.44, { twoHanded: true })]), accepted: false },
            { label: "peak-window", ranked: null, agreement: 0, decision: null, accepted: false },
          ],
        },
      }),
    );
    expect(entry).not.toBeNull();
    expect(entry!.shown).toBeNull();
    expect(entry!.runnerUp).toMatchObject({ w: "talk", s: 0.05, two: 0 });
    expect(entry!.final?.top[0]).toMatchObject({ w: "help", s: 0.31, two: 1, bar: 0.488 });
    expect(entry!.peak).toEqual({ w: "help", s: 0.62, frames: 9, ms: 400 });
    expect(entry!.fastDrop).toMatchObject({ ran: true, blocked: null, bothHands: 0.8, movedMs: 700 });
    expect(entry!.fastDrop.story).toBe("tried without-exit → help 0.44 (low-confidence); peak-window failed");
    expect(entry!.summary).toContain("runner-up talk 0.05");
    expect(entry!.summary).toContain("hands L left-picture-bottom");
    // The frames come back exactly as stored in recordings (16-bit).
    const bytes = Uint8Array.from(atob(entry!.frames.data), (c) => c.charCodeAt(0));
    const frames = decodeFrames(bytes.buffer);
    expect(frames.length).toBe(25 * FRAME_STRIDE);
    expect(frames[12 * FRAME_STRIDE + FIELD.RIGHT + 1]).toBeCloseTo(context.frames[12 * FRAME_STRIDE + FIELD.RIGHT + 1], 3);
  });

  it("says what stopped the fast-drop retry", () => {
    const ranked = [word("help", 0.2, { twoHanded: true })];
    const story = (plan: NonNullable<LiveTrace["fastDrop"]>["plan"]) => buildLiveLogEntry(traceOf(fastDrop(), ranked, { fastDrop: { plan, tries: [] } }))!.fastDrop.story;
    expect(story({ labels: [], blocked: "one-handed", bothHands: 0.2, movedMs: Number.NaN, exitFrames: 0 })).toBe("blocked: both hands raised in only 20% of the sign (needs 35%)");
    expect(story({ labels: [], blocked: "held-still", bothHands: 1, movedMs: 120, exitFrames: 0 })).toBe("blocked: hands moved only 120 ms (needs 200)");
    expect(story({ labels: [], blocked: "not-drop", bothHands: Number.NaN, movedMs: Number.NaN, exitFrames: 0 })).toBe("blocked: sign ended by drop, not a drop");
  });

  it("leaves one-handed signs out", () => {
    const oneHanded = syntheticCapture({ frames: 25, fps: 20, right: (i) => (i < 20 ? right(i) : null) });
    expect(buildLiveLogEntry(traceOf(oneHanded, [word("hello", 0.3), word("yes", 0.1)], { previews: [], peak: null }))).toBeNull();
    // ... unless one of the guesses was a two-handed word (the second hand may never have been tracked).
    expect(buildLiveLogEntry(traceOf(oneHanded, [word("hungry", 0.3), word("help", 0.1, { twoHanded: true })], { previews: [], peak: null }))).not.toBeNull();
  });
});
