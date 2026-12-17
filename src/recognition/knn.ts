/**
 * Few-shot recognizer: compares a sign with every recorded sample (k-nearest-neighbour with DTW).
 * Works from the very first recordings, with no training step; a new word is recognized as soon as its
 * samples are saved.
 *
 * Speed: a cheap summary distance picks the closest candidates first; DTW runs only on those, so a
 * library of hundreds of words still classifies in a few milliseconds. Features are multiplied by
 * √(feature weight) once, when a recording is indexed, so every distance is a plain sum of squares.
 * (`npm run bench` measures it on a 500-word library.)
 */
import { FEATURE_WEIGHTS, FEATURES_PER_FRAME, HAND_FEATURES, HAND_LAYOUT, SEQUENCE_LENGTH } from "../features/extract";
import {
  CANDIDATES,
  CLOSENESS_SCALE,
  DEFAULT_REFERENCE,
  MAX_CALIBRATION,
  MIN_SPREAD_RECORDINGS,
  OUTSIDE_CANDIDATES,
  REFERENCE_SHARE,
  TWO_HANDED_WORD_SHARE,
  WORD_SPREAD_QUANTILE,
} from "../config/engine";
import { dtwDistance, summaryDistance } from "./dtw";

let SQRT_WEIGHTS = Float32Array.from(FEATURE_WEIGHTS, Math.sqrt);

/**
 * For experiments (scripts/personal-*.mjs): compare recordings with other feature weights from now on.
 * Templates made before keep the old weights, so build the index again. The app always uses
 * FEATURE_WEIGHTS.
 */
export function useFeatureWeights(weights: Float32Array = FEATURE_WEIGHTS): void {
  SQRT_WEIGHTS = Float32Array.from(weights, Math.sqrt);
}

/**
 * Features × √weight: plain squared distances between scaled features equal the weighted distances
 * between the originals, with one multiplication less per number in the hot loops.
 */
export function scaleFeatures(features: Float32Array): Float32Array {
  const out = new Float32Array(features.length);
  for (let offset = 0; offset < features.length; offset += FEATURES_PER_FRAME) {
    for (let k = 0; k < FEATURES_PER_FRAME; k += 1) out[offset + k] = features[offset + k] * SQRT_WEIGHTS[k];
  }
  return out;
}

const DIMS = FEATURES_PER_FRAME;
const T = SEQUENCE_LENGTH;
const CHUNKS = 4;
const BAND = Math.round(T * 0.2);
// The numbers below live in config/engine.ts; their measurements stay here.
// CANDIDATES: templates compared with full DTW after pre-filtering.
// DEFAULT_REFERENCE: distance scale before any calibration is possible.
//
// MAX_CALIBRATION: recordings sampled for calibration (beyond this, every n-th). Was 300. With the
// owner's 387–390 recordings that meant every 2nd one, and adding 3 recordings changed which half was
// measured: the reference jumped 38% (0.157 → 0.217), and signs outside the vocabulary shown as a word
// rose from 54 to 91 of 464. Measured on every recording, it moved 2% (0.171 → 0.175). DTW is cheap
// enough for this: about 10 distances per recording.

/**
 * A word's own room for variation (wordReference): the share of its recordings that must have
 * another recording of the word within the reference. 0.75 measured best on the owner's 18:04 backup
 * (Stage 4). CAR, a back-and-forth sign made with big or small turns starting with either hand, went
 * from 4 to 7 of 8 recordings right (8 of 8 on the live replay), and all the owner's words from 114 to
 * 120 of 126, with 0 wrong and no more signs outside the vocabulary shown. 0.5 did not help CAR; 1.0
 * (the farthest recording) let 5 more outside signs through. On both backups, turning the room on
 * added no outside signs at any library reference tried. MIN_SPREAD_RECORDINGS: recordings a word
 * needs (after leaving one out) for its own room for variation. Both in config/engine.ts.
 */
export { WORD_SPREAD_QUANTILE };

