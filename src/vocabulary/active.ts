/**
 * The active vocabulary: the everyday words live translation, the Accuracy Test and Retrain use.
 *
 * Why a short list: with all 161 starter words (137 words + 24 letters) the recognizer got the first
 * guess right for 57 % of words signed by people it had never seen (docs/STEP-E-RESULTS.md). Many
 * mistakes were look-alike pairs (EYE/NOSE, CALL/YELLOW, SAME/STAY, MY/PLEASE...). Every extra word
 * also takes a share of the probability from the right one. So recognition keeps exactly 50 words
 * (the owner's choice, 2026-12-06; never more than MAX_ACTIVE_WORDS):
 *
 *  - 7 priority words, always kept: HELLO, PLEASE, THANK YOU, HELP, WATER, APPLE, YES (HELP has no
 *    shippable dataset: it is recognized only from the user's own recordings);
 *  - 43 more everyday words, chosen for everyday use AND for how well they were recognized for
 *    held-out signers, keeping only one side of each look-alike pair (docs/ACTIVE-VOCABULARY.md has
 *    the full reasoning, the removed pairs and the words dropped on the way from 67 to 50).
 *
 * Words outside the list stay in the library: Text → Sign still plays them, the letters still
 * fingerspell, and their recordings are kept. They are just not matched while signing. A word the user
 * created themselves is always recognized (it is not a built-in word). To bring a built-in word back,
 * add its id here (and take another out: the list may not grow past MAX_ACTIVE_WORDS).
 */

/** The live vocabulary never has more built-in words than this. */
export const MAX_ACTIVE_WORDS = 50;

/** Always active, whatever the measurements say (the owner's choice). */
export const PRIORITY_WORDS: readonly string[] = ["hello", "please", "thank-you", "help", "water", "apple", "yes"];

/** The other active words, by group (each was measured on held-out signers, see the file comment). */
export const EVERYDAY_WORDS: readonly string[] = [
  // greetings and phrases
  "no", "name", "goodbye", "better", "all",
  // feelings
  "happy", "like",
  // needs, health, emergency
  "sleep", "sick", "hungry", "thirsty", "pain", "bathroom", "police", "food", "drink",
  // actions
  "see", "look", "find", "finish", "open", "talk", "wake-up",
  // time
  "now", "first", "yesterday", "time",
  // family and people
  "father", "mother", "brother", "uncle", "boy", "girl",
  // things and places
  "home", "room", "table", "tv", "bed", "car", "airplane",
  // animals
  "bird",
  // colours
  "brown", "orange",
];

export const ACTIVE_WORD_IDS: ReadonlySet<string> = new Set([...PRIORITY_WORDS, ...EVERYDAY_WORDS]);

/**
 * Words the shipped network was trained on that are no longer active (the owner's choices: MAN and
 * TOMORROW on 2026-12-05, the rest when the list went to 50 words on 2026-12-06). The starter network
 * still has outputs for them; the recognizer ignores those outputs, as it does for every word it does
 * not match. Measured that way (docs/STEP-E-RESULTS.md). Empty this list when the network is next
 * trained on the active words only.
 */
export const DROPPED_AFTER_TRAINING: readonly string[] = [
  "man", "tomorrow",
  "later", "fine", "we", "dog", "pizza", "bad", "aunt", "mad", "toy", "wait", "make", "need", "hot",
];

/**
 * Look-alike pairs measured on held-out signers (first guesses that went to the other word, both
 * directions). At most one word of each pair is active; the one kept is named first when one is kept.
 */
export const SEPARATED_PAIRS: readonly (readonly [string, string])[] = [
  ["please", "my"],
  ["sleep", "sad"],
  ["cry", "eye"],
  ["same", "stay"],
  ["yes", "can"],
  ["yes", "shoes"],
  ["thank-you", "taste"],
  ["hello", "blue"],
  ["mother", "grandmother"],
  ["father", "grandfather"],
  ["now", "call"],
  ["call", "yellow"],
  ["animal", "have"],
  ["pen", "pencil"],
  ["home", "think"],
  ["look", "read"],
  ["make", "milk"],
  ["thirsty", "red"],
  ["hungry", "white"],
  ["orange", "ice-cream"],
  ["wait", "taste"],
  ["go", "outside"],
  ["up", "where"],
  ["table", "clean"],
  ["fine", "chocolate"],
  ["sick", "hat"],
  ["pain", "green"],
  ["like", "shirt"],
];

export function isActiveWord(wordId: string): boolean {
  return ACTIVE_WORD_IDS.has(wordId);
}

/**
 * Whether live recognition matches signs against this word: every active word, and every word the user
 * created (`builtIn: false`). Built-in words outside the active list are left out.
 */
export function isRecognized(wordId: string, builtIn: boolean): boolean {
  return !builtIn || ACTIVE_WORD_IDS.has(wordId);
}

/** The words the Accuracy Test checks: recognized, with at least 2 recordings (one is left out). */
export function testableWords<T extends { id: string; builtIn: boolean; samplesCount: number }>(words: readonly T[]): T[] {
  return words.filter((word) => word.samplesCount >= 2 && isRecognized(word.id, word.builtIn));
}
