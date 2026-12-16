/**
 * The Basic ASL set: the everyday words SignBridge is trained and measured on (they have real
 * training data), plus numbers 1–10 and the letters A–Z. Flagged in src/data/vocabulary.json by
 * scripts/build-vocabulary.mjs.
 *
 * Being in the set never makes a word recognizable by itself: a word is recognized only when the
 * library has samples of it or a trained model knows it (`hasData`). The set says which words the
 * starter data covers, and which ones the user has to record (Z has no dataset at all).
 *
 * Read from the shipped file, not from stored words: words stored by an older version have no flag.
 */
import vocabulary from "../data/vocabulary.json";
import type { DataSourceId, DataSourceInfo, WordRecord } from "./types";

const DATA_SOURCES: Readonly<Record<string, DataSourceInfo>> = vocabulary.dataSources;

const SOURCES = new Map<string, readonly DataSourceId[]>(
  vocabulary.entries.flatMap((entry) => ("basic" in entry && entry.basic ? [[entry.id, entry.basic.sources as DataSourceId[]] as const] : [])),
);

/** Ids of the Basic ASL entries. */
export const BASIC_IDS: ReadonlySet<string> = new Set(SOURCES.keys());

export function isBasic(id: string): boolean {
  return SOURCES.has(id);
}

/** Where a Basic ASL entry's training data comes from (empty for words outside the set). */
export function basicSources(id: string): readonly DataSourceId[] {
  return SOURCES.get(id) ?? [];
}

/** Data that may ship inside the app exists for this entry (CC0 / CC BY datasets). */
export function hasShippableData(id: string): boolean {
  return basicSources(id).some((source) => source !== "own-recording" && DATA_SOURCES[source]?.shippable === true);
}

/** No dataset has this entry: only the user's own recordings can teach it (letter Z). */
export function onlyOwnRecording(id: string): boolean {
  const sources = basicSources(id);
  return sources.length > 0 && sources.every((source) => source === "own-recording");
}

/** The user should record this Basic ASL entry: no dataset has it, or the dataset has too few clips (J). */
export function needsOwnRecording(id: string): boolean {
  return basicSources(id).includes("own-recording");
}

/** A word can be recognized only with samples to compare with, or a trained model that knows it. */
export function hasData(word: Pick<WordRecord, "samplesCount" | "trained">): boolean {
  return word.samplesCount > 0 || word.trained;
}