/**
 * The library's reference is this share of the measured typical distance. With every recording
 * measured, the typical distance came out at 0.171–0.175 on the owner's backups. Before, measuring
 * every 2nd recording happened to give 0.157 on the 15:04 backup. Words that vary a lot now get their
 * own room (wordReference), so the shared gate can be stricter.
 *
 * Measured on the owner's 15:04 / 18:04 backups (whole recordings, live configuration):
 *
 *   share | your recordings right | outside signs shown (of 464)
 *    0.80 | 115/123 · 117/126     | 34 · 38
 *    0.85 | 116/123 · 118/126     | 44 · 45
 *    0.90 | 116/123 · 118/126     | 50 · 53
 *    1.00 | 117/123 · 118/126     | 65 · 67
 *
 * Without the per-word room, at the old 0.157: 113/123 and 111/126 right, 54 and 53 outside signs.
 * (REFERENCE_SHARE, in config/engine.ts.)
 */
export { REFERENCE_SHARE };

interface WordSpread {
  sampleIds: string[];
  /** Distances between the word's recordings, n × n. */
  distances: Float64Array;
  /** The word's reference with every recording (see wordReference). */
  reference: number;
}

/**
 * max(base, the WORD_SPREAD_QUANTILE of each recording's distance to its nearest other recording of
 * the word), leaving recording `skip` out (-1: none); `base` with fewer than MIN_SPREAD_RECORDINGS.
 */
function spreadReference(spread: Omit<WordSpread, "reference">, base: number, skip: number): number {
  const n = spread.sampleIds.length;
  const keep: number[] = [];
  for (let i = 0; i < n; i += 1) if (i !== skip) keep.push(i);
  if (keep.length < MIN_SPREAD_RECORDINGS) return base;
  const nearest = keep.map((i) => {
    let best = Infinity;
    for (const j of keep) if (j !== i) best = Math.min(best, spread.distances[i * n + j]);
    return best;
  });
  nearest.sort((a, b) => a - b);
  return Math.max(base, nearest[Math.min(nearest.length - 1, Math.floor(nearest.length * WORD_SPREAD_QUANTILE))]);
}

export interface Template {
  wordId: string;
  sampleId: string;
  /** The recording's features, pre-scaled by √weight (see scaleFeatures). */
  scaled: Float32Array;
  summary: Float32Array;
  /**
   * Its distances are multiplied by this when classifying: 1 for the user's own recordings, more for
   * dataset recordings (datasets/origin.ts), so the user's own win a close call.
   */
  factor: number;
  /** Share of the recording's frames with both hands in view (KnnWordScore.twoHanded). */
  bothHands: number;
}

export interface KnnWordScore {
  wordId: string;
  /** Best DTW distance to this word's samples. */
  distance: number;
  /** Share of the evidence among the candidate words (0..1). */
  probability: number;
  /** 1 = as close as typical repetitions of a sign; 0 = nothing like any recording. */
  closeness: number;
  /** Matched by other people's recordings only: none of the user's own (combine.ts, OTHERS_ONLY_SHARE). */
  othersOnly?: true;
  /**
   * Matched by the user's own recordings only, and those show both hands (TWO_HANDED_WORD_SHARE):
   * only such a word may be shown by the fast sign-and-drop retry (fastDrop.ts).
   */
  twoHanded?: true;
}

export interface KnnResult {
  words: KnnWordScore[];
  reference: number;
}

/** The closest "not a word" recording (KnnIndex.nearestOutside). */
export interface OutsideMatch {
  wordId: string;
  sampleId: string;
  /** Plain DTW distance, comparable with KnnWordScore.distance of the user's own recordings. */
  distance: number;
}

// OUTSIDE_CANDIDATES (config/engine.ts): outside recordings compared with full DTW per sign, after the
// summary pre-filter.

/** Time-chunk averages: a 4 × D fingerprint of the sign for fast pre-filtering. */
export function summarize(features: Float32Array): Float32Array {
  const out = new Float32Array(CHUNKS * DIMS);
  const per = T / CHUNKS;
  for (let c = 0; c < CHUNKS; c += 1) {
    for (let t = c * per; t < (c + 1) * per; t += 1) {
      for (let k = 0; k < DIMS; k += 1) out[c * DIMS + k] += features[t * DIMS + k] / per;
    }
  }
  return out;
}

