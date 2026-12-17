/**
 * The live recognizer's timing, on a simulated clock: the word must appear < 300 ms after the hands
 * drop, and right when a pause is confirmed (DEFAULT_SEGMENTER.pauseMs of stillness) with nothing
 * added. Classification is started ahead (when the hands go still or drop), so its time is hidden
 * behind that wait.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { POSE } from "../tracking/landmarks";
import { createFrame, HAND_POINTS, type TrackingFrame } from "../tracking/types";
import { FIELD, FRAME_STRIDE } from "../training/sampleFormat";
import type { ClassifyResult, SignInput } from "./protocol";
import { DEFAULT_SEGMENTER } from "./segmenter";

const CLASSIFY_MS = 40; // a realistic worker time for a 3-cut decision with the network
const FRAME_MS = 1000 / 30;

const fake = vi.hoisted(() => {
  const state = {
    listener: null as ((frame: unknown) => void) | null,
    calls: [] as { variants: boolean; frames: number }[],
    /** The score the fake recognizer gives a sign (a few-shot score: its bar is 0.75 × 0.65). */
    scoreOf: (() => 0.9) as (sign: SignInput) => number,
    /** Whether its word is a two-handed word of the user's own (knn.ts). */
    twoHanded: false,
  };
  return {
    state,
    engine: {
      onFrame(listener: (frame: unknown) => void) {
        state.listener = listener;
        return () => {
          state.listener = null;
        };
      },
    },
  };
});

vi.mock("../tracking/engine", () => ({ getEngine: () => fake.engine }));
vi.mock("./client", () => ({
  recognizer: {
    start: () => undefined,
    classify: (sign: SignInput, variants: boolean) => {
      fake.state.calls.push({ variants, frames: sign.frameCount });
      const score = fake.state.scoreOf(sign);
      return new Promise<ClassifyResult>((resolve) =>
        setTimeout(
          () =>
            resolve({
              id: fake.state.calls.length,
              ranked: [{ wordId: "hello", score, fewShot: score, network: null, closeness: 1, ...(fake.state.twoHanded ? { twoHanded: true as const } : {}) }],
              agreement: 1,
              ms: CLASSIFY_MS,
              windows: variants ? 3 : 1,
            }),
          CLASSIFY_MS,
        ),
      );
    },
  },
}));

const { LiveRecognizer, SENTENCE_HOLD_MS } = await import("./live");
const { buildLiveLogEntry } = await import("./liveLog");
type LiveTrace = import("./liveLog").LiveTrace;
const { SentenceBuilder } = await import("../language/sentence");

function bodyFrame(): TrackingFrame {
  const frame = createFrame();
  frame.width = 1280;
  frame.height = 720;
  frame.pose.present = true;
  const set = (index: number, x: number, y: number) => {
    frame.pose.points[index * 4] = x;
    frame.pose.points[index * 4 + 1] = y;
    frame.pose.points[index * 4 + 3] = 1;
  };
  set(POSE.LEFT_SHOULDER, 0.62, 0.75);
  set(POSE.RIGHT_SHOULDER, 0.38, 0.75);
  return frame;
}

/**
 * move: signing (a quick circle) · still: held up, not moving · drop: out of view ·
 * creep: held up and drifting slowly (0.2 shoulder widths a second: moving, but below the speed the
 * segmenter needs to start the next sign after a held pause, DEFAULT_SEGMENTER.restartSpeed) ·
 * approach: moving over on the right of the picture (x > 0.8), on the way into a sign ·
 * move2 / hold2: both hands signing / held still · exit1 / exit2: the hand(s) caught on the way down
 * (y 0.95, still in signing space), the frame before they leave the picture.
 */
type Step = "move" | "still" | "drop" | "creep" | "approach" | "move2" | "hold2" | "exit1" | "exit2";

