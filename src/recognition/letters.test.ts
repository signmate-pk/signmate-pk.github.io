import { describe, expect, it } from "vitest";
import { extractFeatures } from "../features/extract";
import { FIELD } from "../training/sampleFormat";
import { circling, still, syntheticCapture } from "../training/testSamples";
import { KnnIndex, makeTemplate } from "./knn";
import { heldPart, heldRange, isLetterId, isMotionLetter, LETTER_IDS, letterPart, mergeLetterResults, MIN_HELD_FRAMES, rankLetterSign } from "./letters";
import { rankSign } from "./recognizer";
import { signCore } from "./signCore";

/** A hand that moves for `moving` frames (a circle), then holds still at (x, y) for `held` frames. */
function arriveAndHold(moving: number, held: number, x = 0.4, y = 0.5) {
  const move = circling(x - 0.15, y, 0.1);
  return syntheticCapture({ frames: moving + held, right: (i) => (i < moving ? move(i) : [x, y]) });
}

describe("letters mode", () => {
  it("knows the letter ids and nothing else", () => {
    expect(isLetterId("letter-a")).toBe(true);
    expect(isLetterId("letter-z")).toBe(true);
    for (const id of ["hello", "letters", "letter-", "letter-ab", "letter-A", "my-letter-a"]) expect(isLetterId(id), id).toBe(false);
  });

  it("keeps a still recording (a letter picture) whole", () => {
    const picture = syntheticCapture({ frames: 20, right: still(0.4, 0.5) });
    expect(heldRange(picture)).toEqual([0, 19]);
    expect(heldPart(picture)).toBe(picture);
  });

  it("matches a live letter by the handshape held at its end, not by the hand arriving", () => {
    const sign = arriveAndHold(20, 18);
    const range = heldRange(sign);
    expect(range).not.toBeNull();
    const [from, to] = range!;
    // After the movement: the smoothed speed settles a few frames later (here a 0.15 jump: 7 frames).
    expect(from).toBeGreaterThanOrEqual(20);
    expect(from).toBeLessThanOrEqual(28);
    expect(to).toBe(37);
    const held = heldPart(sign);
    expect(held.frameCount).toBe(to - from + 1);
    expect(held.frames[FIELD.TIME]).toBe(0); // times start again at the held part
  });

  it("takes the longest held stretch", () => {
    const move = circling(0.3, 0.5, 0.1);
    const twoHolds = (first: number, second: number) =>
      syntheticCapture({
        frames: 10 + first + 10 + second,
        right: (i) => (i < 10 ? move(i) : i < 10 + first ? [0.6, 0.4] : i < 20 + first ? move(i) : [0.4, 0.5]),
      });
    const [from, to] = heldRange(twoHolds(20, 8))!;
    expect(to).toBe(29); // the first hold, not the short one that ends the sign
    expect(from).toBeGreaterThanOrEqual(10);
    expect(heldRange(twoHolds(8, 20))![1]).toBe(10 + 8 + 10 + 20 - 1);
  });

  it("falls back to the sign's core when nothing is held long enough", () => {
    const moving = syntheticCapture({ frames: 30, right: circling(0.4, 0.5, 0.1) });
    expect(heldRange(moving)).toBeNull();
    expect(heldPart(moving)).toBe(signCore(moving));
    expect(heldRange(syntheticCapture({ frames: MIN_HELD_FRAMES - 1, right: still(0.4, 0.5) }))).toBeNull();
  });

  it("recognizes the letter held at the end of a live sign among still letter recordings", async () => {
    // Two "letters" recorded as still pictures in different places; the live sign arrives from near the
    // second one's place and holds the first.
    const index = new KnnIndex();
    const picture = (x: number, y: number, take: number) => heldPart(syntheticCapture({ frames: 20, right: still(x + take * 0.003, y) }));
    for (const [wordId, x, y] of [["letter-a", 0.4, 0.5], ["letter-b", 0.25, 0.5]] as const) {
      index.setWord(wordId, [0, 1, 2].map((take) => makeTemplate(wordId, `${wordId}-${take}`, extractFeatures(picture(x, y, take)))));
    }
    index.calibrate();
    const sign = arriveAndHold(20, 18, 0.4, 0.5);
    const { ranked } = await rankSign({ index, classifier: null, mirrored: false }, heldPart(sign), true);
    expect(ranked[0].wordId).toBe("letter-a");
  });

  it("lists all 26 letters, with J and Z as the letters drawn in the air", () => {
    expect(LETTER_IDS).toHaveLength(26);
    expect(LETTER_IDS[0]).toBe("letter-a");
    expect(LETTER_IDS[25]).toBe("letter-z");
    expect(LETTER_IDS.filter(isMotionLetter)).toEqual(["letter-j", "letter-z"]);
  });

  it("matches J and Z recordings by their movement and the other letters by their held handshape", () => {
    const sign = arriveAndHold(20, 18);
    expect(letterPart("letter-j", sign).frameCount).toBe(signCore(sign).frameCount);
    expect(letterPart("letter-a", sign).frameCount).toBe(heldPart(sign).frameCount);
  });

  it("merges the still and moving searches into one set of probabilities", () => {
    const merged = mergeLetterResults(
      { words: [{ wordId: "letter-a", distance: 2, probability: 1, closeness: 0.5 }], reference: 1 },
      { words: [{ wordId: "letter-j", distance: 1, probability: 1, closeness: 0.9 }], reference: 1 },
    );
    expect(merged.words.map((word) => word.wordId)).toEqual(["letter-j", "letter-a"]);
    expect(merged.words.reduce((sum, word) => sum + word.probability, 0)).toBeCloseTo(1, 6);
    expect(merged.words[0].probability).toBeGreaterThan(merged.words[1].probability);
  });

  describe("with J recorded", () => {
    /** A J drawn in the air: down, then hooking to the left (take = small variations), then a short hold. */
    const jPath = (take: number) => (i: number): [number, number] => {
      const t = Math.min(i, 24);
      return t < 14 ? [0.45 + take * 0.003, 0.38 + t * 0.012] : [0.45 + take * 0.003 - (t - 14) * 0.012, 0.548 + (t - 14) * 0.004];
    };
    const index = new KnnIndex();
    const still = (x: number, y: number, take: number) => syntheticCapture({ frames: 20, right: still2(x + take * 0.003, y) });
    const still2 = (x: number, y: number) => (): [number, number] => [x, y];
    for (const [wordId, x, y] of [["letter-a", 0.4, 0.5], ["letter-b", 0.25, 0.5], ["letter-i", 0.34, 0.6]] as const) {
      index.setWord(wordId, [0, 1, 2].map((take) => makeTemplate(wordId, `${wordId}-${take}`, extractFeatures(letterPart(wordId, still(x, y, take))))));
    }
    index.setWord(
      "letter-j",
      [0, 1, 2].map((take) => makeTemplate("letter-j", `letter-j-${take}`, extractFeatures(letterPart("letter-j", syntheticCapture({ frames: 34, right: jPath(take) }))))),
    );
    index.calibrate();

    it("recognizes a J drawn in the air", () => {
      // Its held end is the I handshape (the I recordings are where the J ends): the movement decides.
      const sign = syntheticCapture({ frames: 36, right: jPath(1) });
      expect(index.classify([extractFeatures(heldPart(sign))], undefined, (wordId) => !isMotionLetter(wordId)).words[0].wordId).toBe("letter-i");
      const { ranked, agreement } = rankLetterSign({ index, mirrored: false }, sign, true);
      expect(ranked[0].wordId).toBe("letter-j");
      expect(agreement).toBe(1);
    });

    it("still recognizes a held letter as itself, not as J", () => {
      expect(rankLetterSign({ index, mirrored: false }, arriveAndHold(20, 18, 0.4, 0.5), true).ranked[0].wordId).toBe("letter-a");
      // An I held still (arriving from the side), where the J ends: I, not J.
      expect(rankLetterSign({ index, mirrored: false }, arriveAndHold(20, 18, 0.34, 0.6), true).ranked[0].wordId).toBe("letter-i");
    });
  });
});
