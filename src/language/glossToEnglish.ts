/**
 * Gloss → English smoothing (offline, rule-based). Signed words arrive in sign order without English
 * grammar ("ME GO SCHOOL TOMORROW"); these rules produce a natural sentence ("I will go to school
 * tomorrow."). It is deliberately simple and predictable: it adds grammar words (am/is, will, to, the,
 * and, 's), tense and question order, and never invents content words. The raw glosses are always shown
 * too. `glossToEnglish.active.test.ts` holds the sentences made of the live vocabulary that must stay right.
 */

type Tense = "present" | "past" | "future";

interface Pronoun {
  subject: string;
  object: string;
  possessive: string;
  person: "1s" | "2" | "3s" | "1p" | "3p";
}

const PRONOUNS: Record<string, Pronoun> = {
  me: { subject: "I", object: "me", possessive: "my", person: "1s" },
  i: { subject: "I", object: "me", possessive: "my", person: "1s" },
  you: { subject: "you", object: "you", possessive: "your", person: "2" },
  he: { subject: "he/she", object: "him/her", possessive: "his/her", person: "3s" },
  we: { subject: "we", object: "us", possessive: "our", person: "1p" },
  they: { subject: "they", object: "them", possessive: "their", person: "3p" },
  everyone: { subject: "everyone", object: "everyone", possessive: "everyone's", person: "3s" },
  someone: { subject: "someone", object: "someone", possessive: "someone's", person: "3s" },
};

const WH = new Set(["what", "where", "who", "why", "how", "when", "which", "how many", "how much"]);

/** Time words: their English form and the tense they imply. */
const TIME: Record<string, { text: string; tense?: Tense; progressive?: boolean }> = {
  tomorrow: { text: "tomorrow", tense: "future" },
  later: { text: "later", tense: "future" },
  soon: { text: "soon", tense: "future" },
  future: { text: "in the future", tense: "future" },
  yesterday: { text: "yesterday", tense: "past" },
  before: { text: "before", tense: "past" },
  past: { text: "in the past", tense: "past" },
  today: { text: "today" },
  now: { text: "now", progressive: true },
  morning: { text: "in the morning" },
  afternoon: { text: "in the afternoon" },
  night: { text: "at night" },
  noon: { text: "at noon" },
  weekend: { text: "on the weekend" },
  "every day": { text: "every day" },
  early: { text: "early" },
  late: { text: "late" },
  again: { text: "again" },
  first: { text: "first" },
  monday: { text: "on Monday" },
  tuesday: { text: "on Tuesday" },
  wednesday: { text: "on Wednesday" },
  thursday: { text: "on Thursday" },
  friday: { text: "on Friday" },
  saturday: { text: "on Saturday" },
  sunday: { text: "on Sunday" },
};

const FREQUENCY = new Set(["always", "never", "sometimes"]);

const INTERJECTIONS: Record<string, string> = {
  hello: "Hello",
  goodbye: "Goodbye",
  yes: "Yes",
  no: "No",
  okay: "Okay",
  sorry: "Sorry",
  welcome: "Welcome",
  please: "Please",
};

/** Multi-word vocabulary entries that are complete expressions. */
const PHRASES: Record<string, string> = {
  "thank you": "Thank you",
  "good morning": "Good morning",
  "good afternoon": "Good afternoon",
  "good evening": "Good evening",
  "good night": "Good night",
  "nice to meet you": "Nice to meet you",
  "see you later": "See you later",
  "see you tomorrow": "See you tomorrow",
  "how are you": "How are you?",
  "you're welcome": "You're welcome",
  congratulations: "Congratulations",
  "happy birthday": "Happy birthday",
  "take care": "Take care",
  "what's up": "What's up?",
  "excuse me": "Excuse me",
  "i love you": "I love you",
  "i don't know": "I don't know",
  "i don't understand": "I don't understand",
  "please repeat": "Please repeat that",
  "slow down": "Please slow down",
  "help me": "Help me",
  "what is your name": "What is your name?",
};

const VERBS = new Set(
  (
    "go come eat drink sleep wake up sit stand walk run play work study learn read write draw see look watch listen talk " +
    "say tell sign know think understand remember forget want need have give take help make buy pay sell open close wait " +
    "stop start finish try call send bring carry wash clean swim dance drive fly travel visit live die find lose ask answer " +
    "meet follow show use change move like love hate hope feel laugh cry smile teach practice graduate arrive leave adopt " +
    "breathe cough vomit fall marry"
  )
    .split(" ")
    .concat(["wake up"]),
);

