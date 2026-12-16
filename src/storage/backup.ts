/**
 * The backup file: vocabulary + all samples + trained models in ONE gzip-compressed file
 * (".signbridge"), for safe-keeping and for moving everything to the exhibition laptop.
 *
 * Layout before compression:
 *   "SBK1" | header length (uint32, little-endian) | header JSON (UTF-8) | binary payloads
 * The header lists every word, sample and model; each sample/model names the byte range of its data.
 */
import { FRAME_STRIDE, SAMPLE_LAYOUT_VERSION } from "../training/sampleFormat";
import type { SampleQuality } from "../training/sampleQuality";
import type { Handedness, WordRecord } from "../vocabulary/types";
import type { ModelRecord, SampleRecord } from "./types";

export const BACKUP_FORMAT = "signbridge-backup";
export const BACKUP_VERSION = 1;
export const BACKUP_EXTENSION = ".signbridge";
const MAGIC = "SBK1";

export interface BackupContent {
  createdAt: number;
  language: string;
  languageName: string;
  words: WordRecord[];
  samples: SampleRecord[];
  models: ModelRecord[];
  /** Built-in words the user deleted (so they are not re-added). */
  deletedBuiltIns: string[];
  /** Entries in the file that were damaged or invalid and were skipped. */
  skipped: number;
}

interface BinaryRef {
  offset: number;
  length: number;
}

interface Header {
  format: string;
  version: number;
  createdAt: number;
  language: string;
  languageName: string;
  deletedBuiltIns: string[];
  words: WordRecord[];
  samples: (Omit<SampleRecord, "data"> & BinaryRef)[];
  models: (Omit<ModelRecord, "data"> & BinaryRef)[];
}

export class BackupError extends Error {
  override name = "BackupError";
}

async function gzip(bytes: Uint8Array): Promise<Blob> {
  const stream = new Blob([bytes as BlobPart]).stream().pipeThrough(new CompressionStream("gzip"));
  return new Response(stream).blob();
}

