/**
 * Importer for Google's "asl-signs" dataset (Kaggle: Isolated Sign Language Recognition): real ASL
 * recordings of 250 everyday signs by many Deaf signers, already as MediaPipe landmarks.
 *
 * It turns the recordings of the signs that are also in SignBridge's vocabulary into SignBridge
 * samples, the same 190-numbers-per-frame format the Training Studio records, and packs them into a
 * normal .signbridge backup (Train → Import → Merge). Afterwards, Retrain: the network then learns
 * from many signers instead of one.
 *
 * Dataset layout (folder given by the user):
 *   train.csv                       path, participant_id, sequence_id, sign
 *   train_landmark_files/<p>/<s>.parquet   one recording: rows of (frame, type, landmark_index, x, y, z)
 *                                   type ∈ face | left_hand | pose | right_hand; missing points are NaN
 * or its Rerun Set (CC0), the same recording format with another index:
 *   labels.parqet                   path, sign (+ sequence_id / participant_id when present)
 *   test_landmark_files/<signer>/<s>.parquet
 *
 * No Node.js imports here: the caller supplies file access (the CLI script, or tests in memory).
 */
import { parquetReadObjects, type Compressors } from "hyparquet";
import { mulberry32 } from "../features/augment";
import { isLeftHanded, mirrorSequence } from "../features/sequence";
import { encodeBackup } from "../storage/backup";
import type { SampleRecord } from "../storage/types";
import { encodeFrames, FRAME_STRIDE, packFrame, SAMPLE_LAYOUT_VERSION } from "../training/sampleFormat";
import { finalizeCapture, type RawCapture } from "../training/sampleQuality";
import { POSE } from "../tracking/landmarks";
import { createFrame, HAND_POINTS, POSE_POINTS } from "../tracking/types";
import { slugify, STATIC_CATEGORIES, type Handedness, type VocabularyEntry, type VocabularyFile, type WordRecord } from "../vocabulary/types";

// ------------------------------------------------------------------ train.csv

export interface TrainEntry {
  path: string;
  participant: string;
  sequenceId: string;
  sign: string;
}

/** Parses train.csv (columns found by name; the dataset's values contain no commas or quotes). */
export function parseTrainCsv(text: string): TrainEntry[] {
  const lines = text.split(/\r?\n/).filter((line) => line.trim());
  if (lines.length === 0) throw new Error("train.csv is empty.");
  const header = lines[0].split(",").map((name) => name.trim().toLowerCase());
  const column = (name: string) => {
    const index = header.indexOf(name);
    if (index < 0) throw new Error(`train.csv has no "${name}" column (found: ${header.join(", ")}). Is this the asl-signs dataset?`);
    return index;
  };
  const [path, participant, sequence, sign] = [column("path"), column("participant_id"), column("sequence_id"), column("sign")];
  return lines.slice(1).map((line) => {
    const cells = line.split(",").map((cell) => cell.trim());
    return { path: cells[path], participant: cells[participant], sequenceId: cells[sequence], sign: cells[sign] };
  });
}

const cellText = (value: unknown): string => (value === null || value === undefined ? "" : String(value).trim());

/**
 * Rows of the Rerun Set's labels file → the same entries as train.csv. The signer is taken from its
 * column when there is one, otherwise from the folder: test_landmark_files/<signer>/<sequence>.parquet.
 */
export function entriesFromLabels(rows: readonly Record<string, unknown>[]): TrainEntry[] {
  const out: TrainEntry[] = [];
  for (const row of rows) {
    const path = cellText(row.path);
    const sign = cellText(row.sign);
    if (!path || !sign) continue;
    const parts = path.split("/");
    const participant = cellText(row.participant_id) || (parts.length >= 3 ? parts[parts.length - 2] : "");
    const sequenceId = cellText(row.sequence_id) || (parts.at(-1) ?? "").replace(/\.parquet$/, "");
    out.push({ path, participant, sequenceId, sign });
  }
  return out;
}

export type DatasetLayout = "train.csv" | "labels.parqet";

