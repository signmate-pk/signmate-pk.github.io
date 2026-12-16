import "fake-indexeddb/auto";
import { describe, expect, it } from "vitest";
import realVocabulary from "../data/vocabulary.json";
import { FEATURE_VERSION } from "../features/extract";
import { finalizeCapture } from "../training/sampleQuality";
import { circling, syntheticCapture } from "../training/testSamples";
import type { VocabularyFile } from "../vocabulary/types";
import { encodeBackup } from "./backup";
import { Library, LibraryError } from "./library";
import { loadStarterIfNeeded, parseStarterManifest } from "./starter";

const VOCABULARY: VocabularyFile = {
  format: "signbridge-vocabulary",
  version: 1,
  language: "ASL",
  languageName: "American Sign Language",
  categories: ["Greetings", "Family"],
  entries: [
    { id: "hello", word: "hello", category: "Greetings", synonyms: ["hi"], oneOrTwoHanded: "one", samplesCount: 0, trained: false },
    { id: "goodbye", word: "goodbye", category: "Greetings", synonyms: ["bye"], oneOrTwoHanded: "one", samplesCount: 0, trained: false },
    { id: "family", word: "family", category: "Family", synonyms: [], oneOrTwoHanded: "two", samplesCount: 0, trained: false },
  ],
};

let dbCounter = 0;
async function openLibrary(vocabulary = VOCABULARY, name = `test-${++dbCounter}`): Promise<Library> {
  const library = new Library(vocabulary, name);
  await library.init();
  return library;
}

const goodSample = () =>
  finalizeCapture(syntheticCapture({ frames: 45, right: circling(0.45, 0.55) }), { expectedHands: "one", isStatic: false });
const twoHandSample = () =>
  finalizeCapture(syntheticCapture({ frames: 45, left: circling(0.6, 0.55), right: circling(0.4, 0.55) }), {
    expectedHands: "two",
    isStatic: false,
  });

