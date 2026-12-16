import { parquetWriteBuffer } from "hyparquet-writer";
import { describe, expect, it } from "vitest";
import { mulberry32 } from "../features/augment";
import { decodeBackup } from "../storage/backup";
import { decodeFrames, FIELD, FRAME_STRIDE, frameTime } from "../training/sampleFormat";
import { POSE } from "../tracking/landmarks";
import type { VocabularyFile } from "../vocabulary/types";
import {
  ADDED_CATEGORY,
  buildAslSignsBackup,
  captureFromRows,
  collectAslSignsSamples,
  DEFAULT_IMPORT,
  estimateAspect,
  matchSigns,
  parseTrainCsv,
  readDatasetIndex,
  readLandmarkRows,
  rightDominant,
  varietyOrder,
  type LandmarkRow,
} from "./aslSigns";

const VOCABULARY: VocabularyFile = {
  format: "signbridge-vocabulary",
  version: 1,
  language: "ase",
  languageName: "American Sign Language",
  categories: ["Animals", "Family", "People", "Common Phrases", "Actions/Verbs"],
  entries: [
    { id: "dog", word: "dog", category: "Animals", synonyms: ["puppy", "dogs"], oneOrTwoHanded: "one", samplesCount: 0, trained: false },
    { id: "mother", word: "mother", category: "Family", synonyms: ["mom", "mum"], oneOrTwoHanded: "one", samplesCount: 0, trained: false },
    { id: "he", word: "he", category: "People", synonyms: ["she", "it"], oneOrTwoHanded: "one", samplesCount: 0, trained: false },
    { id: "my", word: "my", category: "People", synonyms: ["mine"], oneOrTwoHanded: "one", samplesCount: 0, trained: false },
    { id: "thank-you", word: "thank you", category: "Common Phrases", synonyms: ["thanks"], oneOrTwoHanded: "one", samplesCount: 0, trained: false },
    { id: "need", word: "need", category: "Actions/Verbs", synonyms: ["must", "should"], oneOrTwoHanded: "one", samplesCount: 0, trained: false },
    { id: "tv", word: "TV", category: "Common Phrases", synonyms: ["television"], oneOrTwoHanded: "two", samplesCount: 0, trained: false },
  ],
};

describe("train.csv", () => {
  it("reads the columns by name", () => {
    const entries = parseTrainCsv("sign,path,sequence_id,participant_id\r\ndog,train_landmark_files/1/7.parquet,7,1\r\n");
    expect(entries).toEqual([{ sign: "dog", path: "train_landmark_files/1/7.parquet", sequenceId: "7", participant: "1" }]);
  });

  it("explains a file that is not the asl-signs dataset", () => {
    expect(() => parseTrainCsv("name,value\na,1")).toThrow(/no "path" column/);
  });
});

describe("matching dataset signs to SignBridge words", () => {
  const { matches, unmatched } = matchSigns(["dog", "puppy", "mom", "hesheit", "minemy", "thankyou", "haveto", "TV", "zebra"], VOCABULARY.entries);
  const found = Object.fromEntries(matches.map((m) => [m.sign, `${m.wordId}:${m.how}`]));

  it("matches by word, synonym and alias, ignoring case, spaces and hyphens", () => {
    expect(found).toEqual({
      dog: "dog:word",
      mom: "mother:synonym",
      hesheit: "he:alias",
      minemy: "my:alias",
      thankyou: "thank-you:word",
      haveto: "need:alias",
      TV: "tv:word",
    });
  });

  it("never mixes two different dataset signs into one word", () => {
    // PUPPY is a synonym of dog here, but in ASL it is its own sign: DOG (exact) wins, PUPPY is left out.
    expect(unmatched).toEqual(["puppy", "zebra"]);
  });

  it("refuses synonyms that are a different sign, and prefers the closer name on a tie", () => {
    const entries = [
      ...VOCABULARY.entries,
      { id: "you", word: "you", category: "People", synonyms: ["yourself"], oneOrTwoHanded: "one" as const, samplesCount: 0, trained: false },
      { id: "light", word: "light", category: "Home", synonyms: ["lamp"], oneOrTwoHanded: "one" as const, samplesCount: 0, trained: false },
      { id: "wake-up", word: "wake up", category: "Actions/Verbs", synonyms: ["awake", "wake"], oneOrTwoHanded: "one" as const, samplesCount: 0, trained: false },
    ];
    const result = matchSigns(["yourself", "lamp", "awake", "wake"], entries);
    expect(result.matches).toEqual([{ sign: "wake", wordId: "wake-up", how: "synonym" }]);
    expect(result.unmatched).toEqual(["awake", "lamp", "yourself"]);
  });
});