const PAST: Record<string, string> = {
  go: "went", come: "came", eat: "ate", drink: "drank", sleep: "slept", "wake up": "woke up", sit: "sat", stand: "stood",
  run: "ran", read: "read", write: "wrote", draw: "drew", see: "saw", say: "said", tell: "told", know: "knew",
  think: "thought", understand: "understood", forget: "forgot", have: "had", give: "gave", take: "took", make: "made",
  buy: "bought", pay: "paid", sell: "sold", bring: "brought", swim: "swam", drive: "drove", fly: "flew", find: "found",
  lose: "lost", meet: "met", feel: "felt", teach: "taught", leave: "left", fall: "fell", show: "showed", begin: "began",
  watch: "watched",
};

/** Verbs that sound wrong in the -ing form ("What do you want?", not "What are you wanting?"). */
const STATIVE = new Set(["want", "need", "like", "love", "hate", "know", "think", "understand", "remember", "forget", "have", "hope", "feel", "live"]);

/** Verbs followed by "to + verb". */
const TAKES_INFINITIVE = new Set(["want", "need", "like", "love", "hate", "try", "start", "forget", "remember", "learn", "hope"]);

/** Verbs of movement: "go to school". */
const MOTION = new Set(["go", "come", "walk", "run", "drive", "fly", "travel", "move"]);

/** Verbs whose object follows directly, a place too: "open the bathroom", "find the car". */
const DIRECT = new Set(
  "open close find see look watch like love hate want need have clean visit leave help show use buy sell take bring carry wash lose meet".split(" "),
);

/** Verbs that put a word before their first object: "look at mother", "talk to a police officer". */
const PREPOSITION: Record<string, string> = { look: "at", talk: "to", listen: "to" };

/** Verbs about a kind of thing: "likes apples", not "likes an apple". */
const GENERAL = new Set(["like", "love", "hate"]);

/** Verbs that act on one particular thing: "open the car", not "open a car". */
const PARTICULAR = new Set(["open", "close"]);

/** Verbs that describe a thing's state when nothing follows: "BATHROOM OPEN" → "The bathroom is open." */
const STATE_OF: Record<string, string> = { open: "open", close: "closed" };

const ADJECTIVES = new Set(
  (
    "happy sad angry scared tired excited worried surprised bored confused proud shy calm nervous lonely jealous embarrassed " +
    "frustrated upset disappointed stressed fine sick hungry thirsty full delicious sweet sour hot cold warm cool dark smart " +
    "safe careful healthy broken dizzy deaf good bad better same different married divorced pregnant red blue green yellow " +
    "orange purple pink brown black white gray gold silver"
  ).split(" "),
);

const PLACES = new Set(
  (
    "home house school hospital church restaurant store bank bathroom kitchen bedroom room office city country library " +
    "airport street hotel farm zoo university park building college class outside inside here there place world"
  ).split(" "),
);
/** Places used without "the". */
const BARE_PLACES = new Set(["home", "school", "church", "college", "class", "university", "here", "there", "outside", "inside", "bed", "work"]);
/** Places reached without "to" ("go home", "come here"). */
const NO_TO = new Set(["home", "here", "there", "outside", "inside"]);
/** Places named without "at" after a verb ("sleep here"; but "sleep at home"). */
const NO_AT = new Set(["here", "there", "outside", "inside"]);
/** Rooms: "in the bathroom", not "at the bathroom". */
const ROOMS = new Set(["bathroom", "kitchen", "bedroom", "room", "office"]);

/** Nouns that usually belong to someone ("you name" → "your name"). */
const RELATIONAL = new Set(
  (
    "name mother father parents brother sister son daughter baby child children grandmother grandfather uncle aunt cousin " +
    "nephew niece husband wife family friend boyfriend girlfriend teacher boss phone house car bag key money birthday book " +
    "dog cat pet"
  ).split(" "),
);

/** Countable things and people that take "a/an" in the singular. */
const COUNTABLE = new Set(
  (
    "apple banana egg cookie sandwich book pen pencil car bicycle motorcycle bus ticket phone bag ball toy cup plate spoon " +
    "fork knife key picture dog cat bird horse cow pig rabbit mouse lion tiger elephant monkey bear snake frog bee " +
    "butterfly spider turtle giraffe pet person man woman boy girl baby child friend teacher student doctor nurse police " +
    "firefighter interpreter neighbor boss worker farmer chef driver artist question idea computer chair table door window " +
    "bed shirt hat house job test airplane"
  )
    .split(" ")
    .concat(["police car"]),
);

/** Things you can have but not count. */
const UNCOUNTABLE = new Set("water food tv money milk coffee tea juice bread rice soup medicine homework time".split(" "));

