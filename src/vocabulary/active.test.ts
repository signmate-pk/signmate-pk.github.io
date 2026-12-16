import { describe, expect, it } from "vitest";
import vocabulary from "../data/vocabulary.json";
import { ACTIVE_WORD_IDS, DROPPED_AFTER_TRAINING, EVERYDAY_WORDS, isActiveWord, isRecognized, MAX_ACTIVE_WORDS, PRIORITY_WORDS, SEPARATED_PAIRS, testableWords } from "./active";
import { hasShippableData, isBasic } from "./basic";

const ids = new Set(vocabulary.entries.map((entry) => entry.id));

describe("active vocabulary", () => {
  it("has exactly 50 words, never more than the limit, with no word listed twice", () => {
    expect(MAX_ACTIVE_WORDS).toBe(50);
    expect(ACTIVE_WORD_IDS.size).toBe(50);
    expect(ACTIVE_WORD_IDS.size).toBeLessThanOrEqual(MAX_ACTIVE_WORDS);
    expect(ACTIVE_WORD_IDS.size).toBe(PRIORITY_WORDS.length + EVERYDAY_WORDS.length);
  });

  it("keeps the 7 priority words", () => {
    expect([...PRIORITY_WORDS].sort()).toEqual(["apple", "hello", "help", "please", "thank-you", "water", "yes"]);
    for (const id of PRIORITY_WORDS) expect(isActiveWord(id), id).toBe(true);
  });

  it("matches only everyday words, not fingerspelling letters", () => {
    expect([...ACTIVE_WORD_IDS].filter((id) => id.startsWith("letter-"))).toEqual([]);
  });

  it("uses only Basic ASL words that exist in the shipped vocabulary", () => {
    for (const id of ACTIVE_WORD_IDS) {
      expect(ids.has(id), id).toBe(true);
      expect(isBasic(id), id).toBe(true);
    }
  });

  it("never keeps both words of a look-alike pair", () => {
    for (const [a, b] of SEPARATED_PAIRS) expect(isActiveWord(a) && isActiveWord(b), `${a} / ${b}`).toBe(false);
    for (const id of ["my", "sad", "cry", "eye", "same", "stay"]) expect(isActiveWord(id), id).toBe(false);
  });

  it("covers every active word with shipped data except the two the user records", () => {
    const ownOnly = [...ACTIVE_WORD_IDS].filter((id) => !hasShippableData(id)).sort();
    expect(ownOnly).toEqual(["help", "name"]);
  });

  it("recognizes active words and the user's own words, not other built-in words", () => {
    expect(isRecognized("hello", true)).toBe(true);
    expect(isRecognized("my", true)).toBe(false);
    expect(isRecognized("letter-a", true)).toBe(false);
    expect(isRecognized("my-cat", false)).toBe(true);
  });

  it("no longer recognizes the words dropped after training", () => {
    expect(DROPPED_AFTER_TRAINING).toHaveLength(15);
    for (const id of ["man", "tomorrow", "mad", "bad", "hot", "wait"]) expect(DROPPED_AFTER_TRAINING).toContain(id);
    for (const id of DROPPED_AFTER_TRAINING) {
      expect(isActiveWord(id), id).toBe(false);
      expect(isRecognized(id, true), id).toBe(false);
    }
  });

  it("tests only recognized words that have at least 2 recordings", () => {
    const words = [
      { id: "hello", builtIn: true, samplesCount: 12 },
      { id: "my", builtIn: true, samplesCount: 12 }, // removed look-alike: not tested
      { id: "help", builtIn: true, samplesCount: 1 }, // one recording cannot be left out
      { id: "my-cat", builtIn: false, samplesCount: 3 }, // the user's own word
    ];
    expect(testableWords(words).map((w) => w.id)).toEqual(["hello", "my-cat"]);
  });
});
