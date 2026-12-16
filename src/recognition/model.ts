/**
 * The sequence neural network (TensorFlow.js, runs only inside the recognition worker).
 *
 *   input T × D features → per-frame projection (48)
 *   → temporal convolution (window 5, 64) → temporal convolution (window 5, 64)
 *   → attention pooling (learns which moments of the sign matter) → dropout → softmax over words
 *
 * The temporal convolutions are written as "unfold the time window, then a dense layer": exactly a
 * 1D convolution, but built from matrix multiplications. TF.js's WebAssembly backend has no gradient
 * for convolution kernels, while matrix multiplication trains fast on WebGL, WebAssembly and CPU.
 *
 * Trained in the browser on the user's recordings, with fresh augmentation for every batch.
 */
import * as tf from "@tensorflow/tfjs-core";
import "@tensorflow/tfjs-backend-cpu";
import "@tensorflow/tfjs-backend-webgl";
import { setWasmPaths } from "@tensorflow/tfjs-backend-wasm";
import {
  initializers,
  input,
  layers,
  loadLayersModel,
  model as functionalModel,
  type LayersModel,
  type LayerVariable,
  type Shape,
  type SymbolicTensor,
} from "@tensorflow/tfjs-layers";
import { DEFAULT_TRAIN_OPTIONS, DEFAULT_WIDTHS } from "../config/engine";
import { augmentSequence, mulberry32, randomAugment, type AugmentVersion } from "../features/augment";
import { extractFeatures, FEATURE_VERSION, FEATURES_PER_FRAME, SEQUENCE_LENGTH } from "../features/extract";
import type { Sequence } from "../features/sequence";

const T = SEQUENCE_LENGTH;
const D = FEATURES_PER_FRAME;
export const MODEL_FORMAT = "signbridge-sequence-model";
/**
 * Smallest spread used to standardize a feature. Features are in body/hand units or cosines (order 1);
 * a feature that hardly varied in the recordings (one signer, rigid hand shape) must not be divided by
 * almost zero, or a new person's small difference becomes a huge input and training diverges.
 */
const STD_FLOOR = 0.05;
/** Standardized inputs are clipped to ±CLIP as a final safety net. */
const CLIP = 8;

/** Attention pooling: a learned weighted average over time. */
class AttentionPooling extends layers.Layer {
  static className = "AttentionPooling";
  private kernel: LayerVariable | null = null;

  override build(inputShape: Shape | Shape[]): void {
    const shape = (Array.isArray(inputShape[0]) ? inputShape[0] : inputShape) as Shape;
    this.kernel = this.addWeight("attention_kernel", [shape[2] as number, 1], "float32", initializers.glorotUniform({}));
    this.built = true;
  }

  override computeOutputShape(inputShape: Shape | Shape[]): Shape {
    const shape = (Array.isArray(inputShape[0]) ? inputShape[0] : inputShape) as Shape;
    return [shape[0], shape[2]];
  }

  override call(inputs: tf.Tensor | tf.Tensor[]): tf.Tensor {
    return tf.tidy(() => {
      const x = (Array.isArray(inputs) ? inputs[0] : inputs) as tf.Tensor3D;
      const [, steps, features] = x.shape;
      const kernel = (this.kernel as LayerVariable).read();
      const scores = tf.reshape(tf.matMul(tf.reshape(x, [-1, features]), kernel), [-1, steps]);
      const weights = tf.expandDims(tf.softmax(scores, -1), -1);
      return tf.sum(tf.mul(x, weights), 1);
    });
  }
}
tf.serialization.registerClass(AttentionPooling);

/** Stacks each frame with its neighbours: [B, T, C] → [B, T, C × size] (zero-padded at the ends). */
class TemporalUnfold extends layers.Layer {
  static className = "TemporalUnfold";
  private readonly size: number;

  constructor(args: { size: number; name?: string; trainable?: boolean }) {
    super(args);
    this.size = args.size;
  }

  override computeOutputShape(inputShape: Shape | Shape[]): Shape {
    const shape = (Array.isArray(inputShape[0]) ? inputShape[0] : inputShape) as Shape;
    return [shape[0], shape[1], (shape[2] as number) * this.size];
  }

