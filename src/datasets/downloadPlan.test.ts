import { describe, expect, it } from "vitest";
import type { TrainEntry } from "./aslSigns";
import {
  entriesFromLabels,
  estimateGB,
  interleaveByWord,
  isSafeRelativePath,
  parseMissingList,
  pickRecordings,
  pickWlasl,
  wlaslClips,
} from "./downloadPlan";

const entry = (sign: string, participant: string, n: number): TrainEntry => ({
  path: `train_landmark_files/${participant}/${sign}${n}.parquet`,
  participant,
  sequenceId: `${sign}${n}`,
  sign,
});

describe("isSafeRelativePath", () => {
  it("accepts dataset paths", () => {
    expect(isSafeRelativePath("train_landmark_files/2044/635217.parquet")).toBe(true);
    expect(isSafeRelativePath("videos/00335.mp4")).toBe(true);
  });

  it("refuses paths that could leave the dataset folder", () => {
    for (const bad of ["../x.parquet", "a/../../x", "/etc/passwd", "C:/Windows/x", "a\\b.parquet", "", "a//b", "a/./b"]) {
      expect(isSafeRelativePath(bad)).toBe(false);
    }
  });
});

describe("entriesFromLabels", () => {
  it("takes the signer from the folder when there is no column for it", () => {
    const [first] = entriesFromLabels([{ path: "test_landmark_files/11672/123.parquet", sign: "hello" }]);
    expect(first).toEqual({ path: "test_landmark_files/11672/123.parquet", participant: "11672", sequenceId: "123", sign: "hello" });
  });

  it("prefers explicit columns and skips incomplete rows", () => {
    const entries = entriesFromLabels([
      { path: "test_landmark_files/1/2.parquet", sign: "yes", participant_id: 77, sequence_id: 88 },
      { path: "", sign: "no" },
      { path: "x/y.parquet", sign: null },
    ]);
    expect(entries).toEqual([{ path: "test_landmark_files/1/2.parquet", participant: "77", sequenceId: "88", sign: "yes" }]);
  });
});

describe("pickRecordings", () => {
  const entries = [
    ...[1, 2, 3, 4].map((n) => entry("hello", "A", n)),
    ...[1, 2].map((n) => entry("hello", "B", n)),
    entry("hello", "C", 1),
    entry("yes", "A", 1),
    entry("dog", "A", 1),
  ];

  it("spreads each word over as many signers as possible", () => {
    const result = pickRecordings(entries, ["hello"], 3, 1);
    expect(result.counts.hello).toBe(3);
    expect(new Set(result.picked.map((e) => e.participant))).toEqual(new Set(["A", "B", "C"]));
    expect(result.signers.hello).toBe(3);
  });

  it("takes only wanted words, caps the count, and reports words with no files", () => {
    const result = pickRecordings(entries, ["hello", "yes", "zebra"], 100, 1);
    expect(result.counts).toEqual({ hello: 7, yes: 1, zebra: 0 });
    expect(result.missing).toEqual(["zebra"]);
    expect(result.picked.some((e) => e.sign === "dog")).toBe(false);
  });

  it("is reproducible for a seed", () => {
    const a = pickRecordings(entries, ["hello"], 4, 7).picked.map((e) => e.path);
    const b = pickRecordings(entries, ["hello"], 4, 7).picked.map((e) => e.path);
    expect(a).toEqual(b);
  });

  it("refuses unsafe paths", () => {
    const result = pickRecordings([{ path: "../../evil.parquet", participant: "A", sequenceId: "1", sign: "yes" }], ["yes"], 5, 1);
    expect(result.picked).toEqual([]);
    expect(result.rejected).toBe(1);
  });
});

describe("WLASL", () => {
  const json = [
    {
      gloss: "help",
      instances: [
        { video_id: "00001", signer_id: 1, frame_start: 1, frame_end: -1, fps: 25, split: "train", source: "aslpro" },
        { video_id: "00002", signer_id: 1, frame_start: 1, frame_end: -1, fps: 25, split: "train", source: "aslpro" },
        { video_id: "00003", signer_id: 2, frame_start: 10, frame_end: 80, fps: 25, split: "test", source: "youtube" },
        { video_id: "../bad", signer_id: 3 },
      ],
    },
    { gloss: "Sorry", instances: [{ video_id: "00004", signer_id: 5 }] },
  ];

  it("keeps present videos with their frame range", () => {
    const clips = wlaslClips(json, parseMissingList("00002\n\n"));
    expect(clips.map((c) => c.videoId)).toEqual(["00001", "00003", "00004"]);
    expect(clips[1]).toMatchObject({ gloss: "help", signer: "2", path: "videos/00003.mp4", frameStart: 10, frameEnd: 80 });
    expect(clips[2]).toMatchObject({ gloss: "sorry", frameStart: 1, frameEnd: -1, fps: 25 });
  });

  it("picks clips per gloss across signers", () => {
    const result = pickWlasl(wlaslClips(json, new Set()), ["help", "sorry", "doctor"], 2, 1);
    expect(result.counts).toEqual({ help: 2, sorry: 1, doctor: 0 });
    expect(new Set(result.picked.filter((c) => c.gloss === "help").map((c) => c.signer))).toEqual(new Set(["1", "2"]));
    expect(result.missing).toEqual(["doctor"]);
  });

  it("rejects a file that is not a gloss list", () => {
    expect(() => wlaslClips({ gloss: "x" }, new Set())).toThrow(/list of glosses/);
  });
});

describe("interleaveByWord", () => {
  it("orders files round by round across words, keeping each word's own order", () => {
    const picked = [entry("a", "X", 1), entry("a", "Y", 2), entry("a", "Z", 3), entry("b", "X", 1), entry("c", "X", 1), entry("c", "Y", 2)];
    expect(interleaveByWord(picked).map((e) => e.sequenceId)).toEqual(["a1", "b1", "c1", "a2", "c2", "a3"]);
  });

  it("works for WLASL clips (gloss) and keeps every item", () => {
    const clips = [{ gloss: "help", id: 1 }, { gloss: "help", id: 2 }, { gloss: "sorry", id: 3 }];
    expect(interleaveByWord(clips).map((c) => c.id)).toEqual([1, 3, 2]);
  });
});

describe("estimateGB", () => {
  it("multiplies files by the average size", () => {
    expect(estimateGB(2048, 0.5)).toBeCloseTo(1);
  });
});
