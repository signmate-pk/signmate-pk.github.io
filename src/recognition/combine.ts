/**
 * Hybrid scoring and the final decision. Pure functions (unit-tested).
 *
 * score(word) = [ w · P_network(word) + (1 − w) · P_fewshot(word) ] × closeness(word)
 *
 *  - P_fewshot: how strongly the nearest recordings point to the word (works from the first samples).
 *  - P_network: the trained sequence network (only for words it was trained on).
 *  - w is chosen on held-out signers for the pre-trained network; for one trained in the app it grows
 *    with the network's measured validation accuracy (blendWeight).
 *  - closeness gates everything: a movement unlike ANY recording (scratching, waving) scores low even
 *    if the network is overconfident, so it shows "?" instead of a wrong word.
 */
import { FEW_SHOT_THRESHOLD_SHARE, IN_APP_NETWORK_SHARE, OTHERS_ONLY_SHARE } from "../config/engine";
import type { KnnResult } from "./knn";

export interface WordScore {
  wordId: string;
  /** Final combined confidence, 0..1. */
  score: number;
  fewShot: number;
  network: number | null;
  closeness: number;
  /**
   * The word's bar is the Settings threshold times this share (absent = 1). Set for words a network
   * trained in the app voted on (IN_APP_NETWORK_SHARE).
   */
  barShare?: number;
  /** Matched by other people's recordings only (knn.ts): its bar is at least OTHERS_ONLY_SHARE. */
  othersOnly?: true;
  /** A two-handed word of the user's own (knn.ts): the fast sign-and-drop retry may show it (fastDrop.ts). */
  twoHanded?: true;
}

/**
 * How much to trust the network, from its measured accuracy AND how much evidence that measurement
 * has: 100 % on a single held-out sample proves little, so a small library leans on few-shot matching.
 */
export function networkWeight(validationAccuracy: number | null, validationCount = 0): number {
  if (validationAccuracy === null || validationCount === 0) return 0.15;
  const earned = Math.min(0.6, Math.max(0.2, (validationAccuracy - 0.5) * 1.2));
  const evidence = Math.min(1, validationCount / 20);
  return 0.1 + (earned - 0.1) * evidence;
}

/**
 * The weight used for a network: the one chosen on held-out signers when the training tool measured
 * it (the starter library's network), else worked out from validation accuracy. Measured in fold 1
 * (STEP-E-RESULTS): at 61 % validation accuracy the formula gives 0.2, and the words came out at
 * 51.7 % first guesses against 60.1 % for the network alone.
 */
export function blendWeight(
  classifier: { networkWeight: number | null; validationAccuracy: number | null; validationCount: number } | null,
): number {
  if (!classifier) return networkWeight(null);
  return classifier.networkWeight ?? networkWeight(classifier.validationAccuracy, classifier.validationCount);
}

/**
 * A network trained in the app (on the user's recordings, plus the starter recordings) gives softer
 * scores than the starter network, which was tuned on held-out signers. A word it voted on is accepted
 * at the Settings threshold times this share; for example 0.75 works as 0.4875. This is the same share
 * as a word scored by the few-shot matcher alone (FEW_SHOT_THRESHOLD_SHARE).
 *
 * Measured on the owner's recordings (2026-12-09, threshold 0.75, 3-fold: a network trained per fold
 * on all recordings, as Retrain does, weight 0.5 to 0.65, personal-first matcher with the "not a word"
 * guard). Of the owner's 123 recordings, 116 were shown right and 0 wrong at share 0.65, against 110
 * to 112 at 0.8 and 98 to 100 at 1. Signs outside the vocabulary shown as a word were 24 to 28 of 464
 * at 0.65, 10 to 11 at 0.8 and 5 at 1. Starter recordings shown wrong were 1 to 2 of 324 at 0.65.
 * Without a retrained network the figures were 117, 98 and 18. Training is not exactly repeatable
 * between runs, so expect differences of about 2. (IN_APP_NETWORK_SHARE, in config/engine.ts.)
 */
export { IN_APP_NETWORK_SHARE };

/** The bar share for words a network voted on (IN_APP_NETWORK_SHARE); 1 for the starter network. */
export function networkBarShare(classifier: { starter: number | null } | null): number {
  return classifier && classifier.starter === null ? IN_APP_NETWORK_SHARE : 1;
}