/** The recordings listed in the folder: train.csv (asl-signs) or labels.parqet (its Rerun Set). */
export async function readDatasetIndex(files: DatasetFiles): Promise<{ entries: TrainEntry[]; layout: DatasetLayout }> {
  let csv: string | undefined;
  try {
    csv = await files.readText("train.csv");
  } catch {
    csv = undefined;
  }
  if (typeof csv === "string" && csv.trim()) return { entries: parseTrainCsv(csv), layout: "train.csv" };
  let labels: ArrayBuffer;
  try {
    labels = await files.readBinary("labels.parqet");
  } catch {
    throw new Error("No train.csv (asl-signs) or labels.parqet (its Rerun Set) in this folder.");
  }
  const rows = await parquetReadObjects({ file: labels, compressors: files.compressors });
  return { entries: entriesFromLabels(rows), layout: "labels.parqet" };
}

// ------------------------------------------------------------------ dataset signs → SignBridge words

/** Lower case, letters and digits only: "thank you" = "thankyou" = "Thank-You". */
export function normalizeName(name: string): string {
  return name.toLowerCase().replace(/[^a-z0-9]/g, "");
}

/**
 * Dataset sign names that are compounds of an English word SignBridge has, and are the same ASL sign.
 * Used only when the target exists in the vocabulary. Checked on Lifeprint (ASL University) on
 * 2026-12-03; OWIE and POTTY have no dictionary entry, so they are also checked against the WLASL
 * clips of PAIN and BATHROOM in the data (docs/STEP-D-EVIDENCE.md).
 */
export const SIGN_ALIASES: Readonly<Record<string, readonly string[]>> = {
  hesheit: ["he"], // HE/SHE/IT: one pointing sign
  minemy: ["my"], // MY/MINE: one sign
  weus: ["we"], // WE/US: one sign
  callonphone: ["call"], // Lifeprint CALL: "make a phone call", a Y hand that moves out from the head (PHONE is a separate sign)
  haveto: ["must"], // Lifeprint NEED: need / must / should / have-to "all use the same general sign"
  owie: ["hurt"], // the child's word for HURT; Lifeprint: HURT and PAIN are one sign
  potty: ["toilet"], // Lifeprint: the TOILET sign is the same sign as BATHROOM
};

/**
 * Dataset signs that a vocabulary synonym would catch, but that are a different ASL sign with another
 * meaning (YOURSELF is not YOU; LAMP is not LIGHT). They may still match a word of their own.
 */
export const NOT_THE_SAME_SIGN: ReadonlySet<string> = new Set(["yourself", "lamp"]);

export interface SignMatch {
  sign: string;
  wordId: string;
  how: "word" | "alias" | "synonym";
}

const MATCH_RANK: Record<SignMatch["how"], number> = { word: 0, alias: 1, synonym: 2 };

/**
 * Finds the SignBridge word for each dataset sign: by the word itself, by an alias, or by a synonym.
 * When two dataset signs reach the same word (DOG and PUPPY → dog, whose synonyms include "puppy"),
 * only the best match is kept: they are different ASL signs and must not be mixed into one word.
 */
