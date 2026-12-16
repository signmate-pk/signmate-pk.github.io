import { describe, expect, it } from "vitest";
import { extractFeatures } from "../features/extract";
import { syntheticSign } from "../training/testSamples";
import { combineScores, decide, fewShotThreshold, IN_APP_NETWORK_SHARE, networkBarShare, OTHERS_ONLY_SHARE, penalizeOutside, type WordScore } from "./combine";
import { KnnIndex, makeTemplate, type KnnResult } from "./knn";
import { rankSign } from "./recognizer";

const knn = (words: [string, number, number, number][]): KnnResult => ({
  words: words.map(([wordId, distance, probability, closeness]) => ({ wordId, distance, probability, closeness })),
  reference: 1,
});

describe("bar share of a network trained in the app", () => {
  it("keeps the plain threshold for the starter network and lowers it for a network trained in the app", () => {
    expect(networkBarShare(null)).toBe(1);
    expect(networkBarShare({ starter: 2 })).toBe(1);
    expect(networkBarShare({ starter: null })).toBe(IN_APP_NETWORK_SHARE);
  });

  it("marks only the words the network voted on; scores stay as they are", () => {
    const scores = combineScores(knn([["a", 1, 0.8, 1], ["b", 2, 0.2, 1]]), new Map([["a", 0.9]]), 0.5, 0.65);
    const a = scores.find((s) => s.wordId === "a") as WordScore;
    const b = scores.find((s) => s.wordId === "b") as WordScore;
    expect(a).toMatchObject({ score: 0.5 * 0.9 + 0.5 * 0.8, barShare: 0.65 });
    expect(b.barShare).toBeUndefined();
    expect(combineScores(knn([["a", 1, 0.8, 1]]), new Map([["a", 0.9]]), 0.5)[0].barShare).toBeUndefined();
  });

  it("accepts a word at threshold x share", () => {
    const options = { threshold: 0.75, fewShotThreshold: 0.49, minAgreement: 0, cooldownMs: 0, lastAccepted: null, now: 0 };
    const word: WordScore = { wordId: "a", score: 0.55, fewShot: 0.5, network: 0.6, closeness: 1 };
    expect(decide([word], 1, options).kind).toBe("unsure");
    expect(decide([{ ...word, barShare: 0.65 }], 1, options).kind).toBe("accepted");
    expect(decide([{ ...word, score: 0.45, barShare: 0.65 }], 1, options).kind).toBe("unsure");
  });
});

describe("bar for words only other people recorded", () => {
  const options = { threshold: 0.75, fewShotThreshold: fewShotThreshold(0.75), minAgreement: 0, cooldownMs: 0, lastAccepted: null, now: 0 };
  const bar = 0.75 * OTHERS_ONLY_SHARE; // 0.585

  it("asks more of a word with none of the user's recordings, with or without the network", () => {
    const voted: WordScore = { wordId: "a", score: 0.55, fewShot: 0.5, network: 0.6, closeness: 1, barShare: IN_APP_NETWORK_SHARE };
    const alone: WordScore = { wordId: "a", score: 0.55, fewShot: 0.55, network: null, closeness: 1 };
    for (const word of [voted, alone]) {
      expect(decide([word], 1, options).kind).toBe("accepted");
      expect(decide([{ ...word, othersOnly: true }], 1, options).kind).toBe("unsure");
      expect(decide([{ ...word, othersOnly: true, score: bar + 0.01 }], 1, options).kind).toBe("accepted");
    }
  });

  it("never lowers a higher bar (the starter network's plain threshold)", () => {
    const word: WordScore = { wordId: "a", score: 0.7, fewShot: 0.6, network: 0.8, closeness: 1, othersOnly: true };
    expect(decide([word], 1, options).kind).toBe("unsure");
    expect(decide([{ ...word, score: 0.76 }], 1, options).kind).toBe("accepted");
  });

  it("is marked by the matcher only when none of the word's recordings is the user's own", () => {
    const features = (take: number) => extractFeatures(syntheticSign(3, take));
    const index = new KnnIndex();
    index.setWord("theirs", [makeTemplate("theirs", "asl-signs-1", features(0), 1.15), makeTemplate("theirs", "asl-signs-2", features(1), 1.15)]);
    index.setWord("mixed", [makeTemplate("mixed", "own-1", features(2)), makeTemplate("mixed", "asl-signs-3", features(3), 1.15)]);
    index.calibrate();
    // Each query is one of the word's own recordings, so the word is surely among the matches.
    const theirs = index.classify([features(0)]).words.find((w) => w.wordId === "theirs");
    const mixed = index.classify([features(2)]).words.find((w) => w.wordId === "mixed");
    expect(theirs?.othersOnly).toBe(true);
    expect(mixed).toBeDefined();
    expect(mixed?.othersOnly).toBeUndefined();
    const scores = combineScores({ words: [theirs!, mixed!], reference: 1 }, new Map([["theirs", 0.5]]), 0.5, IN_APP_NETWORK_SHARE);
    expect(scores.find((s) => s.wordId === "theirs")).toMatchObject({ othersOnly: true, barShare: IN_APP_NETWORK_SHARE });
    expect(scores.find((s) => s.wordId === "mixed")?.othersOnly).toBeUndefined();
  });
});

