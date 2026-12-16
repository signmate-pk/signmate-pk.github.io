/**
 * The library: every word, recorded sample and trained model, kept in IndexedDB.
 *
 * Words are cached in memory (a few hundred small records) and published as an immutable snapshot
 * for React; samples are loaded per word on demand (they are the bulky part).
 */
import { encodeFrames, FRAME_STRIDE, SAMPLE_LAYOUT_VERSION } from "../training/sampleFormat";
import type { FinalizedSample } from "../training/sampleQuality";
import {
  slugify,
  type Handedness,
  type VocabularyFile,
  type WordRecord,
} from "../vocabulary/types";
import type { LibraryNotice } from "../recognition/protocol";
import { isDatasetSample } from "../datasets/origin";
import { decodeBackup, encodeBackup, type BackupContent } from "./backup";
import { DB_NAME, openSignBridgeDB, type SignBridgeDB } from "./db";
import type { SampleRecord } from "./types";

export type LibraryStatus = { state: "loading" } | { state: "ready" } | { state: "error"; message: string };

export interface LibrarySnapshot {
  status: LibraryStatus;
  /** Sorted by category (vocabulary order, then custom categories), then by position. */
  words: readonly WordRecord[];
  /**
   * The user's own recordings per word (words with none are left out). The rest of a word's
   * samplesCount are dataset recordings (the starter library or an imported dataset backup), told
   * apart by their ids (datasets/origin.ts). Counted in memory: nothing extra is stored.
   */
  personal: ReadonlyMap<string, number>;
  categories: readonly string[];
  language: string;
  languageName: string;
}

export interface WordInput {
  word: string;
  category: string;
  synonyms: string[];
  oneOrTwoHanded: Handedness;
  emoji: string | null;
}

export interface ImportSummary {
  mode: "merge" | "replace";
  wordsAdded: number;
  samplesAdded: number;
  samplesSkipped: number;
  modelsAdded: number;
  invalid: number;
}

export interface StorageInfo {
  usageMb: number | null;
  quotaMb: number | null;
  persisted: boolean | null;
}

/** A problem the user can fix (shown as-is in the UI). */
export class LibraryError extends Error {
  override name = "LibraryError";
}

export interface StarterSummary {
  version: number;
  samplesAdded: number;
  /** Starter words left out because the user deleted them. */
  wordsSkipped: number;
  /** False when the user already has their own trained model (it is kept). */
  modelInstalled: boolean;
}

const META_VOCABULARY = "vocabulary";
const META_DELETED = "deletedBuiltIns";
const META_STARTER = "starterVersion";
const MODEL_ID = "sign-classifier";

export class Library {
  private db: SignBridgeDB | null = null;
  private initPromise: Promise<void> | null = null;
  private readonly words = new Map<string, WordRecord>();
  /** See LibrarySnapshot.personal. */
  private personal = new Map<string, number>();
  private deletedBuiltIns = new Set<string>();
  private readonly listeners = new Set<() => void>();
  private snapshot: LibrarySnapshot;
  private persistenceRequested = false;

  constructor(
    private readonly vocabulary: VocabularyFile,
    private readonly dbName = DB_NAME,
    /** Tells other parts of the app (the recognition worker) what changed. */
    private readonly notify: (notice: LibraryNotice) => void = () => undefined,
  ) {
    this.snapshot = {
      status: { state: "loading" },
      words: [],
      personal: new Map(),
      categories: vocabulary.categories,
      language: vocabulary.language,
      languageName: vocabulary.languageName,
    };
  }

  // ------------------------------------------------------------------ state for React

  readonly getSnapshot = (): LibrarySnapshot => this.snapshot;

  readonly subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  getWord(id: string): WordRecord | undefined {
    return this.words.get(id);
  }

  /** Opens the database and adds the shipped vocabulary on first run. Safe to call repeatedly. */
  init(): Promise<void> {
    this.initPromise ??= this.open().catch((error: unknown) => {
      this.initPromise = null;
      const message =
        error instanceof Error && error.name === "InvalidStateError"
          ? "This browser window cannot store data (private/incognito mode?). Open SignBridge in a normal window."
          : `Could not open the word library: ${error instanceof Error ? error.message : String(error)}`;
      this.publish({ state: "error", message });
    });
    return this.initPromise;
  }

