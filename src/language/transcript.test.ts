import { describe, expect, it } from "vitest";
import { cleanTranscript } from "./transcript";

describe("cleanTranscript", () => {
  it.each([
    ["", ""],
    ["  hello   there ", "Hello there"],
    ["um I need uh water", "I need water"],
    ["hmm, where is the bathroom", "Where is the bathroom"],
    ["i think i am late", "I think I am late"],
    ["i'm hungry", "I'm hungry"],
    ["yes i'm late and i'll go", "Yes I'm late and I'll go"],
    ["it is ice", "It is ice"],
    ["I have twenty five apples", "I have 25 apples"],
    ["room thirteen", "Room 13"],
    ["two hundred fifty", "250"],
    ["a hundred and five people", "105 people"],
    ["call nine one one", "Call nine one one"],
    ["I have two brothers", "I have two brothers"],
    ["ten minutes", "Ten minutes"],
    ["at twenty, then thirty", "At 20, then 30"],
    ["one two three", "One two three"],
    ["I like it", "I like it"],
    ["umbrella", "Umbrella"],
  ])("%j → %j", (heard, clean) => {
    expect(cleanTranscript(heard)).toBe(clean);
  });
});
