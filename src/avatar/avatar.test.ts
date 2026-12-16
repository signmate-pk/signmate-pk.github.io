import { describe, expect, it } from "vitest";
import { NO_BODY_WRIST } from "../features/sequence";
import { encodeFrames } from "../training/sampleFormat";
import { finalizeCapture } from "../training/sampleQuality";
import { circling, still, syntheticCapture } from "../training/testSamples";
import type { SampleRecord } from "../storage/types";
import { bestSample, motionFromSample, motionFromSequence, NO_BODY_HAND_DEPTH, SLOT, type Motion } from "./motion";
import { Player } from "./player";
import { createPose, DEFAULT_TIMELINE, makeClip, Timeline } from "./timeline";

const motion = (frames = 30, hand = circling(0.4, 0.55)): Motion => motionFromSequence(syntheticCapture({ frames, right: hand }));

describe("motionFromSequence", () => {
  it("puts the chest at the origin with shoulders one unit apart, y up", () => {
    const m = motion();
    const pose = m.frames[0].pose!;
    expect(pose[SLOT.LEFT_SHOULDER * 3] - pose[SLOT.RIGHT_SHOULDER * 3]).toBeCloseTo(1, 5);
    expect((pose[SLOT.LEFT_SHOULDER * 3] + pose[SLOT.RIGHT_SHOULDER * 3]) / 2).toBeCloseTo(0, 5);
    expect(pose[SLOT.NOSE * 3 + 1]).toBeGreaterThan(0); // the head is above the chest
  });

  it("shows a hand recorded without a body beside the signer's right shoulder (viewer's left)", () => {
    const m = motionFromSequence(syntheticCapture({ frames: 10, right: still(0.5, 0.5), body: null }));
    const wrist = m.frames[0].right!;
    expect(m.frames[0].pose).toBeNull();
    expect(wrist[0]).toBeCloseTo(-NO_BODY_WRIST.x, 5);
    expect(wrist[1]).toBeCloseTo(-NO_BODY_WRIST.y, 5); // avatar y is up: a little below the shoulder line
    expect(wrist[2]).toBeCloseTo(NO_BODY_HAND_DEPTH, 5); // in front of the shoulders, so the arm can bend to it
  });

  it("keeps time and hand presence", () => {
    const m = motion(30);
    expect(m.durationMs).toBeCloseTo((29 * 1000) / 30, 3);
    expect(m.frames[0].right).not.toBeNull();
    expect(m.frames[0].left).toBeNull();
  });

  it("shows the signer's right hand on the viewer's left", () => {
    const m = motion(10, still(0.35, 0.6)); // right hand on the image's left
    expect(m.frames[0].right![0]).toBeLessThan(0);
  });
});

describe("bestSample", () => {
  const record = (id: string, score: number, createdAt: number) =>
    ({ id, createdAt, quality: { score } }) as unknown as SampleRecord;
  it("prefers the highest quality, then the newest", () => {
    expect(bestSample([record("a", 80, 1), record("b", 95, 2), record("c", 95, 3)])?.id).toBe("c");
    expect(bestSample([])).toBeNull();
  });

  it("shows the user's own recording before a starter-library one, even a better-scored one", () => {
    expect(bestSample([record("asl-signs-rerun-7", 99, 5), record("own-uuid", 70, 1), record("mendeley-x", 99, 9)])?.id).toBe("own-uuid");
    expect(bestSample([record("asl-signs-rerun-7", 90, 5), record("mendeley-x", 99, 1)])?.id).toBe("mendeley-x");
  });
});