  private async open(): Promise<void> {
    const db = await openSignBridgeDB(this.dbName);
    this.db = db;
    const deleted = await db.get("meta", META_DELETED);
    this.deletedBuiltIns = new Set(Array.isArray(deleted?.value) ? (deleted.value as string[]) : []);
    const seeded = await db.get("meta", META_VOCABULARY);
    const seededVersion = typeof seeded?.value === "number" ? seeded.value : 0;
    if (seededVersion < this.vocabulary.version) await this.seed(db);
    for (const word of await db.getAll("words")) this.words.set(word.id, word);
    await this.countPersonal(db);
    this.publish({ state: "ready" });
  }

  /**
   * Counts the user's own recordings per word from the sample ids alone (a key cursor on the byWord
   * index: no recording data is read, nothing is written).
   */
  private async countPersonal(db: SignBridgeDB): Promise<void> {
    const counts = new Map<string, number>();
    let cursor = await db.transaction("samples").store.index("byWord").openKeyCursor();
    while (cursor) {
      const wordId = String(cursor.key);
      if (!isDatasetSample(String(cursor.primaryKey))) counts.set(wordId, (counts.get(wordId) ?? 0) + 1);
      cursor = await cursor.continue();
    }
    this.personal = counts;
  }

  private changePersonal(wordId: string, delta: 1 | -1): void {
    const next = (this.personal.get(wordId) ?? 0) + delta;
    if (next > 0) this.personal.set(wordId, next);
    else this.personal.delete(wordId);
  }

  /**
   * Adds shipped words that are missing (never overwrites the user's edits or recordings). A synonym
   * that a newer vocabulary gives to another shipped word ("mad" became its own sign in version 2) is
   * taken off the older stored word, so one English word never points to two signs.
   */
  private async seed(db: SignBridgeDB): Promise<void> {
    const tx = db.transaction(["words", "meta"], "readwrite");
    const store = tx.objectStore("words");
    const now = Date.now();
    const owner = new Map<string, string>();
    for (const entry of this.vocabulary.entries) {
      if (entry.category === "Alphabet") continue;
      for (const term of [entry.word, ...entry.synonyms]) owner.set(term.toLowerCase(), entry.id);
    }
    for (const [index, entry] of this.vocabulary.entries.entries()) {
      if (this.deletedBuiltIns.has(entry.id)) continue;
      const stored = await store.get(entry.id);
      if (stored) {
        const kept = stored.synonyms.filter((synonym) => (owner.get(synonym.toLowerCase()) ?? entry.id) === entry.id);
        if (stored.builtIn && kept.length !== stored.synonyms.length) await store.put({ ...stored, synonyms: kept });
        continue;
      }
      await store.put({
        ...entry,
        synonyms: [...entry.synonyms],
        samplesCount: 0,
        trained: false,
        emoji: null,
        builtIn: true,
        order: index,
        poorSamples: 0,
        twoHandSamples: 0,
        createdAt: now,
        updatedAt: now,
      });
    }
    await tx.objectStore("meta").put({ key: META_VOCABULARY, value: this.vocabulary.version });
    await tx.done;
  }

  private requireDb(): SignBridgeDB {
    if (!this.db) throw new LibraryError("The word library is not open yet.");
    return this.db;
  }

  private publish(status: LibraryStatus = this.snapshot.status): void {
    const categoryIndex = new Map(this.vocabulary.categories.map((category, index) => [category, index]));
    const categoryRank = (category: string) => categoryIndex.get(category) ?? this.vocabulary.categories.length;
    const words = [...this.words.values()].sort(
      (a, b) =>
        categoryRank(a.category) - categoryRank(b.category) ||
        a.category.localeCompare(b.category) ||
        a.order - b.order ||
        a.word.localeCompare(b.word),
    );
    const custom = [...new Set(words.map((word) => word.category))].filter((category) => !categoryIndex.has(category));
    this.snapshot = {
      ...this.snapshot,
      status,
      words,
      personal: new Map(this.personal),
      categories: [...this.vocabulary.categories, ...custom.sort()],
    };
    for (const listener of this.listeners) listener();
  }

  // ------------------------------------------------------------------ words

