/**
 * Chooses which dataset files to download, before anything is downloaded: a few recordings of each
 * wanted word, spread over as many different signers as possible. Pure (unit-tested); the script
 * scripts/pick-dataset-files.mjs reads the index files and writes the lists.
 *
 *  - asl-signs (train.csv) and its Rerun Set (labels.parqet): Parquet landmark files, one per recording.
 *  - WLASL (WLASL_v0.3.json + missing.txt): one video per instance; some videos hold several signs, so
 *    the frame range is kept for the later conversion.
 */
import { varietyOrder, type TrainEntry } from "./aslSigns";

// The labels reader lives with the importer, which reads the same file; kept here for the picking script.
export { entriesFromLabels } from "./aslSigns";

/** A dataset path is data, not trusted: relative, forward slashes, no "..", no drive letters. */
export function isSafeRelativePath(path: string): boolean {
  if (!path || path.length > 300) return false;
  if (/^[a-zA-Z]:|^[\\/]/.test(path) || path.includes("\\")) return false;
  return path.split("/").every((part) => part !== "" && part !== "." && part !== ".." && /^[\w.-]+$/.test(part));
}

const text = (value: unknown): string => (value === null || value === undefined ? "" : String(value).trim());

export interface Pick<T> {
  picked: T[];
  /** Files chosen per word (0 for a wanted word the dataset does not have). */
  counts: Record<string, number>;
  /** Signers per word among the chosen files. */
  signers: Record<string, number>;
  /** Wanted words with no files at all. */
  missing: string[];
  /** Entries refused because their path was unsafe. */
  rejected: number;
}

/** Up to `perWord` recordings of each wanted word, one signer after another (reproducible with `seed`). */
export function pickRecordings(entries: readonly TrainEntry[], words: readonly string[], perWord: number, seed: number): Pick<TrainEntry> {
  const wanted = new Set(words);
  const bySign = new Map<string, TrainEntry[]>();
  let rejected = 0;
  for (const entry of entries) {
    if (!wanted.has(entry.sign)) continue;
    if (!isSafeRelativePath(entry.path)) {
      rejected += 1;
      continue;
    }
    const list = bySign.get(entry.sign);
    if (list) list.push(entry);
    else bySign.set(entry.sign, [entry]);
  }
  const picked: TrainEntry[] = [];
  const counts: Record<string, number> = {};
  const signers: Record<string, number> = {};
  const missing: string[] = [];
  for (const word of words) {
    const chosen = varietyOrder(bySign.get(word) ?? [], seed).slice(0, perWord);
    counts[word] = chosen.length;
    signers[word] = new Set(chosen.map((entry) => entry.participant)).size;
    if (chosen.length === 0) missing.push(word);
    picked.push(...chosen);
  }
  return { picked, counts, signers, missing, rejected };
}

// ------------------------------------------------------------------ WLASL

export interface WlaslClip {
  videoId: string;
  gloss: string;
  signer: string;
  /** Path inside the Kaggle dataset: videos/<id>.mp4 */
  path: string;
  /** 1-based first frame of the sign; frameEnd -1 = to the end of the video. */
  frameStart: number;
  frameEnd: number;
  fps: number;
  split: string;
  source: string;
}

const integer = (value: unknown, fallback: number): number => {
  const number = Number(value);
  return Number.isFinite(number) ? Math.round(number) : fallback;
};

/** Every instance of WLASL_v0.3.json whose video is present (not listed in missing.txt). */
export function wlaslClips(json: unknown, missing: ReadonlySet<string>): WlaslClip[] {
  if (!Array.isArray(json)) throw new Error("WLASL_v0.3.json should be a list of glosses.");
  const clips: WlaslClip[] = [];
  for (const entry of json as { gloss?: unknown; instances?: unknown }[]) {
    const gloss = text(entry?.gloss).toLowerCase();
    if (!gloss || !Array.isArray(entry.instances)) continue;
    for (const instance of entry.instances as Record<string, unknown>[]) {
      const videoId = text(instance.video_id);
      if (!/^\w+$/.test(videoId) || missing.has(videoId)) continue;
      clips.push({
        videoId,
        gloss,
        signer: text(instance.signer_id) || "unknown",
        path: `videos/${videoId}.mp4`,
        frameStart: integer(instance.frame_start, 1),
        frameEnd: integer(instance.frame_end, -1),
        fps: integer(instance.fps, 25),
        split: text(instance.split),
        source: text(instance.source),
      });
    }
  }
  return clips;
}

/** The video ids listed in missing.txt (one per line). */
export function parseMissingList(content: string): Set<string> {
  return new Set(content.split(/\r?\n/).map((line) => line.trim()).filter((line) => /^\w+$/.test(line)));
}

/** Up to `perGloss` clips per wanted gloss, one signer after another. */
export function pickWlasl(clips: readonly WlaslClip[], glosses: readonly string[], perGloss: number, seed: number): Pick<WlaslClip> {
  const byPath = new Map(clips.map((clip) => [clip.path, clip]));
  const entries: TrainEntry[] = clips.map((clip) => ({ path: clip.path, participant: clip.signer, sequenceId: clip.videoId, sign: clip.gloss }));
  const result = pickRecordings(entries, glosses, perGloss, seed);
  return { ...result, picked: result.picked.map((entry) => byPath.get(entry.path) as WlaslClip) };
}

/**
 * Download order: the 1st file of every word, then the 2nd of every word, and so on. A download that
 * stops early (rate limits, a closed laptop) still leaves every word with a similar number of files.
 */
export function interleaveByWord<T extends { sign?: string; gloss?: string }>(picked: readonly T[]): T[] {
  const byWord = new Map<string, T[]>();
  for (const item of picked) {
    const word = item.sign ?? item.gloss ?? "";
    const list = byWord.get(word);
    if (list) list.push(item);
    else byWord.set(word, [item]);
  }
  const lists = [...byWord.values()];
  const out: T[] = [];
  for (let round = 0; out.length < picked.length; round += 1) {
    for (const list of lists) if (round < list.length) out.push(list[round]);
  }
  return out;
}

/** Estimated download size in GB. */
export function estimateGB(files: number, averageFileMB: number): number {
  return (files * averageFileMB) / 1024;
}