  override call(inputs: tf.Tensor | tf.Tensor[]): tf.Tensor {
    return tf.tidy(() => {
      const x = (Array.isArray(inputs) ? inputs[0] : inputs) as tf.Tensor3D;
      const half = Math.floor(this.size / 2);
      const padded = tf.pad(x, [[0, 0], [half, this.size - 1 - half], [0, 0]]);
      const steps = x.shape[1];
      const windows: tf.Tensor3D[] = [];
      for (let k = 0; k < this.size; k += 1) windows.push(tf.slice(padded, [0, k, 0], [-1, steps, -1]));
      return tf.concat(windows, 2);
    });
  }

  override getConfig(): tf.serialization.ConfigDict {
    return { ...super.getConfig(), size: this.size };
  }
}
tf.serialization.registerClass(TemporalUnfold);

/** Picks the fastest available backend: WebGL (GPU), then WebAssembly, then plain JavaScript. */
export async function initBackend(wasmBase: string | null, order: readonly string[] = ["webgl", "wasm", "cpu"]): Promise<string> {
  for (const name of order) {
    try {
      if (name === "wasm") {
        if (!wasmBase) continue;
        setWasmPaths(wasmBase);
      }
      if (await tf.setBackend(name)) {
        await tf.ready();
        return name;
      }
    } catch {
      // Try the next backend.
    }
  }
  throw new Error("TensorFlow.js could not start on this browser.");
}

/**
 * A network class for movements that are none of the words (trained on signs outside the
 * vocabulary). It is never shown: it has no recordings in the library, and the recognizer passes on
 * network scores only for words that have (recognizer.ts networkScores). It only takes probability
 * away from the words when a movement is none of them.
 */
export const OTHER_CLASS = "__other__";

/** Layer widths: [per-frame projection, first temporal layer, second temporal layer]. */
export type NetworkWidths = readonly [number, number, number];
/** The default widths (config/engine.ts). */
export { DEFAULT_WIDTHS };

export function buildClassifier(classCount: number, widths: NetworkWidths = DEFAULT_WIDTHS): LayersModel {
  const inputs = input({ shape: [T, D] });
  // Per-frame projection 133 → widths[0] first: cuts the compute of everything after it.
  let x = layers.dense({ units: widths[0], activation: "relu" }).apply(inputs) as SymbolicTensor;
  x = new TemporalUnfold({ size: 5 }).apply(x) as SymbolicTensor;
  x = layers.dense({ units: widths[1], activation: "relu" }).apply(x) as SymbolicTensor;
  x = new TemporalUnfold({ size: 5 }).apply(x) as SymbolicTensor;
  x = layers.dense({ units: widths[2], activation: "relu" }).apply(x) as SymbolicTensor;
  x = new AttentionPooling({}).apply(x) as SymbolicTensor;
  x = layers.dropout({ rate: 0.3 }).apply(x) as SymbolicTensor;
  const outputs = layers.dense({ units: classCount, activation: "softmax" }).apply(x) as SymbolicTensor;
  return functionalModel({ inputs, outputs });
}

export interface TrainingExample {
  wordId: string;
  /** The recording's id: the network remembers which recordings it trained on (Accuracy Test). */
  sampleId?: string;
  /** Loads the sign (decoded on demand, so a large library is never all in memory as floats). */
  sequence: () => Sequence;
  /** Held out to measure accuracy (never trained on). */
  validation: boolean;
}

export interface TrainOptions {
  maxEpochs: number;
  /** Never stop before this many epochs (small libraries otherwise stop underfit). */
  minEpochs: number;
  batchSize: number;
  /** Epochs without validation improvement before stopping. */
  patience: number;
  seed: number;
  /** Share of training examples mirrored (left-handed signers). */
  mirrorProbability: number;
  labelSmoothing: number;
  /** Network size (DEFAULT_WIDTHS when left out). */
  widths?: NetworkWidths;
  /** The augmentation set (features/augment.ts); 1 when left out. */
  augmentation?: AugmentVersion;
}

