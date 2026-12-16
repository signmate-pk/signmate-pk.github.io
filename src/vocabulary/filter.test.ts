import { describe, expect, it } from "vitest";
import { filterWords, mustRecordYourself, studioStats, DEFAULT_FILTER } from "./filter";
import { isWeak, measuredHandedness, wordStatus, type WordRecord } from "./types";

function word(id: string, patch: Partial<WordRecord> = {}): WordRecord {
  return {
    id,
    word: id,
    category: "Greetings",
    synonyms: [],
    oneOrTwoHanded: "one",
    samplesCount: 0,
    trained: false,
    emoji: null,
    builtIn: true,
    order: 0,
    poorSamples: 0,
    twoHandSamples: 0,
    createdAt: 0,
    updatedAt: 0,
    ...patch,
  };
}

const WORDS = [
  word("hello", { synonyms: ["hi"], samplesCount: 5 }),
  word("goodbye", { samplesCount: 2 }),
  word("thanks", { samplesCount: 6, poorSamples: 3 }),
  word("mother", { category: "Family" }),
  word("family", { category: "Family", samplesCount: 5, trained: true }),
];

describe("word status", () => {
  it("classifies progress", () => {
    expect(wordStatus(WORDS[0], 5)).toBe("ready");
    expect(wordStatus(WORDS[1], 5)).toBe("recording");
    expect(wordStatus(WORDS[3], 5)).toBe("new");
    expect(wordStatus(WORDS[4], 5)).toBe("trained");
  });

  it("flags weak words: too few samples or too many poor ones", () => {
    expect(isWeak(WORDS[0])).toBe(false);
    expect(isWeak(WORDS[1])).toBe(true); // 2 samples
    expect(isWeak(WORDS[2])).toBe(true); // 3 of 6 poor
    expect(isWeak(WORDS[3])).toBe(false); // not started is not weak
  });

  it("measures handedness from at least 3 samples", () => {
    expect(measuredHandedness(word("a", { samplesCount: 2, twoHandSamples: 2 }))).toBeNull();
    expect(measuredHandedness(word("a", { samplesCount: 5, twoHandSamples: 4 }))).toBe("two");
    expect(measuredHandedness(word("a", { samplesCount: 5, twoHandSamples: 1 }))).toBe("one");
  });
});

describe("filterWords", () => {
  const ids = (list: WordRecord[]) => list.map((w) => w.id);

  it("searches words and synonyms", () => {
    expect(ids(filterWords(WORDS, { ...DEFAULT_FILTER, query: "HI" }, 5))).toEqual(["hello"]);
  });

  it("filters by category and status", () => {
    expect(ids(filterWords(WORDS, { ...DEFAULT_FILTER, category: "Family" }, 5))).toEqual(["mother", "family"]);
    expect(ids(filterWords(WORDS, { ...DEFAULT_FILTER, status: "ready" }, 5))).toEqual(["hello", "thanks", "family"]);
    expect(ids(filterWords(WORDS, { ...DEFAULT_FILTER, status: "new" }, 5))).toEqual(["mother"]);
    expect(ids(filterWords(WORDS, { ...DEFAULT_FILTER, status: "weak" }, 5))).toEqual(["goodbye", "thanks"]);
  });

  it("shows the active words, and the words the user has to record", () => {
    // "thanks" and "family" are not active (the active word is "thank-you"; FAMILY has no data).
    expect(ids(filterWords(WORDS, { ...DEFAULT_FILTER, set: "active" }, 5))).toEqual(["hello", "goodbye", "mother"]);
    const words = [word("help"), word("name"), word("letter-z"), word("letter-j"), word("hello"), word("letter-a")];
    expect(ids(filterWords(words, { ...DEFAULT_FILTER, set: "record" }, 5))).toEqual(["help", "name", "letter-z", "letter-j"]);
    expect(mustRecordYourself("sorry")).toBe(false); // Basic, no data, but not active
  });
});

describe("studioStats", () => {
  it("counts the dashboard numbers", () => {
    expect(studioStats(WORDS, 5)).toEqual({ total: 5, ready: 3, trained: 1, samples: 18, weak: 2, started: 4 });
  });
});