/** `barShare` is given to the words the network voted on (networkBarShare; 1 = the plain threshold). */
export function combineScores(knn: KnnResult, network: ReadonlyMap<string, number> | null, weight: number, barShare = 1): WordScore[] {
  const scores: WordScore[] = [];
  const seen = new Set<string>();
  const share = barShare === 1 ? {} : { barShare };
  for (const entry of knn.words) {
    seen.add(entry.wordId);
    const net = network?.get(entry.wordId);
    const mixed = net === undefined ? entry.probability : weight * net + (1 - weight) * entry.probability;
    scores.push({
      wordId: entry.wordId,
      score: mixed * entry.closeness,
      fewShot: entry.probability,
      network: net ?? null,
      closeness: entry.closeness,
      ...(net === undefined ? {} : share),
      ...(entry.othersOnly ? { othersOnly: true as const } : {}),
      ...(entry.twoHanded ? { twoHanded: true as const } : {}),
    });
  }
  // Words the network likes but the pre-filter skipped: the network alone, damped (no close recording found).
  if (network) {
    for (const [wordId, probability] of network) {
      if (seen.has(wordId) || probability < 0.2) continue;
      scores.push({ wordId, score: weight * probability * 0.5, fewShot: 0, network: probability, closeness: 0, ...share });
    }
  }
  return scores.sort((a, b) => b.score - a.score);
}

/**
 * "Not a word" examples: when the user's own recording of a sign OUTSIDE the vocabulary (a letter, a
 * word not matched while signing) is closer to the sign than a word's closest recording, that word's
 * score is multiplied by (outside distance / word distance), so the sign comes out as "?" unless the
 * word is still clearly the better match. Measured on the owner's recordings (2026-12-09): the
 * letters B and A were shown as "hello" and "yes" in 5 of 16 tests without it, 0 with it; 1 of 123
 * recordings of the owner's words went from right to "?".
 */
export function penalizeOutside(scores: WordScore[], knn: KnnResult, outside: { distance: number } | null): WordScore[] {
  if (!outside) return scores;
  const distances = new Map(knn.words.map((entry) => [entry.wordId, entry.distance]));
  return scores
    .map((entry) => {
      const distance = distances.get(entry.wordId);
      return distance !== undefined && outside.distance < distance ? { ...entry, score: entry.score * (outside.distance / distance) } : entry;
    })
    .sort((a, b) => b.score - a.score);
}

/**
 * Averages the rankings of several slightly different cuts of the same sign. `agreement` is the share
 * of cuts whose best word equals the overall best word (the stability check).
 */
export function aggregateVariants(variants: WordScore[][]): { ranked: WordScore[]; agreement: number } {
  const usable = variants.filter((list) => list.length > 0);
  if (usable.length === 0) return { ranked: [], agreement: 0 };
  const sums = new Map<string, WordScore>();
  for (const list of usable) {
    for (const entry of list) {
      const current = sums.get(entry.wordId);
      if (current) {
        current.score += entry.score;
        current.fewShot += entry.fewShot;
        current.closeness += entry.closeness;
        current.network = entry.network === null ? current.network : (current.network ?? 0) + entry.network;
      } else {
        sums.set(entry.wordId, { ...entry });
      }
    }
  }
  const n = usable.length;
  const ranked = [...sums.values()]
    .map((entry) => ({
      ...entry,
      score: entry.score / n,
      fewShot: entry.fewShot / n,
      closeness: entry.closeness / n,
      network: entry.network === null ? null : entry.network / n,
    }))
    .sort((a, b) => b.score - a.score);
  const best = ranked[0]?.wordId;
  const agreement = usable.filter((list) => list[0]?.wordId === best).length / n;
  return { ranked, agreement };
}

export type Decision =
  | { kind: "accepted"; wordId: string; confidence: number; top: WordScore[] }
  | { kind: "unsure"; confidence: number; top: WordScore[]; reason: "low-confidence" | "unstable" | "no-match" }
  | { kind: "repeat"; wordId: string; confidence: number; top: WordScore[] };