// A rigid palm (height units): wrist, then 4 joints per finger.
const HAND_TEMPLATE: [number, number, number][] = [
  [0, 0, 0],
  [-0.03, -0.02, 0.01], [-0.045, -0.04, 0.015], [-0.055, -0.06, 0.02], [-0.06, -0.075, 0.02],
  [-0.025, -0.09, 0], [-0.03, -0.125, 0], [-0.032, -0.15, 0], [-0.034, -0.17, 0],
  [0, -0.095, 0], [0, -0.135, 0], [0, -0.16, 0], [0, -0.18, 0],
  [0.02, -0.09, 0], [0.023, -0.125, 0], [0.025, -0.148, 0], [0.026, -0.166, 0],
  [0.04, -0.08, 0], [0.045, -0.105, 0], [0.048, -0.122, 0], [0.05, -0.137, 0],
];

/** Random 3D pose of the hand, projected to normalized image coordinates of a video with `aspect`. */
function projectedHand(random: () => number, aspect: number, noise = 0): Float32Array {
  // Random rotation from a random unit quaternion.
  const [u1, u2, u3] = [random(), random(), random()];
  const q = [Math.sqrt(1 - u1) * Math.sin(2 * Math.PI * u2), Math.sqrt(1 - u1) * Math.cos(2 * Math.PI * u2), Math.sqrt(u1) * Math.sin(2 * Math.PI * u3), Math.sqrt(u1) * Math.cos(2 * Math.PI * u3)];
  const [x, y, z, w] = q;
  const r = [
    [1 - 2 * (y * y + z * z), 2 * (x * y - z * w), 2 * (x * z + y * w)],
    [2 * (x * y + z * w), 1 - 2 * (x * x + z * z), 2 * (y * z - x * w)],
    [2 * (x * z - y * w), 2 * (y * z + x * w), 1 - 2 * (x * x + y * y)],
  ];
  const scale = 0.8 + random() * 0.6;
  const cx = 0.3 + random() * 0.4;
  const cy = 0.3 + random() * 0.4;
  const out = new Float32Array(63);
  HAND_TEMPLATE.forEach(([px, py, pz], i) => {
    const X = (r[0][0] * px + r[0][1] * py + r[0][2] * pz) * scale;
    const Y = (r[1][0] * px + r[1][1] * py + r[1][2] * pz) * scale;
    const Z = (r[2][0] * px + r[2][1] * py + r[2][2] * pz) * scale;
    out[i * 3] = cx + X / aspect + (random() - 0.5) * noise;
    out[i * 3 + 1] = cy + Y + (random() - 0.5) * noise;
    out[i * 3 + 2] = Z / aspect;
  });
  return out;
}

describe("video shape (aspect ratio) from the hands", () => {
  for (const [name, aspect] of [["portrait phone 3:4", 3 / 4], ["portrait 9:16", 9 / 16], ["landscape 16:9", 16 / 9]] as const) {
    it(`recovers ${name}`, () => {
      const random = mulberry32(7);
      const hands = Array.from({ length: 400 }, () => projectedHand(random, aspect, 0.002));
      const estimate = estimateAspect(hands);
      expect(estimate.aspect).toBeCloseTo(aspect, 3);
      expect(Math.abs(estimate.raw / aspect - 1)).toBeLessThan(0.05);
    });
  }

  it("falls back to 3:4 with too few hands", () => {
    expect(estimateAspect([]).aspect).toBe(0.75);
  });
});