describe("Timeline", () => {
  const a = motion(30, circling(0.4, 0.55));
  const b = motion(20, still(0.6, 0.5));

  it("joins clips with eased transitions", () => {
    const timeline = new Timeline([makeClip(a, 0, null, "A"), makeClip(b, 1, null, "B")]);
    expect(timeline.duration).toBeCloseTo(a.durationMs + DEFAULT_TIMELINE.transitionMs + b.durationMs, 3);
    expect(timeline.itemStart(1)).toBeCloseTo(a.durationMs + DEFAULT_TIMELINE.transitionMs, 3);
    expect(timeline.itemCount).toBe(2);
  });

  it("samples the motion and blends smoothly between signs", () => {
    const timeline = new Timeline([makeClip(a, 0, null, "A"), makeClip(b, 1, null, "B")]);
    const pose = createPose();
    const start = timeline.sample(0, pose);
    expect(start).toMatchObject({ item: 0, card: null });
    expect(pose.rightVisible).toBe(1);
    const lastA = a.frames[a.frames.length - 1].right!;
    const firstB = b.frames[0].right!;
    const middle = a.durationMs + DEFAULT_TIMELINE.transitionMs / 2;
    timeline.sample(middle, pose);
    // Halfway through the eased transition the wrist is halfway between the two signs.
    expect(pose.right[0]).toBeCloseTo((lastA[0] + firstB[0]) / 2, 4);
    expect(timeline.sample(timeline.duration, pose).item).toBe(1);
  });

  it("fades a hand in when the next sign uses it", () => {
    const twoHands = motionFromSequence(syntheticCapture({ frames: 20, left: still(0.6, 0.5), right: still(0.4, 0.5) }));
    const timeline = new Timeline([makeClip(a, 0, null, "A"), makeClip(twoHands, 1, null, "B")]);
    const pose = createPose();
    timeline.sample(a.durationMs + 1, pose);
    expect(pose.leftVisible).toBeLessThan(0.1);
    timeline.sample(a.durationMs + DEFAULT_TIMELINE.transitionMs - 1, pose);
    expect(pose.leftVisible).toBeGreaterThan(0.9);
  });

  it("shows a card for a letter without a recording, and speeds up long letters", () => {
    const longLetter = motion(60);
    const clips = [makeClip(longLetter, 0, 0, "J"), makeClip(null, 0, 1, "Q")];
    expect(clips[0].durationMs).toBeCloseTo(DEFAULT_TIMELINE.letterMaxMs, 3);
    expect(clips[1]).toMatchObject({ motion: null, durationMs: DEFAULT_TIMELINE.cardMs });
    const timeline = new Timeline(clips);
    const pose = createPose();
    const position = timeline.sample(timeline.duration - 10, pose);
    expect(position).toMatchObject({ card: "Q", letter: 1 });
    expect(pose.rightVisible).toBe(0);
  });

  it("is empty-safe", () => {
    const timeline = new Timeline([]);
    expect(timeline.duration).toBe(0);
    expect(timeline.sample(0, createPose()).item).toBe(-1);
  });
});

describe("Player", () => {
  const timeline = () => new Timeline([makeClip(motion(30), 0, null, "A"), makeClip(motion(30), 1, null, "B"), makeClip(motion(30), 2, null, "C")]);

  it("plays at the chosen speed and stops at the end", () => {
    const player = new Player();
    player.load(timeline(), true);
    player.tick(0);
    expect(player.tick(100)).toBeCloseTo(100, 5);
    player.setSpeed(2);
    expect(player.tick(200)).toBeCloseTo(300, 5);
    player.tick(100_000);
    expect(player.getState()).toMatchObject({ playing: false, ended: true });
  });

  it("loops when asked", () => {
    const player = new Player();
    const t = timeline();
    player.load(t, true);
    player.setLoop(true);
    player.tick(0);
    player.tick(t.duration + 50);
    expect(player.getState().playing).toBe(true);
    expect(player.getTime()).toBe(0);
  });

  it("steps word by word and pauses there", () => {
    const player = new Player();
    const t = timeline();
    player.load(t, true);
    player.next();
    expect(player.getState()).toMatchObject({ item: 1, playing: false });
    expect(player.getTime()).toBeCloseTo(t.itemStart(1), 5);
    player.next();
    player.next(); // already at the last word
    expect(player.getState().item).toBe(2);
    player.previous();
    expect(player.getState().item).toBe(1);
  });

  it("replays from the start", () => {
    const player = new Player();
    player.load(timeline(), false);
    player.seekItem(2);
    player.replay();
    expect(player.getTime()).toBe(0);
    expect(player.getState().playing).toBe(true);
  });

  it("does not play an empty timeline", () => {
    const player = new Player();
    player.load(new Timeline([]), true);
    expect(player.getState().playing).toBe(false);
    player.play();
    expect(player.getState().playing).toBe(false);
  });
});

describe("recorded sample → motion", () => {
  it("plays back a stored (16-bit) recording faithfully", () => {
    const finalized = finalizeCapture(syntheticCapture({ frames: 40, right: circling(0.45, 0.55) }), { expectedHands: "one", isStatic: false });
    const record = {
      data: encodeFrames(finalized.frames),
      frameCount: finalized.frameCount,
      width: finalized.width,
      height: finalized.height,
    } as unknown as SampleRecord;
    const stored = motionFromSample(record);
    const direct = motionFromSequence({ frames: finalized.frames, frameCount: finalized.frameCount, width: finalized.width, height: finalized.height });
    expect(stored.frames).toHaveLength(finalized.frameCount);
    for (let i = 0; i < stored.frames.length; i += 1) {
      for (let k = 0; k < 63; k += 1) expect(stored.frames[i].right![k]).toBeCloseTo(direct.frames[i].right![k], 2);
    }
  });
});