export function matchSigns(signs: readonly string[], entries: readonly VocabularyEntry[]): { matches: SignMatch[]; unmatched: string[] } {
  const byWord = new Map<string, string>();
  const bySynonym = new Map<string, string>();
  for (const entry of entries) byWord.set(normalizeName(entry.word), entry.id);
  for (const entry of entries) {
    for (const synonym of entry.synonyms) {
      const key = normalizeName(synonym);
      if (!byWord.has(key) && !bySynonym.has(key)) bySynonym.set(key, entry.id);
    }
  }
  const lookup = (name: string): string | undefined => byWord.get(name) ?? bySynonym.get(name);

  const candidates: SignMatch[] = [];
  const unmatched: string[] = [];
  for (const sign of [...new Set(signs)].sort()) {
    const key = normalizeName(sign);
    if (byWord.has(key)) {
      candidates.push({ sign, wordId: byWord.get(key) as string, how: "word" });
      continue;
    }
    const alias = (SIGN_ALIASES[key] ?? []).map((target) => lookup(normalizeName(target))).find((id) => id !== undefined);
    if (alias) candidates.push({ sign, wordId: alias, how: "alias" });
    else if (bySynonym.has(key) && !NOT_THE_SAME_SIGN.has(key)) candidates.push({ sign, wordId: bySynonym.get(key) as string, how: "synonym" });
    else unmatched.push(sign);
  }

  // On a tie, the sign whose name is part of the word wins ("wake" over "awake" for WAKE UP).
  const wordKey = new Map(entries.map((entry) => [entry.id, normalizeName(entry.word)]));
  const better = (a: SignMatch, b: SignMatch) =>
    MATCH_RANK[a.how] < MATCH_RANK[b.how] ||
    (MATCH_RANK[a.how] === MATCH_RANK[b.how] &&
      (wordKey.get(a.wordId) ?? "").includes(normalizeName(a.sign)) &&
      !(wordKey.get(b.wordId) ?? "").includes(normalizeName(b.sign)));
  const best = new Map<string, SignMatch>();
  for (const match of candidates) {
    const current = best.get(match.wordId);
    if (!current || better(match, current)) {
      if (current) unmatched.push(current.sign);
      best.set(match.wordId, match);
    } else {
      unmatched.push(match.sign);
    }
  }
  return { matches: [...best.values()].sort((a, b) => a.sign.localeCompare(b.sign)), unmatched: unmatched.sort() };
}

// ------------------------------------------------------------------ one recording → SignBridge frames

export interface LandmarkRow {
  frame: number;
  type: string;
  landmarkIndex: number;
  /** NaN when MediaPipe did not find the point. */
  x: number;
  y: number;
  z: number;
}

const toNumber = (value: unknown): number => (value === null || value === undefined ? Number.NaN : Number(value));

/** Reads one recording's Parquet file (face rows are dropped: SignBridge uses hands and body). */
export async function readLandmarkRows(file: ArrayBuffer, compressors?: Compressors): Promise<LandmarkRow[]> {
  const rows = await parquetReadObjects({ file, columns: ["frame", "type", "landmark_index", "x", "y", "z"], compressors });
  const out: LandmarkRow[] = [];
  for (const row of rows) {
    const type = String(row.type);
    if (type === "face") continue;
    out.push({ frame: toNumber(row.frame), type, landmarkIndex: toNumber(row.landmark_index), x: toNumber(row.x), y: toNumber(row.y), z: toNumber(row.z) });
  }
  return out;
}

export interface ConvertOptions {
  /** Width ÷ height of the dataset's videos (landmarks are normalized by each separately). */
  aspect: number;
  fps: number;
}

/** Frame height used to express the aspect ratio in pixels (only the ratio matters). */
const FRAME_HEIGHT = 720;

interface RawFrame {
  left: Float32Array | null;
  right: Float32Array | null;
  pose: Float32Array | null;
}

const nanArray = (length: number) => new Float32Array(length).fill(Number.NaN);

function allFinite(points: Float32Array | null): points is Float32Array {
  if (!points) return false;
  for (let i = 0; i < points.length; i += 3) if (!Number.isFinite(points[i]) || !Number.isFinite(points[i + 1])) return false;
  return true;
}

function poseFinite(pose: Float32Array | null, index: number): boolean {
  return pose !== null && Number.isFinite(pose[index * 3]) && Number.isFinite(pose[index * 3 + 1]);
}

/**
 * One asl-signs recording → a SignBridge raw capture, in the live engine's conventions: unmirrored
 * image coordinates, hands in the person's anatomical left/right slots. Each hand is assigned to the
 * nearer body wrist (as the live tracker does), whatever the dataset labelled it.
 */
