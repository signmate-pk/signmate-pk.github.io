import { describe, expect, it } from "vitest";
import urdu from "../data/urdu.json";
import vocabulary from "../data/vocabulary.json";
import { urduFor, urduSubtitle } from "./subtitles";

describe("Urdu dictionary", () => {
  const entries = vocabulary.entries.filter((entry) => entry.category !== "Alphabet");

  it("covers every daily-life word and number", () => {
    const missing = entries.filter((entry) => !urduFor(entry.id)).map((entry) => entry.id);
    expect(missing).toEqual([]);
  });

  it("has no entries for words that do not exist", () => {
    const ids = new Set(entries.map((entry) => entry.id));
    const unknown = Object.keys(urdu).filter((key) => !key.startsWith("_") && !ids.has(key));
    expect(unknown).toEqual([]);
  });

  it("uses Urdu script", () => {
    for (const entry of entries) expect(urduFor(entry.id)).toMatch(/[؀-ۿ]/);
  });
});

describe("urduSubtitle", () => {
  it("gives a word-by-word subtitle in sign order", () => {
    const words = ["me", "go", "school", "tomorrow"].map((id) => ({ wordId: id, word: id }));
    expect(urduSubtitle(words)).toBe("میں جانا اسکول آنے والا کل");
  });

  it("keeps words outside the dictionary as written", () => {
    expect(urduSubtitle([{ wordId: "my-name-is", word: "my name is" }, { wordId: "custom-sam", word: "Sam" }])).toBe("میرا نام ہے Sam");
  });
});
