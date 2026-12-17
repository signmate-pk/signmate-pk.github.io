/**
 * Letters mode (Translate or Conversation → Letters): fingerspelled letters A–Z, recognized apart from
 * the words. Letters were taken out of the word vocabulary because every extra sign takes probability
 * from the right word and letters have look-alike words (P and PEN; docs/ACTIVE-VOCABULARY.md). So
 * letters get a matcher of their own, and the user switches between the two (the owner's choice,
 * 2026-12-17).
 *
 * A letter is a handshape held still, and most letter recordings are still pictures: the same frame
 * repeated PICTURE_HOLD_FRAMES times (datasets/sources.ts). The word matcher compares a sign's moving
 * core (signCore.ts), which for a live letter is mostly the hand arriving. A letter is compared by its
 * held part instead: the longest stretch where a raised hand is still, measured with the same still speed
 * the segmenter uses to end a sign. Its recordings (pictures and the user's own takes) are trimmed the
 * same way, so both sides show the held handshape.
 *
 * J and Z are letters drawn in the air (MOTION_LETTERS). They have no shippable recordings
 * (docs/FINAL-REPORT.md): the user records them in the Training Studio. They are matched by their
 * movement, the sign's core, as words are. Each sign is searched twice in the same index: its held
 * part against the still letters, its core against J and Z. Both searches give DTW distances to
 * recordings in the same library, so their words are merged on those distances (rankLetterSign).
 * The owner chose this (2026-12-17) over making J and Z from the I and D pictures: HANDOFF.md asks
 * not to invent data for letters that cannot be sourced.
 */
import { DEFAULT_SEGMENTER } from "../config/engine";
import { extractFeatures } from "../features/extract";
import { mirrorSequence, type Sequence } from "../features/sequence";
import { ActivityTracker, activityFrameOf, emptyActivityFrame } from "./activity";
import { combineScores } from "./combine";
import { softmaxOfDistances, type KnnIndex, type KnnResult } from "./knn";
import type { Ranking } from "./recognizer";
import { signCore, sliceSequence } from "./signCore";

/** Every fingerspelling letter, A–Z (vocabulary.json ids). */
export const LETTER_IDS: readonly string[] = Array.from({ length: 26 }, (_, i) => `letter-${String.fromCharCode(97 + i)}`);

/** Whether a word id is one of the fingerspelling letters (letter-a … letter-z, vocabulary.json). */
export function isLetterId(wordId: string): boolean {
  return /^letter-[a-z]$/.test(wordId);
}

/** Letters drawn in the air: J (the I handshape hooks down) and Z (the index finger draws a Z). */
export const MOTION_LETTERS: ReadonlySet<string> = new Set(["letter-j", "letter-z"]);

export function isMotionLetter(wordId: string): boolean {
  return MOTION_LETTERS.has(wordId);
}

/** What a letter's recording is matched by: J and Z by their movement, every other letter by its held handshape. */
export function letterPart(wordId: string, sequence: Sequence): Sequence {
  return isMotionLetter(wordId) ? signCore(sequence) : heldPart(sequence);
}

/** A held stretch shorter than this (about 130 ms at 30 fps) is not trusted: the sign's core is used. */
export const MIN_HELD_FRAMES = 4;

/** [first, last] frame of the longest held stretch (the later one on a tie), or null when none is long enough. */
export function heldRange(sequence: Sequence, stillSpeed: number = DEFAULT_SEGMENTER.stillSpeed): [number, number] | null {
  const n = sequence.frameCount;
  if (n < MIN_HELD_FRAMES) return null;
  const aspect = sequence.height > 0 ? sequence.width / sequence.height : 16 / 9;
  // The same smoothed hand speed and "raised" rule as the segmenter (activity.ts).
  const tracker = new ActivityTracker();
  const scratch = emptyActivityFrame();
  let best: [number, number] | null = null;
  let start = -1;
  for (let i = 0; i <= n; i += 1) {
    let held = false;
    if (i < n) {
      const sample = tracker.step(activityFrameOf(sequence.frames, i, aspect, scratch));
      held = sample.raised > 0 && sample.speed < stillSpeed;
    }
    if (held) {
      if (start < 0) start = i;
    } else if (start >= 0) {
      if (!best || i - 1 - start >= best[1] - best[0]) best = [start, i - 1];
      start = -1;
    }
  }
  return best && best[1] - best[0] + 1 >= MIN_HELD_FRAMES ? best : null;
}

/** The held part of a sign or recording (see the file comment), or its core when nothing was held. */
export function heldPart(sequence: Sequence): Sequence {
  const range = heldRange(sequence);
  if (!range) return signCore(sequence);
  return range[0] === 0 && range[1] === sequence.frameCount - 1 ? sequence : sliceSequence(sequence, range[0], range[1]);
}

/**
 * Two searches of the same index as one result: the still letters (held part) and the moving ones
 * (core). Probabilities are worked out again over all of their distances, as one search would.
 */
export function mergeLetterResults(still: KnnResult, moving: KnnResult): KnnResult {
  const words = [...still.words, ...moving.words].sort((a, b) => a.distance - b.distance);
  const probabilities = softmaxOfDistances(
    words.map((word) => word.distance),
    still.reference,
  );
  return { words: words.map((word, i) => ({ ...word, probability: probabilities[i] })), reference: still.reference };
}

/**
 * A J or Z whose movement is this close to its recordings (closeness 1: like a normal repetition of
 * them) decides the sign: J ends in the I handshape, so its held end alone looks like an I, and a still
 * letter has no such movement. A still letter's movement is only the hand arriving, which is not drawn
 * like a J or Z. Checked on synthetic signs (letters.test.ts), not yet on live ones.
 */
export const DRAWN_CLOSENESS = 1;

/**
 * Ranks the letters for one sign (Letters mode, few-shot only): the held part against the still
 * letters and, when J or Z has recordings, the core against them (see DRAWN_CLOSENESS).
 *
 * Letters use the whole sign, not the three boundary cuts words use (VARIANT_CUTS, recognizer.ts).
 * Cutting a held handshape changes nothing, so the cuts never added anything for the still letters,
 * while cutting only the live side of a J or Z (the recordings stay whole) made the movement look
 * further from its recordings than the held end was from the I. `variants` is accepted for the
 * worker's interface; agreement is 1.
 */
export function rankLetterSign(context: { index: KnnIndex; mirrored: boolean }, sign: Sequence, _variants?: boolean): Ranking {
  const started = performance.now();
  const { index, mirrored } = context;
  const queries = (sequence: Sequence) => {
    const features = extractFeatures(sequence);
    return mirrored ? [features, extractFeatures(mirrorSequence(sequence))] : [features];
  };
  const still = index.classify(queries(heldPart(sign)), undefined, (wordId) => !isMotionLetter(wordId));
  const moving = [...MOTION_LETTERS].some((wordId) => index.hasWord(wordId)) ? index.classify(queries(signCore(sign)), undefined, isMotionLetter) : null;
  const drawn = moving !== null && moving.words.some((word) => word.closeness >= DRAWN_CLOSENESS);
  const result = moving === null ? still : drawn ? moving : mergeLetterResults(still, moving);
  return { ranked: combineScores(result, null, 0), agreement: 1, ms: performance.now() - started, windows: 1, usedNetwork: false };
}
