import { describe, expect, it } from "vitest";
import { encodeFrames } from "../training/sampleFormat";
import { finalizeCapture } from "../training/sampleQuality";
import { circling, syntheticCapture } from "../training/testSamples";
import type { WordRecord } from "../vocabulary/types";
import { BackupError, decodeBackup, encodeBackup, sanitizeWord, type BackupContent } from "./backup";
import type { SampleRecord } from "./types";

function word(id: string, text = id): WordRecord {
  return {
    id,
    word: text,
    category: "Greetings",
    synonyms: ["hi"],
    oneOrTwoHanded: "one",
    samplesCount: 1,
    trained: false,
    emoji: "👋",
    builtIn: true,
    order: 0,
    poorSamples: 0,
    twoHandSamples: 0,
    createdAt: 1,
    updatedAt: 2,
  };
}

function sample(id: string, wordId: string): SampleRecord {
  const finalized = finalizeCapture(syntheticCapture({ frames: 30, right: circling(0.45, 0.55) }), {
    expectedHands: "one",
    isStatic: false,
  });
  return {
    id,
    wordId,
    createdAt: 5,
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

const CONTENT: Omit<BackupContent, "skipped"> = {
  createdAt: 1_700_000_000_000,
  language: "ASL",
  languageName: "American Sign Language",
  words: [word("hello"), word("custom-1", "my sign")],
  samples: [sample("s1", "hello"), sample("s2", "hello")],
  models: [{ id: "m1", kind: "test", createdAt: 3, meta: { accuracy: 0.9 }, data: new Uint8Array([1, 2, 3]).buffer }],
  deletedBuiltIns: ["goodbye"],
};

describe("backup file", () => {
  it("round-trips words, samples (bit-exact) and models", async () => {
    const blob = await encodeBackup(CONTENT);
    const decoded = await decodeBackup(blob);
    expect(decoded.skipped).toBe(0);
    expect(decoded.language).toBe("ASL");
    expect(decoded.deletedBuiltIns).toEqual(["goodbye"]);
    expect(decoded.words.map((w) => w.id)).toEqual(["hello", "custom-1"]);
    expect(decoded.samples).toHaveLength(2);
    expect(new Uint8Array(decoded.samples[0].data)).toEqual(new Uint8Array(CONTENT.samples[0].data));
    expect(decoded.samples[1].quality).toEqual(CONTENT.samples[1].quality);
    expect(new Uint8Array(decoded.models[0].data)).toEqual(new Uint8Array([1, 2, 3]));
    expect(decoded.models[0].meta).toEqual({ accuracy: 0.9 });
  });

  it("is compressed", async () => {
    const raw = CONTENT.samples.reduce((sum, s) => sum + s.data.byteLength, 0);
    const blob = await encodeBackup(CONTENT);
    expect(blob.size).toBeLessThan(raw);
  });

  it("rejects files that are not SignBridge backups", async () => {
    await expect(decodeBackup(new Blob(["hello world"]))).rejects.toBeInstanceOf(BackupError);
    const gzipped = await new Response(new Blob(["not a backup"]).stream().pipeThrough(new CompressionStream("gzip"))).blob();
    await expect(decodeBackup(gzipped)).rejects.toThrow(/not a SignBridge backup/);
  });

  it("rejects a cut-off file", async () => {
    const blob = await encodeBackup(CONTENT);
    const bytes = new Uint8Array(await blob.arrayBuffer());
    await expect(decodeBackup(new Blob([bytes.slice(0, Math.floor(bytes.length / 2))]))).rejects.toBeInstanceOf(BackupError);
  });

  it("skips damaged samples instead of importing them", async () => {
    const broken = { ...sample("bad", "hello"), stride: 99 };
    const decoded = await decodeBackup(await encodeBackup({ ...CONTENT, samples: [broken, sample("ok", "hello")] }));
    expect(decoded.samples.map((s) => s.id)).toEqual(["ok"]);
    expect(decoded.skipped).toBe(1);
  });
});

describe("sanitizeWord", () => {
  it("keeps valid fields and resets counters (they are recounted)", () => {
    const clean = sanitizeWord({ ...word("x"), samplesCount: 99 });
    expect(clean?.samplesCount).toBe(0);
    expect(clean?.synonyms).toEqual(["hi"]);
  });

  it("rejects entries without an id, word or valid handedness", () => {
    expect(sanitizeWord({ word: "a", category: "b", oneOrTwoHanded: "one" })).toBeNull();
    expect(sanitizeWord({ ...word("x"), oneOrTwoHanded: "three" })).toBeNull();
    expect(sanitizeWord(null)).toBeNull();
  });
});
