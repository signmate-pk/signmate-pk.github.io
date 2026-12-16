import { describe, expect, it } from "vitest";
import plan from "../../scripts/data/dataset-plan.json";
import vocabulary from "../data/vocabulary.json";
import { matchSigns } from "../datasets/aslSigns";
import { basicSources, BASIC_IDS, hasData, hasShippableData, isBasic, needsOwnRecording, onlyOwnRecording } from "./basic";
import { ACTIVE_WORD_IDS } from "./active";
import { DEFAULT_FILTER, filterWords } from "./filter";
import type { VocabularyEntry, WordRecord } from "./types";

const entries = vocabulary.entries as VocabularyEntry[];
const rerun = matchSigns(plan.aslSignsWords, entries);
const rerunWordIds = new Set(rerun.matches.map((match) => match.wordId));
// WLASL glosses: words and numbers never match a letter ("i" is the pronoun, not the letter I).
const wlasl = matchSigns(
  [...plan.wlasl.glosses.basics, ...plan.wlasl.glosses.numbers],
  entries.filter((entry) => entry.category !== "Alphabet"),
);
const wlaslIds = new Set([...wlasl.matches.map((match) => match.wordId), ...plan.wlasl.glosses.letters.map((letter) => `letter-${letter}`)]);

describe("Basic ASL set", () => {
  it("claims Rerun data only for words a Rerun sign really maps to, and the reverse for basics", () => {
    for (const id of BASIC_IDS) {
      if (basicSources(id).includes("asl-signs-rerun")) expect(rerunWordIds.has(id), `${id} has no Rerun sign`).toBe(true);
    }
  });

  it("claims WLASL data only for glosses in the download plan", () => {
    for (const id of BASIC_IDS) {
      if (basicSources(id).includes("wlasl")) expect(wlaslIds.has(id), `${id} has no WLASL gloss`).toBe(true);
    }
  });

  it("maps the dataset signs whose ASL identity was checked on Lifeprint", () => {
    const found = Object.fromEntries(rerun.matches.map((match) => [match.sign, match.wordId]));
    expect(found.callonphone).toBe("call"); // CALL (make a phone call), not PHONE
    expect(found.mad).toBe("mad"); // MAD and ANGRY are different signs
    expect(found.haveto).toBe("need"); // NEED / MUST / HAVE-TO: one sign
    expect(found.owie).toBe("pain"); // HURT = PAIN
    expect(found.potty).toBe("bathroom"); // TOILET = BATHROOM
    expect(Object.values(found)).not.toContain("angry");
  });

  it("uses most of the 157 Rerun signs, and leaves out the less everyday ones on purpose", () => {
    const basicFromRerun = [...BASIC_IDS].filter((id) => basicSources(id).includes("asl-signs-rerun"));
    expect(basicFromRerun).toHaveLength(vocabulary.counts.basicFromRerun);
    const notBasic = rerun.matches.filter((match) => !isBasic(match.wordId)).map((match) => match.sign);
    expect(notBasic.sort()).toEqual(
      ["bee", "boat", "cloud", "cow", "duck", "elephant", "farm", "fireman", "frog", "giraffe", "helicopter", "horse", "lion", "mouse", "pig", "refrigerator", "tiger", "toothbrush"].sort(),
    );
  });

  it("knows which entries can ship and which need the user's own recordings", () => {
    expect(hasShippableData("hello")).toBe(true); // Rerun, CC0
    expect(hasShippableData("letter-a")).toBe(true); // Mendeley, CC BY
    expect(hasShippableData("help")).toBe(false); // WLASL only: local
    expect(hasShippableData("number-5")).toBe(false);
    expect(onlyOwnRecording("letter-z")).toBe(true);
    expect(onlyOwnRecording("letter-j")).toBe(false);
    expect(needsOwnRecording("letter-j")).toBe(true);
    expect([...BASIC_IDS].filter(needsOwnRecording).sort()).toEqual(["letter-j", "letter-z"]);
    expect(isBasic("giraffe")).toBe(false);
    expect(basicSources("giraffe")).toEqual([]);
  });

  it("is never recognizable from the flag alone: only samples or a trained model count", () => {
    expect(hasData({ samplesCount: 0, trained: false })).toBe(false);
    expect(hasData({ samplesCount: 3, trained: false })).toBe(true);
    expect(hasData({ samplesCount: 0, trained: true })).toBe(true);
  });
});

describe("Training Studio set filter", () => {
  const record = (entry: VocabularyEntry): WordRecord => ({
    ...entry,
    emoji: null,
    builtIn: true,
    order: 0,
    poorSamples: 0,
    twoHandSamples: 0,
    createdAt: 0,
    updatedAt: 0,
  });
  const words = entries.map(record);

  it("shows the Basic ASL set, the recognized words, and the signs to record yourself", () => {
    expect(filterWords(words, { ...DEFAULT_FILTER, set: "basic" }, 5)).toHaveLength(vocabulary.counts.basic);
    expect(filterWords(words, { ...DEFAULT_FILTER, set: "active" }, 5)).toHaveLength(ACTIVE_WORD_IDS.size);
    // J and Z (no dataset is enough), and the active words HELP and NAME (no shipped data).
    expect(filterWords(words, { ...DEFAULT_FILTER, set: "record" }, 5).map((word) => word.word)).toEqual(["help", "name", "J", "Z"]);
    expect(filterWords(words, DEFAULT_FILTER, 5)).toHaveLength(entries.length);
  });
});
