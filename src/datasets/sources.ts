/**
 * The training data store: every dataset sample in one shape, with where it came from, who signed
 * it and whether its licence lets it ship inside the app. Pure (unit-tested); used by
 * scripts/build-dataset.mjs (which writes the store) and the training tool (which reads it).
 *
 * Store file: one JSON object per line (StoreSample). Frames are the app's own 16-bit sample format
 * (sampleFormat.encodeFrames), base64-encoded, so a store sample becomes an app sample unchanged.
 */
import type { HandLandmarkerResult, PoseLandmarkerResult } from "@mediapipe/tasks-vision";
import type { SampleRecord } from "../storage/types";
import { decodeFrames, encodeFrames, FRAME_STRIDE, packFrame, SAMPLE_LAYOUT_VERSION } from "../training/sampleFormat";
import type { RawCapture, SampleQuality } from "../training/sampleQuality";
import { FrameAssembler } from "../tracking/assemble";
import { HAND_POINTS, POSE_POINTS } from "../tracking/types";
import type { DataSourceId, VocabularyEntry } from "../vocabulary/types";
import { matchSigns } from "./aslSigns";

export interface StoreSample {
  id: string;
  wordId: string;
  source: DataSourceId;
  /** "<source>:<signer id>": training and testing are split by this, so no person is in both. */
  signer: string;
  /** The licence lets this sample ship in the app (CC0 / CC BY). WLASL: false, local only. */
  shippable: boolean;
  /** Mirrored to right-dominant when it was converted (a left-handed recording). */
  mirrored: boolean;
  frameCount: number;
  fps: number;
  width: number;
  height: number;
  durationMs: number;
  quality: SampleQuality;
  /** sampleFormat.encodeFrames, base64. */
  data: string;
}

export function toBase64(buffer: ArrayBuffer): string {
  const bytes = new Uint8Array(buffer);
  let text = "";
  for (let i = 0; i < bytes.length; i += 0x8000) text += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(text);
}

export function fromBase64(text: string): ArrayBuffer {
  const binary = atob(text);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
  return bytes.buffer;
}

export type StoreMeta = Pick<StoreSample, "source" | "signer" | "shippable" | "mirrored">;

export function toStoreSample(sample: SampleRecord, meta: StoreMeta): StoreSample {
  return {
    id: sample.id,
    wordId: sample.wordId,
    ...meta,
    frameCount: sample.frameCount,
    fps: sample.fps,
    width: sample.width,
    height: sample.height,
    durationMs: sample.durationMs,
    quality: sample.quality,
    data: toBase64(sample.data),
  };
}

/** A store sample as the app stores samples (IndexedDB, backups). */
export function storeToSampleRecord(sample: StoreSample, createdAt = 0): SampleRecord {
  return {
    id: sample.id,
    wordId: sample.wordId,
    createdAt,
    layout: SAMPLE_LAYOUT_VERSION,
    stride: FRAME_STRIDE,
    frameCount: sample.frameCount,
    fps: sample.fps,
    width: sample.width,
    height: sample.height,
    durationMs: sample.durationMs,
    data: fromBase64(sample.data),
    quality: sample.quality,
  };
}

/** Reads a store file; a damaged line is skipped and counted, never fatal. */
export function parseStore(text: string): { samples: StoreSample[]; damaged: number } {
  const samples: StoreSample[] = [];
  let damaged = 0;
  for (const line of text.split("\n")) {
    if (!line.trim()) continue;
    try {
      const value = JSON.parse(line) as StoreSample;
      if (typeof value.id === "string" && typeof value.wordId === "string" && typeof value.signer === "string" && typeof value.data === "string") {
        samples.push(value);
        continue;
      }
    } catch {
      // counted below
    }
    damaged += 1;
  }
  return { samples, damaged };
}

// ------------------------------------------------------------------ WLASL (frames from the dataset tool)