/** Landmark rows of one synthetic recording: a right hand circling at the right wrist, some face rows. */
function recordingRows(options: { frames?: number; label?: "left_hand" | "right_hand"; hand?: "right" | "left"; offset?: number } = {}): LandmarkRow[] {
  const { frames = 40, label = "right_hand", hand = "right", offset = 0 } = options;
  const rows: LandmarkRow[] = [];
  const add = (frame: number, type: string, landmarkIndex: number, x: number, y: number, z = 0) => rows.push({ frame, type, landmarkIndex, x, y, z });
  for (let f = 0; f < frames; f += 1) {
    const frame = 100 + f;
    for (let i = 0; i < 5; i += 1) add(frame, "face", i, 0.5, 0.3);
    const pose = new Array(33).fill(null).map(() => [Number.NaN, Number.NaN]);
    pose[POSE.NOSE] = [0.5, 0.35];
    pose[POSE.LEFT_SHOULDER] = [0.65, 0.6];
    pose[POSE.RIGHT_SHOULDER] = [0.35, 0.6];
    pose[POSE.LEFT_ELBOW] = [0.72, 0.75];
    pose[POSE.RIGHT_ELBOW] = [0.28, 0.75];
    const wrist = [0.3 + 0.08 * Math.cos(f / 4) + offset, 0.5 + 0.08 * Math.sin(f / 4)];
    pose[POSE.RIGHT_WRIST] = hand === "right" ? wrist : [0.3, 0.95];
    pose[POSE.LEFT_WRIST] = hand === "left" ? [1 - wrist[0], wrist[1]] : [0.7, 0.95];
    pose.forEach(([x, y], i) => add(frame, "pose", i, x, y));
    const at = hand === "right" ? wrist : [1 - wrist[0], wrist[1]];
    for (let i = 0; i < 21; i += 1) add(frame, label, i, at[0] + ((i % 5) - 2) * 0.008, at[1] - Math.floor(i / 5) * 0.012, -0.01);
    const other = label === "right_hand" ? "left_hand" : "right_hand";
    for (let i = 0; i < 21; i += 1) add(frame, other, i, Number.NaN, Number.NaN, Number.NaN);
  }
  return rows;
}

describe("one recording → SignBridge frames", () => {
  it("keeps time, shape and hands, and drops the face", () => {
    const capture = captureFromRows(recordingRows(), { aspect: 0.75, fps: 30 });
    expect(capture.frameCount).toBe(40);
    expect(capture.width / capture.height).toBeCloseTo(0.75, 2);
    expect(frameTime(capture.frames, 1)).toBeCloseTo(1000 / 30, 3);
    expect(capture.frames[FIELD.RIGHT_PRESENT]).toBe(1);
    expect(capture.frames[FIELD.LEFT_PRESENT]).toBe(0); // all-NaN hand = not seen
    expect(capture.frames[FIELD.POSE_PRESENT]).toBe(1);
    expect(capture.frames[FIELD.RIGHT]).toBeCloseTo(0.3 + 0.08 - 0.016, 4);
  });

  it("puts a hand in the slot of the nearer body wrist, whatever it was labelled", () => {
    const capture = captureFromRows(recordingRows({ label: "left_hand" }), { aspect: 0.75, fps: 30 });
    expect(capture.frames[FIELD.RIGHT_PRESENT]).toBe(1);
    expect(capture.frames[FIELD.LEFT_PRESENT]).toBe(0);
  });

  it("mirrors a left-handed one-handed recording to the right hand", () => {
    const left = captureFromRows(recordingRows({ hand: "left", label: "left_hand" }), { aspect: 0.75, fps: 30 });
    expect(left.frames[FIELD.LEFT_PRESENT]).toBe(1);
    const { capture, mirrored } = rightDominant(left);
    expect(mirrored).toBe(true);
    expect(capture.frames[FIELD.RIGHT_PRESENT]).toBe(1);
    expect(capture.frames[FIELD.LEFT_PRESENT]).toBe(0);
    expect(rightDominant(captureFromRows(recordingRows(), { aspect: 0.75, fps: 30 })).mirrored).toBe(false);
  });
});

describe("choosing recordings", () => {
  it("takes one per signer in turn, reproducibly", () => {
    const entries = ["a", "a", "a", "b", "b", "c"].map((participant, i) => ({ path: `${i}`, participant, sequenceId: `${i}`, sign: "dog" }));
    const order = varietyOrder(entries, 3);
    expect(new Set(order.slice(0, 3).map((e) => e.participant)).size).toBe(3);
    expect(order).toHaveLength(6);
    expect(varietyOrder(entries, 3)).toEqual(order);
  });
});