  /** Checks a word form; throws LibraryError with a message for the user. */
  validateWord(input: WordInput, ownId: string | null = null): WordInput {
    const word = input.word.trim().replace(/\s+/g, " ");
    const category = input.category.trim().replace(/\s+/g, " ");
    if (!word) throw new LibraryError("Type the word or phrase.");
    if (word.length > 60) throw new LibraryError("The word is too long (60 characters at most).");
    if (!category) throw new LibraryError("Choose or type a category.");
    if (category.length > 40) throw new LibraryError("The category name is too long (40 characters at most).");
    const own = word.toLowerCase();
    const synonyms = [...new Set(input.synonyms.map((s) => s.trim().replace(/\s+/g, " ")).filter(Boolean))].filter(
      (s) => s.toLowerCase() !== own,
    );
    if (synonyms.some((s) => s.length > 60)) throw new LibraryError("A synonym is too long (60 characters at most).");

    // Every word and synonym must point to one sign only, or Text → Sign would be ambiguous.
    for (const other of this.words.values()) {
      if (other.id === ownId || other.category === "Alphabet") continue;
      const terms = new Set([other.word.toLowerCase(), ...other.synonyms.map((s) => s.toLowerCase())]);
      if (terms.has(own)) throw new LibraryError(`“${word}” is already in the vocabulary (${other.word.toUpperCase()}).`);
      const clash = synonyms.find((s) => terms.has(s.toLowerCase()));
      if (clash) throw new LibraryError(`The synonym “${clash}” already belongs to ${other.word.toUpperCase()}.`);
    }
    const emoji = input.emoji?.trim() ? input.emoji.trim().slice(0, 8) : null;
    return { word, category, synonyms, oneOrTwoHanded: input.oneOrTwoHanded, emoji };
  }

  async addWord(input: WordInput): Promise<WordRecord> {
    const db = this.requireDb();
    const clean = this.validateWord(input);
    const base = slugify(clean.word) || "word";
    let id = base;
    for (let n = 2; this.words.has(id) || this.deletedBuiltIns.has(id); n += 1) id = `${base}-${n}`;
    const now = Date.now();
    const order = Math.max(0, ...[...this.words.values()].map((word) => word.order)) + 1;
    const record: WordRecord = {
      id,
      ...clean,
      samplesCount: 0,
      trained: false,
      builtIn: false,
      order,
      poorSamples: 0,
      twoHandSamples: 0,
      createdAt: now,
      updatedAt: now,
    };
    await db.put("words", record);
    this.words.set(id, record);
    this.publish();
    return record;
  }

  async updateWord(id: string, input: WordInput): Promise<WordRecord> {
    const db = this.requireDb();
    const existing = this.words.get(id);
    if (!existing) throw new LibraryError("That word no longer exists.");
    const clean = this.validateWord(input, id);
    const record: WordRecord = { ...existing, ...clean, updatedAt: Date.now() };
    await db.put("words", record);
    this.words.set(id, record);
    this.publish();
    return record;
  }

  /** Deletes a word and all its samples. Returns how many samples were deleted. */
  async deleteWord(id: string): Promise<number> {
    const db = this.requireDb();
    const word = this.words.get(id);
    if (!word) return 0;
    const tx = db.transaction(["words", "samples", "meta"], "readwrite");
    let deleted = 0;
    let cursor = await tx.objectStore("samples").index("byWord").openKeyCursor(IDBKeyRange.only(id));
    while (cursor) {
      await tx.objectStore("samples").delete(cursor.primaryKey);
      deleted += 1;
      cursor = await cursor.continue();
    }
    await tx.objectStore("words").delete(id);
    if (word.builtIn) {
      this.deletedBuiltIns.add(id);
      await tx.objectStore("meta").put({ key: META_DELETED, value: [...this.deletedBuiltIns] });
    }
    await tx.done;
    this.words.delete(id);
    this.personal.delete(id);
    this.publish();
    this.notify({ type: "word-deleted", wordId: id });
    return deleted;
  }

  /** Marks exactly these words as known by the current trained model. */
  async setTrained(wordIds: readonly string[]): Promise<void> {
    const db = this.requireDb();
    const trained = new Set(wordIds);
    const tx = db.transaction("words", "readwrite");
    for (const word of this.words.values()) {
      const value = trained.has(word.id);
      if (word.trained === value) continue;
      const updated = { ...word, trained: value };
      await tx.store.put(updated);
      this.words.set(word.id, updated);
    }
    await tx.done;
    this.publish();
  }