/**
 * Retrain's training run (DEFAULT_TRAIN_OPTIONS, in config/engine.ts). Augmentation version 2 (lower
 * frame rates, hand shift) measured no better on the owner's recordings (2026-12-09, 3-fold, two seeds,
 * as Retrain trains): 116 and 114 of 123 right against 114 and 117 for version 1, and other people's
 * held-out recordings 273 and 270 of 324 against 271 and 275. Kept as an option.
 */
export { DEFAULT_TRAIN_OPTIONS };

export interface TrainProgress {
  epoch: number;
  epochs: number;
  loss: number;
  accuracy: number;
  validationAccuracy: number | null;
  elapsedMs: number;
}

export interface Classifier {
  model: LayersModel;
  classes: string[];
  mean: Float32Array;
  std: Float32Array;
  validationAccuracy: number | null;
  validationCount: number;
  trainAccuracy: number;
  trainedAt: number;
  sampleCount: number;
  epochs: number;
  /** Recordings the network was trained on (null: unknown, a model saved before this was kept). */
  trainedSampleIds: string[] | null;
  /** The starter library's pre-trained network (its version), or null for one trained in the app. */
  starter: number | null;
  /**
   * How much the network counts against few-shot matching (combine.ts), chosen on held-out signers by
   * the training tool. null: worked out from validation accuracy (networkWeight), as for a network
   * trained in the app.
   */
  networkWeight: number | null;
}

/** Live TensorFlow.js tensors (memory check: must not grow while the app runs). */
export function tensorCount(): number {
  return tf.memory().numTensors;
}

/** Per-feature mean and spread over every frame of the training set (for input standardization). */
function featureStats(features: Float32Array[]): { mean: Float32Array; std: Float32Array } {
  const mean = new Float32Array(D);
  const square = new Float32Array(D);
  let frames = 0;
  for (const matrix of features) {
    for (let t = 0; t < T; t += 1) {
      for (let k = 0; k < D; k += 1) {
        const value = matrix[t * D + k];
        mean[k] += value;
        square[k] += value * value;
      }
      frames += 1;
    }
  }
  const std = new Float32Array(D);
  for (let k = 0; k < D; k += 1) {
    mean[k] /= Math.max(1, frames);
    std[k] = Math.max(STD_FLOOR, Math.sqrt(Math.max(0, square[k] / Math.max(1, frames) - mean[k] * mean[k])));
  }
  return { mean, std };
}

function standardizeInto(features: Float32Array, mean: Float32Array, std: Float32Array, out: Float32Array, offset: number): void {
  for (let t = 0; t < T; t += 1) {
    for (let k = 0; k < D; k += 1) {
      const value = (features[t * D + k] - mean[k]) / std[k];
      out[offset + t * D + k] = value > CLIP ? CLIP : value < -CLIP ? -CLIP : value;
    }
  }
}

/** Class probabilities for each feature matrix. */
export async function predictProbabilities(classifier: Classifier, features: Float32Array[]): Promise<Float32Array[]> {
  if (features.length === 0) return [];
  const batch = new Float32Array(features.length * T * D);
  features.forEach((matrix, i) => standardizeInto(matrix, classifier.mean, classifier.std, batch, i * T * D));
  const output = tf.tidy(() => classifier.model.predict(tf.tensor3d(batch, [features.length, T, D])) as tf.Tensor2D);
  const data = (await output.data()) as Float32Array;
  output.dispose();
  const k = classifier.classes.length;
  return features.map((_, i) => data.slice(i * k, (i + 1) * k));
}

function argmax(values: Float32Array): number {
  let best = 0;
  for (let i = 1; i < values.length; i += 1) if (values[i] > values[best]) best = i;
  return best;
}

const yieldToEvents = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

/**
 * Trains a new classifier. Reports progress after every epoch; `isCancelled` is checked between
 * batches. Keeps the weights of the epoch with the best validation accuracy.
 */