/** People: they do things, have things ("father car" → "father's car") and can be spoken to ("Thank you, mother."). */
const PEOPLE = new Set(
  (
    "mother father parents brother sister son daughter baby child children grandmother grandfather uncle aunt cousin nephew " +
    "niece husband wife family friend boyfriend girlfriend person man woman boy girl teacher boss student doctor nurse police " +
    "firefighter interpreter neighbor worker farmer chef driver artist"
  ).split(" "),
);
/** What a person is ("He/she is a doctor."): after a person these describe them instead of joining them. */
const ROLES = new Set("teacher boss student doctor nurse police firefighter interpreter neighbor worker farmer chef driver artist".split(" "));
/** Animals can do things too ("The bird sees..."). */
const ANIMALS = new Set(
  "dog cat bird horse cow pig rabbit mouse lion tiger elephant monkey bear snake frog bee butterfly spider turtle giraffe pet".split(" "),
);
/** States someone is in: "Brother is in pain." */
const IN_STATE = new Set(["pain"]);

const NOUN_TEXT: Record<string, string> = { police: "police officer", tv: "TV" };

type Kind =
  | "pronoun"
  | "possessive"
  | "noun"
  | "place"
  | "verb"
  | "adj"
  | "time"
  | "frequency"
  | "wh"
  | "not"
  | "can"
  | "cant"
  | "will"
  | "number"
  | "name"
  | "question"
  | "phrase"
  | "interjection";

interface Token {
  kind: Kind;
  key: string;
  text: string;
  /** The word as signed, used when it stands alone ("POLICE" → "Police."). */
  bare?: string;
  /** Whose it is: "my", "your", "father's". */
  owner?: string;
  /** Several nouns joined with "and" ("mother and father"). */
  plural?: boolean;
  /** For joined nouns: people (who do things), not things. */
  animate?: boolean;
}

function article(noun: string): string {
  return /^[aeiou]/i.test(noun) ? "an" : "a";
}

function plural(noun: string): string {
  if (/(s|sh|ch|x|z)$/.test(noun)) return `${noun}es`;
  if (/[^aeiou]y$/.test(noun)) return `${noun.slice(0, -1)}ies`;
  if (noun === "child") return "children";
  if (noun === "man") return "men";
  if (noun === "woman") return "women";
  if (noun === "person") return "people";
  return `${noun}s`;
}

function thirdPerson(verb: string): string {
  if (verb === "have") return "has";
  const [head, ...rest] = verb.split(" ");
  const tail = rest.length ? ` ${rest.join(" ")}` : "";
  if (/(s|sh|ch|x|z|o)$/.test(head)) return `${head}es${tail}`;
  if (/[^aeiou]y$/.test(head)) return `${head.slice(0, -1)}ies${tail}`;
  return `${head}s${tail}`;
}

function pastOf(verb: string): string {
  if (PAST[verb]) return PAST[verb];
  if (verb.endsWith("e")) return `${verb}d`;
  if (/[^aeiou]y$/.test(verb)) return `${verb.slice(0, -1)}ied`;
  if (/^(stop|plan|drop|shop|hug)$/.test(verb)) return `${verb}${verb.at(-1)}ed`;
  return `${verb}ed`;
}

function ingOf(verb: string): string {
  const [head, ...rest] = verb.split(" ");
  const tail = rest.length ? ` ${rest.join(" ")}` : "";
  let form: string;
  if (head === "see" || head === "be") form = `${head}ing`;
  else if (head.endsWith("ie")) form = `${head.slice(0, -2)}ying`;
  else if (head.endsWith("e") && head.length > 2) form = `${head.slice(0, -1)}ing`;
  else if (/^[^aeiou]*[aeiou][^aeiouwxy]$/.test(head)) form = `${head}${head.at(-1)}ing`; // run → running
  else form = `${head}ing`;
  return `${form}${tail}`;
}

/** "a, b and c" */
function listOf(items: readonly string[]): string {
  return items.length <= 2 ? items.join(" and ") : `${items.slice(0, -1).join(", ")} and ${items.at(-1)}`;
}

/**
 * A sign recognized twice in a row ("HELP HELP", or one sign split in two) is said once. Fingerspelled
 * letters and digits are kept ("B I L L").
 */
function withoutRepeats(glosses: readonly string[]): string[] {
  const out: string[] = [];
  for (const raw of glosses) {
    const previous = out.at(-1);
    const single = /^[A-Za-z0-9]$/.test(raw.trim());
    if (previous !== undefined && !single && previous.trim().toLowerCase() === raw.trim().toLowerCase()) continue;
    out.push(raw);
  }
  return out;
}

