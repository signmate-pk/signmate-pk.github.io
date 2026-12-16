// Builds src/data/vocabulary.json: 510 daily-life ASL words in 17 categories, plus fingerspelling
// A–Z and numbers 0–10 (547 entries), with the Basic ASL set flagged. Run: npm run vocabulary
//
// Table format, one entry per line:   word | hands | synonym, synonym, ...
//   hands: 1 = one-handed, 2 = two-handed (the usual ASL citation form).
// The hands value is a starting hint only: SignBridge measures it from your own recordings and
// suggests a correction when they disagree. Synonyms feed the Text → Sign tokenizer (Phase 4).
import { mkdir, writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import path from "node:path";

const TABLE = {
  Greetings: `
    hello | 1 | hi, hey, greetings
    goodbye | 1 | bye, farewell
    good morning | 2 |
    good afternoon | 2 |
    good evening | 2 |
    good night | 2 |
    welcome | 1 |
    thank you | 1 | thanks, thank
    please | 1 |
    sorry | 1 | apologize, apology
    excuse me | 2 | pardon
    nice to meet you | 2 |
    see you later | 1 |
    see you tomorrow | 1 |
    how are you | 2 | how are you doing, how's it going
    you're welcome | 1 |
    congratulations | 2 | congrats
    happy birthday | 2 |
    take care | 2 |
    what's up | 2 | whats up, sup`,
  Family: `
    mother | 1 | mom, mum, mama, mommy
    father | 1 | dad, papa, daddy
    parents | 1 | parent
    brother | 2 | brothers
    sister | 2 | sisters
    son | 2 |
    daughter | 2 |
    baby | 2 | babies, infant
    child | 1 | kid
    children | 2 | kids
    grandmother | 1 | grandma, granny
    grandfather | 1 | grandpa
    uncle | 1 |
    aunt | 1 | auntie
    cousin | 1 | cousins
    nephew | 1 |
    niece | 1 |
    husband | 2 |
    wife | 2 |
    family | 2 | families
    married | 2 | marry, marriage
    divorced | 2 | divorce
    twins | 1 | twin
    pregnant | 2 | pregnancy
    born | 2 | birth
    adopt | 2 | adopted, adoption
    together | 2 |
    relative | 2 | relatives
    boyfriend | 2 |
    girlfriend | 2 |`,
  People: `
    person | 2 |
    people | 2 |
    man | 1 | men
    woman | 1 | women, lady
    boy | 1 | boys
    girl | 1 | girls
    friend | 2 | friends
    teacher | 2 | teachers
    student | 2 | students, pupil
    doctor | 2 | doctors, physician
    nurse | 2 | nurses
    police | 1 | police officer, cop
    firefighter | 1 | fireman
    deaf | 1 |
    hearing | 1 |
    interpreter | 2 | translator
    neighbor | 2 | neighbour, neighbors
    boss | 1 | manager
    worker | 2 | workers, employee
    farmer | 1 |
    chef | 2 | cook
    driver | 2 |
    artist | 2 |
    me | 1 | i, myself
    you | 1 | yourself
    he | 1 | she, him, her, it
    we | 1 | us
    they | 1 | them
    everyone | 2 | everybody
    someone | 1 | somebody`,
  "Food & Drink": `
    food | 1 | meal
    water | 1 |
    milk | 1 |
    tea | 2 |
    coffee | 2 |
    juice | 1 |
    bread | 2 |
    rice | 2 |
    egg | 2 | eggs
    meat | 2 |
    chicken | 1 |
    fish | 2 |
    apple | 1 | apples
    banana | 2 | bananas
    grapes | 2 | grape
    strawberry | 1 | strawberries
    sugar | 1 |
    salt | 2 |
    pepper | 1 |
    soup | 2 |
    salad | 2 |
    pizza | 1 |
    sandwich | 2 |
    cake | 2 |
    cookie | 2 | cookies, biscuit
    candy | 1 | sweets
    ice cream | 1 |
    chocolate | 2 |
    cheese | 2 |
    butter | 2 |
    potato | 2 | potatoes
    vegetables | 1 | vegetable, veggies
    fruit | 1 | fruits
    breakfast | 2 |
    lunch | 2 |
    dinner | 2 | supper
    hungry | 1 | hunger
    thirsty | 1 | thirst
    drink | 1 | drinking, drank, beverage
    cup | 2 | glass of water, mug
    plate | 2 | dish
    spoon | 2 |
    fork | 2 |
    knife | 2 |
    delicious | 1 | tasty, yummy
    sweet | 1 |
    sour | 1 |
    full | 1 |
    more | 2 |
    snack | 2 | snacks
    taste | 1 | tasted, tasting`,
  Emotions: `
    happy | 1 | glad, joy, joyful
    sad | 2 | unhappy
    angry | 1 |
    mad | 1 |
    scared | 2 | afraid, frightened, fear
    tired | 2 | exhausted
    excited | 2 | exciting, excitement
    love | 2 | loved, loving
    like | 1 | liked, likes
    hate | 2 | hated
    worried | 2 | worry, anxious
    surprised | 2 | surprise, shocked
    bored | 1 | boring
    confused | 1 | confusing
    proud | 1 |
    shy | 1 |
    calm | 2 | relaxed
    nervous | 2 |
    lonely | 1 | alone
    jealous | 1 |
    embarrassed | 2 | embarrassing
    frustrated | 1 | frustrating
    upset | 1 |
    disappointed | 1 | disappointing
    hope | 2 | hoping, hoped
    feel | 1 | feeling, feelings
    laugh | 2 | laughing, laughed
    cry | 2 | crying, cried, tears
    smile | 2 | smiling, smiled
    stressed | 2 | stress
    fine | 1 |`,
  Questions: `
    what | 2 |
    where | 1 |
    who | 1 | whom
    why | 1 |
    how | 2 |
    when | 2 |
    which | 2 |
    how many | 2 |
    how much | 2 |
    question | 1 | questions`,
  "Time & Days": `
    time | 2 | what time
    day | 2 | days
    night | 2 | evening, nights
    morning | 2 | mornings
    afternoon | 2 |
    today | 2 |
    tomorrow | 1 |
    yesterday | 1 |
    now | 2 | currently
    later | 1 | afterwards
    soon | 1 |
    before | 2 |
    after | 2 |
    week | 2 | weeks
    month | 2 | months
    year | 2 | years
    hour | 2 | hours
    minute | 2 | minutes
    always | 1 |
    never | 1 |
    sometimes | 2 | occasionally
    every day | 1 | daily, everyday
    weekend | 2 | weekends
    Monday | 1 |
    Tuesday | 1 |
    Wednesday | 1 |
    Thursday | 1 |
    Friday | 1 |
    Saturday | 1 |
    Sunday | 2 |
    birthday | 1 | birthdays
    holiday | 2 | vacation, holidays
    early | 2 |
    late | 1 |
    past | 1 | ago
    future | 1 |
    again | 2 | repeat
    calendar | 2 |
    clock | 2 |
    noon | 2 | midday
    first | 2 | firstly`,
  Places: `
    home | 1 |
    house | 2 | houses
    place | 2 | places
    hospital | 1 |
    church | 2 |
    restaurant | 1 | cafe
    store | 2 | shop, market
    bank | 2 |
    bathroom | 1 | toilet, restroom, washroom
    kitchen | 1 |
    bedroom | 2 |
    room | 2 | rooms
    office | 2 |
    city | 2 | town
    country | 2 | nation
    library | 1 |
    airport | 2 |
    street | 2 | road
    outside | 2 | outdoors
    inside | 2 | indoors
    here | 2 |
    there | 1 |
    hotel | 2 |
    farm | 1 |
    zoo | 2 |
    university | 2 |
    world | 2 |
    near | 2 | nearby
    far | 1 |
    left | 1 |
    right | 1 |
    up | 1 |
    down | 1 |
    park | 2 |
    building | 2 |`,
  "Actions/Verbs": `
    go | 2 | going, went, goes, gone
    come | 2 | coming, came, comes
    eat | 1 | eating, ate, eaten
    sleep | 1 | sleeping, slept, asleep
    wake up | 2 | woke up, awake, wake
    sit | 2 | sitting, sat
    stand | 2 | standing, stood
    walk | 2 | walking, walked
    run | 2 | running, ran
    play | 2 | playing, played
    work | 2 | working, worked, job
    study | 2 | studying, studied
    learn | 2 | learning, learned, learnt
    read | 2 | reading
    write | 2 | writing, wrote, written
    draw | 2 | drawing, drew
    see | 1 | saw, seen, seeing
    look | 1 | looking, looked
    watch | 1 | watching, watched
    listen | 1 | listening, listened, hear, heard
    talk | 1 | talking, talked, speak, speaking, spoke, chat
    say | 1 | said, saying
    tell | 1 | told, telling
    sign | 2 | signing, signed, sign language
    know | 1 | knew, known, knowing
    think | 1 | thought, thinking
    understand | 1 | understood, understanding
    remember | 2 | remembered
    forget | 1 | forgot, forgotten
    want | 2 | wanted, wants
    need | 1 | needs, needed, must, should
    have | 2 | has, had
    give | 2 | gave, given, giving
    take | 2 | took, taken, taking
    help | 2 | helped, helping
    make | 2 | made, making
    buy | 2 | bought, buying, purchase
    pay | 2 | paid, paying
    sell | 2 | sold, selling
    open | 2 | opened, opening
    close | 2 | closed, closing, shut
    wait | 2 | waiting, waited
    stop | 2 | stopped, stopping
    start | 2 | started, starting, begin, began
    finish | 2 | finished, done, complete
    try | 2 | tried, trying, attempt
    call | 1 | called, calling
    send | 2 | sent, sending
    bring | 2 | brought, bringing
    carry | 2 | carried, carrying
    wash | 2 | washed, washing
    clean | 2 | cleaned, cleaning, nice
    swim | 2 | swimming, swam
    dance | 2 | dancing, danced
    drive | 2 | driving, drove
    fly | 1 | flying, flew
    travel | 1 | traveling, travelling, trip
    visit | 2 | visited, visiting
    live | 2 | living, lived
    die | 2 | died, dead, death
    find | 1 | found, finding
    lose | 2 | lost, losing
    ask | 1 | asked, asking
    answer | 2 | answered, reply
    meet | 2 | met, meeting
    follow | 2 | followed, following
    show | 2 | showed, shown
    use | 1 | used, using
    change | 2 | changed, changing
    move | 2 | moved, moving
    stay | 1 | stayed, staying
    touch | 2 | touched, touching`,
  School: `
    school | 2 |
    class | 2 | classes
    book | 2 | books
    paper | 2 |
    pen | 2 |
    pencil | 2 |
    homework | 2 |
    test | 2 | exam, quiz
    lesson | 2 | lessons
    math | 2 | mathematics, maths
    science | 2 |
    English | 2 |
    history | 1 |
    art | 2 |
    music | 2 | song
    computer | 2 |
    internet | 2 | online
    email | 2 | e-mail
    word | 2 | words
    sentence | 2 |
    language | 2 |
    alphabet | 1 |
    number | 2 | numbers
    teach | 2 | taught, teaching
    practice | 2 | practise, rehearse
    college | 2 |
    graduate | 2 | graduation
    desk | 2 |
    smart | 1 | clever, intelligent
    idea | 1 | ideas`,
  "Health & Emergency": `
    emergency | 1 | urgent
    pain | 2 | hurt, hurts, ache, painful
    sick | 2 | ill, unwell
    medicine | 2 | medication
    ambulance | 1 |
    fire | 2 |
    danger | 2 | dangerous
    safe | 2 | safety
    careful | 2 | be careful
    accident | 2 |
    blood | 2 | bleeding
    headache | 2 |
    fever | 1 |
    cough | 1 |
    vomit | 1 | throw up
    dizzy | 1 |
    allergy | 2 | allergic
    breathe | 2 | breath, breathing
    heart | 1 |
    pill | 1 | pills, tablet
    injection | 1 | shot, vaccine
    broken | 2 | break, broke
    healthy | 2 | health, well
    fall | 2 | fell, falling
    body | 2 |
    head | 1 |
    hand | 2 | hands
    eye | 1 | eyes
    ear | 1 | ears
    nose | 1 |`,
  Home: `
    bed | 1 |
    chair | 2 | seat
    table | 2 |
    door | 2 |
    window | 2 |
    TV | 1 | television
    phone | 1 | telephone, mobile, cellphone
    light | 1 | lamp
    clothes | 2 | clothing
    shirt | 1 |
    shoes | 2 | shoe
    hat | 1 | cap
    glasses | 1 | spectacles
    bag | 1 |
    key | 2 | keys
    money | 2 | cash
    toy | 2 | toys
    game | 2 | games
    ball | 2 |
    picture | 2 | photo, photograph
    blanket | 2 |
    pillow | 2 |
    soap | 2 |
    towel | 2 |
    toothbrush | 1 | brush teeth
    sofa | 2 | couch
    refrigerator | 2 | fridge
    stairs | 2 | steps
    floor | 2 |
    wall | 2 |`,
  Colors: `
    red | 1 |
    blue | 1 |
    green | 1 |
    yellow | 1 |
    orange | 1 |
    purple | 1 |
    pink | 1 |
    brown | 1 |
    black | 1 |
    white | 1 |
    gray | 2 | grey
    gold | 1 | golden
    silver | 1 |
    color | 1 | colour, colors, colours
    dark | 2 |`,
  Weather: `
    weather | 2 |
    sun | 1 | sunny, sunshine
    rain | 2 | raining, rainy
    snow | 2 | snowing, snowy
    wind | 2 | windy
    cloud | 2 | cloudy, clouds
    hot | 1 | heat
    cold | 2 | chilly, freezing
    warm | 1 |
    cool | 2 |
    storm | 2 | thunderstorm
    sky | 1 |
    rainbow | 1 |
    lightning | 1 |
    temperature | 2 |`,
  Animals: `
    animal | 2 | animals
    dog | 1 | puppy, dogs
    cat | 1 | kitten, cats
    bird | 1 | birds
    horse | 1 | horses
    cow | 1 | cows
    sheep | 2 |
    goat | 1 |
    duck | 1 |
    pig | 1 |
    rabbit | 2 | bunny
    mouse | 1 | mice
    lion | 1 |
    tiger | 2 |
    elephant | 1 |
    monkey | 2 |
    bear | 2 |
    snake | 1 |
    frog | 1 |
    bee | 1 | bees
    butterfly | 2 |
    spider | 2 |
    turtle | 2 |
    giraffe | 2 |
    pet | 2 | pets`,
  Transport: `
    car | 2 | cars, vehicle
    bus | 2 | buses
    train | 2 | trains, railway
    airplane | 1 | plane, aeroplane, flight
    bicycle | 2 | bike, cycle
    motorcycle | 2 | motorbike
    boat | 2 | ship
    taxi | 1 | cab
    truck | 2 | lorry
    ticket | 2 | tickets
    traffic | 2 |
    map | 2 |
    helicopter | 2 |
    arrive | 2 | arrived, arrival, reach
    leave | 2 | depart, leaving`,
  "Common Phrases": `
    yes | 1 | yeah, yep, yup
    no | 1 | nope
    okay | 1 | ok, alright, all right
    good | 2 |
    bad | 1 |
    my name is | 2 |
    what is your name | 2 | what's your name
    I love you | 1 |
    I don't know | 1 | dunno
    I don't understand | 1 |
    please repeat | 2 | say again
    slow down | 2 | slowly, slow
    help me | 2 |
    same | 1 |
    different | 2 | difference
    maybe | 2 | perhaps, might
    with | 2 |
    not | 1 |
    can | 2 | could, able
    can't | 2 | cannot, unable
    will | 1 |
    all | 2 |
    very | 2 |
    many | 2 | lots, a lot
    my | 1 | mine
    name | 2 | names, named
    because | 1 |
    better | 1 |
    old | 1 |
    quiet | 2 | silent, silence`,
};

// Version 1 had exactly 500 daily words. Version 2 adds 10 everyday words that the training data
// covers (mad, taste, first, stay, touch, name, because, better, old, quiet).
const EXPECTED_PER_CATEGORY = {
  Greetings: 20,
  Family: 30,
  People: 30,
  "Food & Drink": 51,
  Emotions: 31,
  Questions: 10,
  "Time & Days": 41,
  Places: 35,
  "Actions/Verbs": 72,
  School: 30,
  "Health & Emergency": 30,
  Home: 30,
  Colors: 15,
  Weather: 15,
  Animals: 25,
  Transport: 15,
  "Common Phrases": 30,
};
const DAILY_WORDS = 510;

// ------------------------------------------------------------------ Basic ASL
//
// The focused set SignBridge is trained and measured on: everyday words that have real training
// data, plus numbers 1–10 and the letters A–Z. Every other entry stays for Text → Sign
// (fingerspelling fallback) and for words the user records. Where the data comes from:
//   R = asl-signs Rerun Set (Kaggle sohier/461054610546105), CC0: may ship in the app
//   M = ASL alphabet pictures (Mendeley Data 10.17632/97yd3b5f5h.1), CC BY 4.0: may ship, with credit
//   W = WLASL videos (Kaggle risangbaskoro/wlasl-processed), C-UDA 1.0: local training/testing only
//   O = no dataset has it: the user records it in the Training Studio
// The R and W codes are checked against scripts/data/dataset-plan.json by src/vocabulary/basic.test.ts.
const DATA_SOURCES = {
  R: { id: "asl-signs-rerun", name: "asl-signs Rerun Set (Kaggle sohier/461054610546105)", licence: "CC0-1.0", shippable: true },
  M: { id: "mendeley-asl-alphabet", name: "ASL alphabet pictures (Mendeley Data, DOI 10.17632/97yd3b5f5h.1), by Elisa Cabana Garceran del Vall", licence: "CC-BY-4.0", shippable: true },
  W: { id: "wlasl", name: "WLASL videos (Kaggle risangbaskoro/wlasl-processed)", licence: "C-UDA-1.0 (non-commercial)", shippable: false },
  O: { id: "own-recording", name: "Your own recordings (Training Studio)", licence: "yours", shippable: false },
};

// vocabulary id | data sources. Grouped by theme; the order does not matter.
const BASIC_ASL = `
  hello | R
  goodbye | R
  please | R
  thank-you | R
  sorry | W
  yes | R
  no | R
  name | W
  mother | R
  father | R
  brother | R
  sister | W
  aunt | R
  uncle | R
  grandmother | R
  grandfather | R
  child | R
  baby | W
  boy | R
  girl | R
  man | R
  woman | W
  person | R
  friend | W
  family | W
  police | R
  doctor | W
  nurse | W
  deaf | W
  hearing | W
  me | W
  you | W
  he | R
  we | R
  my | R W
  what | W
  where | R
  who | R
  why | R
  when | W
  how | W
  which | W
  now | R
  later | R
  before | R
  after | R
  first | R
  morning | R
  night | R
  time | R
  tomorrow | R
  yesterday | R
  again | W
  happy | R
  sad | R
  mad | R
  fine | R
  bad | R
  good | W
  better | R
  tired | W
  hungry | R
  thirsty | R
  sick | R W
  hot | R
  cold | W
  love | W
  like | R
  hate | R
  cry | R
  smile | R
  quiet | R
  old | R
  help | W
  pain | R W
  hospital | W
  medicine | W
  emergency | W
  fall | R
  head | R
  eye | R
  ear | R
  nose | R
  go | R
  come | W
  eat | W
  drink | R
  sleep | R
  wake-up | R
  want | W
  need | R W
  have | R
  give | R
  make | R
  find | R
  look | R
  see | R
  listen | R
  read | R
  say | R
  talk | R
  call | R
  think | R
  know | W
  understand | W
  learn | W
  work | W
  meet | W
  wait | R
  stop | W
  finish | R
  open | R
  close | R
  clean | R W
  dance | R
  stay | R
  touch | R
  taste | R
  can | R
  will | R
  slow-down | W
  food | R
  water | R
  milk | R
  apple | R
  pizza | R
  chocolate | R
  ice-cream | R
  snack | R
  fish | R
  more | W
  home | R
  school | W
  bathroom | R W
  bedroom | R
  room | R
  store | R
  outside | R
  there | R
  up | R
  down | R
  bed | R
  chair | R
  table | R
  book | R
  pen | R
  pencil | R
  tv | R
  car | R
  airplane | R
  shirt | R
  shoes | R
  hat | R
  toy | R
  stairs | R
  black | R
  blue | R
  brown | R
  green | R
  orange | R
  red | R
  white | R
  yellow | R
  rain | R
  snow | R
  sun | R
  animal | R
  dog | R
  cat | R
  bird | R
  all | R
  many | R
  same | R
  not | R
  because | R
  number-1 | W
  number-2 | W
  number-3 | W
  number-4 | W
  number-5 | W
  number-6 | W
  number-7 | W
  number-8 | W
  number-9 | W
  number-10 | W
  letter-a | M W
  letter-b | M W
  letter-c | M
  letter-d | M W
  letter-e | M W
  letter-f | M W
  letter-g | M W
  letter-h | M W
  letter-i | M
  letter-j | W O
  letter-k | M W
  letter-l | M
  letter-m | M W
  letter-n | M W
  letter-o | M W
  letter-p | M W
  letter-q | M W
  letter-r | M W
  letter-s | M W
  letter-t | M W
  letter-u | M W
  letter-v | M W
  letter-w | M W
  letter-x | M
  letter-y | M
  letter-z | O`;

/** Signs the emergency screen and Text → Sign rely on: they must stay in the Basic set. */
const EMERGENCY_WORDS = ["help", "pain", "doctor"];

function parseBasic(entries) {
  const byId = new Map(entries.map((entry) => [entry.id, entry]));
  const basic = new Map();
  for (const line of BASIC_ASL.split("\n").map((l) => l.trim()).filter(Boolean)) {
    const [id, codes = ""] = line.split("|").map((part) => part.trim());
    if (!byId.has(id)) throw new Error(`Basic ASL: no vocabulary entry "${id}"`);
    if (basic.has(id)) throw new Error(`Basic ASL: "${id}" is listed twice`);
    const list = codes.split(/\s+/).filter(Boolean);
    if (list.length === 0) throw new Error(`Basic ASL: "${id}" has no data source`);
    for (const code of list) if (!DATA_SOURCES[code]) throw new Error(`Basic ASL: unknown source "${code}" for "${id}"`);
    basic.set(id, list.map((code) => DATA_SOURCES[code].id));
  }
  // Checks of the plan itself.
  for (let code = 97; code <= 122; code += 1) {
    if (!basic.has(`letter-${String.fromCharCode(code)}`)) throw new Error(`Basic ASL must include letter ${String.fromCharCode(code)}`);
  }
  for (let n = 1; n <= 10; n += 1) if (!basic.has(`number-${n}`)) throw new Error(`Basic ASL must include number ${n}`);
  for (const id of EMERGENCY_WORDS) if (!basic.has(id)) throw new Error(`Basic ASL must include the emergency word "${id}"`);
  const words = [...basic.keys()].filter((id) => !["Alphabet", "Numbers"].includes(byId.get(id).category));
  const rerun = words.filter((id) => basic.get(id).includes("asl-signs-rerun"));
  if (rerun.length < 100 || rerun.length > 150) throw new Error(`Basic ASL should take 100–150 words from the Rerun Set, got ${rerun.length}`);
  return { basic, words: words.length, rerun: rerun.length };
}

const NUMBER_WORDS = ["zero", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten"];

function slug(text) {
  return text
    .toLowerCase()
    .replace(/'/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "");
}

function parse() {
  const entries = [];
  for (const [category, block] of Object.entries(TABLE)) {
    const lines = block.split("\n").map((line) => line.trim()).filter(Boolean);
    if (lines.length !== EXPECTED_PER_CATEGORY[category]) {
      throw new Error(`${category}: ${lines.length} words, expected ${EXPECTED_PER_CATEGORY[category]}`);
    }
    for (const line of lines) {
      const [word, hands, synonyms = ""] = line.split("|").map((part) => part.trim());
      if (hands !== "1" && hands !== "2") throw new Error(`Bad hands value in "${line}"`);
      entries.push({
        id: slug(word),
        word,
        category,
        synonyms: synonyms ? synonyms.split(",").map((s) => s.trim()).filter(Boolean) : [],
        oneOrTwoHanded: hands === "1" ? "one" : "two",
        samplesCount: 0,
        trained: false,
      });
    }
  }
  for (let code = 65; code <= 90; code += 1) {
    const letter = String.fromCharCode(code);
    entries.push({ id: `letter-${letter.toLowerCase()}`, word: letter, category: "Alphabet", synonyms: [], oneOrTwoHanded: "one", samplesCount: 0, trained: false });
  }
  NUMBER_WORDS.forEach((name, value) => {
    entries.push({ id: `number-${value}`, word: String(value), category: "Numbers", synonyms: [name], oneOrTwoHanded: "one", samplesCount: 0, trained: false });
  });
  return entries;
}

function validate(entries) {
  const daily = entries.filter((entry) => entry.category !== "Alphabet" && entry.category !== "Numbers");
  if (daily.length !== DAILY_WORDS) throw new Error(`Expected exactly ${DAILY_WORDS} daily-life words, got ${daily.length}`);
  if (entries.length !== DAILY_WORDS + 37) throw new Error(`Expected ${DAILY_WORDS + 37} entries in total, got ${entries.length}`);
  const ids = new Set();
  const terms = new Map(); // every word and synonym (lower case) → owning entry
  for (const entry of entries) {
    if (ids.has(entry.id)) throw new Error(`Duplicate id ${entry.id}`);
    ids.add(entry.id);
    // Letters are only used for fingerspelling, never looked up as words ("I" the word is ME).
    if (entry.category === "Alphabet") continue;
    for (const term of [entry.word, ...entry.synonyms]) {
      const key = term.toLowerCase();
      const owner = terms.get(key);
      if (owner && owner !== entry.id) throw new Error(`"${term}" is used by both ${owner} and ${entry.id}`);
      terms.set(key, entry.id);
    }
  }
}

const entries = parse();
validate(entries);
const plan = parseBasic(entries);
for (const entry of entries) {
  const sources = plan.basic.get(entry.id);
  if (sources) entry.basic = { sources };
}
const categories = [...Object.keys(TABLE), "Alphabet", "Numbers"];
const vocabulary = {
  format: "signbridge-vocabulary",
  version: 2,
  language: "ASL",
  languageName: "American Sign Language",
  note:
    "oneOrTwoHanded is the usual handedness of the ASL citation form and only a starting hint: SignBridge measures it from your recordings. samplesCount and trained are filled in by the app. basic marks the Basic ASL set (words with training data, numbers 1–10, letters A–Z) and lists where its data comes from (dataSources). A word is only recognized once it has samples or a trained model: the basic flag alone never makes it recognizable.",
  counts: { dailyWords: DAILY_WORDS, letters: 26, numbers: 11, total: entries.length, basic: plan.basic.size, basicWords: plan.words, basicFromRerun: plan.rerun },
  dataSources: Object.fromEntries(Object.values(DATA_SOURCES).map(({ id, ...rest }) => [id, rest])),
  categories,
  entries,
};

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const target = path.join(root, "src", "data", "vocabulary.json");
await mkdir(path.dirname(target), { recursive: true });
await writeFile(target, `${JSON.stringify(vocabulary, null, 1)}\n`);
console.log(`Wrote ${path.relative(root, target)}: ${entries.length} entries in ${categories.length} categories.`);
console.log(`Basic ASL: ${plan.basic.size} entries (${plan.words} words, ${plan.rerun} of them from the Rerun Set, plus numbers 1–10 and letters A–Z).`);