export async function trainClassifier(
  examples: TrainingExample[],
  options: TrainOptions,
  onProgress: (progress: TrainProgress) => void,
  isCancelled: () => boolean,
): Promise<Classifier> {
  const started = performance.now();
  const classes = [...new Set(examples.map((example) => example.wordId))].sort();
  if (classes.length < 2) throw new Error("Training needs at least two words with enough samples.");
  const classIndex = new Map(classes.map((wordId, index) => [wordId, index]));
  const train = examples.filter((example) => !example.validation);
  const validation = examples.filter((example) => example.validation);
  const random = mulberry32(options.seed);

  const { mean, std } = featureStats(train.map((example) => extractFeatures(example.sequence())));
  const validationFeatures = validation.map((example) => extractFeatures(example.sequence()));
  const validationLabels = validation.map((example) => classIndex.get(example.wordId) ?? 0);

  const model = buildClassifier(classes.length, options.widths);
  model.compile({ optimizer: tf.train.adam(0.002), loss: "categoricalCrossentropy", metrics: ["accuracy"] });
  const classifier: Classifier = {
    model,
    classes,
    mean,
    std,
    validationAccuracy: null,
    validationCount: validation.length,
    trainAccuracy: 0,
    trainedAt: Date.now(),
    // A recording may appear more than once (the user's own count more: recognition/retrain.ts).
    sampleCount: new Set(examples.map((example, i) => example.sampleId ?? `#${i}`)).size,
    epochs: 0,
    trainedSampleIds: train.every((example) => example.sampleId) ? [...new Set(train.map((example) => example.sampleId as string))] : null,
    starter: null,
    networkWeight: null,
  };

  const k = classes.length;
  const smoothing = options.labelSmoothing;
  const scratch = new Float32Array(T * D);
  let best: { accuracy: number; weights: tf.Tensor[] } | null = null;
  let patience = options.patience;
  const order = train.map((_, index) => index);

  try {
    for (let epoch = 1; epoch <= options.maxEpochs; epoch += 1) {
      for (let i = order.length - 1; i > 0; i -= 1) {
        const j = Math.floor(random() * (i + 1));
        [order[i], order[j]] = [order[j], order[i]];
      }
      let lossSum = 0;
      let accuracySum = 0;
      let batches = 0;
      for (let start = 0; start < order.length; start += options.batchSize) {
        if (isCancelled()) throw new DOMException("Training cancelled", "AbortError");
        const indices = order.slice(start, start + options.batchSize);
        const x = new Float32Array(indices.length * T * D);
        const y = new Float32Array(indices.length * k).fill(smoothing / k);
        indices.forEach((index, row) => {
          const example = train[index];
          const augmented = augmentSequence(example.sequence(), randomAugment(random, options.mirrorProbability, options.augmentation ?? 1), random);
          standardizeInto(extractFeatures(augmented, T, scratch), mean, std, x, row * T * D);
          y[row * k + (classIndex.get(example.wordId) ?? 0)] += 1 - smoothing;
        });
        const xs = tf.tensor3d(x, [indices.length, T, D]);
        const ys = tf.tensor2d(y, [indices.length, k]);
        const result = (await model.trainOnBatch(xs, ys)) as number[];
        tf.dispose([xs, ys]);
        lossSum += result[0];
        accuracySum += result[1];
        batches += 1;
        if (batches % 4 === 0) await yieldToEvents(); // let cancel messages through
      }
      classifier.trainAccuracy = accuracySum / Math.max(1, batches);
      classifier.epochs = epoch;

      let validationAccuracy: number | null = null;
      if (validation.length > 0) {
        const probabilities = await predictProbabilities(classifier, validationFeatures);
        const correct = probabilities.filter((p, i) => argmax(p) === validationLabels[i]).length;
        validationAccuracy = correct / validation.length;
      }
      onProgress({
        epoch,
        epochs: options.maxEpochs,
        loss: lossSum / Math.max(1, batches),
        accuracy: classifier.trainAccuracy,
        validationAccuracy,
        elapsedMs: performance.now() - started,
      });

      // Accuracy first; among equal accuracies, lower loss (a sharper, better-trained network) wins.
      // With few held-out samples accuracy saturates at once, so the loss keeps training going.
      const epochLoss = lossSum / Math.max(1, batches);
      const score = (validationAccuracy ?? classifier.trainAccuracy) - 0.05 * epochLoss;
      if (!best || score > best.accuracy + 1e-4) {
        best?.weights.forEach((tensor) => tensor.dispose());
        best = { accuracy: score, weights: model.getWeights().map((tensor) => tensor.clone()) };
        classifier.validationAccuracy = validationAccuracy;
        patience = options.patience;
      } else {
        patience -= 1;
      }
      if (epoch >= options.minEpochs && patience <= 0) break;
      await yieldToEvents();
    }
    if (best) model.setWeights(best.weights);
  } catch (error) {
    model.dispose();
    throw error;
  } finally {
    best?.weights.forEach((tensor) => tensor.dispose());
  }
  return classifier;
}