/** Turns raw glosses into tokens; consecutive fingerspelled letters become one name. */
function tokenize(glosses: readonly string[]): Token[] {
  const out: Token[] = [];
  let spelled = "";
  const flush = () => {
    if (spelled) out.push({ kind: "name", key: spelled.toLowerCase(), text: spelled[0] + spelled.slice(1).toLowerCase() });
    spelled = "";
  };
  for (const raw of glosses) {
    const gloss = raw.trim();
    if (/^[A-Za-z]$/.test(gloss) && gloss === gloss.toUpperCase()) {
      spelled += gloss;
      continue;
    }
    flush();
    const key = gloss.toLowerCase();
    if (PHRASES[key]) out.push({ kind: "phrase", key, text: PHRASES[key] });
    else if (key === "my name is") out.push({ kind: "phrase", key, text: "my name is" });
    else if (INTERJECTIONS[key]) out.push({ kind: "interjection", key, text: INTERJECTIONS[key] });
    else if (PRONOUNS[key]) out.push({ kind: "pronoun", key, text: key });
    else if (key === "my") out.push({ kind: "possessive", key, text: "my" });
    else if (WH.has(key)) out.push({ kind: "wh", key, text: key });
    else if (key === "not") out.push({ kind: "not", key, text: "not" });
    else if (key === "can") out.push({ kind: "can", key, text: "can" });
    else if (key === "can't") out.push({ kind: "cant", key, text: "cannot" });
    else if (key === "will") out.push({ kind: "will", key, text: "will" });
    else if (key === "question") out.push({ kind: "question", key, text: "?" });
    else if (TIME[key]) out.push({ kind: "time", key, text: TIME[key].text });
    else if (FREQUENCY.has(key)) out.push({ kind: "frequency", key, text: key });
    else if (/^\d+$/.test(key)) out.push({ kind: "number", key, text: key });
    else if (VERBS.has(key)) out.push({ kind: "verb", key, text: key });
    else if (ADJECTIVES.has(key)) out.push({ kind: "adj", key, text: key });
    else if (PLACES.has(key)) out.push({ kind: "place", key, text: key });
    else out.push({ kind: "noun", key, text: NOUN_TEXT[key] ?? gloss, bare: gloss });
  }
  flush();
  return out;
}

interface Subject {
  text: string;
  person: Pronoun["person"];
}

function be(person: Subject["person"], tense: Tense, negative: boolean): string {
  if (tense === "future") return negative ? "will not be" : "will be";
  const word =
    tense === "past"
      ? person === "1s" || person === "3s"
        ? "was"
        : "were"
      : person === "1s"
        ? "am"
        : person === "3s"
          ? "is"
          : "are";
  return negative ? `${word} not` : word;
}

/** Renders a noun with an article when it needs one. */
function nounPhrase(token: Token, count: number | null, owned: boolean): string {
  const text = token.text;
  if (count !== null) return `${count} ${count === 1 ? text : plural(text)}`;
  if (owned || token.plural) return text;
  if (token.kind === "place") return BARE_PLACES.has(token.key) ? text : `the ${text}`;
  if (COUNTABLE.has(token.key)) return `${article(text)} ${text}`;
  return text;
}

function capitalize(text: string): string {
  return text ? text[0].toUpperCase() + text.slice(1) : text;
}

/** A single person ("mother", "boy"), not yet joined with anything. */
const isPerson = (token: Token) => token.kind === "noun" && !token.owner && !token.plural && PEOPLE.has(token.key);

/** A single known thing ("car", "water"). Unknown words (user-added names, places) are left alone. */
const isThing = (token: Token) =>
  token.kind === "noun" &&
  !token.owner &&
  !token.plural &&
  !PEOPLE.has(token.key) &&
  (COUNTABLE.has(token.key) || UNCOUNTABLE.has(token.key) || RELATIONAL.has(token.key));

/** Someone or something that can do things: a person, an animal, a pronoun or a name. */
const isAnimate = (token: Token) =>
  token.kind === "pronoun" ||
  token.kind === "name" ||
  (token.kind === "noun" && (token.animate ?? (PEOPLE.has(token.key) || ANIMALS.has(token.key))));

/** "the boy", "mother": a person before 's or in a list. */
const personText = (token: Token) => (COUNTABLE.has(token.key) ? `the ${token.text}` : token.text);

