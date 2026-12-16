/** Vocabulary data model shared by storage, the Training Studio and (later) recognition. */

export type Handedness = "one" | "two";

/** Where training data for a Basic ASL entry comes from (see `dataSources` in vocabulary.json). */
export type DataSourceId = "asl-signs-rerun" | "mendeley-asl-alphabet" | "wlasl" | "own-recording";

/** One entry of src/data/vocabulary.json (the shipped starting vocabulary). */
export interface VocabularyEntry {
  id: string;
  word: string;
  category: string;
  synonyms: string[];
  oneOrTwoHanded: Handedness;
  samplesCount: number;
  trained: boolean;
  /** Present on the Basic ASL set only. Read it from the shipped file (src/vocabulary/basic.ts), not from stored words. */
  basic?: { sources: string[] };
}

export interface DataSourceInfo {
  name: string;
  licence: string;
  /** May ship inside the app (false = local training and testing only). */
  shippable: boolean;
}

export interface VocabularyFile {
  format: "signbridge-vocabulary";
  version: number;
  language: string;
  languageName: string;
  categories: string[];
  entries: VocabularyEntry[];
  dataSources?: Record<string, DataSourceInfo>;
}

/** A word as stored in IndexedDB (vocabulary entry + app bookkeeping). */
export interface WordRecord extends VocabularyEntry {
  emoji: string | null;
  /** Shipped with the app (false = added by the user). */
  builtIn: boolean;
  /** Sort position inside its category. */
  order: number;
  /** Samples graded "poor" by the quality check. */
  poorSamples: number;
  /** Samples in which both hands were used. */
  twoHandSamples: number;
  createdAt: number;
  updatedAt: number;
}

/** Fingerspelling letters and numbers are static handshapes: little movement is expected. */
export const STATIC_CATEGORIES: ReadonlySet<string> = new Set(["Alphabet", "Numbers"]);

export type WordStatus = "new" | "recording" | "ready" | "trained";

export function wordStatus(word: WordRecord, target: number): WordStatus {
  if (word.trained) return "trained";
  if (word.samplesCount >= target) return "ready";
  if (word.samplesCount > 0) return "recording";
  return "new";
}

/** Weak = has samples, but too few to learn from or too many poor ones. Flagged red in the studio. */
export function isWeak(word: WordRecord): boolean {
  if (word.samplesCount === 0) return false;
  return word.samplesCount < 3 || word.poorSamples * 3 > word.samplesCount;
}

/**
 * Handedness measured from the recordings (null until 3 samples exist). Used to suggest correcting
 * the vocabulary's starting hint.
 */
export function measuredHandedness(word: WordRecord): Handedness | null {
  if (word.samplesCount < 3) return null;
  return word.twoHandSamples / word.samplesCount >= 0.6 ? "two" : "one";
}

export function slugify(text: string): string {
  return text
    .toLowerCase()
    .replace(/'/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "");
}