describe("Library", () => {
  it("seeds the shipped vocabulary on first run", async () => {
    const library = await openLibrary(realVocabulary as unknown as VocabularyFile);
    const snapshot = library.getSnapshot();
    expect(snapshot.status.state).toBe("ready");
    expect(snapshot.words).toHaveLength(547);
    expect(snapshot.words[0].category).toBe("Greetings");
    expect(snapshot.words.at(-1)?.category).toBe("Numbers");
  });

  it("does not re-add or overwrite on the next start", async () => {
    const name = `persist-${++dbCounter}`;
    const first = await openLibrary(VOCABULARY, name);
    const hello = first.getWord("hello");
    if (!hello) throw new Error("missing");
    await first.updateWord("hello", { ...hello, word: "hello there", synonyms: ["hi"] });
    await first.deleteWord("goodbye");
    const second = await openLibrary({ ...VOCABULARY, version: 2 }, name);
    expect(second.getWord("hello")?.word).toBe("hello there");
    expect(second.getWord("goodbye")).toBeUndefined(); // a deleted built-in word stays deleted
  });

  it("moves a synonym that a newer vocabulary turned into its own word, keeping the samples", async () => {
    const name = `upgrade-${++dbCounter}`;
    const angry = { id: "angry", word: "angry", category: "Greetings", oneOrTwoHanded: "one" as const, samplesCount: 0, trained: false };
    const v1: VocabularyFile = { ...VOCABULARY, entries: [...VOCABULARY.entries, { ...angry, synonyms: ["mad", "cross"] }] };
    const first = await openLibrary(v1, name);
    await first.addSample("angry", goodSample());

    const mad = { id: "mad", word: "mad", category: "Greetings", synonyms: [], oneOrTwoHanded: "one" as const, samplesCount: 0, trained: false };
    const v2: VocabularyFile = { ...VOCABULARY, version: 2, entries: [...VOCABULARY.entries, { ...angry, synonyms: ["cross"] }, mad] };
    const second = await openLibrary(v2, name);
    expect(second.getWord("angry")?.synonyms).toEqual(["cross"]);
    expect(second.getWord("angry")?.samplesCount).toBe(1);
    expect(await second.listSamples("angry")).toHaveLength(1);
    expect(second.getWord("mad")).toMatchObject({ word: "mad", builtIn: true });
  });

  it("adds, validates, edits and deletes words", async () => {
    const library = await openLibrary();
    const added = await library.addWord({ word: "  my   cat ", category: "Pets", synonyms: ["kitty", ""], oneOrTwoHanded: "one", emoji: "🐱" });
    expect(added).toMatchObject({ id: "my-cat", word: "my cat", category: "Pets", synonyms: ["kitty"], builtIn: false });
    expect(library.getSnapshot().categories).toContain("Pets");

    await expect(library.addWord({ word: "Hello", category: "X", synonyms: [], oneOrTwoHanded: "one", emoji: null })).rejects.toThrow(
      LibraryError,
    );
    await expect(library.addWord({ word: "wave", category: "X", synonyms: ["hi"], oneOrTwoHanded: "one", emoji: null })).rejects.toThrow(
      /already belongs to HELLO/,
    );
    await expect(library.addWord({ word: " ", category: "X", synonyms: [], oneOrTwoHanded: "one", emoji: null })).rejects.toThrow(
      LibraryError,
    );

    const renamed = await library.updateWord("my-cat", { ...added, word: "kitten" });
    expect(renamed.id).toBe("my-cat"); // renaming keeps the id (and the samples)
    expect(renamed.word).toBe("kitten");
    await library.deleteWord("my-cat");
    expect(library.getWord("my-cat")).toBeUndefined();
  });

  it("keeps sample counters in step with the samples", async () => {
    const library = await openLibrary();
    const a = await library.addSample("hello", goodSample());
    await library.addSample("hello", twoHandSample());
    let hello = library.getWord("hello");
    expect(hello?.samplesCount).toBe(2);
    expect(hello?.twoHandSamples).toBe(1);
    expect(await library.listSamples("hello")).toHaveLength(2);

    await library.deleteSample(a.id);
    hello = library.getWord("hello");
    expect(hello?.samplesCount).toBe(1);
    expect((await library.listSamples("hello")).map((s) => s.id)).not.toContain(a.id);
  });

  it("refuses rejected recordings", async () => {
    const library = await openLibrary();
    const rejected = finalizeCapture(syntheticCapture({ frames: 30 }), { expectedHands: "one", isStatic: false });
    await expect(library.addSample("hello", rejected)).rejects.toThrow(LibraryError);
  });

  it("deletes a word together with its samples", async () => {
    const library = await openLibrary();
    await library.addSample("family", twoHandSample());
    await library.addSample("family", twoHandSample());
    expect(await library.deleteWord("family")).toBe(2);
    expect(await library.listSamples("family")).toEqual([]);
  });

  it("exports and merges a backup without duplicating samples", async () => {
    const source = await openLibrary();
    await source.addSample("hello", goodSample());
    await source.addWord({ word: "my sign", category: "Custom", synonyms: [], oneOrTwoHanded: "one", emoji: null });
    await source.addSample("my-sign", goodSample());
    const blob = await source.exportBackup();

    const target = await openLibrary();
    await target.addSample("hello", goodSample());
    const content = await target.readBackup(blob);
    const first = await target.importBackup(content, "merge");
    expect(first).toMatchObject({ wordsAdded: 1, samplesAdded: 2, samplesSkipped: 0 });
    expect(target.getWord("hello")?.samplesCount).toBe(2);
    expect(target.getWord("my-sign")?.samplesCount).toBe(1);

    const again = await target.importBackup(content, "merge");
    expect(again).toMatchObject({ wordsAdded: 0, samplesAdded: 0, samplesSkipped: 2 });
    expect(target.getWord("hello")?.samplesCount).toBe(2);
  });

  it("replaces everything with a backup", async () => {
    const source = await openLibrary();
    await source.addSample("hello", goodSample());
    await source.deleteWord("goodbye");
    const content = await source.readBackup(await source.exportBackup());

    const target = await openLibrary();
    await target.addSample("family", twoHandSample());
    const summary = await target.importBackup(content, "replace");
    expect(summary.samplesAdded).toBe(1);
    expect(target.getWord("family")?.samplesCount).toBe(0);
    expect(await target.listSamples("family")).toEqual([]);
    expect(target.getWord("goodbye")).toBeUndefined();
    expect(target.getWord("hello")?.samplesCount).toBe(1);
  });

  describe("starter library", () => {
    /** A starter file as scripts/build-starter.mjs makes it: dataset recordings and a model. */
    async function starterContent(modelClasses = ["hello", "goodbye"]) {
      const maker = await openLibrary();
      const hello = await maker.addSample("hello", goodSample());
      const goodbye = await maker.addSample("goodbye", goodSample());
      const content = await maker.readBackup(await maker.exportBackup());
      const rename: Record<string, string> = { [hello.id]: "asl-signs-rerun-1", [goodbye.id]: "asl-signs-rerun-2" };
      return {
        ...content,
        samples: content.samples.map((s) => ({ ...s, id: rename[s.id] })),
        models: [{ id: "sign-classifier", kind: "sequence-classifier", createdAt: 1, meta: { classes: modelClasses, starter: 1, featureVersion: FEATURE_VERSION }, data: new ArrayBuffer(8) }],
      };
    }

    it("adds the recordings and the model, and marks the model's words as trained", async () => {
      const library = await openLibrary();
      const own = await library.addSample("hello", goodSample());
      const summary = await library.installStarter(await starterContent(), 1);
      expect(summary).toEqual({ version: 1, samplesAdded: 2, wordsSkipped: 0, modelInstalled: true });
      expect((await library.listSamples("hello")).map((s) => s.id).sort()).toEqual(["asl-signs-rerun-1", own.id].sort());
      expect(library.getWord("hello")).toMatchObject({ samplesCount: 2, trained: true });
      expect(library.getWord("family")?.trained).toBe(false);
      expect(await library.installedStarterVersion()).toBe(1);
    });

    it("counts the user's own recordings per word apart from the starter recordings", async () => {
      const name = `personal-${++dbCounter}`;
      const library = await openLibrary(VOCABULARY, name);
      expect(library.getSnapshot().personal.size).toBe(0);
      const first = await library.addSample("hello", goodSample());
      await library.addSample("hello", goodSample());
      expect(library.getSnapshot().personal.get("hello")).toBe(2);

      await library.installStarter(await starterContent(), 1);
      const snapshot = library.getSnapshot();
      expect(library.getWord("hello")?.samplesCount).toBe(3); // 2 own + 1 starter
      expect(snapshot.personal.get("hello")).toBe(2);
      expect(snapshot.personal.has("goodbye")).toBe(false); // starter recording only

      await library.deleteSample("asl-signs-rerun-1"); // a starter recording: own count unchanged
      expect(library.getSnapshot().personal.get("hello")).toBe(2);
      await library.deleteSample(first.id);
      expect(library.getSnapshot().personal.get("hello")).toBe(1);

      const reopened = await openLibrary(VOCABULARY, name); // counted again from the stored ids
      expect([...reopened.getSnapshot().personal]).toEqual([["hello", 1]]);
      await reopened.deleteWord("hello");
      expect(reopened.getSnapshot().personal.size).toBe(0);
    });

    it("keeps words the user deleted deleted, and a model the user trained", async () => {
      const library = await openLibrary();
      await library.deleteWord("goodbye");
      const backup = await library.readBackup(await library.exportBackup());
      // A model of the user's own (no "starter" in its meta).
      await library.importBackup({ ...backup, models: [{ id: "sign-classifier", kind: "sequence-classifier", createdAt: 5, meta: { classes: ["hello"], featureVersion: FEATURE_VERSION }, data: new ArrayBuffer(4) }] }, "merge");
      const summary = await library.installStarter(await starterContent(), 1);
      expect(summary).toMatchObject({ samplesAdded: 1, wordsSkipped: 1, modelInstalled: false });
      expect(library.getWord("goodbye")).toBeUndefined();
      const models = (await library.readBackup(await library.exportBackup())).models;
      expect(models[0].meta).toEqual({ classes: ["hello"], featureVersion: FEATURE_VERSION });
    });

    it("replaces a model of the user's that this app version can no longer load (older features)", async () => {
      const library = await openLibrary();
      const backup = await library.readBackup(await library.exportBackup());
      await library.importBackup({ ...backup, models: [{ id: "sign-classifier", kind: "sequence-classifier", createdAt: 5, meta: { classes: ["hello"], featureVersion: FEATURE_VERSION - 1 }, data: new ArrayBuffer(4) }] }, "merge");
      const summary = await library.installStarter(await starterContent(), 1);
      expect(summary.modelInstalled).toBe(true);
      const models = (await library.readBackup(await library.exportBackup())).models;
      expect(models[0].meta).toMatchObject({ starter: 1, featureVersion: FEATURE_VERSION });
    });

    it("loads the shipped files once per version, and does nothing without a starter", async () => {
      const library = await openLibrary();
      const file = await encodeBackup(await starterContent());
      const served: Record<string, () => Response> = {
        "http://app/starter/manifest.json": () => Response.json({ format: "signbridge-starter", version: 1, file: "starter-library.signbridge" }),
        "http://app/starter/starter-library.signbridge": () => new Response(file),
      };
      const fetcher = async (url: string) => served[url]?.() ?? new Response("not found", { status: 404 });
      expect(await loadStarterIfNeeded(library, "http://app/", fetcher)).toMatchObject({ version: 1, samplesAdded: 2 });
      expect(await loadStarterIfNeeded(library, "http://app/", fetcher)).toBeNull(); // already there
      expect(await loadStarterIfNeeded(library, "http://elsewhere/", fetcher)).toBeNull(); // none shipped
    });

    it("accepts only a plain starter file name from the manifest", () => {
      expect(parseStarterManifest({ format: "signbridge-starter", version: 2, file: "starter-library.signbridge" })).not.toBeNull();
      expect(parseStarterManifest({ format: "signbridge-starter", version: 2, file: "../secret.signbridge" })).toBeNull();
      expect(parseStarterManifest({ format: "signbridge-starter", version: 0, file: "a.signbridge" })).toBeNull();
      expect(parseStarterManifest(null)).toBeNull();
    });
  });

  it("exports the vocabulary in the vocabulary.json format with live counts", async () => {
    const library = await openLibrary();
    await library.addSample("hello", goodSample());
    const json = JSON.parse(library.exportVocabularyJson());
    expect(json.format).toBe("signbridge-vocabulary");
    expect(json.entries.find((entry: { id: string }) => entry.id === "hello")).toEqual({
      id: "hello",
      word: "hello",
      category: "Greetings",
      synonyms: ["hi"],
      oneOrTwoHanded: "one",
      samplesCount: 1,
      trained: false,
    });
  });
});
