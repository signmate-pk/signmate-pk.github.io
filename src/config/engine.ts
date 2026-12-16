/**
 * Every tuning number of the recognition engine, in one place (Stage 6, 2026-12-10). Each has a one-line
 * note: what it does and what it was measured on. The full measurements stay next to the code that uses
 * the number (named in the note), and in docs/PERSONAL-EVALUATION.md; docs/ENGINE.md describes the
 * whole pipeline.
 *
 * Changing a number here changes live recognition. Measure first, on the owner's backups (npm run
 * personal:eval, docs/ENGINE.md "Measuring"), and keep the note up to date.
 *
 * This file imports nothing at run time (types only), so every module can read it.
 */
import type { GroupWeights } from "../features/extract";
import type { SpeedPoint } from "../recognition/activity";
import type { NetworkWidths, TrainOptions } from "../recognition/model";
import type { SegmenterOptions } from "../recognition/segmenter";
import type { SignCoreOptions } from "../recognition/signCore";
import type { TemplatePolicy } from "../recognition/templatePolicy";

// ---------------------------------------------------------------------------------------------------
// Sign detection: where a sign starts and ends in the live stream (segmenter.ts, activity.ts)
// ---------------------------------------------------------------------------------------------------

/**
 * Start after 3 raised frames; end after 600 ms still once the hands moved 0.3 s, 1.6 s still before
 * that, or 140 ms after the hands drop. Live replay of the owner's 186 takes: 176 / 175 right, 0 wrong
 * (Stage 4 and Step 4; full history in segmenter.ts).
 */
export const DEFAULT_SEGMENTER: SegmenterOptions = {
  startFrames: 3,
  marginFrames: 3,
  minSignMs: 300,
  pauseMs: 600,
  dropMs: 140,
  maxSignMs: 3500,
  stillSpeed: 0.1,
  restartSpeed: 0.3,
  speculateMs: 100,
  moveMs: 300,
  holdMs: 1600,
};

/** Live recognition skips signs with fewer frames than this (segmenter.ts). */
export const MIN_SIGN_FRAMES = 6;

/** A hand this far below the chest (in shoulder widths) is resting, not signing (activity.ts). */
export const RAISED_LIMIT = 1.3;

/** Live detection follows the hand's centre, not the wrist: catches the YES nod (Stage 4, activity.ts). */
export const LIVE_SPEED_POINT: SpeedPoint = "hand";

/** Still frames at a sign's start and end are dropped before matching: live replay 39 → 93 of 123 (Stage 4, signCore.ts). */
export const DEFAULT_SIGN_CORE: SignCoreOptions = { stillSpeed: 0.1, marginFrames: 2, minMs: 300, speedPoint: "hand" };

/** End-of-sentence gesture: both open palms held this long (endGesture.ts). */
export const END_GESTURE_HOLD_MS = 550;

/** A finger counts as extended when its tip is this much further from the wrist than its knuckle (endGesture.ts). */
export const EXTENDED_RATIO = 1.6;

// ---------------------------------------------------------------------------------------------------
// Live recognition on the Translate screen (live.ts)
// ---------------------------------------------------------------------------------------------------

/** Raised hands that moved this recently keep the sentence open: 71–73 → 124–129 of ~135 pairs stayed in one sentence (Stage 5). */
export const SENTENCE_HOLD_MS = 1000;

/** A "?" sign begun with the hands still up is tried again without this share of its start: both words 58 → 125 of 150 pairs at a 1 s hold (plan B). */
export const LATE_START_SHARE = 0.25;

/** Best guesses while signing: one every this many ms (live.ts). */
export const PREVIEW_EVERY_MS = 300;

/** Best guesses start once the sign has this many frames (live.ts). */
export const MIN_PREVIEW_FRAMES = 10;

/** Fast sign-and-drop (fastDrop.ts) only for signs with both hands raised in this share of raised frames: two-handed takes 0.44–1 in every stand-in. */
export const FAST_DROP_BOTH_HANDS = 0.35;

/** Fast sign-and-drop: trailing frames going down this fast (shoulder widths a second) are the exit; signing moves at 0.1–0.5, a fast drop ≈ 5. Not tuned. */
export const EXIT_DOWN_SPEED = 1.0;

/** Fast sign-and-drop: the hands must have moved this long (ms). A two-handed pose held and dropped: 2 shown wrong (OPEN as CAR) without it, 0 with; no fast sign lost. */
export const FAST_DROP_MIN_MOVE_MS = 200;

/** A word is two-handed (knn.ts) when its own recordings show both hands in this share of frames (median): marks exactly the owner's 9 two-handed words. */
export const TWO_HANDED_WORD_SHARE = 0.5;

// ---------------------------------------------------------------------------------------------------
// Features: what is compared between two signs (extract.ts)
// ---------------------------------------------------------------------------------------------------

/**
 * Total weight of each feature group in the matcher. face 1.5 (was 0.5): outside signs shown 98 → 76
 * of 448; angles 1.0 (was 1.5): 55 → 48 of 1,353, nothing lost (plan A). History in extract.ts.
 */
export const DEFAULT_GROUP_WEIGHTS: Readonly<GroupWeights> = {
  present: 1.0,
  position: 1.6,
  face: 1.5,
  shape: 2.0,
  angles: 1.0,
  velocity: 0.5,
  palm: 0.8,
  between: 0.8,
};

/** The sign is also matched without its first 10 % and its last 10 %: 2 of these 3 cuts must agree (recognizer.ts). */
export const VARIANT_CUTS: readonly [number, number][] = [
  [0, 0],
  [0.1, 0],
  [0, 0.1],
];

