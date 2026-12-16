/**
 * Speed of the recognition hot paths on a library-sized synthetic vocabulary (default 500 words × 5
 * samples = 2,500 recordings, the full daily-life list). Used by `npm run bench` and the speed test.
 *
 * The network's speed is not measured here: outside the browser it runs on the plain-JavaScript CPU
 * backend, far slower than the WebGL backend the app uses. The app measures it on the real laptop
 * (Accuracy Test → Stress test, and the performance panel).
 */
import { extractFeatures } from "../features/extract";
import { cropSequence, mirrorSequence } from "../features/sequence";
import { timingStats, type TimingStats } from "../lib/stats";
import { syntheticSign } from "../training/testSamples";
import { KnnIndex, makeTemplate } from "./knn";

export interface BenchmarkResult {
  words: number;
  samples: number;
  buildMs: number;
  /** One sign → 32 × 133 feature matrix. */
  features: TimingStats;
  /** One window: few-shot search over the whole library, sign + mirrored version. */
  window: TimingStats;
  /** A final decision: 3 boundary cuts, each with features + few-shot search. */
  decision: TimingStats;
}

const CUTS = [
  [0, 0],
  [0.1, 0],
  [0, 0.1],
] as const;

function measure(rounds: number, run: (round: number) => void): TimingStats {
  const times: number[] = [];
  for (let i = 0; i < rounds; i += 1) {
    const started = performance.now();
    run(i);
    times.push(performance.now() - started);
  }
  return timingStats(times) as TimingStats;
}

export function runRecognitionBenchmark(words = 500, samples = 5, rounds = 60): BenchmarkResult {
  const buildStarted = performance.now();
  const index = new KnnIndex();
  for (let n = 0; n < words; n += 1) {
    index.setWord(
      `w${n}`,
      Array.from({ length: samples }, (_, take) => makeTemplate(`w${n}`, `w${n}-${take}`, extractFeatures(syntheticSign(n, take)))),
    );
  }
  index.calibrate();
  const buildMs = performance.now() - buildStarted;

  const signs = Array.from({ length: 8 }, (_, i) => syntheticSign((i * 61) % words, samples + 1));
  const queries = signs.map((sign) => [extractFeatures(sign), extractFeatures(mirrorSequence(sign))]);
  // Warm-up: let the JavaScript engine optimize the hot loops first, as it does in a running app.
  for (let i = 0; i < 10; i += 1) index.classify(queries[i % queries.length]);

  return {
    words,
    samples,
    buildMs,
    features: measure(rounds, (i) => extractFeatures(signs[i % signs.length])),
    window: measure(rounds, (i) => index.classify(queries[i % queries.length])),
    decision: measure(Math.max(10, Math.round(rounds / 3)), (i) => {
      const sign = signs[i % signs.length];
      for (const [start, end] of CUTS) {
        const cut = cropSequence(sign, start, end);
        index.classify([extractFeatures(cut), extractFeatures(mirrorSequence(cut))]);
      }
    }),
  };
}