/** Share of frames with both hands present (the features' presence flags). */
export function bothHandsShare(features: Float32Array): number {
  const frames = Math.floor(features.length / FEATURES_PER_FRAME);
  if (frames === 0) return 0;
  let both = 0;
  for (let t = 0; t < frames; t += 1) {
    const base = t * FEATURES_PER_FRAME + HAND_LAYOUT.present;
    if (features[base] >= 0.5 && features[base + HAND_FEATURES] >= 0.5) both += 1;
  }
  return both / frames;
}

export function makeTemplate(wordId: string, sampleId: string, features: Float32Array, factor = 1): Template {
  const scaled = scaleFeatures(features);
  return { wordId, sampleId, scaled, summary: summarize(scaled), factor, bothHands: bothHandsShare(features) };
}

/** Adds an entry to a max-heap (largest cost at index 0) holding `size` entries. */
function heapPush(cost: Float64Array, pair: Int32Array, size: number, value: number, id: number): void {
  let i = size;
  while (i > 0) {
    const parent = (i - 1) >> 1;
    if (cost[parent] >= value) break;
    cost[i] = cost[parent];
    pair[i] = pair[parent];
    i = parent;
  }
  cost[i] = value;
  pair[i] = id;
}

/** Replaces the largest entry of a full max-heap and restores the heap order. */
function heapReplaceTop(cost: Float64Array, pair: Int32Array, size: number, value: number, id: number): void {
  let i = 0;
  for (;;) {
    const left = 2 * i + 1;
    if (left >= size) break;
    const right = left + 1;
    const child = right < size && cost[right] > cost[left] ? right : left;
    if (cost[child] <= value) break;
    cost[i] = cost[child];
    pair[i] = pair[child];
    i = child;
  }
  cost[i] = value;
  pair[i] = id;
}

/**
 * Each word's best distance → probabilities that add up to 1 (softmax, temperature 0.25 × the
 * reference distance). Shared by classify() and by Letters mode, which merges two searches of the same
 * index (letters.ts).
 */
export function softmaxOfDistances(distances: readonly number[], reference: number): number[] {
  const temperature = 0.25 * reference;
  const minimum = Math.min(...distances);
  const weights = distances.map((distance) => Math.exp(-(distance - minimum) / temperature));
  const total = weights.reduce((sum, weight) => sum + weight, 0);
  return weights.map((weight) => weight / total);
}

/** 1 up to the reference distance, falling to 0 at three times the reference. */
export function closenessOf(distance: number, reference: number): number {
  return Math.min(1, Math.max(0, (3 * reference - distance) / (2 * reference)));
}

/**
 * How far a NEW person's sign may be from the recordings and still count as close, in units of the
 * reference distance (which is measured between recordings already in the library). Chosen on
 * held-out signers by the training tool (tools/train-tool.html), together with the threshold, under
 * limits on false positives and wrong words; see docs/STEP-E-RESULTS.md. (CLOSENESS_SCALE, in
 * config/engine.ts.)
 */
export { CLOSENESS_SCALE };

export class KnnIndex {
  private readonly byWord = new Map<string, Template[]>();
  /** The templates of the words classify() may answer (see setRecognized). */
  private all: Template[] = [];
  private recognizes: (wordId: string) => boolean = () => true;
  private readonly scratch = new Float64Array(2 * (T + 1));
  /** Pre-filter heap, reused by every classification (no per-sign allocation). */
  private readonly heapCost = new Float64Array(CANDIDATES);
  private readonly heapPair = new Int32Array(CANDIDATES);
  /** Typical distance between two recordings of the same sign (calibrated from the library). */
  reference = DEFAULT_REFERENCE;
  /** See CLOSENESS_SCALE (the training tool tries several). */
  closenessScale = CLOSENESS_SCALE;

  /** Words made of the user's own recordings only (3+): their spread (see wordReference). */
  private readonly spreads = new Map<string, WordSpread>();

  /** Closeness of a plain DTW distance to this library (1 = like a normal repetition). */
  closeness(distance: number): number {
    return closenessOf(distance, this.reference * this.closenessScale);
  }