export function captureFromRows(rows: readonly LandmarkRow[], options: ConvertOptions): RawCapture {
  const byFrame = new Map<number, RawFrame>();
  for (const row of rows) {
    if (!Number.isFinite(row.frame)) continue;
    let frame = byFrame.get(row.frame);
    if (!frame) {
      frame = { left: null, right: null, pose: null };
      byFrame.set(row.frame, frame);
    }
    const i = row.landmarkIndex;
    let target: Float32Array | null = null;
    if (row.type === "left_hand" && i >= 0 && i < HAND_POINTS) target = frame.left ??= nanArray(HAND_POINTS * 3);
    else if (row.type === "right_hand" && i >= 0 && i < HAND_POINTS) target = frame.right ??= nanArray(HAND_POINTS * 3);
    else if (row.type === "pose" && i >= 0 && i < POSE_POINTS) target = frame.pose ??= nanArray(POSE_POINTS * 3);
    if (!target) continue;
    target[i * 3] = row.x;
    target[i * 3 + 1] = row.y;
    target[i * 3 + 2] = Number.isFinite(row.z) ? row.z : 0;
  }

  const frameNumbers = [...byFrame.keys()].sort((a, b) => a - b);
  const width = Math.round(FRAME_HEIGHT * options.aspect);
  const out = new Float32Array(frameNumbers.length * FRAME_STRIDE);
  const frame = createFrame();
  frame.width = width;
  frame.height = FRAME_HEIGHT;
  const msPerFrame = 1000 / options.fps;
  const a = options.aspect;

  frameNumbers.forEach((number, index) => {
    const raw = byFrame.get(number) as RawFrame;
    let left = allFinite(raw.left) ? raw.left : null;
    let right = allFinite(raw.right) ? raw.right : null;

    // Nearest body wrist decides the slot (aspect-correct distances).
    const pose = raw.pose;
    if (pose && poseFinite(pose, POSE.LEFT_WRIST) && poseFinite(pose, POSE.RIGHT_WRIST) && (left || right)) {
      const distance = (hand: Float32Array, wrist: number) => Math.hypot((hand[0] - pose[wrist * 3]) * a, hand[1] - pose[wrist * 3 + 1]);
      if (left && right) {
        const kept = distance(left, POSE.LEFT_WRIST) + distance(right, POSE.RIGHT_WRIST);
        const swapped = distance(left, POSE.RIGHT_WRIST) + distance(right, POSE.LEFT_WRIST);
        if (swapped < kept) [left, right] = [right, left];
      } else {
        const hand = (left ?? right) as Float32Array;
        const toLeft = distance(hand, POSE.LEFT_WRIST);
        const toRight = distance(hand, POSE.RIGHT_WRIST);
        // Only override the dataset's label when the body says so clearly.
        if (left && toRight < 0.7 * toLeft) [left, right] = [null, left];
        else if (right && toLeft < 0.7 * toRight) [left, right] = [right, null];
      }
    }

    frame.time = (number - frameNumbers[0]) * msPerFrame;
    for (const [side, points] of [["left", left], ["right", right]] as const) {
      frame[side].present = points !== null;
      frame[side].score = points ? 0.9 : 0;
      if (points) frame[side].points.set(points);
    }
    frame.pose.present = poseFinite(pose, POSE.LEFT_SHOULDER) && poseFinite(pose, POSE.RIGHT_SHOULDER);
    if (pose) {
      for (let p = 0; p < POSE_POINTS; p += 1) {
        const x = pose[p * 3];
        const y = pose[p * 3 + 1];
        const seen = Number.isFinite(x) && Number.isFinite(y) && x > -0.05 && x < 1.05 && y > -0.05 && y < 1.05;
        frame.pose.points[p * 4] = Number.isFinite(x) ? x : 0;
        frame.pose.points[p * 4 + 1] = Number.isFinite(y) ? y : 0;
        frame.pose.points[p * 4 + 2] = Number.isFinite(pose[p * 3 + 2]) ? pose[p * 3 + 2] : 0;
        frame.pose.points[p * 4 + 3] = seen ? 1 : 0;
      }
    }
    packFrame(frame, 0, out, index);
  });

  return { frames: out, frameCount: frameNumbers.length, width, height: FRAME_HEIGHT, luminance: null };
}

/**
 * Most people sign with the right hand. A one-handed recording made with the left hand is mirrored,
 * so every template is right-dominant; left-handed visitors are still recognized through SignBridge's
 * mirrored matching. Two-handed recordings are left as they are.
 */
export function rightDominant(capture: RawCapture): { capture: RawCapture; mirrored: boolean } {
  if (isLeftHanded(capture)) return { capture: { ...mirrorSequence(capture), luminance: capture.luminance }, mirrored: true };
  return { capture, mirrored: false };
}

// ------------------------------------------------------------------ aspect ratio from the hands