/** Renders one clause; returns the sentence text and whether it is a question. */
function renderClause(input: Token[]): { text: string; question: boolean } {
  let tense: Tense = "present";
  let progressive = false;
  let negative = false;
  let modal: "can" | null = null;
  let wh: string | null = null;
  let yesNo = false;
  const times: string[] = [];
  const frequency: string[] = [];
  const rest: Token[] = [];
  for (const token of input) {
    switch (token.kind) {
      case "time": {
        const info = TIME[token.key];
        if (info.tense) tense = info.tense;
        if (info.progressive) progressive = true;
        times.push(info.text);
        break;
      }
      case "wh":
        wh ??= token.key;
        break;
      case "not":
        negative = true;
        break;
      case "can":
        modal = "can";
        break;
      case "cant":
        modal = "can";
        negative = true;
        break;
      case "will":
        tense = "future";
        break;
      case "frequency":
        frequency.push(token.key);
        break;
      case "question":
        yesNo = true;
        break;
      default:
        rest.push(token);
    }
  }

  // Nouns that belong to someone: "you name" → "your name", "me mother sick" → "my mother is sick"
  // (when the clause says more), "father car" → "father's car".
  const owned: Token[] = [];
  for (let i = 0; i < rest.length; i += 1) {
    const token = rest[i];
    const next = rest[i + 1];
    const hasMore = i + 2 < rest.length || wh !== null;
    if (token.kind === "pronoun" && next && next.kind === "noun" && RELATIONAL.has(next.key) && hasMore) {
      owned.push({ ...next, owner: PRONOUNS[token.key].possessive });
      i += 1;
    } else if (token.kind === "possessive" && next && (next.kind === "noun" || next.kind === "place")) {
      owned.push({ ...next, owner: "my" });
      i += 1;
    } else if (token.key === "police" && next?.key === "car") {
      owned.push({ kind: "noun", key: "police car", text: "police car" });
      i += 1;
    } else if (isPerson(token) && next && isThing(next) && rest[i + 2]?.kind !== "verb") {
      // ("BOY WATER DRINK" is someone doing something: "The boy drinks water.")
      owned.push({ ...next, owner: `${personText(token)}'s` });
      i += 1;
    } else {
      owned.push(token);
    }
  }

  // Nouns signed one after another are listed, never "is": "mother father" → "mother and father",
  // "home apple" → "home and an apple". (After a person, a role still says what they are: "HE DOCTOR".)
  const joinable = (token: Token | undefined) =>
    token !== undefined && token.kind === "noun" && !token.plural && PEOPLE.has(token.key) && !ROLES.has(token.key);
  const thing = (token: Token | undefined) => token !== undefined && isThing({ ...token, owner: undefined });
  const thingLike = (token: Token) => thing(token) || (token.kind === "place" && !token.owner) || (token.kind === "noun" && IN_STATE.has(token.key));
  /** After a thing or a place any noun is listed: "water mother" → "water and mother", never "Water is mother.". */
  const anyNoun = (token: Token | undefined) => thing(token) || (token !== undefined && token.kind === "noun" && !token.plural && PEOPLE.has(token.key));
  const isPersonToken = (token: Token) => token.kind === "noun" && PEOPLE.has(token.key);
  const memberText = (token: Token) =>
    token.owner ? `${token.owner} ${token.text}` : isPersonToken(token) ? personText(token) : nounPhrase(token, null, false);
  /** "brother uncle airplane" → "brother and uncle's airplane", never "Brother is uncle's airplane.". */
  const withPeople = (token: Token | undefined) => joinable(token) || (token?.owner !== undefined && thing(token));
  const tokens: Token[] = [];
  for (let i = 0; i < owned.length; i += 1) {
    const token = owned[i];
    const people = token.kind === "noun" && !token.plural && PEOPLE.has(token.key) && withPeople(owned[i + 1]);
    if (!people && !(thingLike(token) && anyNoun(owned[i + 1]))) {
      tokens.push(token);
      continue;
    }
    const run = [token];
    while (people ? withPeople(owned[i + 1]) : anyNoun(owned[i + 1])) {
      run.push(owned[i + 1]);
      i += 1;
    }
    const text = listOf(run.map(memberText));
    tokens.push({ kind: "noun", key: run.map((member) => member.key).join("+"), text, plural: true, animate: run.some(isPersonToken) });
  }

  const verbIndex = tokens.findIndex((token) => token.kind === "verb");
  const signedVerb = verbIndex >= 0 ? tokens[verbIndex].key : null;
  let subject: Subject | null = null;
  let subjectToken: Token | null = null;
  let subjectEnd = 0;
  const first = tokens[0];
  if (first && verbIndex !== 0) {
    if (first.kind === "pronoun") {
      subject = { text: PRONOUNS[first.key].subject, person: PRONOUNS[first.key].person };
      subjectEnd = 1;
    } else if (first.kind === "name") {
      subject = { text: first.text, person: "3s" };
      subjectEnd = 1;
    } else if (
      (first.kind === "noun" || first.kind === "place") &&
      (verbIndex > 0 || first.owner || wh !== null || tokens.length > 1) &&
      // A state is not someone: "PAIN SICK" → "In pain and sick." (but "PAIN BETTER" → "Pain is better.")
      !(first.kind === "noun" && IN_STATE.has(first.key) && tokens[1]?.key !== "better")
    ) {
      // A thing signed before the verb is what the verb acts on ("WATER DRINK" → "Drink water."),
      // except a verb that can describe it ("BATHROOM OPEN" → "The bathroom is open.").
      const fronted = verbIndex > 0 && !isAnimate(first) && !(signedVerb && STATE_OF[signedVerb]);
      if (!fronted) {
        const owned = first.owner;
        subject = { text: owned ? `${owned} ${first.text}` : nounPhrase(first, null, false), person: first.plural ? "3p" : "3s" };
        subjectEnd = 1;
        if (!owned && !first.plural && first.kind === "noun" && COUNTABLE.has(first.key)) subject.text = `the ${first.text}`;
      }
    }
    if (subject) subjectToken = first;
  }

  const describe = (token: Token, count: number | null) => (token.owner ? `${token.owner} ${token.text}` : nounPhrase(token, count, false));

  // Objects after the verb (and things signed between the subject and the verb: "BOY WATER DRINK").
  const objectsOf = (list: readonly Token[], verb: string | null): string[] => {
    const words: string[] = [];
    let count: number | null = null;
    let prepositionUsed = false;
    const withPreposition = (text: string) => {
      const word = verb ? PREPOSITION[verb] : undefined;
      if (!word || prepositionUsed) return text;
      prepositionUsed = true;
      return `${word} ${text}`;
    };
    for (const token of list) {
      if (token.kind === "number") {
        count = Number(token.key);
        continue;
      }
      if (token.kind === "pronoun") words.push(withPreposition(PRONOUNS[token.key].object));
      else if (token.kind === "place") {
        const placeText = describe(token, null);
        if (verb && MOTION.has(verb)) words.push(NO_TO.has(token.key) ? placeText : `to ${placeText}`);
        else if (verb === "live") words.push(BARE_PLACES.has(token.key) ? placeText : `in ${placeText}`);
        else if (verb && DIRECT.has(verb)) words.push(withPreposition(placeText));
        else if (verb) words.push(NO_AT.has(token.key) ? placeText : `${ROOMS.has(token.key) ? "in" : "at"} ${placeText}`);
        else words.push(placeText);
      } else if (token.kind === "verb") {
        // want eat → want to eat · stop work → stop working · eat drink → eat and drink
        if (!verb || TAKES_INFINITIVE.has(verb) || MOTION.has(verb)) words.push(`to ${token.text}`);
        else if (verb === "stop" || verb === "finish") words.push(ingOf(token.text));
        else words.push(`and ${token.text}`);
      } else if (
        token.kind === "noun" &&
        verb &&
        count === null &&
        !token.owner &&
        !token.plural &&
        COUNTABLE.has(token.key) &&
        (GENERAL.has(verb) || PARTICULAR.has(verb))
      ) {
        words.push(withPreposition(GENERAL.has(verb) ? plural(token.text) : `the ${token.text}`));
      } else if (token.kind === "noun" || token.kind === "name") words.push(withPreposition(describe(token, count)));
      else words.push(describe(token, count));
      count = null;
    }
    return words;
  };

  // What follows "is" (or stands alone): describing words joined with "and" ("hungry and thirsty").
  const complementOf = (list: readonly Token[], who: Subject | null): string[] => {
    const parts: { text: string; joins: boolean }[] = [];
    const plural3 = who?.person === "1p" || who?.person === "3p";
    let count: number | null = null;
    for (const token of list) {
      if (token.kind === "number") {
        count = Number(token.key);
        continue;
      }
      if (token.kind === "adj") parts.push({ text: token.text, joins: true });
      else if (token.kind === "noun" && IN_STATE.has(token.key)) parts.push({ text: `in ${token.text}`, joins: true });
      else if (token.kind === "place") {
        const placeText = describe(token, null);
        parts.push({ text: NO_TO.has(token.key) ? placeText : `${ROOMS.has(token.key) ? "in" : "at"} ${placeText}`, joins: true });
      } else if (token.kind === "pronoun") parts.push({ text: PRONOUNS[token.key].object, joins: false });
      else if (token.kind === "verb") parts.push({ text: token.text, joins: false });
      else if (plural3 && token.kind === "noun" && COUNTABLE.has(token.key) && count === null && !token.owner)
        parts.push({ text: plural(token.text), joins: false });
      else parts.push({ text: describe(token, count), joins: false });
      count = null;
    }
    const out: string[] = [];
    for (let i = 0; i < parts.length; ) {
      if (!parts[i].joins) {
        out.push(parts[i].text);
        i += 1;
        continue;
      }
      const run: string[] = [];
      while (i < parts.length && parts[i].joins) {
        run.push(parts[i].text);
        i += 1;
      }
      out.push(listOf(run));
    }
    return out;
  };

  const tail = (parts: string[]) => [...parts, ...times].filter(Boolean).join(" ");
  const person = subject?.person ?? "2";
  const freq = frequency.join(" ");

  // ---------------------------------------------------------------- sentences with a verb
  if (verbIndex >= 0) {
    const after = [...tokens.slice(subjectEnd, verbIndex), ...tokens.slice(verbIndex + 1)];
    // SEE / LOOK + TV → "watch TV"
    const verb = (signedVerb === "see" || signedVerb === "look") && after.some((token) => token.key === "tv") ? "watch" : (signedVerb as string);
    const objects = objectsOf(after, verb);

    // "BATHROOM OPEN" → "The bathroom is open."
    if (subject && subjectToken && STATE_OF[verb] && objects.length === 0 && !wh && !modal && !isAnimate(subjectToken)) {
      return { text: capitalize(tail([subject.text, be(subject.person, tense, negative), freq, STATE_OF[verb]])), question: yesNo };
    }

    if (wh) {
      const who = subject ?? { text: "you", person: "2" as const };
      let head: string;
      if (modal) head = `${negative ? "can't" : "can"} ${who.text} ${verb}`;
      else if (tense === "future") head = `${negative ? "won't" : "will"} ${who.text} ${verb}`;
      else if (tense === "past") head = `${negative ? "didn't" : "did"} ${who.text} ${verb}`;
      else if (STATIVE.has(verb) || negative) {
        const aux = who.person === "3s" ? "does" : "do";
        head = `${negative ? `${aux}n't` : aux} ${who.text} ${verb}`;
      } else head = `${be(who.person, "present", false)} ${who.text} ${ingOf(verb)}`;
      return { text: capitalize(tail([wh, head, ...objects])), question: true };
    }

    let verbPhrase: string;
    if (modal) verbPhrase = `${negative ? "cannot" : "can"} ${verb}`;
    else if (tense === "future") verbPhrase = `${negative ? "will not" : "will"} ${verb}`;
    else if (tense === "past") verbPhrase = negative ? `did not ${verb}` : pastOf(verb);
    else if (negative) verbPhrase = `${person === "3s" ? "does" : "do"} not ${verb}`;
    // "-ing" needs someone doing it: "SLEEP NOW" → "Sleep now.", "BOY SLEEP NOW" → "The boy is sleeping now."
    else if (progressive && subject && !STATIVE.has(verb)) verbPhrase = `${be(person, "present", false)} ${ingOf(verb)}`;
    else verbPhrase = person === "3s" && subject ? thirdPerson(verb) : verb;
    const parts = subject ? [subject.text, freq, verbPhrase, ...objects] : [freq, verbPhrase, ...objects];
    return { text: capitalize(tail(parts)), question: yesNo };
  }

  // ---------------------------------------------------------------- no verb: "I am happy", "Where is the bathroom?"
  if (wh) {
    const complement = objectsOf(tokens.slice(subjectEnd), null);
    if (!subject && complement.length === 0) return { text: capitalize(wh), question: true };
    const topic = subject ?? { text: complement.shift() ?? "", person: "3s" as const };
    return { text: capitalize(tail([wh, be(topic.person, tense, negative), topic.text, ...complement])), question: true };
  }
  if (!subject) {
    // One thing on its own is just its name: "CAR" → "Car.", "POLICE" → "Police.", "BATHROOM" → "Bathroom."
    const only = tokens.length === 1 ? tokens[0] : null;
    if (only && !negative && (only.kind === "noun" || only.kind === "place") && !only.owner && !only.plural) {
      return { text: capitalize(tail([only.bare ?? only.text])), question: yesNo };
    }
    // Describing words before one thing describe it: "BROWN CAR" → "Brown car.", "HUNGRY BOY" → "Hungry boy."
    const last = tokens.at(-1);
    if (
      !negative &&
      last &&
      last.kind === "noun" &&
      !IN_STATE.has(last.key) &&
      tokens.length > 1 &&
      tokens.slice(0, -1).every((token) => token.kind === "adj")
    ) {
      const noun = last.owner || last.plural ? describe(last, null) : (last.bare ?? last.text);
      return { text: capitalize(tail([freq, listOf(tokens.slice(0, -1).map((token) => token.text)), noun])), question: yesNo };
    }
    return { text: capitalize(tail([negative ? "not" : "", freq, ...complementOf(tokens, null)])), question: yesNo };
  }
  const predicate = complementOf(tokens.slice(subjectEnd), subject);
  if (predicate.length === 0) return { text: capitalize(tail([negative ? "not" : "", subject.text])), question: yesNo };
  return {
    text: capitalize(tail([subject.text, be(subject.person, tense, negative), freq, ...predicate])),
    question: yesNo,
  };
}

