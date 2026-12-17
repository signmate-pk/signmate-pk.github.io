/**
 * What the Translate screen says when the recognizer is running but has no signs to compare with.
 * Without this, a fresh browser would look broken: every sign would end as "?" with no reason given.
 * Pure (unit-tested); the card renders it.
 */
import type { RecognizerStatus } from "./protocol";

export interface EmptyLibraryNotice {
  title: string;
  why: string;
  /** Ways to get signs in, most useful first. */
  steps: readonly string[];
}

export const EMPTY_LIBRARY_NOTICE: EmptyLibraryNotice = {
  title: "No signs loaded yet",
  why: "SignMate recognizes a sign by comparing it with recorded examples. This browser has none, so it cannot recognize anything yet.",
  steps: [
    "Load a sign library: open the Training Studio, choose Import, pick a .signbridge file, then Merge.",
    "Or record your own: 3 to 5 samples per word in the Training Studio.",
  ],
};

/** The notice to show, or null when there is nothing to warn about (still loading, failed, or signs exist). */
export function emptyLibraryNotice(status: Pick<RecognizerStatus, "state" | "templates">): EmptyLibraryNotice | null {
  return status.state === "ready" && status.templates === 0 ? EMPTY_LIBRARY_NOTICE : null;
}

/** Letters mode (letters.ts) with no letter recordings: no letter could ever be recognized. */
export const EMPTY_LETTERS_NOTICE: EmptyLibraryNotice = {
  title: "No letters loaded yet",
  why: "Letters mode compares the handshape you hold with recorded letters. This browser has none, so it cannot recognize a letter yet.",
  steps: [
    "Load a sign library with letters: open the Training Studio, choose Import, pick a .signbridge file, then Merge.",
    "Or record the letters yourself: 3 to 5 samples of each in the Training Studio (Alphabet).",
  ],
};

/** The notice for Letters mode, or null when letters are loaded (or still loading, or failed). */
export function emptyLettersNotice(status: Pick<RecognizerStatus, "state" | "letterTemplates">): EmptyLibraryNotice | null {
  return status.state === "ready" && status.letterTemplates === 0 ? EMPTY_LETTERS_NOTICE : null;
}
