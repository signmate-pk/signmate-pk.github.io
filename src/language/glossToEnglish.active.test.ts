/**
 * The English the live vocabulary produces: sentences made only of the 44 words the owner's library
 * recognizes (the active list minus NAME, ALL, FOOD, FINISH, ROOM and BED, which have no recordings).
 * Each word is passed as the recognizer passes it (the vocabulary's `word`: "thank you", "wake up", "TV").
 */
import { describe, expect, it } from "vitest";
import { glossToEnglish } from "./glossToEnglish";

const LIVE_WORDS = [
  "hello", "goodbye", "thank you", "please", "yes", "no",
  "mother", "father", "brother", "uncle", "boy", "girl", "police",
  "water", "apple", "time", "table", "TV", "bird", "car", "airplane", "pain",
  "hungry", "thirsty", "happy", "sick", "better", "orange", "brown",
  "drink", "like", "sleep", "wake up", "see", "look", "talk", "help", "open", "find",
  "yesterday", "now", "first",
  "home", "bathroom",
];

/** "HELP PLEASE" → ["help", "please"]; "THANK_YOU" and "WAKE_UP" are one sign each. */
const signs = (line: string) => line.split(" ").map((word) => (word === "TV" ? word : word.toLowerCase().replace("_", " ")));

const cases: [string, string][] = [
  // one sign
  ["HELLO", "Hello."],
  ["THANK_YOU", "Thank you."],
  ["HELP", "Help."],
  ["WATER", "Water."],
  ["CAR", "Car."],
  ["BATHROOM", "Bathroom."],
  ["POLICE", "Police."],
  ["TV", "TV."],
  ["HUNGRY", "Hungry."],
  ["PAIN", "Pain."],
  ["YES", "Yes."],
  ["NO", "No."],
  // please
  ["HELP PLEASE", "Help, please."],
  ["PLEASE HELP", "Please help."],
  ["WATER PLEASE", "Water, please."],
  ["PLEASE WATER", "Water, please."],
  ["BATHROOM PLEASE", "Bathroom, please."],
  ["YES PLEASE", "Yes, please."],
  ["NO THANK_YOU", "No, thank you."],
  // greetings and thanks
  ["HELLO BROTHER", "Hello, brother."],
  ["THANK_YOU MOTHER", "Thank you, mother."],
  ["THANK_YOU HELP", "Thank you for helping."],
  ["THANK_YOU HELP MOTHER", "Thank you for helping mother."],
  ["HELLO THANK_YOU HELP", "Hello, thank you for helping."],
  ["THANK_YOU GOODBYE", "Thank you. Goodbye."],
  // someone is ...
  ["MOTHER SICK", "Mother is sick."],
  ["BROTHER HUNGRY", "Brother is hungry."],
  ["BOY HAPPY", "The boy is happy."],
  ["BROTHER PAIN", "Brother is in pain."],
  ["MOTHER PAIN NOW", "Mother is in pain now."],
  ["BROTHER HUNGRY THIRSTY", "Brother is hungry and thirsty."],
  ["HUNGRY THIRSTY", "Hungry and thirsty."],
  ["PAIN SICK", "In pain and sick."],
  ["MOTHER BETTER", "Mother is better."],
  ["PAIN BETTER", "Pain is better."],
  ["MOTHER HOME", "Mother is home."],
  ["BROTHER BATHROOM", "Brother is in the bathroom."],
  ["FATHER SICK YESTERDAY", "Father was sick yesterday."],
  ["YESTERDAY MOTHER SICK", "Mother was sick yesterday."],
  ["BROTHER HOME YESTERDAY", "Brother was home yesterday."],
  ["MOTHER FATHER HAPPY", "Mother and father are happy."],
  ["BOY GIRL HUNGRY", "The boy and the girl are hungry."],
  ["BROTHER POLICE", "Brother is a police officer."],
  // not
  ["HUNGRY NO", "Not hungry."],
  ["BROTHER NO HUNGRY", "Brother is not hungry."],
  ["BROTHER HUNGRY NO", "Brother is not hungry."],
  ["HELP NO", "Do not help."],
  ["NO HUNGRY", "No, hungry."],
  // things
  ["CAR BROWN", "The car is brown."],
  ["BROWN CAR", "Brown car."],
  ["UNCLE CAR", "Uncle's car."],
  ["FATHER CAR BROWN", "Father's car is brown."],
  ["POLICE CAR", "Police car."],
  ["BATHROOM OPEN", "The bathroom is open."],
  ["CAR OPEN", "The car is open."],
  ["WATER APPLE", "Water and an apple."],
  ["WATER MOTHER", "Water and mother."],
  // doing things
  ["DRINK WATER", "Drink water."],
  ["WATER DRINK", "Drink water."],
  ["BOY DRINK WATER", "The boy drinks water."],
  ["BOY WATER DRINK", "The boy drinks water."],
  ["GIRL DRINK WATER NOW", "The girl is drinking water now."],
  ["MOTHER DRINK WATER YESTERDAY", "Mother drank water yesterday."],
  ["LIKE APPLE", "Like apples."],
  ["BOY LIKE APPLE", "The boy likes apples."],
  ["FIND CAR", "Find a car."],
  ["FATHER FIND CAR YESTERDAY", "Father found a car yesterday."],
  ["FIND BATHROOM", "Find the bathroom."],
  ["OPEN CAR", "Open the car."],
  ["OPEN BATHROOM", "Open the bathroom."],
  ["LOOK TV", "Watch TV."],
  ["BROTHER SEE TV NOW", "Brother is watching TV now."],
  ["LOOK MOTHER", "Look at mother."],
  ["GIRL SEE AIRPLANE", "The girl sees an airplane."],
  ["TALK POLICE", "Talk to a police officer."],
  ["MOTHER TALK POLICE", "Mother talks to a police officer."],
  ["HELP MOTHER", "Help mother."],
  ["MOTHER HELP", "Mother helps."],
  ["SLEEP NOW", "Sleep now."],
  ["BOY SLEEP NOW", "The boy is sleeping now."],
  ["MOTHER WAKE_UP", "Mother wakes up."],
  ["WAKE_UP NOW", "Wake up now."],
  ["HELP FIRST", "Help first."],
  ["FIRST HELP", "Help first."],
  ["DRINK BATHROOM", "Drink in the bathroom."],
  // a sign seen twice (signed twice, or one sign split in two) is said once
  ["HELP HELP", "Help."],
  ["CAR CAR", "Car."],
  ["YES YES", "Yes."],
  ["MOTHER MOTHER SICK", "Mother is sick."],
  ["WATER WATER PLEASE", "Water, please."],
];

