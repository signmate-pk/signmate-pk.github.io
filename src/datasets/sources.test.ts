import { describe, expect, it } from "vitest";
import plan from "../../scripts/data/dataset-plan.json";
import vocabulary from "../data/vocabulary.json";
import { decodeFrames, encodeFrames, FIELD, FRAME_STRIDE, poseSlot } from "../training/sampleFormat";
import { finalizeCapture } from "../training/sampleQuality";
import { POSE } from "../tracking/landmarks";
import type { VocabularyEntry } from "../vocabulary/types";
import {
  alphabetSignerOf,
  captureFromPicture,
  captureFromToolFile,
  letterOf,
  parseStore,
  PICTURE_HOLD_FRAMES,
  sampleFromFinalized,
  storeToSampleRecord,
  toBase64,
  toStoreSample,
  wlaslGlossMap,
  withHandLabelsReversed,
  type AlphabetPicture,
} from "./sources";

const entries = vocabulary.entries as VocabularyEntry[];

/** A flat open hand, wrist at (x, y) in a 640 × 480 picture. */
function handPoints(x: number, y: number): number[] {
  return Array.from({ length: 21 }, (_, i) => [x + (i % 5) * 0.01, y - Math.floor(i / 5) * 0.02 - (i > 0 ? 0.02 : 0), 0]).flat();
}

/** 33 pose points (x, y, z, visibility), shoulders at y = 0.6. */
function posePoints(): number[] {
  const points = Array.from({ length: 33 }, () => [0.5, 0.5, 0, 0.9]);
  points[POSE.LEFT_SHOULDER] = [0.65, 0.6, 0, 0.99];
  points[POSE.RIGHT_SHOULDER] = [0.35, 0.6, 0, 0.99];
  points[POSE.LEFT_WRIST] = [0.7, 0.9, 0, 0.5];
  points[POSE.RIGHT_WRIST] = [0.3, 0.45, 0, 0.9];
  points[POSE.NOSE] = [0.5, 0.35, 0, 0.99];
  return points.flat();
}

describe("the training data store", () => {
  const frames = new Float32Array(3 * FRAME_STRIDE).map((_, i) => ((i % 97) - 40) / 100);
  const record = sampleFromFinalized("asl-signs-rerun-1", "hello", {
    frames,
    frameCount: 3,
    fps: 30,
    width: 640,
    height: 480,
    durationMs: 66,
    quality: { score: 100, grade: "good", issues: [], handsUsed: "one", leftRatio: 0, rightRatio: 1, bothRatio: 0, anyRatio: 1, poseRatio: 1, edgeRatio: 0, movement: 1, luminance: null },
  });

  it("keeps an app sample unchanged, with its source, signer and licence beside it", () => {
    const stored = toStoreSample(record, { source: "asl-signs-rerun", signer: "asl-signs-rerun:11672", shippable: true, mirrored: false });
    const line = JSON.stringify(stored);
    const back = storeToSampleRecord(parseStore(line).samples[0], 5);
    expect(back).toMatchObject({ id: "asl-signs-rerun-1", wordId: "hello", frameCount: 3, width: 640, height: 480, createdAt: 5 });
    expect(Array.from(decodeFrames(back.data))).toEqual(Array.from(decodeFrames(record.data)));
    expect(parseStore(line).samples[0]).toMatchObject({ signer: "asl-signs-rerun:11672", shippable: true, source: "asl-signs-rerun" });
  });

  it("skips a damaged line instead of failing", () => {
    const good = JSON.stringify(toStoreSample(record, { source: "wlasl", signer: "wlasl:90", shippable: false, mirrored: true }));
    const { samples, damaged } = parseStore(`${good}\n{"id": 1}\nnot json\n\n${good}\n`);
    expect(samples).toHaveLength(2);
    expect(damaged).toBe(2);
  });
});

describe("WLASL glosses → SignBridge words", () => {
  const map = wlaslGlossMap(plan.wlasl.glosses, entries);

  it("maps words, numbers and the planned letters", () => {
    expect(map.get("help")).toBe("help");
    expect(map.get("doctor")).toBe("doctor");
    expect(map.get("me")).toBe("me");
    expect(map.get("i")).toBeUndefined(); // never the letter I; ME already has its own gloss
    expect(map.get("j")).toBe("letter-j");
    for (const n of plan.wlasl.glosses.numbers) expect(map.get(n), n).toMatch(/^number-\d+$/);
  });

  it("maps every planned gloss to a word, except two whose word another gloss already has", () => {
    const planned = [...plan.wlasl.glosses.basics, ...plan.wlasl.glosses.numbers, ...plan.wlasl.glosses.letters];
    const ids = new Set(entries.map((entry) => entry.id));
    const unmapped = planned.filter((gloss) => !map.has(gloss.toLowerCase()));
    // I (a synonym of ME) and HURT (a synonym of PAIN): their clips are not mixed into ME's and PAIN's.
    expect(unmapped.sort()).toEqual(["hurt", "i"]);
    for (const id of map.values()) expect(ids.has(id), id).toBe(true);
  });
});