  // ------------------------------------------------------------------ samples

  async listSamples(wordId: string): Promise<SampleRecord[]> {
    const samples = await this.requireDb().getAllFromIndex("samples", "byWord", wordId);
    return samples.sort((a, b) => a.createdAt - b.createdAt);
  }

  async addSample(wordId: string, sample: FinalizedSample): Promise<SampleRecord> {
    const db = this.requireDb();
    if (!sample.accepted) throw new LibraryError("This recording was rejected and cannot be saved.");
    if (!this.words.has(wordId)) throw new LibraryError("That word no longer exists.");
    const record: SampleRecord = {
      id: crypto.randomUUID(),
      wordId,
      createdAt: Date.now(),
      layout: SAMPLE_LAYOUT_VERSION,
      stride: FRAME_STRIDE,
      frameCount: sample.frameCount,
      fps: sample.fps,
      width: sample.width,
      height: sample.height,
      durationMs: sample.durationMs,
      data: encodeFrames(sample.frames),
      quality: sample.quality,
    };
    const tx = db.transaction(["words", "samples"], "readwrite");
    const word = await tx.objectStore("words").get(wordId);
    if (!word) {
      tx.done.catch(() => undefined); // the abort below rejects `done`; nothing else to clean up
      tx.abort();
      throw new LibraryError("That word no longer exists.");
    }
    await tx.objectStore("samples").put(record);
    const updated = this.withSampleCounts(word, record, +1);
    await tx.objectStore("words").put(updated);
    await tx.done;
    this.words.set(wordId, updated);
    this.changePersonal(wordId, +1); // recorded here, so always the user's own
    this.publish();
    this.notify({ type: "samples", wordIds: [wordId] });
    void this.requestPersistence();
    return record;
  }

  async deleteSample(sampleId: string): Promise<void> {
    const db = this.requireDb();
    const tx = db.transaction(["words", "samples"], "readwrite");
    const sample = await tx.objectStore("samples").get(sampleId);
    if (!sample) {
      await tx.done;
      return;
    }
    await tx.objectStore("samples").delete(sampleId);
    const word = await tx.objectStore("words").get(sample.wordId);
    let updated: WordRecord | null = null;
    if (word) {
      updated = this.withSampleCounts(word, sample, -1);
      await tx.objectStore("words").put(updated);
    }
    await tx.done;
    if (!isDatasetSample(sampleId)) this.changePersonal(sample.wordId, -1);
    if (updated) {
      this.words.set(updated.id, updated);
      this.publish();
    }
    this.notify({ type: "samples", wordIds: [sample.wordId] });
  }

  private withSampleCounts(word: WordRecord, sample: SampleRecord, delta: 1 | -1): WordRecord {
    return {
      ...word,
      samplesCount: Math.max(0, word.samplesCount + delta),
      poorSamples: Math.max(0, word.poorSamples + (sample.quality.grade === "poor" ? delta : 0)),
      twoHandSamples: Math.max(0, word.twoHandSamples + (sample.quality.handsUsed === "two" ? delta : 0)),
      updatedAt: Date.now(),
    };
  }

  /** Recounts a word's sample counters from the samples themselves. */
  private async recount(db: SignBridgeDB, wordIds: Iterable<string>): Promise<void> {
    for (const id of wordIds) {
      const word = await db.get("words", id);
      if (!word) continue;
      const samples = await db.getAllFromIndex("samples", "byWord", id);
      const updated: WordRecord = {
        ...word,
        samplesCount: samples.length,
        poorSamples: samples.filter((s) => s.quality.grade === "poor").length,
        twoHandSamples: samples.filter((s) => s.quality.handsUsed === "two").length,
      };
      await db.put("words", updated);
    }
  }

  // ------------------------------------------------------------------ backup

  async exportBackup(): Promise<Blob> {
    const db = this.requireDb();
    const [words, samples, models] = await Promise.all([db.getAll("words"), db.getAll("samples"), db.getAll("models")]);
    return encodeBackup({
      createdAt: Date.now(),
      language: this.vocabulary.language,
      languageName: this.vocabulary.languageName,
      words,
      samples,
      models,
      deletedBuiltIns: [...this.deletedBuiltIns],
    });
  }

