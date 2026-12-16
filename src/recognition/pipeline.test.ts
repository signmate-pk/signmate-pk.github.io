/**
 * End to end, without a camera: a continuous stream of tracked frames (rest, sign, rest, sign, …) goes
 * through the same steps as the Translate screen — segmentation → features → few-shot recognition with
 * boundary cuts → decision → sentence → English.
 */
import { describe, expect, it } from "vitest";
import { extractFeatures } from "../features/extract";
import { cropSequence, mirrorSequence, type Sequence } from "../features/sequence";
import { SentenceBuilder } from "../language/sentence";
import { FIELD, FRAME_STRIDE } from "../training/sampleFormat";
import { circling, syntheticCapture, syntheticSign } from "../training/testSamples";
import { aggregateVariants, combineScores, decide } from "./combine";
import { KnnIndex, makeTemplate } from "./knn";
import { networkInput, rankEvidence, rankSign, signEvidence } from "./recognizer";
import { Segmenter } from "./segmenter";

const FRAME_MS = 1000 / 30;
const VOCABULARY: Record<string, number> = { me: 50, go: 100, school: 150, tomorrow: 230 };

const index = new KnnIndex();
for (const [wordId, n] of Object.entries(VOCABULARY)) {
  index.setWord(
    wordId,
    Array.from({ length: 3 }, (_, take) => makeTemplate(wordId, `${wordId}-${take}`, extractFeatures(syntheticSign(n, take)))),
  );
}
index.calibrate();

/** Joins recordings into one stream with continuous time; rest = no hands in view. */
function stream(parts: Sequence[]): Sequence {
  const total = parts.reduce((sum, part) => sum + part.frameCount, 0);
  const frames = new Float32Array(total * FRAME_STRIDE);
  let offset = 0;
  for (const part of parts) {
    frames.set(part.frames.subarray(0, part.frameCount * FRAME_STRIDE), offset * FRAME_STRIDE);
    offset += part.frameCount;
  }
  for (let i = 0; i < total; i += 1) frames[i * FRAME_STRIDE + FIELD.TIME] = i * FRAME_MS;
  return { frames, frameCount: total, width: 1280, height: 720 };
}

const rest = (frames = 15) => syntheticCapture({ frames });

function slice(sequence: Sequence, from: number, to: number): Sequence {
  const frames = sequence.frames.slice(from * FRAME_STRIDE, (to + 1) * FRAME_STRIDE);
  const t0 = frames[FIELD.TIME];
  for (let i = 0; i <= to - from; i += 1) frames[i * FRAME_STRIDE + FIELD.TIME] -= t0;
  return { ...sequence, frames, frameCount: to - from + 1 };
}

/** Raised hands and wrist speed per frame (shoulder widths per second), like the live recognizer. */
function activity(sequence: Sequence) {
  const aspect = sequence.width / sequence.height;
  const shoulders = 0.24 * aspect;
  let speed = 0;
  return Array.from({ length: sequence.frameCount }, (_, i) => {
    const base = i * FRAME_STRIDE;
    const present = sequence.frames[base + FIELD.RIGHT_PRESENT] > 0.5;
    let fastest = 0;
    if (present && i > 0 && sequence.frames[base - FRAME_STRIDE + FIELD.RIGHT_PRESENT] > 0.5) {
      const dx = (sequence.frames[base + FIELD.RIGHT] - sequence.frames[base - FRAME_STRIDE + FIELD.RIGHT]) * aspect;
      const dy = sequence.frames[base + FIELD.RIGHT + 1] - sequence.frames[base - FRAME_STRIDE + FIELD.RIGHT + 1];
      fastest = Math.hypot(dx, dy) / shoulders / (FRAME_MS / 1000);
    }
    speed = 0.5 * speed + 0.5 * fastest;
    return { time: i * FRAME_MS, raised: present ? 1 : 0, speed };
  });
}

function translate(signs: string[]): { words: string[]; english: string } {
  // Repetition 3: a new recording, like the 3 in the library but not one of them.
  const input = stream([rest(), ...signs.flatMap((word) => [syntheticSign(VOCABULARY[word], 3), rest()])]);
  const segmenter = new Segmenter();
  const sentence = new SentenceBuilder();
  let lastAccepted: { wordId: string; at: number } | null = null;
  activity(input).forEach((sample, i) => {
    const event = segmenter.push(i, sample);
    if (event?.type !== "end") return;
    const sign = slice(input, event.startIndex, event.endIndex);
    const lists = [
      [0, 0],
      [0.1, 0],
      [0, 0.1],
    ].map(([start, end]) => {
      const cut = cropSequence(sign, start, end);
      return combineScores(index.classify([extractFeatures(cut), extractFeatures(mirrorSequence(cut))]), null, 0);
    });
    const { ranked, agreement } = aggregateVariants(lists);
    const decision = decide(ranked, agreement, { threshold: 0.5, minAgreement: 2 / 3, cooldownMs: 1000, lastAccepted, now: sample.time });
    if (decision.kind !== "accepted") return;
    lastAccepted = { wordId: decision.wordId, at: sample.time };
    sentence.add({ wordId: decision.wordId, word: decision.wordId, confidence: decision.confidence, at: sample.time });
  });
  const finished = sentence.finish("pause", input.frameCount * FRAME_MS);
  return { words: finished?.words.map((w) => w.wordId) ?? [], english: finished?.english ?? "" };
}

describe("sign → text pipeline", () => {
  it("segments a continuous stream and translates the sentence", () => {
    const result = translate(["me", "go", "school", "tomorrow"]);
    expect(result.words).toEqual(["me", "go", "school", "tomorrow"]);
    expect(result.english).toBe("I will go to school tomorrow.");
  });

  it("recognizes a left-handed signer through the mirrored match", () => {
    const left = mirrorSequence(syntheticSign(VOCABULARY.school, 3));
    const ranked = combineScores(index.classify([extractFeatures(left), extractFeatures(mirrorSequence(left))]), null, 0);
    expect(ranked[0].wordId).toBe("school");
  });

  it("shows the network the mirror image only of a sign made with the left hand", () => {
    const right = syntheticCapture({ frames: 30, right: circling(0.4, 0.5) });
    const left = mirrorSequence(right);
    const both = syntheticCapture({ frames: 30, left: circling(0.6, 0.5), right: circling(0.4, 0.5) });
    const plain = [new Float32Array(1)];
    const mirrored = [new Float32Array(1)];
    expect(networkInput(right, plain, mirrored)).toBe(plain);
    expect(networkInput(left, plain, mirrored)).toBe(mirrored);
    expect(networkInput(both, plain, mirrored)).toBe(plain);
    // Mirrored matching switched off (Settings): the sign as it is.
    expect(networkInput(left, plain, null)).toBe(plain);
  });

  it("ranks a sign the same in one step or as evidence mixed afterwards", async () => {
    const context = { index, classifier: null, mirrored: true };
    const sign = syntheticSign(VOCABULARY.school, 3);
    const direct = await rankSign(context, sign, true);
    const evidence = await signEvidence(context, sign, true);
    expect(evidence.knn).toHaveLength(3); // one few-shot result per boundary cut
    expect(evidence.network).toBeNull();
    const mixed = rankEvidence(evidence, 0.8); // no network: the weight changes nothing
    expect(mixed.ranked.map((w) => [w.wordId, w.score])).toEqual(direct.ranked.map((w) => [w.wordId, w.score]));
    expect(mixed.agreement).toBe(direct.agreement);
    expect(mixed.ranked[0].wordId).toBe("school");
    expect(mixed.usedNetwork).toBe(false);
  });
});
