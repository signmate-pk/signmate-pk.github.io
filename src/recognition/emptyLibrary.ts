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
  why: "SignBridge recognizes a sign by comparing it with recorded examples. This browser has none, so it cannot recognize anything yet.",
  steps: [
    "Load a sign library: open the Training Studio, choose Import, pick a .signbridge file, then Merge.",
    "Or record your own: 3 to 5 samples per word in the Training Studio.",
  ],
};

/** The notice to show, or null when there is nothing to warn about (still loading, failed, or signs exist). */
export function emptyLibraryNotice(status: Pick<RecognizerStatus, "state" | "templates">): EmptyLibraryNotice | null {
  return status.state === "ready" && status.templates === 0 ? EMPTY_LIBRARY_NOTICE : null;
}