  /** Reads a backup file without changing anything (for the confirmation screen). */
  readBackup(file: Blob): Promise<BackupContent> {
    return decodeBackup(file);
  }

  /**
   * merge:   keeps everything here and adds what is new (words matched by id or by spelling;
   *          samples already present are skipped).
   * replace: deletes everything here first, then loads the backup.
   */
  async importBackup(content: BackupContent, mode: "merge" | "replace"): Promise<ImportSummary> {
    const db = this.requireDb();
    try {
      return await this.runImport(db, content, mode);
    } finally {
      // Success or failure, the in-memory cache must match what is really stored.
      const [words, deleted] = await Promise.all([db.getAll("words"), db.get("meta", META_DELETED)]);
      this.words.clear();
      for (const word of words) this.words.set(word.id, word);
      this.deletedBuiltIns = new Set(Array.isArray(deleted?.value) ? (deleted.value as string[]) : []);
      await this.countPersonal(db);
      this.publish();
      this.notify({ type: "reset" });
    }
  }

  private async runImport(db: SignBridgeDB, content: BackupContent, mode: "merge" | "replace"): Promise<ImportSummary> {
    const summary: ImportSummary = { mode, wordsAdded: 0, samplesAdded: 0, samplesSkipped: 0, modelsAdded: 0, invalid: content.skipped };
    const tx = db.transaction(["words", "samples", "models", "meta"], "readwrite");
    const wordsStore = tx.objectStore("words");
    const samplesStore = tx.objectStore("samples");
    const modelsStore = tx.objectStore("models");

    if (mode === "replace") {
      await Promise.all([wordsStore.clear(), samplesStore.clear(), modelsStore.clear()]);
      this.words.clear();
      this.deletedBuiltIns = new Set(content.deletedBuiltIns);
    }

    // Map each word in the file to a word here.
    const bySpelling = new Map([...this.words.values()].map((word) => [word.word.toLowerCase(), word.id]));
    const target = new Map<string, string>();
    let nextOrder = Math.max(0, ...[...this.words.values()].map((word) => word.order)) + 1;
    for (const word of content.words) {
      const existing = this.words.get(word.id)?.id ?? bySpelling.get(word.word.toLowerCase());
      if (existing) {
        target.set(word.id, existing);
        continue;
      }
      const record: WordRecord = { ...word, order: word.builtIn || mode === "replace" ? word.order : nextOrder++ };
      await wordsStore.put(record);
      this.words.set(record.id, record);
      bySpelling.set(record.word.toLowerCase(), record.id);
      target.set(word.id, record.id);
      summary.wordsAdded += 1;
    }

    const touched = new Set<string>();
    for (const sample of content.samples) {
      const wordId = target.get(sample.wordId);
      if (!wordId) {
        summary.invalid += 1;
        continue;
      }
      if (mode === "merge" && (await samplesStore.getKey(sample.id))) {
        summary.samplesSkipped += 1;
        continue;
      }
      await samplesStore.put({ ...sample, wordId });
      touched.add(wordId);
      summary.samplesAdded += 1;
    }
    for (const model of content.models) {
      if (mode === "merge" && (await modelsStore.getKey(model.id))) continue;
      await modelsStore.put(model);
      summary.modelsAdded += 1;
    }
    for (const id of content.deletedBuiltIns) this.deletedBuiltIns.add(id);
    await tx.objectStore("meta").put({ key: META_DELETED, value: [...this.deletedBuiltIns] });
    await tx.done;

    await this.recount(db, mode === "replace" ? [...this.words.keys()] : touched);
    return summary;
  }

  // ------------------------------------------------------------------ starter library

  /** Version of the starter library already added (0 = none yet). */
  async installedStarterVersion(): Promise<number> {
    const record = await this.requireDb().get("meta", META_STARTER);
    return typeof record?.value === "number" ? record.value : 0;
  }