export interface WlaslGlosses {
  basics: readonly string[];
  numbers: readonly string[];
  letters: readonly string[];
}

/**
 * WLASL gloss → SignBridge word. Words and numbers are matched like the asl-signs signs but never to a
 * letter ("i" is the pronoun I, not the letter I); the planned letter glosses go to their letter.
 */
export function wlaslGlossMap(glosses: WlaslGlosses, entries: readonly VocabularyEntry[]): Map<string, string> {
  const map = new Map<string, string>();
  const words = matchSigns([...glosses.basics, ...glosses.numbers], entries.filter((entry) => entry.category !== "Alphabet"));
  for (const match of words.matches) map.set(match.sign, match.wordId);
  const ids = new Set(entries.map((entry) => entry.id));
  for (const letter of glosses.letters) {
    const id = `letter-${letter.toLowerCase()}`;
    if (ids.has(id)) map.set(letter.toLowerCase(), id);
  }
  return map;
}

/** The dataset tool's output for one video (tools/dataset-tool.html, processed/wlasl/<id>.json). */
export interface ToolCaptureFile {
  format: "signbridge-raw-capture";
  videoId: string;
  gloss: string;
  signer: string;
  fps: number;
  width: number;
  height: number;
  frameCount: number;
  frames: string;
}

export function captureFromToolFile(file: ToolCaptureFile): RawCapture {
  if (file.format !== "signbridge-raw-capture") throw new Error(`Not a dataset tool capture: ${String(file.format)}`);
  const frames = decodeFrames(fromBase64(file.frames));
  if (frames.length !== file.frameCount * FRAME_STRIDE) throw new Error(`${file.videoId}: ${frames.length} numbers for ${file.frameCount} frames`);
  return { frames, frameCount: file.frameCount, width: file.width, height: file.height, luminance: null };
}

// ------------------------------------------------------------------ alphabet pictures