async function gunzip(blob: Blob): Promise<Uint8Array> {
  const stream = blob.stream().pipeThrough(new DecompressionStream("gzip"));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

export async function encodeBackup(content: Omit<BackupContent, "skipped">): Promise<Blob> {
  let offset = 0;
  const payloads: ArrayBuffer[] = [];
  const place = (data: ArrayBuffer): BinaryRef => {
    const ref = { offset, length: data.byteLength };
    payloads.push(data);
    offset += data.byteLength;
    return ref;
  };
  const header: Header = {
    format: BACKUP_FORMAT,
    version: BACKUP_VERSION,
    createdAt: content.createdAt,
    language: content.language,
    languageName: content.languageName,
    deletedBuiltIns: content.deletedBuiltIns,
    words: content.words,
    samples: content.samples.map(({ data, ...meta }) => ({ ...meta, ...place(data) })),
    models: content.models.map(({ data, ...meta }) => ({ ...meta, ...place(data) })),
  };
  const headerBytes = new TextEncoder().encode(JSON.stringify(header));
  const out = new Uint8Array(8 + headerBytes.length + offset);
  out.set(new TextEncoder().encode(MAGIC), 0);
  new DataView(out.buffer).setUint32(4, headerBytes.length, true);
  out.set(headerBytes, 8);
  let position = 8 + headerBytes.length;
  for (const payload of payloads) {
    out.set(new Uint8Array(payload), position);
    position += payload.byteLength;
  }
  return gzip(out);
}

// ------------------------------------------------------------------ validation of untrusted files

const isString = (value: unknown): value is string => typeof value === "string";
const isNumber = (value: unknown): value is number => typeof value === "number" && Number.isFinite(value);
const isObject = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null;

export function sanitizeWord(value: unknown): WordRecord | null {
  if (!isObject(value)) return null;
  const { id, word, category, synonyms, oneOrTwoHanded } = value;
  if (!isString(id) || !id || id.length > 80 || !isString(word) || !word.trim() || !isString(category)) return null;
  if (oneOrTwoHanded !== "one" && oneOrTwoHanded !== "two") return null;
  const now = Date.now();
  return {
    id,
    word: word.trim().slice(0, 60),
    category: category.trim().slice(0, 40) || "Custom",
    synonyms: Array.isArray(synonyms) ? synonyms.filter(isString).map((s) => s.trim().slice(0, 60)).filter(Boolean) : [],
    oneOrTwoHanded: oneOrTwoHanded as Handedness,
    emoji: isString(value.emoji) ? value.emoji.slice(0, 8) : null,
    builtIn: value.builtIn === true,
    order: isNumber(value.order) ? value.order : 0,
    samplesCount: 0, // recounted from the samples after import
    poorSamples: 0,
    twoHandSamples: 0,
    trained: value.trained === true,
    createdAt: isNumber(value.createdAt) ? value.createdAt : now,
    updatedAt: isNumber(value.updatedAt) ? value.updatedAt : now,
  };
}

function sanitizeQuality(value: unknown): SampleQuality | null {
  if (!isObject(value) || !isNumber(value.score) || !Array.isArray(value.issues)) return null;
  if (value.grade !== "good" && value.grade !== "ok" && value.grade !== "poor") return null;
  if (value.handsUsed !== "one" && value.handsUsed !== "two" && value.handsUsed !== "none") return null;
  return value as unknown as SampleQuality;
}

function sanitizeSample(value: unknown, bytes: Uint8Array, base: number): SampleRecord | null {
  if (!isObject(value)) return null;
  const { id, wordId, offset, length, frameCount, stride, layout } = value;
  if (!isString(id) || !isString(wordId) || !isNumber(offset) || !isNumber(length) || !isNumber(frameCount)) return null;
  if (stride !== FRAME_STRIDE || layout !== SAMPLE_LAYOUT_VERSION) return null;
  if (length !== frameCount * FRAME_STRIDE * 2 || offset < 0 || base + offset + length > bytes.length) return null;
  const quality = sanitizeQuality(value.quality);
  if (!quality || !isNumber(value.width) || !isNumber(value.height) || !isNumber(value.fps) || !isNumber(value.durationMs)) {
    return null;
  }
  return {
    id,
    wordId,
    createdAt: isNumber(value.createdAt) ? value.createdAt : Date.now(),
    layout: SAMPLE_LAYOUT_VERSION,
    stride: FRAME_STRIDE,
    frameCount,
    fps: value.fps,
    width: value.width,
    height: value.height,
    durationMs: value.durationMs,
    data: bytes.slice(base + offset, base + offset + length).buffer,
    quality,
  };
}

function sanitizeModel(value: unknown, bytes: Uint8Array, base: number): ModelRecord | null {
  if (!isObject(value)) return null;
  const { id, kind, offset, length } = value;
  if (!isString(id) || !isString(kind) || !isNumber(offset) || !isNumber(length)) return null;
  if (offset < 0 || base + offset + length > bytes.length) return null;
  return {
    id,
    kind,
    createdAt: isNumber(value.createdAt) ? value.createdAt : Date.now(),
    meta: isObject(value.meta) ? value.meta : {},
    data: bytes.slice(base + offset, base + offset + length).buffer,
  };
}

/** Reads and validates a backup file. Damaged entries are skipped (and counted), never imported. */
export async function decodeBackup(file: Blob): Promise<BackupContent> {
  let bytes: Uint8Array;
  try {
    bytes = await gunzip(file);
  } catch {
    throw new BackupError("This is not a SignBridge backup file (it could not be decompressed).");
  }
  if (bytes.length < 8 || new TextDecoder().decode(bytes.subarray(0, 4)) !== MAGIC) {
    throw new BackupError("This is not a SignBridge backup file.");
  }
  const headerLength = new DataView(bytes.buffer, bytes.byteOffset).getUint32(4, true);
  if (8 + headerLength > bytes.length) throw new BackupError("The backup file is incomplete (cut off while copying?).");
  let header: unknown;
  try {
    header = JSON.parse(new TextDecoder().decode(bytes.subarray(8, 8 + headerLength)));
  } catch {
    throw new BackupError("The backup file is damaged.");
  }
  if (!isObject(header) || header.format !== BACKUP_FORMAT) throw new BackupError("This is not a SignBridge backup file.");
  if (!isNumber(header.version) || header.version > BACKUP_VERSION) {
    throw new BackupError("This backup was made by a newer version of SignBridge. Update the app first.");
  }
  const base = 8 + headerLength;
  let skipped = 0;
  const keep = <T,>(list: unknown, read: (value: unknown) => T | null): T[] => {
    if (!Array.isArray(list)) return [];
    const result: T[] = [];
    for (const item of list) {
      const value = read(item);
      if (value) result.push(value);
      else skipped += 1;
    }
    return result;
  };
  const words = keep(header.words, sanitizeWord);
  const samples = keep(header.samples, (value) => sanitizeSample(value, bytes, base));
  const models = keep(header.models, (value) => sanitizeModel(value, bytes, base));
  return {
    createdAt: isNumber(header.createdAt) ? header.createdAt : 0,
    language: isString(header.language) ? header.language : "",
    languageName: isString(header.languageName) ? header.languageName : "",
    deletedBuiltIns: Array.isArray(header.deletedBuiltIns) ? header.deletedBuiltIns.filter(isString) : [],
    words,
    samples,
    models,
    skipped,
  };
}

export function backupFileName(date = new Date()): string {
  const pad = (n: number) => String(n).padStart(2, "0");
  return `signbridge-backup-${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}-${pad(date.getHours())}${pad(date.getMinutes())}${BACKUP_EXTENSION}`;
}
