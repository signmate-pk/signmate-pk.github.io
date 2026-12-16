import { describe, expect, it } from "vitest";
import { createFrame, HAND_POINTS, type HandSide, type TrackingFrame } from "../tracking/types";
import { EndGestureDetector, isEndGesturePose } from "./endGesture";
import { DEFAULT_SEGMENTER, Segmenter, type ActivitySample, type LikelyEnd, type SegmentEvent } from "./segmenter";

const FRAME = 1000 / 30;

/** Runs a script of (raised, speed) per frame and returns every event with its frame index. */
function run(script: [number, number][], segmenter = new Segmenter()): (SegmentEvent & { at: number })[] {
  const events: (SegmentEvent & { at: number })[] = [];
  script.forEach(([raised, speed], index) => {
    const sample: ActivitySample = { time: index * FRAME, raised, speed };
    const event = segmenter.push(index, sample);
    if (event) events.push({ ...event, at: index });
  });
  return events;
}

const repeat = (n: number, raised: number, speed: number): [number, number][] => Array.from({ length: n }, () => [raised, speed]);
/** Hands held up and still: below the still speed, for longer than a pause. */
const STILL = DEFAULT_SEGMENTER.stillSpeed / 2;
const PAUSE_FRAMES = Math.ceil(DEFAULT_SEGMENTER.pauseMs / FRAME);

