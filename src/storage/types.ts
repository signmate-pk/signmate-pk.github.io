import type { SampleQuality } from "../training/sampleQuality";

/** One recorded example of a sign, as stored in IndexedDB. */
export interface SampleRecord {
  id: string;
  wordId: string;
  createdAt: number;
  /** sampleFormat.SAMPLE_LAYOUT_VERSION */
  layout: number;
  /** Numbers per frame (sampleFormat.FRAME_STRIDE). */
  stride: number;
  frameCount: number;
  fps: number;
  /** Camera frame size, for aspect-correct geometry. */
  width: number;
  height: number;
  durationMs: number;
  /** 16-bit quantized frames (sampleFormat.encodeFrames). */
  data: ArrayBuffer;
  quality: SampleQuality;
}

/** A trained model (filled in by Phase 3; exported and imported with everything else). */
export interface ModelRecord {
  id: string;
  kind: string;
  createdAt: number;
  meta: Record<string, unknown>;
  data: ArrayBuffer;
}

export interface MetaRecord {
  key: string;
  value: unknown;
}