/** Converts signed words (in sign order) into a natural English sentence. */
export function glossToEnglish(glosses: readonly string[]): string {
  if (glosses.length === 0) return "";
  try {
    const tokens = tokenize(withoutRepeats(glosses));
    const sentences: string[] = [];
    let prefix = "";
    let clause: Token[] = [];
    /** The expression just finished ("thank you"), which a person or a verb can complete. */
    let expression = "";

    /** Adds words to the end of the last sentence, before its full stop: "Help." → "Help, please." */
    const extendLast = (words: string) => {
      const last = sentences.length - 1;
      sentences[last] = sentences[last].replace(/([.?!])$/, `${words}$1`);
    };

    /** Joins a pending "Hello" / "Please" with the next sentence ("Hello, my name is John."). */
    const finish = (text: string, question: boolean, keepCase = false, lone = false) => {
      if (!text) return;
      let full = text;
      if (prefix) {
        if (prefix === "Please" && lone) full = `${text}, please`; // "PLEASE WATER" → "Water, please."
        else {
          const keep = keepCase || /^I('m|'ll)?\b/.test(text);
          const next = keep ? text : text[0].toLowerCase() + text.slice(1);
          full = prefix === "Please" ? `Please ${next}` : `${prefix}, ${next}`;
        }
        prefix = "";
      }
      sentences.push(/[.?!]$/.test(full) ? full : `${full}${question ? "?" : "."}`);
      expression = "";
    };
    /** A greeting with nothing after it is a sentence of its own ("Yes."). */
    const flushPrefix = () => {
      if (!prefix) return;
      const alone = prefix;
      prefix = "";
      finish(alone, false);
    };
    const flushClause = () => {
      if (clause.length === 0) return;
      const words = clause;
      clause = [];
      const only = words.length === 1 ? words[0] : null;
      // "THANK YOU MOTHER" → "Thank you, mother."
      if (expression && !prefix && only && (only.kind === "name" || (only.kind === "noun" && PEOPLE.has(only.key)))) {
        extendLast(`, ${only.kind === "name" ? only.text : (only.bare ?? only.text).toLowerCase()}`);
        expression = "";
        return;
      }
      const { text, question } = renderClause(words);
      // "THANK YOU HELP" → "Thank you for helping."; "THANK YOU HELP MOTHER" → "Thank you for helping mother."
      const verb = words[0].kind === "verb" ? words[0].key : null;
      const simple = words.slice(1).every((word) => ["noun", "pronoun", "name", "place", "number"].includes(word.kind));
      if (expression === "thank you" && !prefix && verb && simple && text.toLowerCase().startsWith(verb)) {
        extendLast(` for ${ingOf(verb)}${text.slice(verb.length)}`);
        expression = "";
        return;
      }
      const lone = only !== null && (only.kind === "noun" || only.kind === "place");
      finish(text, question, words[0].kind === "name", lone);
    };

    for (let i = 0; i < tokens.length; i += 1) {
      const token = tokens[i];
      const next = tokens[i + 1];
      const endsHere = !next || next.kind === "interjection" || next.kind === "phrase";
      if (token.kind === "interjection") {
        // NO inside a sentence negates it: "BROTHER NO HUNGRY" / "HUNGRY NO" → "... not hungry."
        if (token.key === "no" && clause.length > 0) {
          clause.push({ kind: "not", key: "not", text: "not" });
          continue;
        }
        // PLEASE at the end belongs to what came before: "HELP PLEASE" → "Help, please."
        if (token.key === "please" && endsHere && (clause.length > 0 || prefix || sentences.length > 0)) {
          flushClause();
          if (prefix) {
            prefix = `${prefix}, please`;
            flushPrefix();
          } else extendLast(", please");
          continue;
        }
        flushClause();
        flushPrefix();
        prefix = token.text;
      } else if (token.kind === "phrase") {
        flushClause();
        if (token.key === "my name is") {
          const name = next && (next.kind === "name" || next.kind === "noun") ? next.text : "";
          if (name) i += 1;
          finish(`My name is${name ? ` ${name}` : ""}`, false);
        } else {
          const question = token.text.endsWith("?");
          finish(question ? token.text.slice(0, -1) : token.text, question);
          if (!question) expression = token.key;
        }
      } else {
        clause.push(token);
      }
    }
    flushClause();
    flushPrefix();
    return sentences.join(" ");
  } catch {
    const text = glosses.join(" ").toLowerCase();
    return `${capitalize(text)}.`;
  }
}