describe("Segmenter", () => {
  it("finds a sign that ends when the hands drop", () => {
    const events = run([...repeat(10, 0, 0), ...repeat(30, 1, 1.5), ...repeat(15, 0, 0)]);
    expect(events.map((e) => e.type)).toEqual(["start", "end"]);
    const [start, end] = events;
    // The sign really started at frame 10; the start keeps a small margin before it.
    expect(start.type === "start" && start.startIndex).toBe(10 - DEFAULT_SEGMENTER.marginFrames);
    if (end.type !== "end") throw new Error("expected end");
    expect(end.reason).toBe("drop");
    expect(end.endIndex).toBe(39 + DEFAULT_SEGMENTER.marginFrames);
    // Detected within ~150 ms of the hands dropping.
    expect((end.at - 39) * FRAME).toBeLessThanOrEqual(DEFAULT_SEGMENTER.dropMs + FRAME);
  });

  it("ends a sign when the hands hold still, and needs movement before the next one", () => {
    const events = run([...repeat(20, 1, 1.5), ...repeat(PAUSE_FRAMES + 5, 1, STILL), ...repeat(10, 1, STILL), ...repeat(20, 1, 1.5)]);
    expect(events.map((e) => (e.type === "end" ? `end:${e.reason}` : e.type))).toEqual(["start", "end:pause", "start"]);
    // Slow movement (this signer's 0.1–0.5 shoulder widths a second) is signing, not a pause.
    const slow = run([...repeat(20, 1, 1.5), ...repeat(PAUSE_FRAMES + 5, 1, 0.2), ...repeat(15, 0, 0)]);
    expect(slow.map((e) => (e.type === "end" ? `end:${e.reason}` : e.type))).toEqual(["start", "end:drop"]);
  });

  it("marks a sign begun while the hands are still up from the last one (late start, live.ts)", () => {
    const sign = repeat(20, 1, 1.5);
    const held = repeat(PAUSE_FRAMES + 5, 1, STILL);
    const flags = (events: SegmentEvent[]) => events.map((e) => (e.type === "cancel" ? "cancel" : `${e.type}:${e.fromHeld}`));
    // Signed, held still (the first sign ends), signed again with the hands still up.
    expect(flags(run([...sign, ...held, ...sign, ...repeat(10, 0, 0)]))).toEqual(["start:false", "end:false", "start:true", "end:true"]);
    // Hands lowered in between: the next sign starts afresh.
    expect(flags(run([...sign, ...held, ...repeat(10, 0, 0), ...sign, ...repeat(10, 0, 0)]))).toEqual(["start:false", "end:false", "start:false", "end:false"]);
    // A sign ended by lowering the hands: the next one never begins from held hands.
    expect(flags(run([...sign, ...repeat(10, 0, 0), ...sign, ...held]))).toEqual(["start:false", "end:false", "start:false", "end:false"]);
  });

  it("ignores a blip shorter than a real sign", () => {
    const events = run([...repeat(5, 0, 0), ...repeat(5, 1, 2), ...repeat(10, 0, 0)]);
    expect(events.map((e) => e.type)).toEqual(["start", "cancel"]);
  });

  it("cuts a sign that goes on too long", () => {
    const events = run(repeat(140, 1, 1.2));
    expect(events.some((e) => e.type === "end" && e.reason === "max")).toBe(true);
  });

  it("does nothing while the hands rest", () => {
    expect(run(repeat(100, 0, 0))).toEqual([]);
  });

  it("predicts a drop-ended sign exactly, before the end is confirmed", () => {
    const segmenter = new Segmenter();
    const script = [...repeat(10, 0, 0), ...repeat(30, 1, 1.5), ...repeat(15, 0, 0)];
    let predicted = null as LikelyEnd | null;
    let predictedAt = -1;
    let end: SegmentEvent | null = null;
    script.forEach(([raised, speed], index) => {
      const event = segmenter.push(index, { time: index * FRAME, raised, speed });
      if (event?.type === "end") end = event;
      const likely = segmenter.likelyEnd(index, index * FRAME);
      if (likely && !predicted) {
        predicted = likely;
        predictedAt = index;
      }
    });
    const final = end as SegmentEvent | null;
    if (final?.type !== "end" || !predicted) throw new Error("expected a prediction and an end");
    expect(predicted).toEqual({ endIndex: final.endIndex, signEndedAt: final.signEndedAt });
    // Known ~2 frames before the drop is confirmed: time to classify ahead.
    expect(predictedAt).toBeLessThan(39 + Math.ceil(DEFAULT_SEGMENTER.dropMs / FRAME));
  });

  it("predicts a pause-ended sign with the same end time, well before the pause is confirmed", () => {
    const segmenter = new Segmenter();
    const script = [...repeat(20, 1, 1.5), ...repeat(PAUSE_FRAMES + 3, 1, STILL)];
    let predicted = null as LikelyEnd | null;
    let predictedAt = -1;
    let end: SegmentEvent | null = null;
    script.forEach(([raised, speed], index) => {
      const event = segmenter.push(index, { time: index * FRAME, raised, speed });
      if (event?.type === "end") {
        end = event;
        return;
      }
      const likely = segmenter.likelyEnd(index, index * FRAME);
      if (likely && !predicted) {
        predicted = likely;
        predictedAt = index;
      }
    });
    const final = end as SegmentEvent | null;
    if (final?.type !== "end" || !predicted) throw new Error("expected a prediction and an end");
    expect(final.reason).toBe("pause");
    expect(predicted.signEndedAt).toBe(final.signEndedAt);
    const lead = (final.endIndex - predictedAt) * FRAME;
    expect(lead).toBeGreaterThanOrEqual(DEFAULT_SEGMENTER.pauseMs - DEFAULT_SEGMENTER.speculateMs - FRAME);
  });

  it("keeps the sign open while the raised hands wait, still, before they sign (Step 4)", () => {
    // Hands come into view already up and wait 1 s, then sign for 0.6 s and drop: one sign, not a
    // "sign" made of the wait followed by the real one.
    const waitFrames = Math.ceil(1000 / FRAME);
    const events = run([...repeat(waitFrames, 1, STILL), ...repeat(18, 1, 1.5), ...repeat(15, 0, 0)]);
    expect(events.map((e) => (e.type === "end" ? `end:${e.reason}` : e.type))).toEqual(["start", "end:drop"]);
    const end = events[1];
    if (end.type !== "end") throw new Error("expected end");
    expect(end.endIndex).toBeGreaterThanOrEqual(waitFrames + 17);
  });

  it("does not count a twitch, or the hands coming up, as the sign's movement", () => {
    const o = DEFAULT_SEGMENTER;
    const shortFrames = Math.floor(o.moveMs / FRAME) - 2;
    const twitch = run([...repeat(10, 1, STILL), ...repeat(shortFrames, 1, 1.5), ...repeat(PAUSE_FRAMES + 10, 1, STILL), ...repeat(18, 1, 1.5), ...repeat(15, 0, 0)]);
    expect(twitch.map((e) => (e.type === "end" ? `end:${e.reason}` : e.type))).toEqual(["start", "end:drop"]);
    // Rising hands: fast, but not yet raised in the frame before (raisedSpeed 0), then a 1 s wait.
    const segmenter = new Segmenter();
    const events: string[] = [];
    const samples: ActivitySample[] = [
      ...Array.from({ length: 6 }, (_, i) => ({ time: i * FRAME, raised: 1, speed: 2, raisedSpeed: 0 })),
      ...Array.from({ length: Math.ceil(1000 / FRAME) }, (_, i) => ({ time: (6 + i) * FRAME, raised: 1, speed: STILL, raisedSpeed: 0 })),
    ];
    samples.forEach((sample, index) => {
      const event = segmenter.push(index, sample);
      if (event) events.push(event.type === "end" ? `end:${event.reason}` : event.type);
    });
    expect(events).toEqual(["start"]);
  });

  it("ends a sign made without moving once it has been held for holdMs", () => {
    const o = DEFAULT_SEGMENTER;
    const holdFrames = Math.ceil(o.holdMs / FRAME);
    const events = run(repeat(holdFrames + 10, 1, STILL));
    expect(events.map((e) => (e.type === "end" ? `end:${e.reason}` : e.type))).toEqual(["start", "end:pause"]);
    const [start, end] = events;
    // Not after the 600 ms pause: after the longer hold, counted from the start.
    expect((end.at - start.at) * FRAME).toBeGreaterThanOrEqual(o.holdMs - FRAME);
    expect((end.at - start.at) * FRAME).toBeLessThan(o.holdMs + 2 * FRAME);
  });

  it("speculates on a held sign as long before its end as on a pause", () => {
    const o = DEFAULT_SEGMENTER;
    const segmenter = new Segmenter();
    let predictedAt = -1;
    let endAt = -1;
    let startAt = -1;
    repeat(Math.ceil(o.holdMs / FRAME) + 10, 1, STILL).forEach(([raised, speed], index) => {
      const event = segmenter.push(index, { time: index * FRAME, raised, speed });
      if (event?.type === "start") startAt = index;
      if (event?.type === "end") endAt = index;
      if (endAt < 0 && predictedAt < 0 && segmenter.likelyEnd(index, index * FRAME)) predictedAt = index;
    });
    expect(startAt).toBeGreaterThanOrEqual(0);
    expect((predictedAt - startAt) * FRAME).toBeGreaterThanOrEqual(o.holdMs - o.pauseMs + o.speculateMs - FRAME);
    expect((endAt - predictedAt) * FRAME).toBeGreaterThanOrEqual(o.pauseMs - o.speculateMs - FRAME);
  });

  it("predicts nothing while the hands keep moving", () => {
    const segmenter = new Segmenter();
    repeat(40, 1, 1.5).forEach(([raised, speed], index) => {
      segmenter.push(index, { time: index * FRAME, raised, speed });
      expect(segmenter.likelyEnd(index, index * FRAME)).toBeNull();
    });
  });
});

