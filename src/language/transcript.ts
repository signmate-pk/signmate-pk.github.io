/**
 * Cleans what the browser's speech service heard before it is shown or turned into signs:
 *  - spaces tidied; filler sounds dropped ("um", "uh", "hmm");
 *  - spoken numbers above ten become digits ("twenty five" → "25"), which Text → Sign signs digit by
 *    digit (instead of fingerspelling T-W-E-N-T-Y); zero to ten stay words, as they have their own signs;
 *  - "i" → "I", and the first letter is a capital.
 * It never drops or changes a real word.
 */

const FILLERS = new Set(["um", "umm", "uh", "uhh", "uhm", "er", "erm", "hmm", "hm", "mm", "mmm", "mhm", "ah"]);

const SMALL: Record<string, number> = {
  zero: 0, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10,
  eleven: 11, twelve: 12, thirteen: 13, fourteen: 14, fifteen: 15, sixteen: 16, seventeen: 17, eighteen: 18, nineteen: 19,
};
const TENS: Record<string, number> = { twenty: 20, thirty: 30, forty: 40, fifty: 50, sixty: 60, seventy: 70, eighty: 80, ninety: 90 };

/** The bare lower-case word, without punctuation around it. */
const bare = (word: string) => word.toLowerCase().replace(/^[^a-z0-9]+|[^a-z0-9]+$/g, "");

/**
 * Reads a spoken number starting at `words[start]`: "twenty five", "two hundred fifty", "a hundred and
 * five", "thirteen". Returns its value and how many words it used, or null.
 */
function readNumber(words: readonly string[], start: number): { value: number; used: number } | null {
  let i = start;
  let value = 0;
  let any = false;
  const at = (k: number) => (k < words.length ? bare(words[k]) : "");
  // "a hundred"
  if (at(i) === "a" && at(i + 1) === "hundred") {
    value = 100;
    i += 2;
    any = true;
  } else {
    if (SMALL[at(i)] !== undefined && at(i + 1) === "hundred") {
      value = SMALL[at(i)] * 100;
      i += 2;
      any = true;
    }
  }
  if (any && at(i) === "and" && (TENS[at(i + 1)] !== undefined || SMALL[at(i + 1)] !== undefined)) i += 1;
  if (TENS[at(i)] !== undefined) {
    value += TENS[at(i)];
    i += 1;
    any = true;
    if (SMALL[at(i)] !== undefined && SMALL[at(i)] >= 1 && SMALL[at(i)] <= 9) {
      value += SMALL[at(i)];
      i += 1;
    }
  } else if (SMALL[at(i)] !== undefined) {
    value += SMALL[at(i)];
    i += 1;
    any = true;
  }
  return any ? { value, used: i - start } : null;
}

export function cleanTranscript(text: string): string {
  const words = text.replace(/\s+/g, " ").trim().split(" ").filter(Boolean);
  const out: string[] = [];
  for (let i = 0; i < words.length; ) {
    const word = words[i];
    if (FILLERS.has(bare(word))) {
      i += 1;
      continue;
    }
    const number = readNumber(words, i);
    if (number && (number.value > 10 || number.used > 1)) {
      // Keep the punctuation after the last word: "twenty five," → "25,"
      const trailing = words[i + number.used - 1].match(/[^A-Za-z0-9]+$/)?.[0] ?? "";
      out.push(`${number.value}${trailing}`);
      i += number.used;
      continue;
    }
    out.push(/^i(['’](m|ll|ve|d))?$/.test(bare(word)) ? word.replace(/i/i, "I") : word);
    i += 1;
  }
  const result = out.join(" ");
  return result ? result[0].toUpperCase() + result.slice(1) : result;
}
