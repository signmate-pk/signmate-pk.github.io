/**
 * Where a stored sample came from. Dataset recordings (the starter library, or an imported dataset
 * backup) keep their dataset id; the user's own recordings get a random UUID. The user's own count
 * more: in the few-shot matcher a dataset recording must be clearly closer to win, and in Retrain
 * each own recording is used several times.
 */
import { DATASET_TEMPLATE_FACTOR, OWN_SAMPLE_REPEATS, PERSONAL_PRIORITY_FACTOR, PERSONAL_PRIORITY_MIN } from "../config/engine";

/** Id prefixes of dataset samples (scripts/build-dataset.mjs, scripts/import-asl-signs.mjs). */
export const DATASET_ID_PREFIXES: readonly string[] = ["asl-signs-", "mendeley-", "wlasl-"];

export function isDatasetSample(sampleId: string): boolean {
  return DATASET_ID_PREFIXES.some((prefix) => sampleId.startsWith(prefix));
}

/*
 * The numbers below live in config/engine.ts.
 *  - DATASET_TEMPLATE_FACTOR: a dataset recording's distance is multiplied by this in the few-shot
 *    matcher: it wins over one of the user's own recordings only when it is more than 15 % closer.
 *  - OWN_SAMPLE_REPEATS: in Retrain, each of the user's own recordings is used this many times per epoch.
 *  - PERSONAL_PRIORITY_MIN: a word with at least this many of the user's own recordings is matched
 *    mainly by those.
 *  - PERSONAL_PRIORITY_FACTOR: factor for the dataset recordings of such a word: a starter clip of it
 *    wins over the user's own recordings only when it is clearly (a third) closer. In the
 *    own-recordings simulation on held-out signers (docs/STEP-E-RESULTS.md), ×1.5 against ×1.15 for
 *    every dataset recording changed top-1 by less than 1 point and showed about 1 point more signs,
 *    with slightly fewer outside signs.
 */
export { DATASET_TEMPLATE_FACTOR, OWN_SAMPLE_REPEATS, PERSONAL_PRIORITY_FACTOR, PERSONAL_PRIORITY_MIN };

/** The user's own recordings among a word's samples (dataset ids are told apart by their prefix). */
export function countPersonal(sampleIds: Iterable<string>): number {
  let count = 0;
  for (const id of sampleIds) if (!isDatasetSample(id)) count += 1;
  return count;
}

/**
 * The few-shot distance factor of one recording: 1 for the user's own; for a dataset recording 1.15,
 * or 1.5 when its word has PERSONAL_PRIORITY_MIN or more of the user's own recordings.
 */
export function templateFactor(sampleId: string, personalForWord = 0): number {
  if (!isDatasetSample(sampleId)) return 1;
  return personalForWord >= PERSONAL_PRIORITY_MIN ? PERSONAL_PRIORITY_FACTOR : DATASET_TEMPLATE_FACTOR;
}