/** Feeds one frame per 33 ms of simulated time; `after` runs after each frame (the sentence bar's tick). */
async function play(steps: Step[], after?: () => void): Promise<void> {
  const frame = bodyFrame();
  const place = (hand: "left" | "right", x: number, y: number) => {
    for (let p = 0; p < HAND_POINTS; p += 1) {
      frame[hand].points[p * 3] = x;
      frame[hand].points[p * 3 + 1] = y;
    }
  };
  for (let i = 0; i < steps.length; i += 1) {
    const step = steps[i];
    frame.right.present = step !== "drop";
    frame.left.present = step === "move2" || step === "hold2" || step === "exit2";
    if (step === "move2") {
      place("right", 0.4 + 0.08 * Math.cos(i / 3), 0.5 + 0.08 * Math.sin(i / 3));
      place("left", 0.6 - 0.08 * Math.cos(i / 3), 0.5 + 0.08 * Math.sin(i / 3));
    } else if (step === "hold2") {
      place("right", 0.4, 0.5);
      place("left", 0.6, 0.5);
    } else if (step === "exit1" || step === "exit2") {
      place("right", frame.right.points[0], 0.95);
      if (step === "exit2") place("left", frame.left.points[0], 0.95);
    } else if (step === "move") {
      // The whole hand moves (live detection follows the hand's centre, activity.ts).
      for (let p = 0; p < HAND_POINTS; p += 1) {
        frame.right.points[p * 3] = 0.4 + 0.08 * Math.cos(i / 3);
        frame.right.points[p * 3 + 1] = 0.5 + 0.08 * Math.sin(i / 3);
      }
    } else if (step === "approach") {
      for (let p = 0; p < HAND_POINTS; p += 1) {
        frame.right.points[p * 3] = 0.86 + 0.04 * Math.cos(i / 3);
        frame.right.points[p * 3 + 1] = 0.5 + 0.08 * Math.sin(i / 3);
      }
    } else if (step === "creep") {
      // Shoulders 0.24 apart in a 16:9 frame: 0.0016 a frame at 30 fps ≈ 0.2 shoulder widths a second.
      for (let p = 0; p < HAND_POINTS; p += 1) frame.right.points[p * 3] += 0.0016;
    }
    frame.time = performance.now();
    fake.state.listener?.(frame);
    after?.();
    await vi.advanceTimersByTimeAsync(FRAME_MS);
  }
}

const times = (n: number, step: Step): Step[] => Array.from({ length: n }, () => step);