/** Common video shapes (width ÷ height): an estimate this close to one is snapped to it. */
const COMMON_ASPECTS = [9 / 16, 2 / 3, 3 / 4, 1, 4 / 3, 3 / 2, 16 / 9];

export interface AspectEstimate {
  aspect: number;
  /** Before snapping to a common video shape. */
  raw: number;
  handFrames: number;
}

/**
 * The videos' width ÷ height is not stored in the dataset, but x and y are normalized by width and
 * height separately. The palm is rigid: the ratio of its length to its width is the same in every
 * frame however the hand turns, but only when x is scaled by the true aspect ratio. So the aspect is
 * the value that makes that ratio most constant across many hands. (z is in x units, scaled the same.)
 */
export function estimateAspect(hands: readonly Float32Array[]): AspectEstimate {
  const usable = hands.filter((hand) => allFinite(hand)).slice(0, 4000);
  if (usable.length < 20) return { aspect: 3 / 4, raw: Number.NaN, handFrames: usable.length };
  const length = (hand: Float32Array, a: number, p: number, q: number) =>
    Math.hypot((hand[p * 3] - hand[q * 3]) * a, hand[p * 3 + 1] - hand[q * 3 + 1], (hand[p * 3 + 2] - hand[q * 3 + 2]) * a);
  const spread = (values: number[]) => {
    const mean = values.reduce((sum, v) => sum + v, 0) / values.length;
    return values.reduce((sum, v) => sum + (v - mean) ** 2, 0) / values.length;
  };
  let best = { a: 1, cost: Infinity };
  for (let a = 0.4; a <= 2.0001; a += 0.005) {
    const palm: number[] = [];
    const sides: number[] = [];
    for (const hand of usable) {
      // wrist→middle knuckle vs index→pinky knuckle; wrist→index vs wrist→pinky knuckle
      const across = length(hand, a, 5, 17);
      const toPinky = length(hand, a, 0, 17);
      if (across < 1e-6 || toPinky < 1e-6) continue;
      palm.push(Math.log(length(hand, a, 0, 9) / across));
      sides.push(Math.log(length(hand, a, 0, 5) / toPinky));
    }
    const cost = spread(palm) + spread(sides);
    if (cost < best.cost) best = { a, cost };
  }
  const snapped = COMMON_ASPECTS.find((common) => Math.abs(best.a / common - 1) < 0.05);
  return { aspect: snapped ?? best.a, raw: best.a, handFrames: usable.length };
}

// ------------------------------------------------------------------ choosing recordings

/** Recordings of one sign in a varied order: one per signer in turn, shuffled reproducibly. */
export function varietyOrder(entries: readonly TrainEntry[], seed: number): TrainEntry[] {
  const random = mulberry32(seed);
  const shuffle = <T,>(list: T[]): T[] => {
    for (let i = list.length - 1; i > 0; i -= 1) {
      const j = Math.floor(random() * (i + 1));
      [list[i], list[j]] = [list[j], list[i]];
    }
    return list;
  };
  const bySigner = new Map<string, TrainEntry[]>();
  for (const entry of entries) {
    const list = bySigner.get(entry.participant);
    if (list) list.push(entry);
    else bySigner.set(entry.participant, [entry]);
  }
  const queues = shuffle([...bySigner.values()].map((list) => shuffle([...list])));
  const out: TrainEntry[] = [];
  for (let round = 0; out.length < entries.length; round += 1) {
    for (const queue of queues) if (round < queue.length) out.push(queue[round]);
  }
  return out;
}

// ------------------------------------------------------------------ the whole import

export interface DatasetFiles {
  readText(relativePath: string): Promise<string>;
  readBinary(relativePath: string): Promise<ArrayBuffer>;
  /**
   * Whether a recording's file is on disk. Given for a download that is still running or stopped
   * early: recordings without a file are then left out before choosing, instead of counted as damaged.
   */
  exists?(relativePath: string): Promise<boolean>;
  /** Extra Parquet decompressors (Snappy is built in). */
  compressors?: Compressors;
}

