import { describe, expect, it } from "vitest";
import vocabulary from "../data/vocabulary.json";
import { buildLexicon, lemmaCandidates, normalizeText, spellInstead, tokenize, type PlanItem } from "./tokenizer";

const lexicon = buildLexicon(vocabulary.entries);
const ids = (text: string) =>
  tokenize(text, lexicon).map((item: PlanItem) => (item.kind === "sign" ? item.wordId : `spell:${item.letters.map((l) => l.char).join("")}`));

describe("normalizeText", () => {
  it("lower-cases, expands contractions and removes punctuation", () => {
    expect(normalizeText("I'm going home, OK?")).toBe("i am going home ok");
    expect(normalizeText("Don't stop!")).toBe("do not stop");
    expect(normalizeText("I can't swim.")).toBe("i can't swim");
    expect(normalizeText("What’s your name?")).toBe("what is your name");
  });
});

describe("tokenize", () => {
  it("handles the spec examples: going/went/goes → GO, hi/hey → HELLO", () => {
    expect(ids("going")).toEqual(["go"]);
    expect(ids("went")).toEqual(["go"]);
    expect(ids("goes")).toEqual(["go"]);
    expect(ids("hi")).toEqual(["hello"]);
    expect(ids("Hey!")).toEqual(["hello"]);
  });

  it("drops grammar words ASL does not sign", () => {
    expect(ids("I am going to the school tomorrow")).toEqual(["me", "go", "school", "tomorrow"]);
  });

  it("matches multi-word phrases first", () => {
    expect(ids("Thank you")).toEqual(["thank-you"]);
    expect(ids("Good morning, how are you?")).toEqual(["good-morning", "how-are-you"]);
    expect(ids("I want ice cream")).toEqual(["me", "want", "ice-cream"]);
    expect(ids("What's your name")).toEqual(["what-is-your-name"]);
  });

  it("finds base forms of inflected words", () => {
    expect(ids("walking")).toEqual(["walk"]);
    expect(ids("books")).toEqual(["book"]);
    expect(ids("cities")).toEqual(["city"]);
    expect(ids("studied")).toEqual(["study"]);
    expect(ids("stopped")).toEqual(["stop"]);
    expect(ids("running")).toEqual(["run"]);
    expect(ids("making")).toEqual(["make"]);
  });

  it("keeps signed function words: not, can't, my, will", () => {
    expect(ids("I don't like coffee")).toEqual(["me", "not", "like", "coffee"]);
    expect(ids("I don't understand")).toEqual(["i-dont-understand"]); // the vocabulary has this phrase as one sign
    expect(ids("I can't drive")).toEqual(["me", "cant", "drive"]);
    expect(ids("my mother will come")).toEqual(["my", "mother", "will", "come"]);
  });

  it("fingerspells unknown words and names letter by letter", () => {
    const plan = tokenize("My name is John", lexicon);
    expect(plan.map((item) => item.kind)).toEqual(["sign", "spell"]);
    const spelled = plan[1];
    if (spelled.kind !== "spell") throw new Error("expected spell");
    expect(spelled.letters).toEqual(["J", "O", "H", "N"].map((char) => ({ char, wordId: `letter-${char.toLowerCase()}` })));
    expect(spelled.reason).toBe("unknown");
  });

  it("plans the exhibition sentence: signs for known words, the name fingerspelled", () => {
    expect(ids("Hello, my name is Ali. Thank you. I need help.")).toEqual(["hello", "my-name-is", "spell:ALI", "thank-you", "me", "need", "help"]);
  });

  it("splits a phrase with no recording into its words, so the recorded ones are still signed", () => {
    const recorded = new Set(["hello", "my", "name", "thank-you", "need"]);
    const plan = tokenize("Hello, my name is Ali. Thank you. I need help.", lexicon, { hasSign: (id) => recorded.has(id) });
    const shown = plan.map((item) => (item.kind === "sign" ? item.wordId : `spell:${item.letters.map((l) => l.char).join("")}`));
    // "is" is a grammar word ASL leaves out; ME and HELP stay signs here and are spelled later if unrecorded.
    expect(shown).toEqual(["hello", "my", "name", "spell:ALI", "thank-you", "me", "need", "help"]);
    // A recorded phrase is still one sign.
    expect(tokenize("thank you", lexicon, { hasSign: (id) => recorded.has(id) })).toMatchObject([{ kind: "sign", wordId: "thank-you" }]);
  });

  it("signs numbers up to ten directly and larger ones digit by digit", () => {
    expect(ids("I have 3 brothers")).toEqual(["me", "have", "number-3", "brother"]);
    expect(ids("ten")).toEqual(["number-10"]);
    const plan = tokenize("25", lexicon);
    expect(plan[0].kind === "spell" && plan[0].letters.map((l) => l.wordId)).toEqual(["number-2", "number-5"]);
  });

  it("uses words and synonyms added by the user", () => {
    const custom = buildLexicon([...vocabulary.entries, { id: "karachi", word: "Karachi", category: "Places", synonyms: ["khi"] }]);
    expect(tokenize("I live in Karachi", custom).map((item) => (item.kind === "sign" ? item.wordId : "spell"))).toEqual(["me", "live", "karachi"]);
    expect(tokenize("KHI", custom)[0]).toMatchObject({ kind: "sign", wordId: "karachi" });
  });

  it("returns nothing for empty or punctuation-only input", () => {
    expect(tokenize("", lexicon)).toEqual([]);
    expect(tokenize("?!...", lexicon)).toEqual([]);
  });

  it("turns an unrecorded sign into fingerspelling", () => {
    const [hello] = tokenize("hello", lexicon);
    expect(spellInstead(hello, lexicon)).toMatchObject({ kind: "spell", label: "HELLO", reason: "not-recorded" });
  });
});

describe("lemmaCandidates", () => {
  it("suggests base forms in a sensible order", () => {
    expect(lemmaCandidates("watches")).toContain("watch");
    expect(lemmaCandidates("ate")[0]).toBe("eat");
    expect(lemmaCandidates("dancing")).toContain("dance");
  });
});
