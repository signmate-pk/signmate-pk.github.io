/**
 * The personal-data audit: what is in a library (a backup file), seen from the owner's side. Which
 * recognized words have the user's own recordings and how many, which rely on starter (dataset)
 * recordings only, how and when they were recorded, and what the stored network was trained on.
 * Read-only and pure (scripts/personal-audit.mjs prints it).
 */
import { isDatasetSample, PERSONAL_PRIORITY_MIN } from "../datasets/origin";
import type { ModelRecord, SampleRecord } from "../storage/types";
import { isRecognized } from "../vocabulary/active";
import type { WordRecord } from "../vocabulary/types";
import { sessionIndex, sessionsOf, type Session } from "./sessions";

/** What the audit reads: a backup's content without the landmark data. */
export interface AuditInput {
  createdAt: number;
  words: readonly WordRecord[];
  samples: readonly Omit<SampleRecord, "data">[];
  models: readonly Omit<ModelRecord, "data">[];
  deletedBuiltIns: readonly string[];
}

export interface AuditWord {
  wordId: string;
  word: string;
  builtIn: boolean;
  own: number;
  dataset: number;
  /** Own recordings graded poor. */
  poor: number;
  /** Own recordings in which both hands signed. */
  twoHanded: number;
  /** Sessions the own recordings come from. */
  sessions: number;
}

export interface AuditModel {
  id: string;
  createdAt: number;
  /** Starter library version for its pre-trained network, null for one trained in the app. */
  starter: number | null;
  featureVersion: unknown;
  classes: number;
  trainedOnOwn: number | null;
  trainedOnDataset: number | null;
  /** Recognized words the network has no output for. */
  missingWords: string[];
  /** Network outputs for words that are not recognized (ignored by the recognizer). */
  extraClasses: string[];
  validationAccuracy: number | null;
  networkWeight: number | null;
}

export interface Stats {
  min: number;
  median: number;
  max: number;
}

export interface PersonalAudit {
  createdAt: number;
  /** Recognized words with at least one recording. */
  words: AuditWord[];
  /** Recognized words with PERSONAL_PRIORITY_MIN+ own recordings (matched by those first). */
  personalWords: string[];
  /** Recognized words with no own recording at all: they rely on starter recordings. */
  starterOnlyWords: string[];
  /** Recognized words with 1 or 2 own recordings (below the personal-first minimum). */
  fewOwnWords: string[];
  ownRecordings: number;
  datasetRecordings: number;
  /** Built-in active words the user deleted. */
  deletedActive: string[];
  sessions: Session[];
  fps: Stats | null;
  frames: Stats | null;
  cameraSizes: Record<string, number>;
  grades: Record<string, number>;
  issues: Record<string, number>;
  /** Own one-handed recordings by the hand that signed. */
  dominantHand: { right: number; left: number };
  models: AuditModel[];
  warnings: string[];
}

function stats(values: readonly number[]): Stats | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  return { min: sorted[0], median: sorted[Math.floor(sorted.length / 2)], max: sorted[sorted.length - 1] };
}

function count<T>(items: readonly T[], key: (item: T) => string): Record<string, number> {
  const out: Record<string, number> = {};
  for (const item of items) out[key(item)] = (out[key(item)] ?? 0) + 1;
  return out;
}

const num = (value: unknown): number | null => (typeof value === "number" && Number.isFinite(value) ? value : null);