export interface ImportOptions {
  /** Recordings per word, from as many different signers as possible. */
  perWord: number;
  /**
   * Width ÷ height of the videos: a number, "auto" (measured once from the hands of many signers), or
   * "per-signer" (measured for each signer, whose phone may film another shape; signers with too few
   * hands use the overall measurement).
   */
  aspect: number | "auto" | "per-signer";
  fps: number;
  /** Also add the dataset's signs that SignBridge does not have, as new words. */
  addMissing: boolean;
  seed: number;
  /** Start of every sample id (default "asl-signs"; the Rerun Set uses "asl-signs-rerun"). */
  idPrefix?: string;
  /** Only these SignBridge words (e.g. the Basic ASL set); default: every matched word. */
  onlyWords?: ReadonlySet<string>;
}

export const DEFAULT_IMPORT: ImportOptions = { perWord: 15, aspect: "auto", fps: 30, addMissing: false, seed: 1 };

export interface WordImport {
  sign: string;
  wordId: string;
  word: string;
  how: SignMatch["how"] | "added";
  available: number;
  imported: number;
  signers: number;
}

export interface ImportReport {
  layout: DatasetLayout;
  datasetSigns: number;
  recordings: number;
  /** Listed recordings whose file is not on disk (only counted when the caller can check). */
  notDownloaded: number;
  words: WordImport[];
  unmatched: string[];
  aspect: AspectEstimate & { source: "measured" | "given" };
  /** "per-signer" only: the aspect used for each signer, and whether it was measured for them. */
  aspectPerSigner: Record<string, { aspect: number; handFrames: number; own: boolean }> | null;
  samples: number;
  skipped: Record<string, number>;
  mirrored: number;
}

export const ADDED_CATEGORY = "From asl-signs";
const SKIP_ISSUES = new Set(["no-body", "hands-out"]);
/** "per-signer" aspect: recordings read per signer, and the hands needed to trust the measurement. */
const PER_SIGNER_RECORDINGS = 30;
const MIN_SIGNER_HANDS = 150;

function wordRecord(entry: VocabularyEntry, order: number, now: number, builtIn: boolean): WordRecord {
  return {
    ...entry,
    synonyms: [...entry.synonyms],
    samplesCount: 0,
    trained: false,
    emoji: null,
    builtIn,
    order,
    poorSamples: 0,
    twoHandSamples: 0,
    createdAt: now,
    updatedAt: now,
  };
}

/** One converted recording, with who signed it (training splits by signer, so no signer is in two sets). */
export interface ImportedSample {
  sample: SampleRecord;
  signer: string;
  sign: string;
  /** A left-handed one-handed recording, mirrored to right-dominant. */
  mirrored: boolean;
}

/** Only the recordings whose file is on disk (all of them when the caller cannot check). */
async function downloadedOnly(files: DatasetFiles, entries: TrainEntry[]): Promise<TrainEntry[]> {
  const exists = files.exists;
  if (!exists) return entries;
  const present: TrainEntry[] = [];
  for (let i = 0; i < entries.length; i += 256) {
    const batch = entries.slice(i, i + 256);
    const found = await Promise.all(batch.map((entry) => exists(entry.path).catch(() => false)));
    batch.forEach((entry, k) => found[k] && present.push(entry));
  }
  return present;
}

/**
 * Converts the dataset's recordings of SignBridge's words into samples. `onProgress` gets
 * (words done, words total). buildAslSignsBackup packs the result into a .signbridge backup.
 */
