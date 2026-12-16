/**
 * Text → sign plan. English in, a list of signs out, in English word order.
 *
 *  1. normalize: lower case, expand contractions ("I'm" → "i am"), drop punctuation;
 *  2. longest-phrase match first ("thank you", "good morning", "how are you", "ice cream");
 *  3. words and synonyms ("hi/hey" → HELLO, "went" → GO — the synonyms come from the vocabulary);
 *  4. lemmatization for other forms ("walking" → WALK, "cities" → CITY);
 *  5. grammar words ASL does not sign are dropped (a, the, is, to, …);
 *  6. anything else is fingerspelled letter by letter; numbers are signed digit by digit.
 * Pure (no DOM), built from the live vocabulary so user-added words and synonyms work too.
 */

export interface LexiconWord {
  id: string;
  word: string;
  category: string;
  synonyms: readonly string[];
}

export type PlanItem =
  | { kind: "sign"; source: string; wordId: string; label: string }
  | { kind: "spell"; source: string; label: string; letters: SpelledLetter[]; reason: "unknown" | "not-recorded" };

export interface SpelledLetter {
  char: string;
  /** The vocabulary entry for this letter or digit, or null when there is none. */
  wordId: string | null;
}

export interface Lexicon {
  /** Every word and synonym (lower case) → word id. */
  terms: Map<string, string>;
  /** Multi-word terms, split into tokens, longest first. */
  phrases: { tokens: string[]; wordId: string }[];
  /** "a".."z" → letter id, "0".."10" → number id. */
  letters: Map<string, string>;
  labels: Map<string, string>;
}

/** Grammar words that ASL leaves out (no sign is produced for them). */
const DROPPED = new Set([
  "a", "an", "the", "is", "am", "are", "was", "were", "be", "been", "being", "to", "of", "do", "does", "did",
  "at", "in", "on", "for", "and", "or", "so", "very", "really", "just", "it", "that", "this", "there's", "into",
  "from", "about", "then", "too", "also", "um", "uh",
]);
/** Words dropped only when something else follows that carries the meaning ("am going" → GO). */
const AUXILIARIES = new Set(["will", "would", "shall", "should", "could", "must"]);