export function auditLibrary(input: AuditInput): PersonalAudit {
  const words = new Map(input.words.map((word) => [word.id, word]));
  const recognized = (wordId: string) => {
    const word = words.get(wordId);
    return word ? isRecognized(wordId, word.builtIn) : false;
  };
  const samples = input.samples.filter((sample) => recognized(sample.wordId));
  const own = samples.filter((sample) => !isDatasetSample(sample.id));
  const sessions = sessionsOf(own.map((sample) => sample.createdAt));

  const byWord = new Map<string, Omit<SampleRecord, "data">[]>();
  for (const sample of samples) byWord.set(sample.wordId, [...(byWord.get(sample.wordId) ?? []), sample]);
  const auditWords: AuditWord[] = [...byWord].map(([wordId, list]) => {
    const mine = list.filter((sample) => !isDatasetSample(sample.id));
    return {
      wordId,
      word: words.get(wordId)?.word ?? wordId,
      builtIn: words.get(wordId)?.builtIn ?? true,
      own: mine.length,
      dataset: list.length - mine.length,
      poor: mine.filter((sample) => sample.quality.grade === "poor").length,
      twoHanded: mine.filter((sample) => sample.quality.handsUsed === "two").length,
      sessions: new Set(mine.map((sample) => sessionIndex(sessions, sample.createdAt))).size,
    };
  });
  auditWords.sort((a, b) => b.own - a.own || a.wordId.localeCompare(b.wordId));

  const recognizedIds = new Set(auditWords.map((word) => word.wordId));
  const models: AuditModel[] = input.models.map((model) => {
    const meta = model.meta;
    const classes = Array.isArray(meta.classes) ? (meta.classes as unknown[]).filter((c): c is string => typeof c === "string") : [];
    const trained = Array.isArray(meta.trainedSampleIds) ? (meta.trainedSampleIds as unknown[]).filter((c): c is string => typeof c === "string") : null;
    return {
      id: model.id,
      createdAt: model.createdAt,
      starter: num(meta.starter),
      featureVersion: meta.featureVersion,
      classes: classes.length,
      trainedOnOwn: trained ? trained.filter((id) => !isDatasetSample(id)).length : null,
      trainedOnDataset: trained ? trained.filter(isDatasetSample).length : null,
      missingWords: [...recognizedIds].filter((id) => !classes.includes(id)).sort(),
      extraClasses: classes.filter((id) => !recognizedIds.has(id)).sort(),
      validationAccuracy: num(meta.validationAccuracy),
      networkWeight: num(meta.networkWeight),
    };
  });

  let right = 0;
  let left = 0;
  for (const sample of own) {
    if (sample.quality.handsUsed !== "one") continue;
    if (sample.quality.leftRatio > sample.quality.rightRatio) left += 1;
    else right += 1;
  }

  const personalWords = auditWords.filter((word) => word.own >= PERSONAL_PRIORITY_MIN).map((word) => word.wordId);
  const starterOnlyWords = auditWords.filter((word) => word.own === 0).map((word) => word.wordId);
  const fewOwnWords = auditWords.filter((word) => word.own > 0 && word.own < PERSONAL_PRIORITY_MIN).map((word) => word.wordId);
  const fps = stats(own.map((sample) => sample.fps));

  const warnings: string[] = [];
  if (fps && fps.median < 20) {
    warnings.push(`Your recordings ran at a median of ${fps.median.toFixed(1)} frames per second (target 30): the laptop tracked slowly while recording.`);
  }
  for (const model of models) {
    if (model.trainedOnOwn === 0) warnings.push(`The stored network "${model.id}" was trained on dataset recordings only (${model.trainedOnDataset}), none of yours.`);
    if (model.missingWords.length) warnings.push(`The stored network has no output for: ${model.missingWords.join(", ")}.`);
  }
  if (starterOnlyWords.length) warnings.push(`${starterOnlyWords.length} recognized words have none of your recordings: ${starterOnlyWords.join(", ")}.`);
  const multiSession = auditWords.filter((word) => word.own > 0 && word.sessions > 1).length;
  if (own.length && multiSession * 2 < auditWords.filter((word) => word.own > 0).length) {
    warnings.push("Most words were recorded in a single session, so tests on your recordings are optimistic for a new day or room.");
  }

  return {
    createdAt: input.createdAt,
    words: auditWords,
    personalWords,
    starterOnlyWords,
    fewOwnWords,
    ownRecordings: own.length,
    datasetRecordings: samples.length - own.length,
    deletedActive: input.deletedBuiltIns.filter((id) => isRecognized(id, true)).sort(),
    sessions,
    fps,
    frames: stats(own.map((sample) => sample.frameCount)),
    cameraSizes: count(own, (sample) => `${sample.width}x${sample.height}`),
    grades: count(own, (sample) => sample.quality.grade),
    issues: count(
      own.flatMap((sample) => sample.quality.issues),
      (issue) => issue,
    ),
    dominantHand: { right, left },
    models,
    warnings,
  };
}