  /**
   * Adds the starter library that ships with the app (dataset recordings and a pre-trained model), on
   * first launch or when a newer one ships. It never overwrites the user's data:
   *  - a word the user deleted stays deleted; a word that exists keeps the user's edits;
   *  - recordings are only added, never replaced (dataset ids cannot clash with the user's own);
   *  - the model goes in only if there is none yet or the one there is an older starter model, so a
   *    model the user trained is kept.
   */
  async installStarter(content: BackupContent, version: number): Promise<StarterSummary> {
    const db = this.requireDb();
    const summary: StarterSummary = { version, samplesAdded: 0, wordsSkipped: 0, modelInstalled: false };
    const model = content.models.find((m) => m.id === MODEL_ID);
    try {
      const tx = db.transaction(["words", "samples", "models", "meta"], "readwrite");
      const wordsStore = tx.objectStore("words");
      const samplesStore = tx.objectStore("samples");
      const bySpelling = new Map([...this.words.values()].map((word) => [word.word.toLowerCase(), word.id]));
      const target = new Map<string, string>();
      for (const word of content.words) {
        if (this.deletedBuiltIns.has(word.id)) {
          summary.wordsSkipped += 1;
          continue;
        }
        const existing = this.words.get(word.id)?.id ?? bySpelling.get(word.word.toLowerCase());
        if (existing) {
          target.set(word.id, existing);
          continue;
        }
        await wordsStore.put({ ...word, samplesCount: 0, poorSamples: 0, twoHandSamples: 0, trained: false });
        this.words.set(word.id, word);
        target.set(word.id, word.id);
      }
      const touched = new Set<string>();
      for (const sample of content.samples) {
        const wordId = target.get(sample.wordId);
        if (!wordId || (await samplesStore.getKey(sample.id))) continue;
        await samplesStore.put({ ...sample, wordId });
        touched.add(wordId);
        summary.samplesAdded += 1;
      }
      if (model) {
        const current = await tx.objectStore("models").get(MODEL_ID);
        const currentStarter = current?.meta.starter;
        // A model made for other features cannot be loaded by this version of the app: nothing is lost.
        const unusable = current !== undefined && current.meta.featureVersion !== model.meta.featureVersion;
        if (!current || unusable || (typeof currentStarter === "number" && currentStarter < version)) {
          await tx.objectStore("models").put({ ...model, meta: { ...model.meta, starter: version } });
          summary.modelInstalled = true;
        }
      }
      await tx.objectStore("meta").put({ key: META_STARTER, value: version });
      await tx.done;
      await this.recount(db, touched);
    } finally {
      this.words.clear();
      for (const word of await db.getAll("words")) this.words.set(word.id, word);
      await this.countPersonal(db);
    }
    if (summary.modelInstalled && model) {
      const classes = Array.isArray(model.meta.classes) ? (model.meta.classes as unknown[]).filter((c): c is string => typeof c === "string") : [];
      await this.setTrained(classes);
    }
    this.publish();
    this.notify({ type: "reset" });
    return summary;
  }

  /** The current vocabulary in the vocabulary.json format (with live samplesCount/trained). */
  exportVocabularyJson(): string {
    const entries = this.snapshot.words.map(({ id, word, category, synonyms, oneOrTwoHanded, samplesCount, trained }) => ({
      id,
      word,
      category,
      synonyms,
      oneOrTwoHanded,
      samplesCount,
      trained,
    }));
    return `${JSON.stringify(
      {
        format: "signbridge-vocabulary",
        version: this.vocabulary.version,
        language: this.vocabulary.language,
        languageName: this.vocabulary.languageName,
        categories: this.snapshot.categories,
        entries,
      },
      null,
      1,
    )}\n`;
  }

  // ------------------------------------------------------------------ storage

  /** Asks the browser not to clear the library under storage pressure (weeks of recordings!). */
  async requestPersistence(): Promise<boolean> {
    if (this.persistenceRequested || !navigator.storage?.persist) return false;
    this.persistenceRequested = true;
    try {
      return (await navigator.storage.persisted()) || (await navigator.storage.persist());
    } catch {
      return false;
    }
  }

  async storageInfo(): Promise<StorageInfo> {
    const info: StorageInfo = { usageMb: null, quotaMb: null, persisted: null };
    try {
      const estimate = await navigator.storage?.estimate?.();
      if (estimate?.usage !== undefined) info.usageMb = estimate.usage / (1024 * 1024);
      if (estimate?.quota !== undefined) info.quotaMb = estimate.quota / (1024 * 1024);
      if (navigator.storage?.persisted) info.persisted = await navigator.storage.persisted();
    } catch {
      // Not available in this browser: the info stays unknown.
    }
    return info;
  }
}