describe("live recognition latency", () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "performance"] });
    fake.state.calls = [];
    fake.state.scoreOf = () => 0.9;
    fake.state.twoHanded = false;
  });
  afterEach(() => vi.useRealTimers());

  async function signOnce(ending: Step[]): Promise<{ latencies: number[]; finals: number }> {
    const live = new LiveRecognizer();
    const latencies: number[] = [];
    live.onDecision((decision) => latencies.push(decision.latencyMs));
    live.start();
    await play([...times(3, "drop"), ...times(30, "move"), ...ending]);
    await vi.advanceTimersByTimeAsync(500);
    live.stop();
    return { latencies, finals: fake.state.calls.filter((call) => call.variants).length };
  }

  it("shows the word < 300 ms after the hands drop", async () => {
    const { latencies, finals } = await signOnce(times(12, "drop"));
    expect(latencies).toHaveLength(1);
    expect(latencies[0]).toBeLessThan(300);
    // The classification started ahead was used: no second one after the end was confirmed.
    expect(finals).toBe(1);
  });

  it("shows the word right when a pause is confirmed, adding no classification time", async () => {
    const { pauseMs } = DEFAULT_SEGMENTER;
    // + 10 frames: the smoothed speed takes a few frames to fall below the still speed.
    const { latencies, finals } = await signOnce([...times(Math.ceil(pauseMs / FRAME_MS) + 10, "still"), ...times(5, "drop")]);
    expect(latencies).toHaveLength(1);
    expect(latencies[0]).toBeGreaterThanOrEqual(pauseMs); // the pause itself
    expect(latencies[0]).toBeLessThan(pauseMs + 40); // + nothing: the classification was already done
    expect(finals).toBe(1);
  });

  /** Live recognition wired to a sentence bar as on the Translate screen (useLiveTranslation.ts). */
  async function phrase(steps: Step[]): Promise<{ sentences: number; words: number }> {
    const live = new LiveRecognizer();
    const sentence = new SentenceBuilder(); // the default 1.5 s pause
    live.onDecision(({ decision, at }) => {
      if (decision.kind === "accepted") sentence.add({ wordId: decision.wordId, word: decision.wordId, confidence: decision.confidence, at });
    });
    live.start();
    await play(steps, () => sentence.tick(performance.now(), live.busy));
    live.stop();
    const snapshot = sentence.getSnapshot();
    return { sentences: snapshot.transcript.length + (snapshot.words.length > 0 ? 1 : 0), words: snapshot.words.length };
  }

  const holdFrames = Math.ceil(DEFAULT_SEGMENTER.pauseMs / FRAME_MS) + 10;

  it("keeps the sentence open while raised hands move slowly into the next sign", async () => {
    // Sign, hold still (the word appears), drift slowly for 2 s, then sign again and keep the hands up.
    const result = await phrase([
      ...times(3, "drop"),
      ...times(30, "move"),
      ...times(holdFrames, "still"),
      ...times(60, "creep"),
      ...times(30, "move"),
      ...times(holdFrames, "still"),
    ]);
    expect(result).toEqual({ sentences: 1, words: 2 });
  });

  it("closes the sentence when the hands stay still, or are lowered, for the pause", async () => {
    const pauseFrames = Math.ceil((SENTENCE_HOLD_MS + 1500) / FRAME_MS) + 10;
    const still = await phrase([...times(3, "drop"), ...times(30, "move"), ...times(holdFrames + pauseFrames, "still"), ...times(30, "move"), ...times(holdFrames, "still")]);
    expect(still.sentences).toBe(2);
    const lowered = await phrase([...times(3, "drop"), ...times(30, "move"), ...times(Math.ceil(1500 / FRAME_MS) + 15, "drop"), ...times(30, "move"), ...times(12, "drop")]);
    expect(lowered.sentences).toBe(2);
  });

  it("tries a sign begun with the hands still up from the last one again without its start", async () => {
    // The fake recognizer cannot place a sign that still has the move over from the right in it: only
    // late start (LATE_START_SHARE of the sign's start left out) finds the second word.
    const fromRight = (sign: SignInput) => {
      for (let i = 0; i < sign.frameCount; i += 1) {
        const base = i * FRAME_STRIDE;
        if (sign.frames[base + FIELD.RIGHT_PRESENT] && sign.frames[base + FIELD.RIGHT] > 0.8) return true;
      }
      return false;
    };
    fake.state.scoreOf = (sign) => (fromRight(sign) ? 0.3 : 0.9);
    const decided = async (between: Step[]) => {
      const live = new LiveRecognizer();
      const kinds: string[] = [];
      live.onDecision(({ decision }) => kinds.push(decision.kind));
      live.start();
      await play([
        ...times(3, "drop"),
        ...times(30, "move"),
        ...times(holdFrames, "still"),
        ...between,
        ...times(8, "approach"),
        ...times(30, "move"),
        ...times(holdFrames, "still"),
      ]);
      await vi.advanceTimersByTimeAsync(500);
      live.stop();
      return kinds;
    };
    expect(await decided([])).toEqual(["accepted", "accepted"]);
    // Hands lowered in between: the move into the sign is part of it, and a "?" stays a "?".
    expect(await decided(times(10, "drop"))).toEqual(["accepted", "unsure"]);
  });

  it("tries a two-handed sign that ended with the hands caught on their way down again without them", async () => {
    // The fake recognizer cannot place a sign whose end has the hands on the way down (y > 0.8).
    const goingDown = (sign: SignInput) => {
      for (let i = 0; i < sign.frameCount; i += 1) {
        const base = i * FRAME_STRIDE;
        if (sign.frames[base + FIELD.RIGHT_PRESENT] && sign.frames[base + FIELD.RIGHT + 1] > 0.8) return true;
      }
      return false;
    };
    fake.state.scoreOf = (sign) => (goingDown(sign) ? 0.3 : 0.9);
    const decided = async (steps: Step[], twoHandedWord: boolean) => {
      fake.state.twoHanded = twoHandedWord;
      const live = new LiveRecognizer();
      const kinds: string[] = [];
      live.onDecision(({ decision }) => kinds.push(decision.kind));
      live.start();
      await play(steps);
      await vi.advanceTimersByTimeAsync(500);
      live.stop();
      return kinds;
    };
    const fastTwoHanded: Step[] = [...times(3, "drop"), ...times(20, "move2"), "exit2", ...times(12, "drop")];
    expect(await decided(fastTwoHanded, true)).toEqual(["accepted"]);
    // Not for a one-handed word, a one-handed sign, or a pose held still and dropped: those stay "?".
    expect(await decided(fastTwoHanded, false)).toEqual(["unsure"]);
    expect(await decided([...times(3, "drop"), ...times(20, "move"), "exit1", ...times(12, "drop")], true)).toEqual(["unsure"]);
    expect(await decided([...times(3, "drop"), ...times(20, "hold2"), "exit2", ...times(12, "drop")], true)).toEqual(["unsure"]);
  });

  it("adds the best guess instead of a \"?\" when bestGuess is on (Translate and Conversation)", async () => {
    fake.state.scoreOf = () => 0.3; // below every bar
    const decided = async (bestGuessOn: boolean) => {
      const live = new LiveRecognizer();
      live.options = { ...live.options, bestGuess: bestGuessOn };
      const decisions: { kind: string; wordId?: string }[] = [];
      live.onDecision(({ decision }) => decisions.push({ kind: decision.kind, wordId: "wordId" in decision ? decision.wordId : undefined }));
      live.start();
      await play([...times(3, "drop"), ...times(30, "move"), ...times(holdFrames, "still")]);
      await vi.advanceTimersByTimeAsync(500);
      live.stop();
      return decisions;
    };
    expect(await decided(false)).toEqual([{ kind: "unsure", wordId: undefined }]);
    expect(await decided(true)).toEqual([{ kind: "accepted", wordId: "hello" }]);
  });

  it("hands two-handed signs to the developer live log without changing any decision", async () => {
    const goingDown = (sign: SignInput) => {
      for (let i = 0; i < sign.frameCount; i += 1) {
        const base = i * FRAME_STRIDE;
        if (sign.frames[base + FIELD.RIGHT_PRESENT] && sign.frames[base + FIELD.RIGHT + 1] > 0.8) return true;
      }
      return false;
    };
    fake.state.scoreOf = (sign) => (goingDown(sign) ? 0.3 : 0.9);
    fake.state.twoHanded = true;
    const run = async (steps: Step[], logged: boolean) => {
      const live = new LiveRecognizer();
      const traces: LiveTrace[] = [];
      live.logSink = logged ? (trace) => traces.push(trace) : null;
      const kinds: string[] = [];
      live.onDecision(({ decision }) => kinds.push(decision.kind));
      live.start();
      await play(steps);
      await vi.advanceTimersByTimeAsync(500);
      live.stop();
      return { kinds, traces, calls: fake.state.calls.length };
    };
    const fastTwoHanded: Step[] = [...times(3, "drop"), ...times(20, "move2"), "exit2", ...times(12, "drop")];
    fake.state.calls = [];
    const off = await run(fastTwoHanded, false);
    fake.state.calls = [];
    const on = await run(fastTwoHanded, true);
    expect(on.kinds).toEqual(off.kinds);
    expect(on.calls).toBe(off.calls); // the log asks the recognizer nothing
    expect(on.kinds).toEqual(["accepted"]);
    expect(on.traces).toHaveLength(1);
    const [trace] = on.traces;
    expect(trace).toMatchObject({ outcome: "decided", reason: "drop", final: { decision: { kind: "unsure" } }, decision: { kind: "accepted", wordId: "hello" } });
    expect(trace.fastDrop?.plan).toMatchObject({ blocked: null, labels: ["without-exit", "peak-window"] });
    expect(trace.fastDrop?.tries.map((t) => [t.label, t.accepted])).toEqual([["without-exit", true]]);
    expect(trace.previews.length).toBeGreaterThan(0);
    const entry = buildLiveLogEntry(trace);
    expect(entry?.summary).toContain("shown hello");
    // Both hands in every frame but the margin before the start (no hands yet).
    expect(entry?.tracking.bothSeen).toBeGreaterThan(0.75);
    // A one-handed sign reaches the log too, which leaves it out (no second hand, no two-handed word).
    fake.state.twoHanded = false;
    const oneHanded = await run([...times(3, "drop"), ...times(20, "move"), "exit1", ...times(12, "drop")], true);
    expect(oneHanded.kinds).toEqual(["unsure"]);
    expect(oneHanded.traces.map(buildLiveLogEntry)).toEqual([null]);
    // A two-handed flick too short to be a sign is logged as cancelled.
    const flick = await run([...times(3, "drop"), ...times(6, "move2"), ...times(12, "drop")], true);
    expect(flick.kinds).toEqual([]);
    expect(flick.traces.map((t) => t.outcome)).toEqual(["cancelled"]);
    expect(buildLiveLogEntry(flick.traces[0])?.outcome).toBe("cancelled");
  });

  it("drops a guess made ahead when the hands move on, and decides once", async () => {
    const live = new LiveRecognizer();
    const latencies: number[] = [];
    live.onDecision((decision) => latencies.push(decision.latencyMs));
    live.start();
    // A brief hold (classified ahead), then the sign continues, then the hands drop.
    await play([...times(3, "drop"), ...times(20, "move"), ...times(5, "still"), ...times(15, "move"), ...times(12, "drop")]);
    await vi.advanceTimersByTimeAsync(500);
    live.stop();
    expect(latencies).toHaveLength(1);
    expect(latencies[0]).toBeLessThan(300);
  });
});
