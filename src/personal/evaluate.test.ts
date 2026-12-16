import * as tf from "@tensorflow/tfjs-core";
import { beforeAll, describe, expect, it } from "vitest";
import { DEFAULT_TRAIN_OPTIONS } from "../recognition/model";
import type { SampleRecord } from "../storage/types";
import { encodeFrames } from "../training/sampleFormat";
import { finalizeCapture } from "../training/sampleQuality";
import { syntheticSign } from "../training/testSamples";
import type { WordRecord } from "../vocabulary/types";
import { auditLibrary } from "./audit";
import {
  APP_RULE,
  assignFolds,
  buildIndex,
  collectEvidence,
  crossValidate,
  decideAll,
  newDayEvidence,
  outsideRecords,
  recognizedRecords,
  scorecard,
  starterOnlyWords,
} from "./evaluate";

// Custom words (always recognized) and one built-in word outside the active vocabulary.
const WORDS: Record<string, { n: number; builtIn: boolean; own: number; dataset: number }> = {
  circle: { n: 3, builtIn: false, own: 4, dataset: 2 },
  wave: { n: 100, builtIn: false, own: 3, dataset: 0 },
  shake: { n: 230, builtIn: false, own: 0, dataset: 4 },
  "not-an-active-word": { n: 160, builtIn: true, own: 0, dataset: 3 },
};

function word(id: string, builtIn: boolean): WordRecord {
  return { id, word: id, category: "Test", synonyms: [], oneOrTwoHanded: "one", samplesCount: 0, trained: false, emoji: "", builtIn, order: 0, poorSamples: 0, twoHandSamples: 0, createdAt: 1, updatedAt: 1 };
}

function sample(id: string, wordId: string, n: number, take: number, createdAt: number): SampleRecord {
  const finalized = finalizeCapture(syntheticSign(n, take), { expectedHands: "one", isStatic: false });
  return {
    id,
    wordId,
    createdAt,
    layout: 1,
    stride: 190,
    frameCount: finalized.frameCount,
    fps: finalized.fps,
    width: 1280,
    height: 720,
    durationMs: finalized.durationMs,
    data: encodeFrames(finalized.frames),
    quality: finalized.quality,
  };
}

const content = {
  words: Object.entries(WORDS).map(([id, w]) => word(id, w.builtIn)),
  samples: Object.entries(WORDS).flatMap(([id, w]) => [
    ...Array.from({ length: w.own }, (_, i) => sample(`${id}-own-${i}`, id, w.n, i, 1_000 + i * 60_000)),
    ...Array.from({ length: w.dataset }, (_, i) => sample(`asl-signs-${id}-${i}`, id, w.n, 10 + i, 5)),
  ]),
};

describe("personal evaluation", () => {
  beforeAll(async () => {
    await tf.setBackend("cpu");
    await tf.ready();
  });

  const byWord = recognizedRecords(content);

  it("runs the new-day test only on words recorded in 2+ sessions, each session against the others", async () => {
    expect(await newDayEvidence(byWord, [])).toEqual({ tests: [], words: [] });
    const DAY = 24 * 3600_000;
    const later = new Map(byWord);
    later.set("circle", (byWord.get("circle") ?? []).map((r, i) => (r.id.startsWith("circle-own-") && i % 2 === 1 ? { ...r, createdAt: r.createdAt + DAY } : r)));
    const { tests, words } = await newDayEvidence(later, []);
    expect(words).toEqual(["circle"]);
    expect(tests.map((t) => t.record.id).sort()).toEqual(["circle-own-0", "circle-own-1", "circle-own-2", "circle-own-3"]);
    expect(tests.every((t) => t.own && !t.mirrored && t.evidence.network === null)).toBe(true);
    // Day 2's recordings were matched against day 1's only: the nearest circle is a day-1 recording.
    const outcomes = decideAll(tests, 0, APP_RULE);
    expect(outcomes.filter((o) => o.best === "circle").length).toBeGreaterThanOrEqual(3);
  });

  it("tests only the recognized words; the others are outside signs", () => {
    expect([...byWord.keys()].sort()).toEqual(["circle", "shake", "wave"]);
    expect([...starterOnlyWords(byWord)]).toEqual(["shake"]);
    expect(outsideRecords(content).map((r) => r.wordId)).toEqual(["not-an-active-word", "not-an-active-word", "not-an-active-word"]);
    expect(outsideRecords(content, 2)).toHaveLength(2);
  });

  it("personal-first leaves a word's dataset recordings out once it has 3+ of the user's own", () => {
    expect(buildIndex(byWord, "weighted").templateCount).toBe(13);
    expect(buildIndex(byWord, "personal-first").templateCount).toBe(11);
  });

  it("scores every recording as if it were new, with the live decision rule", async () => {
    const recognized = new Set(byWord.keys());
    const index = buildIndex(byWord, "personal-first");
    const records = [...byWord.values()].flat();
    const tests = [...(await collectEvidence({ index, classifier: null, mirrored: true }, records, { leftHanded: true })), ...(await collectEvidence({ index, classifier: null, mirrored: true }, outsideRecords(content)))];
    expect(tests).toHaveLength(2 * records.length + 3);
    const card = scorecard(decideAll(tests, 0, APP_RULE), starterOnlyWords(byWord), recognized);
    expect(card.own.tested).toBe(7); // as recorded only
    expect(card.dataset?.tested).toBe(6);
    expect(card.overall.tested).toBe(2 * records.length);
    expect(card.outside?.tested).toBe(3);
    expect(card.own.topGuessAccuracy).toBe(1); // clearly different synthetic signs
    expect(card.own.wrong).toBe(0);
  });

  it("deals each word's recordings out over the folds", () => {
    const folds = assignFolds(byWord, 2);
    for (const records of byWord.values()) {
      const own = records.filter((r) => !r.id.startsWith("asl-signs-"));
      if (own.length >= 2) expect(new Set(own.map((r) => folds.get(r.id))).size).toBe(2);
    }
  });

  it("cross-validates with a network trained per fold, never tested on its own training recordings", async () => {
    const { tests, networks } = await crossValidate(byWord, {
      folds: 2,
      policy: "personal-first",
      mode: "personal",
      minSamples: 1,
      train: { ...DEFAULT_TRAIN_OPTIONS, maxEpochs: 2, minEpochs: 1, batchSize: 8, mirrorProbability: 0 },
      outside: outsideRecords(content),
    });
    expect(networks).toHaveLength(2);
    expect(tests).toHaveLength(13 + 3);
    expect(tests.every((t) => t.evidence.network !== null)).toBe(true);
  }, 120_000);

  it("audits the library from the owner's side", () => {
    const audit = auditLibrary({ createdAt: 1, words: content.words, samples: content.samples, models: [], deletedBuiltIns: [] });
    expect(audit.ownRecordings).toBe(7);
    expect(audit.datasetRecordings).toBe(6);
    expect(audit.personalWords.sort()).toEqual(["circle", "wave"]);
    expect(audit.starterOnlyWords).toEqual(["shake"]);
    expect(audit.words.find((w) => w.wordId === "circle")).toMatchObject({ own: 4, dataset: 2, sessions: 1 });
    expect(audit.warnings.some((w) => w.includes("none of your recordings"))).toBe(true);
  });
});