/**
 * A dataset in memory: real Parquet files in the asl-signs column layout, indexed by train.csv, or
 * (rerun) by a labels.parqet with only path, sign and Usage, as in the Rerun Set.
 */
function memoryDataset(recordings: { sign: string; participant: string; sequenceId: string; rows: LandmarkRow[] }[], layout: "train" | "rerun" = "train") {
  const files = new Map<string, string | ArrayBuffer>();
  const csv = ["path,participant_id,sequence_id,sign"];
  const labels: { path: string; sign: string }[] = [];
  for (const recording of recordings) {
    const folder = layout === "rerun" ? "test_landmark_files" : "train_landmark_files";
    const path = `${folder}/${recording.participant}/${recording.sequenceId}.parquet`;
    csv.push(`${path},${recording.participant},${recording.sequenceId},${recording.sign}`);
    labels.push({ path, sign: recording.sign });
    const r = recording.rows;
    files.set(
      path,
      parquetWriteBuffer({
        columnData: [
          { name: "frame", data: r.map((row) => row.frame), type: "INT32" },
          { name: "row_id", data: r.map((row) => `${row.frame}-${row.type}-${row.landmarkIndex}`), type: "STRING" },
          { name: "type", data: r.map((row) => row.type), type: "STRING" },
          { name: "landmark_index", data: r.map((row) => row.landmarkIndex), type: "INT32" },
          { name: "x", data: r.map((row) => row.x), type: "DOUBLE" },
          { name: "y", data: r.map((row) => row.y), type: "DOUBLE" },
          { name: "z", data: r.map((row) => row.z), type: "DOUBLE" },
        ],
      }),
    );
  }
  if (layout === "train") files.set("train.csv", csv.join("\n"));
  else
    files.set(
      "labels.parqet",
      parquetWriteBuffer({
        columnData: [
          { name: "path", data: labels.map((l) => l.path), type: "STRING" },
          { name: "sign", data: labels.map((l) => l.sign), type: "STRING" },
          { name: "Usage", data: labels.map(() => "Public"), type: "STRING" },
        ],
      }),
    );
  return {
    files,
    readText: async (p: string) => {
      const file = files.get(p);
      if (typeof file !== "string") throw new Error(`missing ${p}`);
      return file;
    },
    readBinary: async (p: string) => {
      const file = files.get(p);
      if (!(file instanceof ArrayBuffer)) throw new Error(`missing ${p}`);
      return file;
    },
  };
}

describe("reading the dataset's Parquet files", () => {
  it("reads landmark rows and skips the face", async () => {
    const files = memoryDataset([{ sign: "dog", participant: "1", sequenceId: "9", rows: recordingRows({ frames: 3 }) }]);
    const rows = await readLandmarkRows(await files.readBinary("train_landmark_files/1/9.parquet"));
    expect(rows.some((row) => row.type === "face")).toBe(false);
    expect(rows.filter((row) => row.frame === 100 && row.type === "pose")).toHaveLength(33);
    expect(Number.isNaN(rows.find((row) => row.type === "left_hand")?.x)).toBe(true);
  });
});

