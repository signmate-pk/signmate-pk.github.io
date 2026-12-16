import { describe, expect, it } from "vitest";
import vocabulary from "./vocabulary.json";

const DAILY_CATEGORIES = [
  "Greetings",
  "Family",
  "People",
  "Food & Drink",
  "Emotions",
  "Questions",
  "Time & Days",
  "Places",
  "Actions/Verbs",
  "School",
  "Health & Emergency",
  "Home",
  "Colors",
  "Weather",
  "Animals",
  "Transport",
  "Common Phrases",
];

describe("vocabulary.json", () => {
  const entries = vocabulary.entries;

  it("has exactly 510 daily-life words, A–Z and 0–10", () => {
    const daily = entries.filter((entry) => DAILY_CATEGORIES.includes(entry.category));
    expect(daily).toHaveLength(510);
    expect(entries.filter((entry) => entry.category === "Alphabet").map((entry) => entry.word)).toEqual(
      Array.from({ length: 26 }, (_, i) => String.fromCharCode(65 + i)),
    );
    expect(entries.filter((entry) => entry.category === "Numbers").map((entry) => entry.word)).toEqual(
      Array.from({ length: 11 }, (_, i) => String(i)),
    );
    expect(entries).toHaveLength(547);
  });

  it("flags the Basic ASL set: everyday words with data, numbers 1–10 and A–Z", () => {
    const basic = entries.filter((entry) => "basic" in entry && entry.basic);
    expect(vocabulary.counts.basic).toBe(basic.length);
    const ids = new Set(basic.map((entry) => entry.id));
    for (let n = 1; n <= 10; n += 1) expect(ids.has(`number-${n}`), `number ${n}`).toBe(true);
    for (let c = 97; c <= 122; c += 1) expect(ids.has(`letter-${String.fromCharCode(c)}`), String.fromCharCode(c)).toBe(true);
    for (const id of ["help", "pain", "doctor"]) expect(ids.has(id), id).toBe(true);
    const words = basic.filter((entry) => !["Alphabet", "Numbers"].includes(entry.category));
    const fromRerun = words.filter((entry) => entry.basic?.sources.includes("asl-signs-rerun"));
    expect(fromRerun.length).toBeGreaterThanOrEqual(100);
    expect(fromRerun.length).toBeLessThanOrEqual(150);
    for (const entry of basic) {
      expect(entry.basic?.sources.length, entry.id).toBeGreaterThan(0);
      for (const source of entry.basic?.sources ?? []) expect(Object.keys(vocabulary.dataSources)).toContain(source);
    }
  });

  it("never invents data: Z comes only from the user's recordings, J also needs them", () => {
    const sources = (id: string) => entries.find((entry) => entry.id === id)?.basic?.sources;
    expect(sources("letter-z")).toEqual(["own-recording"]);
    expect(sources("letter-j")).toContain("own-recording");
    expect(sources("letter-j")).not.toContain("mendeley-asl-alphabet"); // the picture set has no J or Z
    expect(vocabulary.dataSources["wlasl"].shippable).toBe(false);
    expect(vocabulary.dataSources["asl-signs-rerun"].shippable).toBe(true);
    expect(vocabulary.dataSources["mendeley-asl-alphabet"].shippable).toBe(true);
  });

  it("covers every required category", () => {
    expect(vocabulary.categories).toEqual([...DAILY_CATEGORIES, "Alphabet", "Numbers"]);
    for (const category of DAILY_CATEGORIES) {
      expect(entries.some((entry) => entry.category === category)).toBe(true);
    }
  });

  it("has unique ids and unique words", () => {
    expect(new Set(entries.map((entry) => entry.id)).size).toBe(entries.length);
    const words = entries.filter((entry) => entry.category !== "Alphabet").map((entry) => entry.word.toLowerCase());
    expect(new Set(words).size).toBe(words.length);
  });

  it("never maps one synonym to two different signs", () => {
    const owner = new Map<string, string>();
    for (const entry of entries) {
      if (entry.category === "Alphabet") continue;
      for (const term of [entry.word, ...entry.synonyms]) {
        const key = term.toLowerCase();
        expect(owner.get(key) ?? entry.id, `"${term}"`).toBe(entry.id);
        owner.set(key, entry.id);
      }
    }
  });

  it("keeps MAD and ANGRY apart (two different ASL signs, Lifeprint)", () => {
    const angry = entries.find((entry) => entry.id === "angry");
    expect(angry?.synonyms).not.toContain("mad");
    expect(entries.some((entry) => entry.id === "mad")).toBe(true);
  });

  it("has the required fields on every entry", () => {
    for (const entry of entries) {
      expect(entry.id).toMatch(/^[a-z0-9-]+$/);
      expect(["one", "two"]).toContain(entry.oneOrTwoHanded);
      expect(Array.isArray(entry.synonyms)).toBe(true);
      expect(entry.samplesCount).toBe(0);
      expect(entry.trained).toBe(false);
    }
  });

  it("targets ASL", () => {
    expect(vocabulary.language).toBe("ASL");
  });
});