export async function collectAslSignsSamples(
  files: DatasetFiles,
  vocabulary: VocabularyFile,
  options: ImportOptions = DEFAULT_IMPORT,
  onProgress?: (done: number, total: number, word: string) => void,
): Promise<{ samples: ImportedSample[]; words: WordRecord[]; report: ImportReport }> {
  const index = await readDatasetIndex(files);
  const entries = await downloadedOnly(files, index.entries);
  const idPrefix = options.idPrefix ?? "asl-signs";
  const bySign = new Map<string, TrainEntry[]>();
  for (const entry of entries) {
    const list = bySign.get(entry.sign);
    if (list) list.push(entry);
    else bySign.set(entry.sign, [entry]);
  }
  const { matches, unmatched } = matchSigns([...bySign.keys()], vocabulary.entries);
  const vocabularyById = new Map(vocabulary.entries.map((entry, index) => [entry.id, { entry, index }]));
  const now = Date.now();

  // Targets: matched words, plus (optionally) every unmatched sign as a new word.
  const targets: { sign: string; entry: VocabularyEntry; order: number; builtIn: boolean; how: WordImport["how"] }[] = [];
  for (const match of matches) {
    if (options.onlyWords && !options.onlyWords.has(match.wordId)) continue;
    const { entry, index } = vocabularyById.get(match.wordId) as { entry: VocabularyEntry; index: number };
    targets.push({ sign: match.sign, entry, order: index, builtIn: true, how: match.how });
  }
  if (options.addMissing) {
    const taken = new Set(vocabulary.entries.map((entry) => entry.id));
    unmatched.forEach((sign, index) => {
      let id = `asl-${slugify(sign)}`;
      while (taken.has(id)) id += "-x";
      taken.add(id);
      const entry: VocabularyEntry = { id, word: sign, category: ADDED_CATEGORY, synonyms: [], oneOrTwoHanded: "one", samplesCount: 0, trained: false };
      targets.push({ sign, entry, order: index, builtIn: false, how: "added" });
    });
  }

  const skipped: Record<string, number> = {};
  // A missing, damaged or refused file is skipped and counted, never fatal (a big download can have a bad file).
  const read = async (entry: TrainEntry): Promise<LandmarkRow[] | null> => {
    try {
      return await readLandmarkRows(await files.readBinary(entry.path), files.compressors);
    } catch {
      skipped.unreadable = (skipped.unreadable ?? 0) + 1;
      return null;
    }
  };

  const handsOf = (rows: readonly LandmarkRow[]): Float32Array[] => {
    const byKey = new Map<string, Float32Array>();
    for (const row of rows) {
      if ((row.type !== "left_hand" && row.type !== "right_hand") || row.landmarkIndex < 0 || row.landmarkIndex >= HAND_POINTS) continue;
      const key = `${row.frame}:${row.type}`;
      let hand = byKey.get(key);
      if (!hand) {
        hand = nanArray(HAND_POINTS * 3);
        byKey.set(key, hand);
      }
      hand.set([row.x, row.y, Number.isFinite(row.z) ? row.z : 0], row.landmarkIndex * 3);
    }
    return [...byKey.values()];
  };

  // Aspect ratio: measured from hands across many signs and signers, unless given.
  let aspect: ImportReport["aspect"];
  if (options.aspect === "auto" || options.aspect === "per-signer") {
    const hands: Float32Array[] = [];
    for (const target of targets.slice(0, 60)) {
      for (const entry of varietyOrder(bySign.get(target.sign) ?? [], options.seed).slice(0, 2)) {
        const rows = await read(entry);
        if (rows) hands.push(...handsOf(rows));
      }
    }
    aspect = { ...estimateAspect(hands), source: "measured" };
  } else {
    aspect = { aspect: options.aspect, raw: options.aspect, handFrames: 0, source: "given" };
  }

  // Per signer: up to PER_SIGNER_RECORDINGS of each signer's recordings (of the wanted signs).
  let aspectPerSigner: ImportReport["aspectPerSigner"] = null;
  if (options.aspect === "per-signer") {
    aspectPerSigner = {};
    const wanted = new Set(targets.map((target) => target.sign));
    const bySigner = new Map<string, TrainEntry[]>();
    for (const entry of entries) {
      if (!wanted.has(entry.sign)) continue;
      const list = bySigner.get(entry.participant) ?? [];
      list.push(entry);
      bySigner.set(entry.participant, list);
    }
    for (const [signer, list] of bySigner) {
      const hands: Float32Array[] = [];
      for (const entry of varietyOrder(list, options.seed).slice(0, PER_SIGNER_RECORDINGS)) {
        const rows = await read(entry);
        if (rows) hands.push(...handsOf(rows));
      }
      const estimate = estimateAspect(hands);
      const own = estimate.handFrames >= MIN_SIGNER_HANDS;
      aspectPerSigner[signer] = { aspect: own ? estimate.aspect : aspect.aspect, handFrames: estimate.handFrames, own };
    }
  }
  const aspectFor = (signer: string) => aspectPerSigner?.[signer]?.aspect ?? aspect.aspect;

  delete skipped.unreadable; // counted again below, for the recordings actually tried
  const samples: ImportedSample[] = [];
  const words: WordRecord[] = [];
  const report: WordImport[] = [];
  let mirrored = 0;

  for (const [done, target] of targets.entries()) {
    onProgress?.(done, targets.length, target.sign);
    const available = bySign.get(target.sign) ?? [];
    const candidates = varietyOrder(available, options.seed);
    const isStatic = STATIC_CATEGORIES.has(target.entry.category);
    const accepted: { sample: SampleRecord; participant: string; hands: Handedness | "none"; mirrored: boolean }[] = [];
    for (const entry of candidates.slice(0, options.perWord * 3)) {
      if (accepted.length >= options.perWord) break;
      const rows = await read(entry);
      if (!rows) continue;
      let capture = captureFromRows(rows, { aspect: aspectFor(entry.participant), fps: options.fps });
      const dominant = rightDominant(capture);
      capture = dominant.capture;
      const finalized = finalizeCapture(capture, { expectedHands: target.entry.oneOrTwoHanded, isStatic });
      const problem = !finalized.accepted ? finalized.quality.issues[0] : finalized.quality.issues.find((issue) => SKIP_ISSUES.has(issue));
      if (problem) {
        skipped[problem] = (skipped[problem] ?? 0) + 1;
        continue;
      }
      if (dominant.mirrored) mirrored += 1;
      accepted.push({
        participant: entry.participant,
        hands: finalized.quality.handsUsed,
        mirrored: dominant.mirrored,
        sample: {
          id: `${idPrefix}-${entry.sequenceId}`,
          wordId: target.entry.id,
          createdAt: now + samples.length + accepted.length,
          layout: SAMPLE_LAYOUT_VERSION,
          stride: FRAME_STRIDE,
          frameCount: finalized.frameCount,
          fps: finalized.fps,
          width: finalized.width,
          height: finalized.height,
          durationMs: finalized.durationMs,
          data: encodeFrames(finalized.frames),
          quality: finalized.quality,
        },
      });
    }
    if (accepted.length === 0) continue;
    // New words take their one/two-handedness from the recordings themselves.
    const entry: VocabularyEntry = target.builtIn
      ? target.entry
      : { ...target.entry, oneOrTwoHanded: accepted.filter((a) => a.hands === "two").length * 2 > accepted.length ? "two" : "one" };
    words.push(wordRecord(entry, target.order, now, target.builtIn));
    samples.push(...accepted.map((a) => ({ sample: a.sample, signer: a.participant, sign: target.sign, mirrored: a.mirrored })));
    report.push({
      sign: target.sign,
      wordId: entry.id,
      word: entry.word,
      how: target.how,
      available: available.length,
      imported: accepted.length,
      signers: new Set(accepted.map((a) => a.participant)).size,
    });
  }
  onProgress?.(targets.length, targets.length, "");

  return {
    samples,
    words,
    report: {
      layout: index.layout,
      datasetSigns: bySign.size,
      recordings: index.entries.length,
      notDownloaded: index.entries.length - entries.length,
      words: report,
      unmatched: options.addMissing ? [] : unmatched,
      aspect,
      aspectPerSigner,
      samples: samples.length,
      skipped,
      mirrored,
    },
  };
}

/** Builds the .signbridge backup from the dataset folder (Train → Import → Merge in the app). */
export async function buildAslSignsBackup(
  files: DatasetFiles,
  vocabulary: VocabularyFile,
  options: ImportOptions = DEFAULT_IMPORT,
  onProgress?: (done: number, total: number, word: string) => void,
): Promise<{ backup: Blob; report: ImportReport }> {
  const { samples, words, report } = await collectAslSignsSamples(files, vocabulary, options, onProgress);
  const backup = await encodeBackup({
    createdAt: Date.now(),
    language: vocabulary.language,
    languageName: vocabulary.languageName,
    words,
    samples: samples.map((s) => s.sample),
    models: [],
    deletedBuiltIns: [],
  });
  return { backup, report };
}