describe("not-a-word examples", () => {
  const scores = combineScores(knn([["hello", 0.4, 0.9, 1], ["yes", 0.8, 0.1, 1]]), null, 0);

  it("lowers a word in proportion when an outside recording is closer than its own", () => {
    const penalized = penalizeOutside(scores, knn([["hello", 0.4, 0.9, 1], ["yes", 0.8, 0.1, 1]]), { distance: 0.1 });
    expect(penalized.find((s) => s.wordId === "hello")?.score).toBeCloseTo(0.9 * (0.1 / 0.4));
    expect(penalized.find((s) => s.wordId === "yes")?.score).toBeCloseTo(0.1 * (0.1 / 0.8));
  });

  it("changes nothing when the word is closer than every outside recording, or there is none", () => {
    expect(penalizeOutside(scores, knn([["hello", 0.4, 0.9, 1], ["yes", 0.8, 0.1, 1]]), { distance: 0.5 })[0].score).toBeCloseTo(0.9);
    expect(penalizeOutside(scores, knn([]), null)).toBe(scores);
  });
});

describe("nearest outside recording", () => {
  const template = (wordId: string, sampleId: string, n: number, take: number) => makeTemplate(wordId, sampleId, extractFeatures(syntheticSign(n, take)));
  const index = new KnnIndex();
  index.setWord("circle", [0, 1, 2].map((take) => template("circle", `circle-${take}`, 3, take)));
  index.setWord("wave", [0, 1, 2].map((take) => template("wave", `wave-${take}`, 100, take)));
  index.setWord("letter-x", [template("letter-x", "own-x", 3, 7), template("letter-x", "asl-signs-x", 3, 8)]);
  index.setRecognized((wordId) => wordId !== "letter-x");
  index.calibrate();
  const query = [extractFeatures(syntheticSign(3, 5))];
  const own = (sampleId: string) => !sampleId.startsWith("asl-signs-");

  it("looks only at words that are not answered, and only at accepted recordings", () => {
    const match = index.nearestOutside(query, own);
    expect(match).toMatchObject({ wordId: "letter-x", sampleId: "own-x" });
    expect(index.nearestOutside(query, own, "own-x")).toBeNull(); // left out, the dataset one is not accepted
    expect(index.nearestOutside(query, () => true, "own-x")?.sampleId).toBe("asl-signs-x");
    expect(index.wordIds.sort()).toEqual(["circle", "wave"]);
  });

  it("turns a sign that looks like a recorded outside sign into a low score", async () => {
    const sign = syntheticSign(3, 7); // exactly the outside recording "own-x"
    const plain = await rankSign({ index, classifier: null, mirrored: false }, sign, true);
    const guarded = await rankSign({ index, classifier: null, mirrored: false, outsideExamples: own }, sign, true);
    expect(plain.ranked[0].wordId).toBe("circle");
    expect(plain.ranked[0].score).toBeGreaterThan(0.3);
    expect(guarded.ranked.find((s) => s.wordId === "circle")?.score).toBeLessThan(0.05);
    // a sign unlike the outside recording keeps its score
    const wave = syntheticSign(100, 5);
    const waveGuarded = await rankSign({ index, classifier: null, mirrored: false, outsideExamples: own }, wave, true);
    const wavePlain = await rankSign({ index, classifier: null, mirrored: false }, wave, true);
    expect(waveGuarded.ranked[0]).toMatchObject({ wordId: "wave", score: wavePlain.ranked[0].score });
  });
});
