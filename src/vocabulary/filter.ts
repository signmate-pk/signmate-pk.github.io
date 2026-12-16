/** Word list filtering for the Training Studio (pure, unit-tested). */
import { isActiveWord } from "./active";
import { hasShippableData, isBasic, needsOwnRecording } from "./basic";
import { isWeak, wordStatus, type WordRecord } from "./types";

export type StatusFilter = "all" | "new" | "recording" | "ready" | "weak";

/**
 * all words; the active words live translation recognizes; the Basic ASL set; the words only the
 * user's own recordings can cover (see mustRecordYourself).
 */
export type SetFilter = "all" | "active" | "basic" | "record";

/**
 * The user has to record this word: no dataset covers it well enough (Z, J), or it is an active word
 * with no shipped data (HELP, NAME), which live translation can only learn from the user.
 */
export function mustRecordYourself(id: string): boolean {
  return needsOwnRecording(id) || (isActiveWord(id) && !hasShippableData(id));
}

export interface WordFilter {
  query: string;
  /** "all" or a category name. */
  category: string;
  status: StatusFilter;
  set: SetFilter;
}

export const DEFAULT_FILTER: WordFilter = { query: "", category: "all", status: "all", set: "all" };

export function filterWords(words: readonly WordRecord[], filter: WordFilter, target: number): WordRecord[] {
  const query = filter.query.trim().toLowerCase();
  return words.filter((word) => {
    if (filter.set === "active" && !isActiveWord(word.id)) return false;
    if (filter.set === "basic" && !isBasic(word.id)) return false;
    if (filter.set === "record" && !mustRecordYourself(word.id)) return false;
    if (filter.category !== "all" && word.category !== filter.category) return false;
    if (filter.status === "weak" && !isWeak(word)) return false;
    if (filter.status !== "all" && filter.status !== "weak") {
      const status = wordStatus(word, target);
      // "ready" also includes trained words (they have enough samples too).
      if (filter.status === "ready" ? status !== "ready" && status !== "trained" : status !== filter.status) return false;
    }
    if (!query) return true;
    return word.word.toLowerCase().includes(query) || word.synonyms.some((synonym) => synonym.toLowerCase().includes(query));
  });
}

export interface StudioStats {
  total: number;
  ready: number;
  trained: number;
  samples: number;
  weak: number;
  started: number;
}

export function studioStats(words: readonly WordRecord[], target: number): StudioStats {
  const stats: StudioStats = { total: words.length, ready: 0, trained: 0, samples: 0, weak: 0, started: 0 };
  for (const word of words) {
    stats.samples += word.samplesCount;
    if (word.samplesCount >= target) stats.ready += 1;
    if (word.trained) stats.trained += 1;
    if (isWeak(word)) stats.weak += 1;
    if (word.samplesCount > 0) stats.started += 1;
  }
  return stats;
}