/** Letter of an alphabet picture from its path: a one-letter folder or file-name prefix (A–Z). */
export function letterOf(path: string): string | null {
  const parts = path.split("/");
  for (let i = parts.length - 2; i >= 0; i -= 1) if (/^[a-zA-Z]$/.test(parts[i])) return parts[i].toUpperCase();
  const match = /^([a-zA-Z])(?:[_\-\s.(]|\d)/.exec(parts.at(-1) ?? "");
  return match ? match[1].toUpperCase() : null;
}

/**
 * Who stands behind an alphabet picture, as far as the file tells. The Mendeley set does not name its
 * signers; its pictures are frames cut from videos ("Train/A/A2.mp4-img-866.jpg" is from video 2 of A),
 * so the video is the closest stand-in: frames of one video must never be split between training and
 * testing. Its "Controlled Evaluation Dataset" (one separate video per letter) is one group of its own.
 */
export function alphabetSignerOf(path: string): string {
  if (/(^|\/)Controlled Evaluation Dataset\//i.test(path)) return "controlled-eval";
  const video = /^[a-zA-Z]+(\d+)\.(?:mp4|mov|avi)-img-/i.exec(path.split("/").at(-1) ?? "");
  if (video) return `video-${Number(video[1])}`;
  return "unknown";
}

/** One picture as the dataset tool saved it (processed/alphabet/<letter>.json). */
export interface AlphabetPicture {
  file: string;
  width: number;
  height: number;
  hands: { label: string | null; score: number; points: number[] }[];
  /** 33 × (x, y, z, visibility), or null when no body was found. */
  pose: number[] | null;
}

/**
 * The same picture with MediaPipe's "Left" and "Right" hand labels swapped.
 *
 * For the Mendeley alphabet crops (a hand filling a 192 × 192 picture, no body), MediaPipe's label comes
 * out the other way round from what it gives for the same hand in live camera video. The proof is
 * measured, not assumed (docs/STEP-D-EVIDENCE.md, finding 10):
 * - The palm of the imported letters faced the other way from the user's live letters and from WLASL
 *   clips. Only the sideways part stayed the same, which is what a mirror image does.
 * - Against the user's own live letters, the right letter went from 0 of 5 to 5 of 5 first guesses
 *   when the hands were mirrored.
 * - Against 51 WLASL letter clips, it went from 7 to 26.
 * Swapping the label before the live engine's own left/right step fixes this at the source. A left
 * hand then goes through the usual mirroring of left-handed samples (rightDominant).
 */
export function withHandLabelsReversed(picture: AlphabetPicture): AlphabetPicture {
  const swap = (label: string | null) => (label === "Left" ? "Right" : label === "Right" ? "Left" : label);
  return { ...picture, hands: picture.hands.map((hand) => ({ ...hand, label: swap(hand.label) })) };
}

/** How long a still picture is held as a sample: as long as a short held letter in the Studio. */
export const PICTURE_HOLD_FRAMES = 20;
const PICTURE_FPS = 30;

/**
 * A still alphabet picture → a capture of a held handshape: the same frame, repeated for
 * PICTURE_HOLD_FRAMES at 30 fps, after the live engine's own left/right assignment (FrameAssembler).
 * Nothing is added that the picture does not show: no body when none was found.
 */
export function captureFromPicture(picture: AlphabetPicture): RawCapture | null {
  const hands = picture.hands.filter((hand) => hand.points.length === HAND_POINTS * 3);
  if (hands.length === 0 || !(picture.width > 0 && picture.height > 0)) return null;
  const point = (values: number[], i: number, stride: number) => ({ x: values[i * stride], y: values[i * stride + 1], z: values[i * stride + 2] });
  const handResult = {
    landmarks: hands.map((hand) => Array.from({ length: HAND_POINTS }, (_, i) => point(hand.points, i, 3))),
    worldLandmarks: [],
    handedness: hands.map((hand) => [{ categoryName: hand.label ?? "", displayName: hand.label ?? "", score: hand.score, index: 0 }]),
    handednesses: [],
  } as unknown as HandLandmarkerResult;
  const poseResult = {
    landmarks:
      picture.pose && picture.pose.length >= POSE_POINTS * 4
        ? [Array.from({ length: POSE_POINTS }, (_, i) => ({ ...point(picture.pose as number[], i, 4), visibility: (picture.pose as number[])[i * 4 + 3] }))]
        : [],
    worldLandmarks: [],
  } as unknown as PoseLandmarkerResult;

  const assembler = new FrameAssembler(undefined, null);
  assembler.frame.width = picture.width;
  assembler.frame.height = picture.height;
  assembler.applyPose(poseResult, 0);
  assembler.applyHands(handResult, 0, picture.width / picture.height);
  const out = new Float32Array(PICTURE_HOLD_FRAMES * FRAME_STRIDE);
  for (let i = 0; i < PICTURE_HOLD_FRAMES; i += 1) {
    assembler.frame.time = (i * 1000) / PICTURE_FPS;
    packFrame(assembler.frame, 0, out, i);
  }
  return { frames: out, frameCount: PICTURE_HOLD_FRAMES, width: picture.width, height: picture.height, luminance: null };
}

/** A converted capture → the app's sample record (frames encoded the app's way). */
export function sampleFromFinalized(
  id: string,
  wordId: string,
  finalized: { frames: Float32Array; frameCount: number; fps: number; width: number; height: number; durationMs: number; quality: SampleQuality },
): SampleRecord {
  return {
    id,
    wordId,
    createdAt: 0,
    layout: SAMPLE_LAYOUT_VERSION,
    stride: FRAME_STRIDE,
    frameCount: finalized.frameCount,
    fps: finalized.fps,
    width: finalized.width,
    height: finalized.height,
    durationMs: finalized.durationMs,
    data: encodeFrames(finalized.frames),
    quality: finalized.quality,
  };
}
