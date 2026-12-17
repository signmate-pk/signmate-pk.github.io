/**
 * Main-thread side of the recognition worker: starts it on first use, sends signs to classify,
 * tracks training, and publishes status for React. TensorFlow.js is only ever loaded inside the worker.
 */
import { recordDiagnostic } from "../lib/diagnostics";
import { library } from "../storage/useLibrary";
import type { AccuracyReport, StressReport } from "./evaluate";
import type { TrainProgress } from "./model";
import type {
  AccuracyTestRequest,
  ClassifyResult,
  FromWorker,
  RecognizerOptions,
  RecognizerStatus,
  ScoreResult,
  SignInput,
  TestKind,
  ToWorker,
  TrainSummary,
} from "./protocol";

export type TrainingState =
  | { state: "idle" }
  | { state: "running"; progress: TrainProgress | null; startedAt: number }
  | { state: "done"; summary: TrainSummary }
  | { state: "error"; message: string; cancelled: boolean };

/** The Accuracy Test page's state; the last reports are kept while the app runs. */
export interface TestState {
  running: { kind: TestKind; done: number; total: number } | null;
  accuracy: AccuracyReport | null;
  stress: StressReport | null;
  error: { kind: TestKind; message: string } | null;
}

const INITIAL_STATUS: RecognizerStatus = {
  state: "starting",
  words: 0,
  templates: 0,
  letters: 0,
  letterTemplates: 0,
  lettersMissing: [],
  modelClasses: [],
  modelLoading: true,
  modelAccuracy: null,
  modelTrainedAt: null,
  backend: null,
};

class RecognizerClient {
  private worker: Worker | null = null;
  private status: RecognizerStatus = INITIAL_STATUS;
  private training: TrainingState = { state: "idle" };
  private readonly pending = new Map<number, { resolve: (result: ClassifyResult) => void; reject: (error: Error) => void }>();
  private readonly pendingScores = new Map<number, { resolve: (result: ScoreResult) => void; reject: (error: Error) => void }>();
  private nextId = 1;
  private readonly listeners = new Set<() => void>();
  private options: RecognizerOptions = { mirrored: true };
  private restarts = 0;
  private test: TestState = { running: null, accuracy: null, stress: null, error: null };
  private readonly pendingStats = new Map<number, (tensors: number | null) => void>();
  /** Time of the last classification inside the worker (ms), for the performance panel. */
  lastInferenceMs: number | null = null;
  /** Listeners for every final classification (the metrics module measures them). */
  private readonly resultListeners = new Set<(result: ClassifyResult) => void>();

  readonly getStatus = (): RecognizerStatus => this.status;
  readonly getTraining = (): TrainingState => this.training;
  readonly getTest = (): TestState => this.test;

  onResult(listener: (result: ClassifyResult) => void): () => void {
    this.resultListeners.add(listener);
    return () => this.resultListeners.delete(listener);
  }

  private setTest(patch: Partial<TestState>): void {
    this.test = { ...this.test, ...patch };
    this.emit();
  }

  readonly subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  private emit(): void {
    for (const listener of this.listeners) listener();
  }

  /** Starts the worker (once). */
  start(): void {
    if (this.worker) return;
    const worker = new Worker(new URL("./worker.ts", import.meta.url), { type: "module", name: "signbridge-recognizer" });
    worker.onmessage = (event: MessageEvent<FromWorker>) => this.handle(event.data);
    worker.onerror = (event) => {
      recordDiagnostic("error", "recognizer", `The recognition worker stopped: ${event.message || "unknown error"}`);
      this.fail("The recognizer stopped unexpectedly.");
      worker.terminate();
      this.worker = null;
      if (this.restarts < 2) {
        this.restarts += 1;
        window.setTimeout(() => this.start(), 1000);
      }
    };
    this.worker = worker;
    this.send({ type: "init", assetBase: new URL(".", document.baseURI).href, options: this.options });
  }

  private send(message: ToWorker, transfer: Transferable[] = []): void {
    this.worker?.postMessage(message, transfer);
  }

  private fail(message: string): void {
    for (const { reject } of this.pending.values()) reject(new Error(message));
    for (const { reject } of this.pendingScores.values()) reject(new Error(message));
    this.pending.clear();
    this.pendingScores.clear();
    for (const resolve of this.pendingStats.values()) resolve(null);
    this.pendingStats.clear();
    this.status = { ...this.status, state: "error", message };
    if (this.test.running) this.test = { ...this.test, running: null, error: { kind: this.test.running.kind, message } };
    this.emit();
  }

