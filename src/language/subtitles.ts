/**
 * Second-language subtitles from an offline dictionary (Urdu). Word by word in sign order: a faithful
 * gloss of what was signed, not a full translation; words outside the dictionary (names, custom words)
 * stay as they are.
 */
import urdu from "../data/urdu.json";

export type SubtitleLanguage = "off" | "ur";

const URDU = urdu as Record<string, string>;

export function urduFor(wordId: string): string | null {
  if (wordId.startsWith("_")) return null;
  return URDU[wordId] ?? null;
}

/** Urdu word-by-word subtitle for signed words; unknown words are kept as written. */
export function urduSubtitle(words: readonly { wordId: string; word: string }[]): string {
  return words.map((word) => urduFor(word.wordId) ?? word.word).join(" ");
}