describe("the whole import → a SignBridge backup", () => {
  const recordings = [
    ...["1", "2", "3"].flatMap((participant, p) =>
      [0, 1].map((k) => ({ sign: "dog", participant, sequenceId: `${10 + p * 2 + k}`, rows: recordingRows({ offset: p * 0.01 + k * 0.005 }) })),
    ),
    { sign: "mom", participant: "1", sequenceId: "30", rows: recordingRows({ hand: "left", label: "left_hand" }) },
    { sign: "zebra", participant: "2", sequenceId: "40", rows: recordingRows() },
    { sign: "dog", participant: "4", sequenceId: "50", rows: recordingRows({ frames: 4 }) }, // too short: skipped
  ];

  it("imports matched signs from several signers, in a file the app can read", async () => {
    const progress: number[] = [];
    const { backup, report } = await buildAslSignsBackup(memoryDataset(recordings), VOCABULARY, { perWord: 4, aspect: 0.75, fps: 30, addMissing: false, seed: 1 }, (done) =>
      progress.push(done),
    );
    expect(report.datasetSigns).toBe(3);
    expect(report.unmatched).toEqual(["zebra"]);
    expect(report.words.map((w) => [w.wordId, w.imported, w.signers])).toEqual([
      ["dog", 4, 3],
      ["mother", 1, 1],
    ]);
    expect(report.mirrored).toBe(1);
    expect(progress.at(-1)).toBe(2);

    // The file goes through the app's own validating reader unchanged.
    const content = await decodeBackup(backup);
    expect(content.skipped).toBe(0);
    expect(content.words.map((w) => w.id).sort()).toEqual(["dog", "mother"]);
    expect(content.samples).toHaveLength(5);
    const sample = content.samples.find((s) => s.wordId === "mother");
    expect(sample?.id).toBe("asl-signs-30");
    const frames = decodeFrames(sample!.data);
    expect(frames.length).toBe(sample!.frameCount * FRAME_STRIDE);
    expect(frames[FIELD.RIGHT_PRESENT]).toBe(1); // mirrored to the right hand
    expect(sample!.width / sample!.height).toBeCloseTo(0.75, 2);
  });

  it("skips a missing or damaged file instead of failing the whole import", async () => {
    const files = memoryDataset(recordings);
    const csv = (await files.readText("train.csv")) + "\ntrain_landmark_files/9/99.parquet,9,99,dog";
    const damaged = { ...files, readText: async (p: string) => (p === "train.csv" ? csv : files.readText(p)) };
    const { report } = await buildAslSignsBackup(damaged, VOCABULARY, { perWord: 10, aspect: 0.75, fps: 30, addMissing: false, seed: 1 });
    expect(report.skipped.unreadable).toBe(1);
    expect(report.words.find((w) => w.wordId === "dog")?.imported).toBe(6);
  });

  it("reads the Rerun Set: labels.parqet, the signer from the folder, and only the files already downloaded", async () => {
    const dataset = memoryDataset(recordings, "rerun");
    dataset.files.delete("test_landmark_files/3/15.parquet"); // a dog recording not downloaded yet
    const files = { ...dataset, exists: async (p: string) => dataset.files.has(p) };
    const { samples, report } = await collectAslSignsSamples(files, VOCABULARY, { perWord: 10, aspect: 0.75, fps: 30, addMissing: false, seed: 1, idPrefix: "asl-signs-rerun" });
    expect(report.layout).toBe("labels.parqet");
    expect(report.recordings).toBe(recordings.length);
    expect(report.notDownloaded).toBe(1);
    expect(report.skipped.unreadable).toBeUndefined(); // a file not downloaded is not "damaged"
    const dogs = samples.filter((s) => s.sample.wordId === "dog");
    expect(dogs).toHaveLength(5);
    expect(new Set(dogs.map((s) => s.signer))).toEqual(new Set(["1", "2", "3"]));
    expect(samples.find((s) => s.sample.wordId === "mother")).toMatchObject({ signer: "1", sign: "mom", mirrored: true, sample: { id: "asl-signs-rerun-30" } });
    expect(dogs.every((s) => !s.mirrored)).toBe(true);
  });

  it("can keep only some words (the Basic ASL set)", async () => {
    const { samples, report } = await collectAslSignsSamples(memoryDataset(recordings), VOCABULARY, { ...DEFAULT_IMPORT, aspect: 0.75, onlyWords: new Set(["mother"]) });
    expect(new Set(samples.map((s) => s.sample.wordId))).toEqual(new Set(["mother"]));
    expect(report.words.map((w) => w.wordId)).toEqual(["mother"]);
  });

  it("explains a folder that is neither asl-signs nor its Rerun Set", async () => {
    const empty = { readText: async () => Promise.reject(new Error("missing")), readBinary: async () => Promise.reject(new Error("missing")) };
    await expect(readDatasetIndex(empty)).rejects.toThrow(/train\.csv.*labels\.parqet/);
  });

  it("can add the dataset's other signs as new words", async () => {
    const { backup, report } = await buildAslSignsBackup(memoryDataset(recordings), VOCABULARY, { perWord: 2, aspect: 0.75, fps: 30, addMissing: true, seed: 1 });
    const added = report.words.find((w) => w.sign === "zebra");
    expect(added).toMatchObject({ wordId: "asl-zebra", how: "added", imported: 1 });
    const content = await decodeBackup(backup);
    expect(content.words.find((w) => w.id === "asl-zebra")).toMatchObject({ word: "zebra", category: ADDED_CATEGORY, builtIn: false });
  });
});
