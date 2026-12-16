/**
 * The recognizer itself, shared by live recognition, the Accuracy Test and the offline evaluation
 * (tools/train-tool.html): features of each boundary cut (and its mirror image), few-shot search,
 * network, hybrid score, agreement between cuts. Measuring offline with this exact code means the
 * numbers describe what the Translate screen does.
 */
import { extractFeatures } from "../features/extract";
import { cropSequence, isLeftHanded, mirrorSequence, type Sequence } from "../features/sequence";
import { aggregateVariants, blendWeight, combineScores, networkBarShare, penalizeOutside, type WordScore } from "./combine";
import type { KnnIndex, KnnResult, OutsideMatch } from "./knn";
import { predictProbabilities, type Classifier } from "./model";
import { signCore } from "./signCore";
import { VARIANT_CUTS } from "../config/engine";

/** Boundary cuts for the stability check: full sign, without the first 10 %, without the last 10 % (config/engine.ts). */
export { VARIANT_CUTS };

export interface RecognizerContext {
  index: KnnIndex;
  classifier: Classifier | null;
  /** Also match the mirror image (left-handed signers). */
  mirrored: boolean;
  /**
   * Words the network may vote on (default: every word it knows that has recordings). The starter
   * network was trained on other people only, so it stays out of words the user has recorded enough
   * of (networkVotes in templatePolicy.ts).
   */
  networkFor?: (wordId: string) => boolean;
  /**
   * Which recordings of words OUTSIDE the vocabulary serve as "not a word" examples (penalizeOutside
   * in combine.ts): the user's own. Leave it out to use none.
   */
  outsideExamples?: (sampleId: string) => boolean;
}

export interface Ranking {
  ranked: WordScore[];
  agreement: number;
  ms: number;
  windows: number;
  usedNetwork: boolean;
}

/** The network's probabilities for each query, as word → probability, only for words the few-shot index has recordings of. */
export async function networkScores(classifier: Classifier, features: Float32Array[], hasWord: (wordId: string) => boolean): Promise<Map<string, number>[]> {
  const values = await predictProbabilities(classifier, features);
  return values.map((row) => {
    const scores = new Map<string, number>();
    classifier.classes.forEach((wordId, k) => {
      if (hasWord(wordId)) scores.set(wordId, row[k]);
    });
    return scores;
  });
}

/**
 * What the network looks at. The library is right-handed (left-handed recordings are mirrored when
 * imported), so a one-handed sign made with the LEFT hand is shown to the network as its mirror image,
 * by the same rule the importers use (isLeftHanded). Measured on held-out signers: scoring both the
 * sign and its mirror image for every sign cost 4.7 points of letter accuracy (54.3 → 49.6% top-1);
 * this way left-handed signers get the right-handed result and right-handed signers lose nothing.
 */
export function networkInput(sign: Sequence, features: Float32Array[], mirrored: Float32Array[] | null): Float32Array[] {
  return mirrored && isLeftHanded(sign) ? mirrored : features;
}

/** One sign's evidence before it is mixed: few-shot results and network scores for each cut. */
export interface SignEvidence {
  knn: KnnResult[];
  network: Map<string, number>[] | null;
  variants: boolean;
  ms: number;
  /** The closest "not a word" recording (full sign), if the context has any. */
  outside?: OutsideMatch | null;
}

/** Features of each boundary cut of a sign, and of their mirror images when `mirrored`. */
function cutFeatures(sign: Sequence, cuts: readonly [number, number][], mirrored: boolean): { features: Float32Array[]; mirrored: Float32Array[] | null } {
  const sequences = cuts.map(([start, end]) => cropSequence(sign, start, end));
  return {
    features: sequences.map((sequence) => extractFeatures(sequence)),
    mirrored: mirrored ? sequences.map((sequence) => extractFeatures(mirrorSequence(sequence))) : null,
  };
}

/**
 * The slow part of recognizing a sign (few-shot search and the network), done once per sign.
 * The few-shot matcher compares the sign's core (signCore.ts; its recordings are trimmed the same
 * way); the network looks at the sign as it was cut out, as it was trained (Stage 4: fewer signs
 * outside the vocabulary accepted, 29 instead of 32 of 224 on the live replay, same right count).
 */
export async function signEvidence(context: RecognizerContext, sign: Sequence, variants: boolean, excludeSampleId?: string, network = true): Promise<SignEvidence> {
  const started = performance.now();
  const { index } = context;
  const cuts = variants ? VARIANT_CUTS : VARIANT_CUTS.slice(0, 1);
  const core = signCore(sign);
  const { features, mirrored } = cutFeatures(core, cuts, context.mirrored);
  const current = network ? context.classifier : null;
  const allowed = context.networkFor;
  const votes = (wordId: string) => index.hasWord(wordId) && (allowed ? allowed(wordId) : true);
  const whole = current && core !== sign ? cutFeatures(sign, cuts, context.mirrored) : { features, mirrored };
  const probabilities = current ? await networkScores(current, networkInput(sign, whole.features, whole.mirrored), votes) : null;
  const knn = features.map((query, i) => index.classify(mirrored ? [query, mirrored[i]] : [query], excludeSampleId));
  const outside = context.outsideExamples ? index.nearestOutside(mirrored ? [features[0], mirrored[0]] : [features[0]], context.outsideExamples, excludeSampleId) : null;
  return { knn, network: probabilities, variants, ms: performance.now() - started, outside };
}

/**
 * Mixes one sign's evidence with a network weight (cheap: the training tool tries several weights).
 * `barShare` goes to the words the network voted on (networkBarShare in combine.ts).
 */
export function rankEvidence(evidence: SignEvidence, weight: number, barShare = 1): Ranking {
  const started = performance.now();
  const outside = evidence.outside ?? null;
  const lists = evidence.knn.map((result, i) => penalizeOutside(combineScores(result, evidence.network?.[i] ?? null, weight, barShare), result, outside));
  const { ranked, agreement } = aggregateVariants(lists);
  return {
    ranked,
    agreement: evidence.variants ? agreement : 1,
    ms: evidence.ms + performance.now() - started,
    windows: evidence.knn.length,
    usedNetwork: evidence.network !== null,
  };
}

/**
 * Ranks the words for one sign. `excludeSampleId` leaves one recording out; `network: false` keeps
 * the network from voting. The network only votes for words the few-shot index has recordings of.
 */
export async function rankSign(context: RecognizerContext, sign: Sequence, variants: boolean, excludeSampleId?: string, network = true): Promise<Ranking> {
  const evidence = await signEvidence(context, sign, variants, excludeSampleId, network);
  const voting = network ? context.classifier : null;
  return rankEvidence(evidence, blendWeight(voting), networkBarShare(voting));
}
