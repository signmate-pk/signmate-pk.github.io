/** Messages between the app and the recognition worker. */
import type { WordScore } from "./combine";
import type { AccuracyReport, StressReport } from "./evaluate";
import type { TrainProgress } from "./model";
import type { ModelComparison } from "./retrain";

export type TestKind = "accuracy" | "stress";

export interface AccuracyTestRequest {
  threshold: number;
  minAgreement: number;
  /** Also test the mirror image of every recording (a left-handed signer). */
  leftHanded: boolean;
}

/** Library change notices, sent by the app on a BroadcastChannel the worker listens to. */
export const LIBRARY_CHANNEL = "signbridge-library";
export type LibraryNotice =
  | { type: "samples"; wordIds: string[] }
  | { type: "word-deleted"; wordId: string }
  | { type: "reset" };

export interface RecognizerOptions {
  /** Also match mirrored (left-handed) versions of every recording. */
  mirrored: boolean;
  /** Letters mode: classify signs as fingerspelled letters only, not words (letters.ts). */
  alphabet?: boolean;
}

export interface SignInput {
  frames: Float32Array;
  frameCount: number;
  width: number;
  height: number;
}

export type ToWorker =
  | { type: "init"; assetBase: string; options: RecognizerOptions }
  | { type: "options"; options: RecognizerOptions }
  | { type: "classify"; id: number; sign: SignInput; variants: boolean }
  | { type: "score"; id: number; sign: SignInput; wordId: string }
  | { type: "train"; minSamples: number }
  | { type: "cancel-train" }
  | { type: "accuracy-test"; request: AccuracyTestRequest }
  | { type: "stress-test"; signs: number }
  | { type: "cancel-test" }
  | { type: "stats"; id: number };

export interface RecognizerStatus {
  state: "starting" | "ready" | "error";
  message?: string;
  words: number;
  templates: number;
  /** Letters mode: letters with recordings, and their recordings (letters.ts). */
  letters: number;
  letterTemplates: number;
  /** Letters with no recording yet, e.g. ["J", "Z"]: they cannot be recognized until recorded. */
  lettersMissing: string[];
  /** Words the trained network knows (empty = no network yet). */
  modelClasses: string[];
  /** True while the saved network is still loading in the background (the few-shot matcher already works). */
  modelLoading?: boolean;
  modelAccuracy: number | null;
  modelTrainedAt: number | null;
  backend: string | null;
}

export interface ClassifyResult {
  id: number;
  ranked: WordScore[];
  /** Share of boundary variants that agree on the best word (1 when variants were not requested). */
  agreement: number;
  ms: number;
  /** Windows (boundary cuts) classified: ms / windows is the time per window. */
  windows: number;
}

/** How well an attempt matches one target word (Learn mode). */
export interface ScoreResult {
  id: number;
  wordId: string;
  /** 1 = as close as the recordings are to each other; 0 = nothing like them. */
  closeness: number;
  /** What the attempt looked like overall (best guesses). */
  ranked: WordScore[];
  ms: number;
}

export interface TrainSummary {
  classes: string[];
  validationAccuracy: number | null;
  validationCount: number;
  trainAccuracy: number;
  sampleCount: number;
  epochs: number;
  ms: number;
  backend: string;
  /** The new network against the one it would replace; it was saved only if `keepNew`. */
  comparison: ModelComparison;
}

export type FromWorker =
  | { type: "status"; status: RecognizerStatus }
  | { type: "result"; result: ClassifyResult }
  | { type: "score-result"; result: ScoreResult }
  | { type: "classify-error"; id: number; message: string }
  | { type: "train-progress"; progress: TrainProgress }
  | { type: "train-done"; summary: TrainSummary }
  | { type: "train-error"; message: string; cancelled: boolean }
  | { type: "test-progress"; kind: TestKind; done: number; total: number }
  | { type: "accuracy-done"; report: AccuracyReport }
  | { type: "stress-done"; report: StressReport }
  | { type: "test-error"; kind: TestKind; message: string; cancelled: boolean }
  | { type: "stats"; id: number; tensors: number | null }
  | { type: "log"; level: "info" | "warn" | "error"; message: string };