  /**
   * The reference distance for one word. A word matched by 3+ of the user's own recordings gets room
   * for its own variation: some signs are made differently each time (bigger or smaller, starting
   * with the other hand), so a new attempt is far from every recording of the word although it is
   * no further than those recordings are from each other. Every other word: the library's reference.
   * `excludeSampleId` leaves a recording out (the Accuracy Test), so a recording never widens the
   * room it is then tested against.
   */
  wordReference(wordId: string, excludeSampleId?: string): number {
    const spread = this.spreads.get(wordId);
    if (!spread) return this.reference;
    const skip = excludeSampleId === undefined ? -1 : spread.sampleIds.indexOf(excludeSampleId);
    return skip < 0 ? spread.reference : spreadReference(spread, this.reference, skip);
  }

  /** Closeness of a plain DTW distance to one word's recordings (its own reference, wordReference). */
  closenessFor(wordId: string, distance: number, excludeSampleId?: string): number {
    return closenessOf(distance, this.wordReference(wordId, excludeSampleId) * this.closenessScale);
  }

  get templateCount(): number {
    return this.all.length;
  }

  /** Words classify() may answer. */
  get wordIds(): string[] {
    return [...this.byWord.keys()].filter(this.recognizes);
  }

  /** Whether classify() may answer this word (it has recordings and is recognized). */
  hasWord(wordId: string): boolean {
    return this.byWord.has(wordId) && this.recognizes(wordId);
  }

  /**
   * Limits which words classify() and calibrate() use (the active vocabulary, vocabulary/active.ts).
   * Other words keep their recordings here, so distanceToWord (Learn mode) still works for them.
   */
  setRecognized(recognizes: (wordId: string) => boolean): void {
    this.recognizes = recognizes;
    this.rebuild();
  }

  setWord(wordId: string, templates: Template[]): void {
    if (templates.length === 0) this.byWord.delete(wordId);
    else this.byWord.set(wordId, templates);
    // Measured again by calibrate(); until then the word uses the library's reference.
    this.spreads.delete(wordId);
    this.rebuild();
  }

  private rebuild(): void {
    this.all = [...this.byWord].flatMap(([wordId, templates]) => (this.recognizes(wordId) ? templates : []));
  }

  removeWord(wordId: string): void {
    this.setWord(wordId, []);
  }

  clear(): void {
    this.byWord.clear();
    this.spreads.clear();
    this.all = [];
  }

  /**
   * Sets `reference`, the distance that counts as "a normal repetition of a sign":
   *  - within: median distance from a recording to the closest OTHER recording of the same word;
   *  - between: median distance from a recording to the closest recording of a DIFFERENT word.
   * reference = REFERENCE_SHARE × max(within, 0.2 × between): someone who signs very consistently
   * still gets room for natural variation. Every recording is measured up to MAX_CALIBRATION.
   * Then each word matched by 3+ of the user's own recordings gets its own room (wordReference).
   */
  calibrate(): void {
    const sample = this.all.length <= MAX_CALIBRATION ? this.all : this.all.filter((_, i) => i % Math.ceil(this.all.length / MAX_CALIBRATION) === 0);
    const within: number[] = [];
    const between: number[] = [];
    for (const template of sample) {
      let best = Infinity;
      for (const other of this.byWord.get(template.wordId) ?? []) {
        if (other.sampleId !== template.sampleId) best = Math.min(best, this.distance(template.scaled, other.scaled));
      }
      if (Number.isFinite(best)) within.push(best);

      // Nearest different word: DTW on the few closest summaries only.
      const others = this.all
        .filter((other) => other.wordId !== template.wordId)
        .map((other) => ({ other, cost: summaryDistance(template.summary, other.summary, null, DIMS, Infinity, HAND_FEATURES) }))
        .sort((a, b) => a.cost - b.cost)
        .slice(0, 6);
      let nearestOther = Infinity;
      for (const { other } of others) nearestOther = Math.min(nearestOther, this.distance(template.scaled, other.scaled));
      if (Number.isFinite(nearestOther)) between.push(nearestOther);
    }
    const median = (values: number[]) => {
      if (values.length === 0) return null;
      const sorted = [...values].sort((a, b) => a - b);
      return sorted[Math.floor(sorted.length / 2)];
    };
    const w = median(within);
    const b = median(between);
    const candidates = [w, b === null ? null : 0.2 * b].filter((value): value is number => value !== null);
    this.reference = candidates.length ? Math.max(1e-3, REFERENCE_SHARE * Math.max(...candidates)) : DEFAULT_REFERENCE;

    // Each word matched by the user's own recordings only (factor 1), 3 or more: its own spread.
    this.spreads.clear();
    for (const [wordId, templates] of this.byWord) {
      if (!this.recognizes(wordId) || templates.length < MIN_SPREAD_RECORDINGS || templates.some((t) => t.factor !== 1)) continue;
      const n = templates.length;
      const distances = new Float64Array(n * n);
      for (let i = 0; i < n; i += 1) {
        for (let j = i + 1; j < n; j += 1) {
          const d = this.distance(templates[i].scaled, templates[j].scaled);
          distances[i * n + j] = d;
          distances[j * n + i] = d;
        }
      }
      const spread = { sampleIds: templates.map((t) => t.sampleId), distances };
      this.spreads.set(wordId, { ...spread, reference: spreadReference(spread, this.reference, -1) });
    }
  }