// ------------------------------------------------------------------ saving to / loading from IndexedDB

export interface SerializedModel {
  meta: Record<string, unknown>;
  data: ArrayBuffer;
}

export async function serializeClassifier(classifier: Classifier, backend: string): Promise<SerializedModel> {
  let artifacts: tf.io.ModelArtifacts | null = null;
  await classifier.model.save(
    tf.io.withSaveHandler(async (saved) => {
      artifacts = saved;
      return { modelArtifactsInfo: { dateSaved: new Date(), modelTopologyType: "JSON" } };
    }),
  );
  const saved = artifacts as tf.io.ModelArtifacts | null;
  if (!saved?.weightData || !saved.weightSpecs) throw new Error("The model could not be saved.");
  return {
    meta: {
      format: MODEL_FORMAT,
      featureVersion: FEATURE_VERSION,
      sequenceLength: T,
      featureCount: D,
      classes: classifier.classes,
      mean: Array.from(classifier.mean),
      std: Array.from(classifier.std),
      modelTopology: saved.modelTopology,
      weightSpecs: saved.weightSpecs,
      validationAccuracy: classifier.validationAccuracy,
      validationCount: classifier.validationCount,
      trainAccuracy: classifier.trainAccuracy,
      trainedAt: classifier.trainedAt,
      sampleCount: classifier.sampleCount,
      epochs: classifier.epochs,
      trainedSampleIds: classifier.trainedSampleIds,
      networkWeight: classifier.networkWeight,
      backend,
    },
    data: tf.io.CompositeArrayBuffer.join(saved.weightData),
  };
}

/** Rebuilds a saved classifier; null when the record is from an incompatible feature version. */
export async function deserializeClassifier(meta: Record<string, unknown>, data: ArrayBuffer): Promise<Classifier | null> {
  if (meta.format !== MODEL_FORMAT || meta.featureVersion !== FEATURE_VERSION || meta.sequenceLength !== T || meta.featureCount !== D) {
    return null;
  }
  const classes = meta.classes as string[];
  const model = await loadLayersModel(
    tf.io.fromMemory({
      modelTopology: meta.modelTopology as tf.io.ModelArtifacts["modelTopology"],
      weightSpecs: meta.weightSpecs as tf.io.WeightsManifestEntry[],
      weightData: data,
    }),
  );
  return {
    model,
    classes,
    mean: Float32Array.from(meta.mean as number[]),
    std: Float32Array.from(meta.std as number[]),
    validationAccuracy: typeof meta.validationAccuracy === "number" ? meta.validationAccuracy : null,
    validationCount: typeof meta.validationCount === "number" ? meta.validationCount : 0,
    trainAccuracy: typeof meta.trainAccuracy === "number" ? meta.trainAccuracy : 0,
    trainedAt: typeof meta.trainedAt === "number" ? meta.trainedAt : 0,
    sampleCount: typeof meta.sampleCount === "number" ? meta.sampleCount : 0,
    epochs: typeof meta.epochs === "number" ? meta.epochs : 0,
    trainedSampleIds: Array.isArray(meta.trainedSampleIds) ? (meta.trainedSampleIds as string[]) : null,
    starter: typeof meta.starter === "number" ? meta.starter : null,
    networkWeight: typeof meta.networkWeight === "number" && meta.networkWeight >= 0 && meta.networkWeight <= 1 ? meta.networkWeight : null,
  };
}