  private handle(message: FromWorker): void {
    switch (message.type) {
      case "status":
        this.status = message.status;
        this.emit();
        break;
      case "result": {
        this.lastInferenceMs = message.result.ms;
        this.pending.get(message.result.id)?.resolve(message.result);
        this.pending.delete(message.result.id);
        for (const listener of this.resultListeners) listener(message.result);
        break;
      }
      case "test-progress":
        this.setTest({ running: { kind: message.kind, done: message.done, total: message.total } });
        break;
      case "accuracy-done":
        this.setTest({ running: null, accuracy: message.report, error: null });
        break;
      case "stress-done":
        this.setTest({ running: null, stress: message.report, error: null });
        break;
      case "test-error":
        this.setTest({ running: null, error: message.cancelled ? null : { kind: message.kind, message: message.message } });
        break;
      case "stats":
        this.pendingStats.get(message.id)?.(message.tensors);
        this.pendingStats.delete(message.id);
        break;
      case "score-result":
        this.lastInferenceMs = message.result.ms;
        this.pendingScores.get(message.result.id)?.resolve(message.result);
        this.pendingScores.delete(message.result.id);
        break;
      case "classify-error":
        this.pending.get(message.id)?.reject(new Error(message.message));
        this.pendingScores.get(message.id)?.reject(new Error(message.message));
        this.pending.delete(message.id);
        this.pendingScores.delete(message.id);
        recordDiagnostic("error", "recognizer", message.message);
        break;
      case "train-progress":
        if (this.training.state === "running") {
          this.training = { ...this.training, progress: message.progress };
          this.emit();
        }
        break;
      case "train-done":
        this.training = { state: "done", summary: message.summary };
        void library.setTrained(message.summary.classes);
        recordDiagnostic(
          "info",
          "recognizer",
          `Model trained on ${message.summary.classes.length} words in ${(message.summary.ms / 1000).toFixed(0)} s (${message.summary.backend})`,
        );
        this.emit();
        break;
      case "train-error":
        this.training = { state: "error", message: message.message, cancelled: message.cancelled };
        if (!message.cancelled) recordDiagnostic("error", "recognizer", `Training failed: ${message.message}`);
        this.emit();
        break;
      case "log":
        recordDiagnostic(message.level, "recognizer", message.message);
        break;
    }
  }

  setOptions(options: RecognizerOptions): void {
    this.options = options;
    this.send({ type: "options", options });
  }

  /** Classifies a sign. `variants` adds the boundary cuts used for the stability check. */
  classify(sign: SignInput, variants: boolean): Promise<ClassifyResult> {
    this.start();
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      this.send({ type: "classify", id, sign, variants }, [sign.frames.buffer]);
    });
  }

  /** Learn mode: how well a sign matches one target word. */
  score(sign: SignInput, wordId: string): Promise<ScoreResult> {
    this.start();
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      this.pendingScores.set(id, { resolve, reject });
      this.send({ type: "score", id, sign, wordId }, [sign.frames.buffer]);
    });
  }

  train(minSamples: number): void {
    if (this.training.state === "running") return;
    this.start();
    this.training = { state: "running", progress: null, startedAt: Date.now() };
    this.emit();
    this.send({ type: "train", minSamples });
  }

  cancelTraining(): void {
    this.send({ type: "cancel-train" });
  }

  /** Accuracy Test: tests every recording as if it were new (see evaluate.ts). */
  runAccuracyTest(request: AccuracyTestRequest): void {
    if (this.test.running) return;
    this.start();
    this.setTest({ running: { kind: "accuracy", done: 0, total: 0 }, error: null });
    this.send({ type: "accuracy-test", request });
  }

  /** Stress test: many classifications in a row, for speed and memory. */
  runStressTest(signs: number): void {
    if (this.test.running) return;
    this.start();
    this.setTest({ running: { kind: "stress", done: 0, total: signs }, error: null });
    this.send({ type: "stress-test", signs });
  }

  cancelTest(): void {
    this.send({ type: "cancel-test" });
  }

  /** Live TensorFlow.js tensors in the worker (null when it is not running or has no network backend). */
  tensorCount(): Promise<number | null> {
    if (!this.worker) return Promise.resolve(null);
    const id = this.nextId++;
    return new Promise((resolve) => {
      this.pendingStats.set(id, resolve);
      this.send({ type: "stats", id });
    });
  }

  get started(): boolean {
    return this.worker !== null;
  }

  dismissTrainingResult(): void {
    if (this.training.state !== "running") {
      this.training = { state: "idle" };
      this.emit();
    }
  }
}

export const recognizer = new RecognizerClient();