describe("dataset tool output", () => {
  it("reads a WLASL capture and checks its size", () => {
    const frames = new Float32Array(4 * FRAME_STRIDE).fill(0.25);
    const file = { format: "signbridge-raw-capture" as const, videoId: "65889", gloss: "help", signer: "90", fps: 25, width: 320, height: 240, frameCount: 4, frames: toBase64(encodeFrames(frames)) };
    const capture = captureFromToolFile(file);
    expect(capture).toMatchObject({ frameCount: 4, width: 320, height: 240 });
    expect(capture.frames[10]).toBeCloseTo(0.25, 3);
    expect(() => captureFromToolFile({ ...file, frameCount: 5 })).toThrow(/numbers for 5 frames/);
  });

  it("finds the letter of an alphabet picture from its folder or file name", () => {
    expect(letterOf("Dataset/user_1/A/A0.jpg")).toBe("A");
    expect(letterOf("x/b/img (3).png")).toBe("B");
    expect(letterOf("pictures/c_12.jpg")).toBe("C");
    expect(letterOf("pictures/space/hello.jpg")).toBeNull();
  });

  it("groups alphabet pictures by the video they were cut from", () => {
    const train = "mendeley-asl-alphabet/extracted/Dataset_Original/Train";
    expect(alphabetSignerOf(`${train}/A/A2.mp4-img-866.jpg`)).toBe("video-2");
    expect(alphabetSignerOf(`${train}/N/N12.mp4-img-5.jpg`)).toBe("video-12");
    expect(alphabetSignerOf("mendeley-asl-alphabet/extracted/Controlled Evaluation Dataset/A/A.MOV-img-10.jpg")).toBe("controlled-eval");
    expect(alphabetSignerOf("x/Test/A/A0001_test.jpg")).toBe("unknown");
  });
});

describe("alphabet pictures → held handshapes", () => {
  const picture: AlphabetPicture = {
    file: "user_1/A/A0.jpg",
    width: 640,
    height: 480,
    hands: [{ label: "Left", score: 0.95, points: handPoints(0.3, 0.45) }],
    pose: posePoints(),
  };

  it("holds the picture's hand for a short static sign, in the live engine's slot", () => {
    const capture = captureFromPicture(picture);
    expect(capture?.frameCount).toBe(PICTURE_HOLD_FRAMES);
    const f = capture!.frames;
    // The hand is at the person's right wrist (image left, unmirrored): the right slot.
    expect(f[FIELD.RIGHT_PRESENT]).toBe(1);
    expect(f[FIELD.LEFT_PRESENT]).toBe(0);
    expect(f[(PICTURE_HOLD_FRAMES - 1) * FRAME_STRIDE + FIELD.RIGHT]).toBeCloseTo(0.3, 3);
    expect(f[FIELD.POSE_PRESENT]).toBe(1);
    const finalized = finalizeCapture(capture!, { expectedHands: "one", isStatic: true });
    expect(finalized.accepted).toBe(true);
    expect(finalized.quality.issues).not.toContain("no-body");
  });

  it("adds no body when the picture shows none", () => {
    const capture = captureFromPicture({ ...picture, pose: null });
    expect(capture!.frames[FIELD.POSE_PRESENT]).toBe(0);
    expect(capture!.frames[FIELD.POSE + poseSlot(POSE.LEFT_SHOULDER) * 4 + 3]).toBe(0);
    expect(finalizeCapture(capture!, { expectedHands: "one", isStatic: true }).quality.issues).toContain("no-body");
  });

  it("gives nothing for a picture without a hand", () => {
    expect(captureFromPicture({ ...picture, hands: [] })).toBeNull();
  });

  it("can swap MediaPipe's hand labels, which moves a hand without a body to the other slot", () => {
    const alone = { ...picture, pose: null };
    const swapped = withHandLabelsReversed(alone);
    expect(swapped.hands.map((hand) => hand.label)).toEqual(["Right"]);
    expect(withHandLabelsReversed({ ...alone, hands: [{ ...alone.hands[0], label: null }] }).hands[0].label).toBeNull();
    expect(alone.hands[0].label).toBe("Left"); // the original picture is unchanged
    expect(swapped.hands[0].points).toBe(alone.hands[0].points);
    // Without a body the label decides the slot: "Left" (unmirrored picture) → right slot, "Right" → left slot.
    expect(captureFromPicture(alone)!.frames[FIELD.RIGHT_PRESENT]).toBe(1);
    const moved = captureFromPicture(swapped)!.frames;
    expect(moved[FIELD.LEFT_PRESENT]).toBe(1);
    expect(moved[FIELD.RIGHT_PRESENT]).toBe(0);
    expect(moved[FIELD.LEFT]).toBeCloseTo(0.3, 3); // same points, nothing invented
  });
});
