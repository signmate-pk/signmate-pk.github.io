/**
 * Training tool page (development only: http://localhost:5180/tools/train-tool.html while the dev
 * server runs). The work happens in trainWorker.ts; this page shows progress and keeps the last
 * report in window.__training for scripted runs: window.__runTraining(config).
 */
import type { RunConfig } from "./trainWorker";

interface TrainingState {
  phase: "idle" | "running" | "done" | "error";
  stage: string;
  log: string[];
  report: unknown;
  error: string | null;
}

const state: TrainingState = { phase: "idle", stage: "", log: [], report: null, error: null };
const logBox = document.getElementById("log") as HTMLPreElement;
const statusBox = document.getElementById("status") as HTMLElement;

function log(line: string): void {
  state.log.push(line);
  if (state.log.length > 600) state.log.shift();
  logBox.textContent = state.log.slice(-80).join("\n");
  statusBox.textContent = `${state.phase} · ${state.stage}`;
}

export const DEFAULT_RUN: RunConfig = {
  stores: ["asl-signs-rerun", "mendeley-asl-alphabet"],
  testStores: ["mendeley-asl-alphabet-eval"],
  maxPerWord: 80,
  closenessScales: [],
  // 0.2 is what the app's formula gives a network with about 61 % validation accuracy.
  networkWeights: [0.2, 0.35, 0.5, 0.65, 0.8],
  widths: null,
  mirrorProbability: null,
  negatives: "asl-signs-rerun-other",
  otherPerSign: null,
  otherHeldOutSigns: [],
  testSigners: [],
  validationSigners: [],
  templatesPerWord: 12,
  maxEpochs: 60,
  minEpochs: 20,
  patience: 10,
  leftHanded: true,
  maxFalse: 0.05,
  maxWrong: 0.08,
  saveAs: null,
  finalEpochs: null,
};

let worker: Worker | null = null;
let onFinished: (() => void) | null = null;

/**
 * Several runs one after another (e.g. signer folds, each saved with its own saveAs so its report is
 * kept as processed/models/<saveAs>.report.json). window.__folds holds each run's report or error.
 */
function runFolds(runs: Partial<RunConfig>[]): void {
  const results: { config: Partial<RunConfig>; report: unknown; error: string | null }[] = [];
  Object.assign(window, { __folds: results });
  const next = (index: number) => {
    if (index >= runs.length) {
      onFinished = null;
      log(`all ${runs.length} runs finished`);
      return;
    }
    onFinished = () => {
      results.push({ config: runs[index], report: state.report, error: state.error });
      next(index + 1);
    };
    log(`run ${index + 1} of ${runs.length}`);
    runTraining(runs[index]);
  };
  next(0);
}

function runTraining(overrides: Partial<RunConfig>): void {
  if (state.phase === "running") return;
  const config = { ...DEFAULT_RUN, ...overrides };
  state.phase = "running";
  state.report = null;
  state.error = null;
  worker?.terminate();
  worker = new Worker(new URL("./trainWorker.ts", import.meta.url), { type: "module" });
  worker.onmessage = (event: MessageEvent) => {
    const message = event.data as { type: string; stage?: string; detail?: string; report?: unknown; message?: string };
    if (message.type === "progress") {
      state.stage = `${message.stage}: ${message.detail}`;
      log(state.stage);
    } else if (message.type === "done") {
      state.report = message.report;
      state.phase = "done";
      log("done");
      onFinished?.();
    } else if (message.type === "error") {
      state.error = message.message ?? "unknown error";
      state.phase = "error";
      log(`ERROR ${state.error}`);
      onFinished?.();
    }
  };
  worker.onerror = (event) => {
    state.error = event.message;
    state.phase = "error";
    log(`ERROR ${event.message}`);
    onFinished?.();
  };
  log(`run: ${JSON.stringify(config)}`);
  worker.postMessage({ type: "run", config });
}

Object.assign(window, { __training: state, __runTraining: runTraining, __runFolds: runFolds });
