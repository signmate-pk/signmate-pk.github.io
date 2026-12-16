import { describe, expect, it } from "vitest";
import { glossToEnglish } from "./glossToEnglish";

const cases: [string[], string][] = [
  [["me", "go", "school", "tomorrow"], "I will go to school tomorrow."],
  [["me", "happy"], "I am happy."],
  [["you", "name", "what"], "What is your name?"],
  [["where", "bathroom"], "Where is the bathroom?"],
  [["me", "want", "eat"], "I want to eat."],
  [["he", "go", "school", "yesterday"], "He/she went to school yesterday."],
  [["me", "not", "understand"], "I do not understand."],
  [["thank you"], "Thank you."],
  [["hello", "my name is", "J", "O", "H", "N"], "Hello, my name is John."],
  [["you", "go", "where"], "Where are you going?"],
  [["me", "have", "2", "brother"], "I have 2 brothers."],
  [["he", "doctor"], "He/she is a doctor."],
  [["me", "mother", "sick"], "My mother is sick."],
  [["you", "eat", "what", "tomorrow"], "What will you eat tomorrow?"],
  [["how are you"], "How are you?"],
  [["please", "help me"], "Please help me."],
  [["me", "can't", "drive"], "I cannot drive."],
  [["me", "tired", "today"], "I am tired today."],
  [["we", "eat", "pizza", "now"], "We are eating pizza now."],
  [["go", "home"], "Go home."],
  [["me", "work", "hospital"], "I work at the hospital."],
  [["he", "like", "apple"], "He/she likes apples."],
  [["you", "want", "what"], "What do you want?"],
  [["where", "you", "live"], "Where do you live?"],
  [["me", "sick", "yesterday"], "I was sick yesterday."],
  [["hello", "me", "deaf"], "Hello, I am deaf."],
  [["yes"], "Yes."],
  [["J", "O", "H", "N", "happy"], "John is happy."],
  [["they", "student"], "They are students."],
  [["me", "always", "eat", "breakfast"], "I always eat breakfast."],
  [["me", "stop", "work"], "I stop working."],
  [["me", "eat", "drink"], "I eat and drink."],
];

describe("glossToEnglish", () => {
  it.each(cases)("%j → %s", (glosses, english) => {
    expect(glossToEnglish(glosses)).toBe(english);
  });

  it("returns an empty string for no words", () => {
    expect(glossToEnglish([])).toBe("");
  });

  it("keeps unknown (user-added) words as they are", () => {
    expect(glossToEnglish(["me", "go", "Karachi"])).toBe("I go Karachi.");
  });

  it("splits separate expressions into separate sentences", () => {
    expect(glossToEnglish(["thank you", "goodbye"])).toBe("Thank you. Goodbye.");
  });
});