function openHand(frame: TrackingFrame, side: HandSide, palmForward: boolean): void {
  const hand = frame[side];
  hand.present = true;
  const wristX = side === "right" ? 0.35 : 0.65;
  // Fingers point up; thumb to the image right for a right palm facing the camera.
  const thumbSide = (side === "right") === palmForward ? 1 : -1;
  for (let p = 0; p < HAND_POINTS; p += 1) {
    hand.points[p * 3] = wristX;
    hand.points[p * 3 + 1] = 0.6;
  }
  const finger = (base: number, x: number) => {
    for (let k = 0; k < 4; k += 1) {
      hand.points[(base + k) * 3] = wristX + x;
      hand.points[(base + k) * 3 + 1] = 0.6 - 0.05 - k * 0.04;
    }
  };
  finger(5, 0.02 * thumbSide); // index
  finger(9, 0);
  finger(13, -0.02 * thumbSide);
  finger(17, -0.04 * thumbSide); // pinky
  hand.points[4 * 3] = wristX + 0.07 * thumbSide; // thumb tip
  hand.points[4 * 3 + 1] = 0.55;
}

describe("end-of-sentence gesture", () => {
  const pose = (palmForward: boolean) => {
    const frame = createFrame();
    frame.width = 1280;
    frame.height = 720;
    openHand(frame, "left", palmForward);
    openHand(frame, "right", palmForward);
    return frame;
  };

  it("detects both open palms toward the camera", () => {
    expect(isEndGesturePose(pose(true))).toBe(true);
  });

  it("does not trigger on the backs of the hands or a single hand", () => {
    expect(isEndGesturePose(pose(false))).toBe(false);
    const one = pose(true);
    one.left.present = false;
    expect(isEndGesturePose(one)).toBe(false);
  });

  it("fires once after the hold time and re-arms after release", () => {
    const detector = new EndGestureDetector(500);
    expect(detector.update(true, 0)).toBe(false);
    expect(detector.update(true, 400)).toBe(false);
    expect(detector.update(true, 520)).toBe(true);
    expect(detector.update(true, 900)).toBe(false);
    detector.update(false, 1000);
    detector.update(true, 1100);
    expect(detector.update(true, 1700)).toBe(true);
  });
});