// ---------------------------------------------------------------------------------------------------
// Few-shot matcher (knn.ts)
// ---------------------------------------------------------------------------------------------------

/** Recordings compared with full DTW after the cheap summary pre-filter (knn.ts). */
export const CANDIDATES = 48;

/** "Not a word" recordings compared with full DTW per sign (knn.ts). */
export const OUTSIDE_CANDIDATES = 12;

/** Distance scale before any calibration is possible (knn.ts). */
export const DEFAULT_REFERENCE = 0.5;

/** Recordings measured for calibration (beyond this, every n-th): every 2nd made the reference jump 38 % (knn.ts). */
export const MAX_CALIBRATION = 1500;

/** The library's "close enough" distance is this share of the typical distance: outside signs 65–67 → 44–45 of 464, at most 1 own recording lost (knn.ts). */
export const REFERENCE_SHARE = 0.85;

/** A word's own room: 3 of 4 of its recordings must have another this close: CAR 4 → 7 of 8 (Stage 4, knn.ts). */
export const WORD_SPREAD_QUANTILE = 0.75;

/** Own recordings a word needs (after leaving one out) for its own room (knn.ts). */
export const MIN_SPREAD_RECORDINGS = 3;

/** How far a new person's sign may be, in reference distances, and still count as close; chosen on held-out signers (docs/STEP-E-RESULTS.md). */
export const CLOSENESS_SCALE = 1;

// ---------------------------------------------------------------------------------------------------
// The owner's recordings against other people's (datasets/origin.ts, templatePolicy.ts)
// ---------------------------------------------------------------------------------------------------

/** A word with this many of the owner's own recordings is matched by those only (D1, origin.ts). */
export const PERSONAL_PRIORITY_MIN = 3;

/** Other people's recording distances × this: they win over the owner's own only when 15 % closer (origin.ts). */
export const DATASET_TEMPLATE_FACTOR = 1.15;

/** For a word with PERSONAL_PRIORITY_MIN own recordings, other people's distances × this (origin.ts). */
export const PERSONAL_PRIORITY_FACTOR = 1.5;

/** In Retrain, each of the owner's recordings is used this many times per epoch (D2 override, origin.ts). */
export const OWN_SAMPLE_REPEATS = 3;

/** personal-first: 118 of 123 of the owner's recordings right, against 67 with "weighted" (templatePolicy.ts). */
export const DEFAULT_TEMPLATE_POLICY: TemplatePolicy = "personal-first";

// ---------------------------------------------------------------------------------------------------
// Score and decision (combine.ts)
// ---------------------------------------------------------------------------------------------------

/** The default confidence a word needs (Settings slider): chosen on held-out signers for the 50 words (state/settings.ts). */
export const DEFAULT_THRESHOLD = 0.75;

/** Share of the 3 cuts (VARIANT_CUTS) that must name the same word: 2 of 3. */
export const MIN_AGREEMENT = 2 / 3;

/** The same word again within this time is an accidental repeat and is not added (live.ts). */
export const REPEAT_COOLDOWN_MS = 1000;

/** A word an in-app network voted on is accepted at the threshold × this: 116 of 123 right, 0 wrong (combine.ts). */
export const IN_APP_NETWORK_SHARE = 0.65;

/** A word scored by the matcher alone is accepted at the threshold × this; chosen on held-out signers (combine.ts). */
export const FEW_SHOT_THRESHOLD_SHARE = 0.65;

/** A word only other people recorded needs at least the threshold × this: outside signs 48 → 39 of 1,353; chosen by the owner (plan B, combine.ts). */
export const OTHERS_ONLY_SHARE = 0.78;

// ---------------------------------------------------------------------------------------------------
// Sentence (language/sentence.ts)
// ---------------------------------------------------------------------------------------------------

/** The default pause without signing that closes a sentence (Settings, state/settings.ts). */
export const DEFAULT_SENTENCE_PAUSE_MS = 1500;

// ---------------------------------------------------------------------------------------------------
// Retrain: the sequence network trained in the app (model.ts)
// ---------------------------------------------------------------------------------------------------

/** Layer widths: [per-frame projection, first temporal layer, second temporal layer] (model.ts). */
export const DEFAULT_WIDTHS: NetworkWidths = [48, 64, 64];

/** Retrain's training run; augmentation set 2 measured no better than set 1 (2026-12-09 and plan A, model.ts). */
export const DEFAULT_TRAIN_OPTIONS: TrainOptions = {
  maxEpochs: 60,
  minEpochs: 20,
  batchSize: 32,
  patience: 10,
  seed: 42,
  mirrorProbability: 0.3,
  labelSmoothing: 0.1,
  augmentation: 1,
};

// ---------------------------------------------------------------------------------------------------
// Speech (language/speechSession.ts: speech input; language/speech.ts: speaking aloud)
// ---------------------------------------------------------------------------------------------------

/** Speech input: silent restarts per press when nothing was heard yet (speechSession.ts). */
export const MAX_RESTARTS = 2;

/** Speech input: pause before a restart; the service refuses a start right after it ended (speechSession.ts). */
export const RESTART_DELAY_MS = 300;

/** Speaking aloud: longest chunk spoken as one utterance, in characters; Chrome may stop long ones (speech.ts). */
export const MAX_CHUNK = 180;

/** Speaking aloud: a chunk that has not started after this long is retried once (speech.ts). */
export const START_TIMEOUT_MS = 2500;

/** Speaking aloud: slow pace for the end watchdog, characters per second at rate 1 (speech.ts). */
export const CHARS_PER_SECOND = 8;

/** Speaking aloud: margin added to the end watchdog (speech.ts). */
export const END_MARGIN_MS = 4000;