const CONTRACTIONS: [RegExp, string][] = [
  [/\bcan't\b/g, "can't"], // kept: "can't" is a sign
  [/\bwon't\b/g, "will not"],
  [/\bdon't\b/g, "do not"],
  [/\bdoesn't\b/g, "does not"],
  [/\bdidn't\b/g, "did not"],
  [/\bisn't\b/g, "is not"],
  [/\baren't\b/g, "are not"],
  [/\bwasn't\b/g, "was not"],
  [/\bweren't\b/g, "were not"],
  [/\bi'm\b/g, "i am"],
  [/\bi've\b/g, "i have"],
  [/\bi'll\b/g, "i will"],
  [/\bi'd\b/g, "i would"],
  [/\b(you|we|they)'re\b/g, "$1 are"],
  [/\b(you|we|they)'ve\b/g, "$1 have"],
  [/\b(you|we|they|he|she)'ll\b/g, "$1 will"],
  [/\b(he|she|it|that|what|where|who|how)'s\b/g, "$1 is"],
  [/\blet's\b/g, "let us"],
];

const IRREGULAR: Record<string, string> = {
  went: "go", gone: "go", ate: "eat", eaten: "eat", saw: "see", seen: "see", came: "come", ran: "run",
  sat: "sit", stood: "stand", wrote: "write", written: "write", drew: "draw", drawn: "draw", knew: "know",
  known: "know", thought: "think", understood: "understand", forgot: "forget", forgotten: "forget", had: "have",
  gave: "give", given: "give", took: "take", taken: "take", made: "make", bought: "buy", paid: "pay",
  sold: "sell", brought: "bring", swam: "swim", drove: "drive", flew: "fly", found: "find", lost: "lose",
  met: "meet", felt: "feel", taught: "teach", told: "tell", said: "say", slept: "sleep", drank: "drink",
  fell: "fall", left: "leave", children: "child", men: "man", women: "woman", people: "people", mice: "mouse",
  feet: "foot", teeth: "tooth", better: "good", best: "good", worse: "bad", worst: "bad",
};

export function normalizeText(text: string): string {
  let out = text.toLowerCase().replace(/[’‘`]/g, "'");
  for (const [pattern, replacement] of CONTRACTIONS) out = out.replace(pattern, replacement);
  return out
    .replace(/[^a-z0-9'\s-]/g, " ")
    .replace(/(^|\s)'+|'+(\s|$)/g, " ")
    .replace(/-/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

export function buildLexicon(words: readonly LexiconWord[]): Lexicon {
  const terms = new Map<string, string>();
  const phrases: Lexicon["phrases"] = [];
  const letters = new Map<string, string>();
  const labels = new Map<string, string>();
  for (const entry of words) {
    labels.set(entry.id, entry.word.toUpperCase());
    if (entry.category === "Alphabet" && /^[A-Za-z]$/.test(entry.word)) {
      letters.set(entry.word.toLowerCase(), entry.id);
      continue; // letters are only used for fingerspelling
    }
    if (entry.category === "Numbers") letters.set(entry.word, entry.id);
    for (const term of [entry.word, ...entry.synonyms]) {
      const key = normalizeText(term);
      if (!key || terms.has(key)) continue;
      terms.set(key, entry.id);
      if (key.includes(" ")) phrases.push({ tokens: key.split(" "), wordId: entry.id });
    }
  }
  phrases.sort((a, b) => b.tokens.length - a.tokens.length);
  return { terms, phrases, letters, labels };
}

/** Candidate base forms of an inflected word, most likely first. */
export function lemmaCandidates(word: string): string[] {
  const candidates: string[] = [];
  const add = (value: string) => {
    if (value.length >= 2 && !candidates.includes(value)) candidates.push(value);
  };
  if (IRREGULAR[word]) add(IRREGULAR[word]);
  if (word.endsWith("ies") && word.length > 4) add(`${word.slice(0, -3)}y`);
  if (word.endsWith("es") && word.length > 3) add(word.slice(0, -2));
  if (word.endsWith("s") && !word.endsWith("ss") && word.length > 3) add(word.slice(0, -1));
  if (word.endsWith("ied") && word.length > 4) add(`${word.slice(0, -3)}y`);
  if (word.endsWith("ed") && word.length > 4) {
    const stem = word.slice(0, -2);
    add(stem);
    add(`${stem}e`);
    if (/(.)\1$/.test(stem)) add(stem.slice(0, -1)); // stopped → stop
  }
  if (word.endsWith("ing") && word.length > 4) {
    const stem = word.slice(0, -3);
    add(stem);
    add(`${stem}e`);
    if (/(.)\1$/.test(stem)) add(stem.slice(0, -1)); // running → run
    if (stem.endsWith("y")) add(`${stem.slice(0, -1)}ie`); // lying → lie
  }
  if (word.endsWith("er") && word.length > 4) add(word.slice(0, -2));
  if (word.endsWith("ly") && word.length > 4) add(word.slice(0, -2));
  return candidates;
}

function spell(source: string, lexicon: Lexicon, reason: "unknown" | "not-recorded"): PlanItem {
  const chars = source.toLowerCase().replace(/[^a-z0-9]/g, "").split("");
  return {
    kind: "spell",
    source,
    label: source.toUpperCase(),
    reason,
    letters: chars.map((char) => ({ char: char.toUpperCase(), wordId: lexicon.letters.get(char) ?? null })),
  };
}

export interface TokenizeOptions {
  /**
   * Which signs have a recording. A phrase without one is not matched as one sign: its words are
   * planned one by one, so "my name is" still signs MY and NAME when those are recorded, instead
   * of fingerspelling the whole phrase. Leave out to match every phrase.
   */
  hasSign?: (wordId: string) => boolean;
}

/** Turns text into a plan of signs (and fingerspelled words). */
export function tokenize(text: string, lexicon: Lexicon, options: TokenizeOptions = {}): PlanItem[] {
  const tokens = normalizeText(text).split(" ").filter(Boolean);
  const plan: PlanItem[] = [];
  const signItem = (source: string, wordId: string): PlanItem => ({ kind: "sign", source, wordId, label: lexicon.labels.get(wordId) ?? source.toUpperCase() });
  const usable = options.hasSign ?? (() => true);

  for (let i = 0; i < tokens.length; ) {
    // 1. Longest phrase starting here (that can be shown as one sign).
    const phrase = lexicon.phrases.find((p) => p.tokens.every((token, k) => tokens[i + k] === token) && usable(p.wordId));
    if (phrase) {
      plan.push(signItem(phrase.tokens.join(" "), phrase.wordId));
      i += phrase.tokens.length;
      continue;
    }
    const token = tokens[i];
    i += 1;

    // 2. The word itself or a synonym (checked before dropping: "can't", "will", "my" are signs).
    const direct = lexicon.terms.get(token);
    if (direct && !(AUXILIARIES.has(token) && i < tokens.length && token !== "will")) {
      plan.push(signItem(token, direct));
      continue;
    }
    if (DROPPED.has(token) || AUXILIARIES.has(token)) continue;

    // 3. Numbers: up to 10 is one sign; larger numbers are signed digit by digit.
    if (/^\d+$/.test(token)) {
      if (lexicon.letters.has(token)) plan.push(signItem(token, lexicon.letters.get(token) as string));
      else plan.push(spell(token, lexicon, "unknown"));
      continue;
    }

    // 4. Base forms.
    const lemma = lemmaCandidates(token).find((candidate) => lexicon.terms.has(candidate));
    if (lemma) {
      plan.push(signItem(token, lexicon.terms.get(lemma) as string));
      continue;
    }

    // 5. Fingerspell.
    plan.push(spell(token, lexicon, "unknown"));
  }
  return plan;
}

/** A sign without any recording is fingerspelled instead (it has no movement to show). */
export function spellInstead(item: PlanItem, lexicon: Lexicon): PlanItem {
  return item.kind === "sign" ? spell(item.source, lexicon, "not-recorded") : item;
}