/**
 * A word scored by the few-shot matcher alone has no network share in its score, so its scores are
 * lower: a word the network was not trained on (one the user recorded and has not retrained yet), or,
 * in the Accuracy Test, a recording the network trained on. Its bar is this share of the Settings
 * threshold. Measured on the starter library (each active-word recording left out and matched; the
 * 1,176 recordings of other words as outside signs), choosing on one half of the signers with the live
 * rule's limits (outside signs ≤ 5 %, wrong ≤ 8 %) and testing on the other half: the halves chose 0.48
 * and 0.49; at 0.49 the other half showed 13.8–17.7 % right, 2.3–3.5 % wrong and 3.9–5.7 % of outside
 * signs. At 0.75 only 4.8 % were shown (all right but 0.1 %). (FEW_SHOT_THRESHOLD_SHARE, in
 * config/engine.ts.)
 */
export { FEW_SHOT_THRESHOLD_SHARE };

export function fewShotThreshold(threshold: number): number {
  return threshold * FEW_SHOT_THRESHOLD_SHARE;
}

/**
 * A word matched by other people's recordings only (none of the user's own) is accepted at no less
 * than the Settings threshold times this share: 0.585 at 0.75, where the other bars are 0.4875. Such
 * words cause most signs outside the vocabulary shown as a word, and when the owner signs one of them
 * it is more often shown wrong than right. Measured on the owner's 15:23 backup (2026-12-10, plan B;
 * live setup, the owner's network, threshold 0.75; the 11 words only other people recorded):
 *   share         | outside signs shown (whole / live cut) | other people's clips of those words right
 *   0.65 (before) | 48 of 1,353 / 60 of 1,332              | 79 of 132
 *   0.78 (×1.2)   | 39 / 44                                | 72
 *   0.91 (×1.4)   | 33 / 36                                | 62
 *   1.04 (×1.6)   | 26 / 29                                | 49
 * The owner's own recordings, their live replay and the new-day test did not change. The owner's takes
 * of 8 words matched against other people's recordings of them only (19:28 backup, 42 takes, a stand-in
 * for the owner signing a word only other people recorded): 8 right and 12 wrong before, 7 right and
 * 10 wrong at 0.78. The owner chose 0.78. (OTHERS_ONLY_SHARE, in config/engine.ts.)
 */
export { OTHERS_ONLY_SHARE };

export interface DecisionOptions {
  /** Minimum confidence to accept a word (Settings slider). */
  threshold: number;
  /**
   * Minimum confidence for a word with no network score (see fewShotThreshold). Leave it out to use
   * `threshold` for every word (the offline tools, where the network knows every word).
   */
  fewShotThreshold?: number;
  /** Minimum share of cuts that must agree. */
  minAgreement: number;
  /** The same word again within this time is treated as an accidental repeat. */
  cooldownMs: number;
  lastAccepted: { wordId: string; at: number } | null;
  now: number;
}

export function decide(ranked: WordScore[], agreement: number, options: DecisionOptions): Decision {
  const top = ranked.slice(0, 3);
  const best = ranked[0];
  if (!best) return { kind: "unsure", confidence: 0, top, reason: "no-match" };
  const usual = best.network === null && options.fewShotThreshold !== undefined ? options.fewShotThreshold : options.threshold * (best.barShare ?? 1);
  const bar = best.othersOnly ? Math.max(usual, options.threshold * OTHERS_ONLY_SHARE) : usual;
  if (best.score < bar) return { kind: "unsure", confidence: best.score, top, reason: "low-confidence" };
  if (agreement < options.minAgreement) return { kind: "unsure", confidence: best.score, top, reason: "unstable" };
  const last = options.lastAccepted;
  if (last && last.wordId === best.wordId && options.now - last.at < options.cooldownMs) {
    return { kind: "repeat", wordId: best.wordId, confidence: best.score, top };
  }
  return { kind: "accepted", wordId: best.wordId, confidence: best.score, top };
}

/**
 * Best guess (the owner's choice, 2026-12-17): an unsure decision becomes its top-ranked word, however
 * low its score, so live translation adds a word instead of "?". The repeat rule still applies. Only
 * "no-match" (nothing ranked) stays "?". Offline tools and the Accuracy Test keep decide() as it is.
 */
export function bestGuess(
  decision: Decision,
  lastAccepted: { wordId: string; at: number } | null,
  cooldownMs: number,
  now: number,
): Decision {
  if (decision.kind !== "unsure") return decision;
  const best = decision.top[0];
  if (!best) return decision;
  const repeat = lastAccepted !== null && lastAccepted.wordId === best.wordId && now - lastAccepted.at < cooldownMs;
  return { kind: repeat ? "repeat" : "accepted", wordId: best.wordId, confidence: best.score, top: decision.top };
}