  /** DTW distance between two SCALED feature matrices (see scaleFeatures). */
  private distance(a: Float32Array, b: Float32Array, abandonAbove = Infinity): number {
    return dtwDistance(a, b, T, DIMS, null, BAND, this.scratch, abandonAbove, HAND_FEATURES);
  }

  /** Smallest DTW distance between any of the queries and any recording of one word (Infinity if none). */
  distanceToWord(wordId: string, queries: Float32Array[]): number {
    const scaled = queries.map(scaleFeatures);
    let best = Infinity;
    for (const template of this.byWord.get(wordId) ?? []) {
      for (const query of scaled) best = Math.min(best, this.distance(query, template.scaled, best * 2));
    }
    return best;
  }

  /**
   * The closest recording of a word classify() does NOT answer (a sign outside the vocabulary), among
   * the recordings `use` accepts, or null if there is none. The recognizer uses the user's own
   * recordings of other signs (letters, words outside the active vocabulary) as "not a word" examples.
   * DTW runs on the OUTSIDE_CANDIDATES closest summaries only, so it stays fast for many recordings.
   */
  nearestOutside(rawQueries: Float32Array[], use: (sampleId: string) => boolean, excludeSampleId?: string): OutsideMatch | null {
    const queries = rawQueries.map(scaleFeatures);
    const summaries = queries.map(summarize);
    const candidates: { template: Template; query: Float32Array; cost: number }[] = [];
    for (const [wordId, templates] of this.byWord) {
      if (this.recognizes(wordId)) continue;
      for (const template of templates) {
        if (template.sampleId === excludeSampleId || !use(template.sampleId)) continue;
        queries.forEach((query, q) => {
          candidates.push({ template, query, cost: summaryDistance(summaries[q], template.summary, null, DIMS, Infinity, HAND_FEATURES) });
        });
      }
    }
    candidates.sort((a, b) => a.cost - b.cost);
    let best: OutsideMatch | null = null;
    for (const { template, query } of candidates.slice(0, OUTSIDE_CANDIDATES)) {
      const distance = this.distance(query, template.scaled, best ? best.distance : Infinity);
      if (distance < (best?.distance ?? Infinity)) best = { wordId: template.wordId, sampleId: template.sampleId, distance };
    }
    return best;
  }