describe("English from the live vocabulary", () => {
  it.each(cases)("%s → %s", (line, english) => {
    expect(glossToEnglish(signs(line))).toBe(english);
  });

  it("uses only words of the live vocabulary", () => {
    const used = new Set(cases.flatMap(([line]) => signs(line)));
    for (const word of used) expect(LIVE_WORDS).toContain(word);
    expect(LIVE_WORDS).toHaveLength(44);
  });

  // How each word may appear in the English (verbs change form; SEE/LOOK + TV is "watch TV").
  const FORMS: Record<string, string[]> = {
    drink: ["drink", "drank"], like: ["like", "liking"], sleep: ["sleep", "slept"], "wake up": ["wake", "woke", "waking"],
    see: ["see", "saw", "watch"], look: ["look", "watch"], find: ["find", "found"], no: ["no", "not"],
  };
  const forms = (word: string) => FORMS[word] ?? [word.toLowerCase()];
  const NOUNS = "mother|father|brother|uncle|boy|girl|water|apple|time|table|tv|bird|car|airplane|pain";

  it("never loses a sign or says that a thing is another noun, for every pair of live words", () => {
    const problems: string[] = [];
    for (const a of LIVE_WORDS) {
      for (const b of LIVE_WORDS) {
        const english = glossToEnglish([a, b]);
        const lower = english.toLowerCase();
        for (const word of [a, b]) if (!forms(word).some((form) => lower.includes(form))) problems.push(`${a} ${b} → ${english}: lost ${word}`);
        if (!/^[A-Z]/.test(english) || !/[.?!]$/.test(english)) problems.push(`${a} ${b} → ${english}: not a sentence`);
        if (/ {2}| ,|,,|\.\.| \./.test(english)) problems.push(`${a} ${b} → ${english}: spacing`);
        if (new RegExp(`\\b(${NOUNS})('s \\w+)? (is|are|was|were) (a |an |the )?(${NOUNS})\\b`, "i").test(english)) {
          problems.push(`${a} ${b} → ${english}: "is" between two nouns`);
        }
      }
    }
    expect(problems).toEqual([]);
  });

  it("keeps every sign in three-word sentences too", () => {
    const problems: string[] = [];
    // Every 7th triple, so the check stays fast (12 169 sentences).
    let n = 0;
    for (const a of LIVE_WORDS) {
      for (const b of LIVE_WORDS) {
        for (const c of LIVE_WORDS) {
          n += 1;
          if (n % 7 !== 0) continue;
          const english = glossToEnglish([a, b, c]);
          const lower = english.toLowerCase();
          for (const word of new Set([a, b, c])) {
            if (!forms(word).some((form) => lower.includes(form))) problems.push(`${a} ${b} ${c} → ${english}: lost ${word}`);
          }
        }
      }
    }
    expect(problems).toEqual([]);
  });
});
