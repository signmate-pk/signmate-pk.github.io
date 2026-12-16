/**
 * Do dataset recordings look like live ones? (Step D check: the importers must not change a sign.)
 *
 * For each live recording of a word: its distance to the nearest dataset recording of the same word,
 * against how far dataset signers are from EACH OTHER for that word (the spread between people). A
 * ratio near 1 means the live sign is just another signer; far above 1 points to a conversion problem
 * (shape, scale, mirroring, timing) in the importer. The per-group breakdown says where the difference
 * is (hand position, hand shape, finger bends…), so the importer can be fixed; thresholds never move.
 */
import { FEATURE_WEIGHTS, FEATURES_PER_FRAME, HAND_FEATURES, HAND_LAYOUT, SEQUENCE_LENGTH } from "../features/extract";
import { dtwDistance } from "../recognition/dtw";

const T = SEQUENCE_LENGTH;
const D = FEATURES_PER_FRAME;
const BAND = Math.round(T * 0.2);

export interface Recording {
  id: string;
  wordId: string;
  signer: string;
  features: Float32Array;
}

export const FEATURE_GROUPS: { name: string; offsets: number[] }[] = (() => {
  const range = (start: number, length: number) => Array.from({ length }, (_, k) => start + k);
  const hand = (name: keyof typeof HAND_LAYOUT, length: number) => [...range(HAND_LAYOUT[name], length), ...range(HAND_FEATURES + HAND_LAYOUT[name], length)];
  return [
    { name: "hands present", offsets: hand("present", 1) },
    { name: "hand position", offsets: [...hand("position", 2), ...hand("face", 2)] },
    { name: "hand shape", offsets: hand("shape", 40) },
    { name: "finger bends", offsets: hand("angles", 15) },
    { name: "movement", offsets: hand("velocity", 2) },
    { name: "palm direction", offsets: hand("palm", 3) },
    { name: "between hands", offsets: range(HAND_FEATURES * 2, 3) },
  ];
})();

/** Weighted squared difference per feature group, frame by frame (both are resampled to T frames). */
export function groupDifferences(a: Float32Array, b: Float32Array): Record<string, number> {
  const out: Record<string, number> = {};
  for (const group of FEATURE_GROUPS) {
    let sum = 0;
    for (let t = 0; t < T; t += 1) {
      for (const k of group.offsets) {
        const d = a[t * D + k] - b[t * D + k];
        sum += FEATURE_WEIGHTS[k] * d * d;
      }
    }
    out[group.name] = sum / T;
  }
  return out;
}

const median = (values: number[]) => {
  if (values.length === 0) return NaN;
  const sorted = [...values].sort((x, y) => x - y);
  return sorted[Math.floor(sorted.length / 2)];
};

export interface LiveComparison {
  id: string;
  wordId: string;
  /** DTW distance to the nearest dataset recording of the same word. */
  nearest: number;
  /** Typical distance between dataset signers for this word (median nearest other-signer recording). */
  betweenSigners: number;
  /** nearest ÷ betweenSigners: ≈1 is "just another signer". */
  ratio: number;
  /** Where the live sign differs from its nearest dataset recording, against the same between signers. */
  groups: { name: string; live: number; betweenSigners: number }[];
  /** Dataset recordings of this word that were compared. */
  datasetCount: number;
}

export function compareLive(live: Recording[], dataset: Recording[]): LiveComparison[] {
  const scratch = new Float64Array(2 * (T + 1));
  const distance = (a: Float32Array, b: Float32Array) => dtwDistance(a, b, T, D, FEATURE_WEIGHTS, BAND, scratch);
  const byWord = new Map<string, Recording[]>();
  for (const recording of dataset) byWord.set(recording.wordId, [...(byWord.get(recording.wordId) ?? []), recording]);

  return live.flatMap((sample) => {
    const same = byWord.get(sample.wordId) ?? [];
    if (same.length < 2) return [];
    let nearest: Recording | null = null;
    let nearestDistance = Infinity;
    for (const other of same) {
      const d = distance(sample.features, other.features);
      if (d < nearestDistance) [nearest, nearestDistance] = [other, d];
    }
    // Between signers: each dataset recording to its nearest recording by ANOTHER signer.
    const between: number[] = [];
    const betweenGroups: Record<string, number>[] = [];
    for (const a of same) {
      let best: Recording | null = null;
      let bestDistance = Infinity;
      for (const b of same) {
        if (b.signer === a.signer) continue;
        const d = distance(a.features, b.features);
        if (d < bestDistance) [best, bestDistance] = [b, d];
      }
      if (best) {
        between.push(bestDistance);
        betweenGroups.push(groupDifferences(a.features, best.features));
      }
    }
    if (!nearest || between.length === 0) return [];
    const liveGroups = groupDifferences(sample.features, nearest.features);
    const betweenSigners = median(between);
    return [
      {
        id: sample.id,
        wordId: sample.wordId,
        nearest: nearestDistance,
        betweenSigners,
        ratio: nearestDistance / betweenSigners,
        groups: FEATURE_GROUPS.map(({ name }) => ({ name, live: liveGroups[name], betweenSigners: median(betweenGroups.map((g) => g[name])) })),
        datasetCount: same.length,
      },
    ];
  });
}