  /**
   * Classifies a sign. Pass several versions of the same sign (e.g. the sign and its mirror image for
   * left-handed signers): each word keeps the best match over all of them. `excludeSampleId` leaves
   * one recording out (the Accuracy Test checks each recording as if it were new). `include` limits the
   * search to some of the words (Letters mode matches still and moving letters apart, letters.ts).
   */
  classify(rawQueries: Float32Array[], excludeSampleId?: string, include?: (wordId: string) => boolean): KnnResult {
    const all = include ? this.all.filter((template) => include(template.wordId)) : this.all;
    if (all.length === 0 || rawQueries.length === 0) return { words: [], reference: this.reference };
    const queries = rawQueries.map(scaleFeatures);

    // 1. Cheap pre-filter on the summaries: a bounded max-heap keeps the CANDIDATES closest
    //    (query, template) pairs without allocating or sorting all of them, and each summary distance
    //    stops early once it cannot beat the current worst candidate.
    const heapCost = this.heapCost;
    const heapPair = this.heapPair;
    let size = 0;
    for (let q = 0; q < queries.length; q += 1) {
      const summary = summarize(queries[q]);
      for (let t = 0; t < all.length; t += 1) {
        const template = all[t];
        if (template.sampleId === excludeSampleId) continue;
        const full = size === CANDIDATES;
        const factor = template.factor;
        const cost = summaryDistance(summary, template.summary, null, DIMS, full ? heapCost[0] / factor : Infinity, HAND_FEATURES) * factor;
        if (!full) {
          heapPush(heapCost, heapPair, size, cost, q * all.length + t);
          size += 1;
        } else if (cost < heapCost[0]) {
          heapReplaceTop(heapCost, heapPair, size, cost, q * all.length + t);
        }
      }
    }
    // Closest first, so the DTW abandon bound below tightens as early as possible.
    const order = Array.from({ length: size }, (_, i) => i).sort((a, b) => heapCost[a] - heapCost[b] || heapPair[a] - heapPair[b]);

    // 2. DTW on the candidates; keep each word's best (weighted) distance, and that recording's plain
    //    distance: the weight decides between the user's own and dataset recordings, while closeness
    //    (is this like ANY recording?) is measured on the plain distance.
    const bestByWord = new Map<string, number>();
    const rawByWord = new Map<string, number>();
    let bestOverall = Infinity;
    for (const slot of order) {
      const pair = heapPair[slot];
      const template = all[pair % all.length];
      const query = queries[Math.floor(pair / all.length)];
      // Only each word's best distance is kept, so another recording of a word already matched only has
      // to beat that word's best: DTW can stop as soon as it cannot (an exact shortcut, same result).
      const bound = Math.min(bestOverall * 4, bestByWord.get(template.wordId) ?? Infinity);
      const raw = this.distance(query, template.scaled, bound / template.factor);
      const distance = raw * template.factor;
      if (distance < (bestByWord.get(template.wordId) ?? Infinity)) {
        bestByWord.set(template.wordId, distance);
        rawByWord.set(template.wordId, raw);
      }
      if (distance < bestOverall) bestOverall = distance;
    }

    // 3. Distances → probabilities (softmax) and absolute closeness.
    const entries = [...bestByWord.entries()].filter(([, d]) => Number.isFinite(d));
    const probabilities = softmaxOfDistances(
      entries.map(([, distance]) => distance),
      this.reference,
    );
    const words = entries
      .map(([wordId, distance], i) => ({
        wordId,
        distance,
        probability: probabilities[i],
        closeness: this.closenessFor(wordId, rawByWord.get(wordId) ?? distance, excludeSampleId),
        ...(this.othersOnly(wordId) ? { othersOnly: true as const } : {}),
        ...(this.twoHanded(wordId) ? { twoHanded: true as const } : {}),
      }))
      .sort((a, b) => a.distance - b.distance);
    return { words, reference: this.reference };
  }

  /** None of the word's recordings is the user's own (every one has a dataset factor). */
  private othersOnly(wordId: string): boolean {
    const templates = this.byWord.get(wordId);
    return templates !== undefined && templates.length > 0 && templates.every((template) => template.factor !== 1);
  }

  /**
   * Every recording of the word is the user's own, and they show both hands: the median share of
   * frames with both hands in view reaches TWO_HANDED_WORD_SHARE. In the owner's 15:23 backup exactly
   * the nine two-handed words are marked (BROTHER, CAR, FIRST, HELP, NOW, OPEN, PAIN, TABLE, TIME:
   * 0.63–1 in every take); every one-handed word's median is 0 (highest single take 0.47, one LOOK).
   */
  private twoHanded(wordId: string): boolean {
    const templates = this.byWord.get(wordId);
    if (!templates || templates.length === 0 || templates.some((template) => template.factor !== 1)) return false;
    const shares = templates.map((template) => template.bothHands).sort((a, b) => a - b);
    return shares[Math.floor((shares.length - 1) / 2)] >= TWO_HANDED_WORD_SHARE;
  }
}
