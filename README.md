# SignBridge

**Breaking the silence, one sign at a time.**

SignBridge is a real-time, two-way sign language translator that runs entirely in the browser, on the
laptop's own webcam, with no internet connection and no server. It learns signs from your own recorded
samples, so it works with any sign language.

> **Build status: complete (all 6 phases).** Sign language: **American Sign Language (ASL)**.
> - Phase 1: camera, two-hand and upper-body tracking, skeleton overlay, on-screen guidance and the live
>   performance panel.
> - Phase 2: Training Studio (record, check and replay samples; bulk recording; add, edit and delete
>   words), the 537-entry ASL vocabulary, IndexedDB storage, and one-file backup export/import.
> - Phase 3: live Sign → Text. Automatic sign segmentation, a hybrid recognizer (few-shot k-NN + DTW and
>   a sequence neural network trained in the browser), a confidence check with "?", a sentence bar with
>   gloss-to-English smoothing, speech, a session transcript, and the Retrain button.
> - Phase 4: Text → Sign. Type or speak English; a 3D two-hand avatar replays your recorded signs word
>   by word, with smooth blends between signs, fingerspelling for unknown words, and play/pause,
>   replay, speed, loop and step controls.
> - Phase 5: Learn mode (copy the avatar, earn 0–3 stars and streaks), Conversation mode (signer and
>   hearing person on one screen), Kiosk mode (attract screen, 60-second reset), one-tap Emergency
>   phrases, optional Urdu subtitles, keyboard shortcuts (press **?**), and a responsive six-screen nav.
> - Phase 6: the Accuracy Test page (accuracy per word, most confused pairs, and every performance target
>   measured on the laptop), a 2.6× faster recognizer, words shown < 300 ms after a sign ends, 270
>   automated tests, a benchmark, and the exhibition kit in [`docs/`](docs/EXHIBITION_KIT.md).
> - Real ASL data: an importer for Google's Kaggle **asl-signs** dataset (recordings by many Deaf
>   signers), so recognition is not trained on one person only. See
>   [Training with the asl-signs dataset](#training-with-the-asl-signs-dataset-kaggle).

---

## Requirements

- Windows, macOS or Linux laptop with a webcam (target: Core i5, 8 GB RAM, integrated graphics)
- **Google Chrome or Microsoft Edge** (current version)
- **Node.js 22.12 or newer** (LTS from <https://nodejs.org>): only needed to run and build the app

## Install and run

**Windows, the easy way:** double-click `START.bat`. The first run installs everything (needs internet
once). Your browser then opens at <http://localhost:5180>.

**Any system:**

```
npm install
npm run dev
```

Then open <http://localhost:5180> in Chrome and click **Allow** when it asks for the camera.

| Command | What it does |
|---|---|
| `npm run dev` | Development server on port 5180 (prepares offline assets first) |
| `npm run build` | Type-check and build the optimized app into `dist/` |
| `npm run preview` | Serve the built `dist/` on port 5180 (use this at the exhibition) |
| `npm test` | Run all automated tests (unit, integration, timing) |
| `npm run bench` | Measure recognition speed on a 500-word × 5-sample library |
| `npm run datasets:pick` | Choose which Basic ASL training files to download (used by `GET-DATASETS.bat`) |
| `npm run import:asl-signs -- <folder>` | Turn the Kaggle asl-signs dataset into a backup file to import (see below) |
| `npm run typecheck` | TypeScript check only |
| `npm run setup` | Prepare offline assets by hand (see below) |
| `npm run vocabulary` | Rebuild `src/data/vocabulary.json` from the table in `scripts/build-vocabulary.mjs` |

## Offline setup (exhibition Wi-Fi cannot be trusted)

After setup, SignBridge makes **no network requests at all**. Everything it needs is in this folder:

| What | Where | Source |
|---|---|---|
| MediaPipe runtime (WebAssembly) | `public/mediapipe/wasm/` | copied from `node_modules` by `npm run setup` |
| Hand model (`hand_landmarker.task`, 7.8 MB) | `public/models/` | Google MediaPipe, Apache-2.0 |
| Pose model (`pose_landmarker_lite.task`, 5.8 MB) | `public/models/` | Google MediaPipe, Apache-2.0 |
| Inter font, icons, app code | bundled by Vite | OFL-1.1 / ISC / this project |

`scripts/setup-assets.mjs` checks each model's size and SHA-256 against the official files. A missing
model is taken from a local folder if you name one (`npm run setup -- --from D:\usb\models`), otherwise
downloaded once from Google's official MediaPipe storage.

**Moving to the exhibition laptop:** run `npm run build` on a computer with internet, then copy the whole
`SignBridge` folder (including `node_modules` and `dist`) to the exhibition laptop and run
`npm run preview` there. No internet needed. Your recorded signs live in the browser, not in the folder:
move them with **Export backup / Import** (below).

## Recording and training guide (Training Studio)

Open **Train** in the top bar. On the left is every word, grouped by category and searchable by word or
synonym; on the right is the selected word with the camera.

1. **Set up once.** Sit or stand 1–1.5 m from the camera, face a light source, and keep your head,
   shoulders and chest in view. The checklist next to the camera turns green when hands, light and
   framing are right.
2. **Record a sample.** Press **R** (or *Record sample*). A 3-2-1 countdown runs, then you sign the word
   once while the red bar fills (2 s by default). The recording trims its own idle start and end.
3. **Read the verdict.** Each sample gets a grade from **Good** to **Poor** plus the reasons: one hand
   missing on a two-handed sign, shoulders out of view, too dark, very little movement, or hands leaving
   the picture. A recording with no hands, or shorter than 0.3 s, is not saved.
4. **Check the replay.** Every sample is replayed as a skeleton (hover over it to play). Delete bad ones
   with the bin icon.
5. **Repeat** until the word has 5 samples (adjustable: 3, 5, 8 or 10). More samples from more people
   means better recognition later. Vary your speed and position slightly between samples.
6. **Bulk record** to go fast: filter the list (for example one category), press *Bulk record* and
   SignBridge goes through every word that still needs samples, hands-free. Keys: **Space**
   pause/resume, **S** skip, **Backspace** redo the last sample, **Esc** stop.

**Progress dashboard:** *Words ready* counts words with enough samples. *Weak words*, flagged in red,
have fewer than 3 samples or too many poor ones; filter by **Weak** to fix them first. *Words trained*
fills in once the recognizer is trained (Phase 3).

**One or two hands:** each word starts with the usual handedness of its ASL citation form. After 3
samples SignBridge measures what you actually do; if it disagrees, it offers to correct the word.

## Training with the asl-signs dataset (Kaggle)

Recognition trained only on your own recordings knows one signer. Google's **asl-signs** dataset (the
Kaggle competition *Isolated Sign Language Recognition*) has recordings of 250 everyday ASL signs by
many Deaf signers, and they are already MediaPipe hand and body points, the same tracker SignBridge
uses. `npm run import:asl-signs` turns the signs SignBridge also has into ordinary SignBridge samples:
- from as many different signers as possible;
- checked by the same quality check as your own recordings;
- packed into a backup file you import.

1. **Download the dataset** (needs internet once). Sign in to <https://www.kaggle.com>, open the
   competition *Google - Isolated Sign Language Recognition*, accept its rules, then download the data
   from its **Data** tab, or with the Kaggle tool: `kaggle competitions download -c asl-signs`. Unzip it
   into a folder of its own, e.g. `D:\datasets\asl-signs` (the folder with `train.csv` in it). Check
   the data's licence on that page before you use it.
2. **Convert it:**
   ```
   npm run import:asl-signs -- D:\datasets\asl-signs
   ```
   This writes `asl-signs-import.signbridge` (and a `.report.json`) in the SignBridge folder. It prints:
   - how many signs matched SignBridge words;
   - how many recordings were imported per word;
   - the measured video shape;
   - which dataset signs SignBridge does not have.
3. **Import it:** SignBridge → **Train** → **Import** → choose the file → **Merge into my library**.
   Your own recordings stay. Importing the same file again adds nothing.
4. **Retrain** (the network now learns from many signers), then run the **Accuracy Test**: its numbers
   are now measured across different people, which is the honest figure for judges.

| Option | Default | What it does |
|---|---|---|
| `--per-word <n>` | 15 | Recordings per word (more = more variety, slower search and training) |
| `--add-missing` | off | Also add the dataset's other signs as new words, in the category "From asl-signs" |
| `--aspect <auto\|0.75\|3:4>` | auto | Video width ÷ height (see below) |
| `--fps <n>` | 30 | Frame rate of the recordings |
| `--out <file>` | `asl-signs-import.signbridge` | Where to write the backup |
| `--seed <n>` | 1 | Picks a different set of recordings |

How it works (`src/datasets/aslSigns.ts`, unit-tested):
- **Matching:** a dataset sign matches a SignBridge word by the word itself ("thankyou" = "thank you"),
  by a synonym ("mom" → mother), or by a known alias ("hesheit" → he, "minemy" → my, "haveto" → need).
  Two dataset signs never go into one word: DOG and PUPPY are different ASL signs, so PUPPY is left out
  even though "puppy" is a synonym of dog here. Synonyms that are a different sign with another meaning
  are refused too (YOURSELF is not YOU, LAMP is not LIGHT). With the current vocabulary, 147 of the
  dataset's 250 signs match, across all 17 categories.
- **Left and right:** each hand goes to the slot of the nearer body wrist, as in the live tracker. A
  one-handed recording made with the left hand is mirrored to the right hand, so all templates are
  right-dominant. Left-handed visitors are still recognized through mirrored matching.
- **Video shape:** the dataset stores points relative to the video's width and height but not the
  video's shape. The palm is rigid, so the importer finds the width ÷ height that keeps the palm's
  proportions constant across thousands of hands, and snaps it to a common shape (3:4, 9:16, …). Pass
  `--aspect` if you know it.
- **Safety:** the dataset is only read, never run. Paths in `train.csv` that point outside its folder
  are refused, and a damaged file is skipped and counted.

Tip: also record a few samples yourself (the person who will demo). The dataset gives variety; your
recordings make sure your own signing is recognized best.

## Translating signs (Translate screen)

1. Record a few samples (3–5) for the words you want, in the Training Studio. They work at once: no
   training step is needed.
2. Open **Translate** and sign. Each sign is found automatically: it starts when your hands come up and
   ends when they drop or hold still for a quarter of a second. No button is needed.
3. **Recognized sign** shows the word, its confidence and the top 3 guesses. When SignBridge is not sure
   enough, it shows **?** and adds nothing. A badge shows how long after the sign the word appeared.
4. Words collect in the **Sentence** bar in two forms:
   - the signed words in sign order (ME GO SCHOOL TOMORROW);
   - a natural English sentence ("I will go to school tomorrow.").
5. A sentence finishes after **1.5 s without signing**, or when you hold **both open hands, palms toward
   the camera** for half a second. Finished sentences move to the **Transcript** below.
6. Keys: **Space** speak, **Backspace** remove the last word, **Esc** clear the sentence. **P** shows the
   performance panel, which now also lists recognition time and sign-end → word latency.

**Settings → Recognition & speech:**
- confidence needed (default 55%);
- sentence pause (1, 1.5, 2 or 3 s);
- the end gesture on/off;
- left-handed signing on/off;
- automatic speaking;
- voice (voices marked "offline" work without internet) and speed.

**Retrain** (Training Studio) trains the neural network on every word with 3+ samples, in the
background. Recognition gets more accurate, especially with many words. The result shows accuracy on
held-out recordings, if words have 4+ samples. Retrain after recording a batch of new words or samples.

## Text → Sign

1. Open **Text → Sign**. Type a sentence and press **Show signs** (or Enter), click an example, or press
   **Speak** and say it.
2. The avatar plays each word with *your* recorded sign: the best-quality sample of that word. It blends
   smoothly into the next sign, and the word being signed is highlighted and shown under the avatar.
3. Controls: **Play/Pause** (Space), **previous/next word** (← →), **Replay** (R), **Loop**, and speed
   **0.5×–2×**. Click any word to play from there.

How the text becomes signs (`src/language/tokenizer.ts`):
- **Phrases first:** "thank you", "good morning", "how are you", "ice cream" and similar become one sign.
- **Words and synonyms** from the vocabulary: "hi/hey" → HELLO, "went" → GO. Words you add in the
  studio, with their synonyms, work too.
- **Other word forms** are traced back to their base: "going/goes" → GO, "cities" → CITY.
- **Dropped words:** grammar words that ASL does not sign (a, the, is, to, …).
- **Numbers** up to 10 are one sign; larger numbers are signed digit by digit.
- **Fingerspelling** covers everything else, letter by letter, including names and words whose sign is
  not recorded yet.

Honest limits:
- Signs follow **English word order**; this is not full ASL grammar.
- Only real recordings are played. A letter without a recording shows as a card ("Q · no recording
  yet") rather than invented movement.
- Record the alphabet (Train → Alphabet) so names can be fingerspelled.
- Speech input uses Chrome's online speech service, so it needs internet. Typing always works offline.

## Learn mode

1. Open **Learn**. A random recorded word appears with the avatar signing it on a loop.
2. Copy it in front of the camera: raise your hands, sign, then lower or still your hands.
3. SignBridge compares your attempt with the recordings of *that* word (DTW closeness) and checks what
   the recognizer would have read it as:
   - ★★★ close match (80%+) **and** recognized as the word;
   - ★★ a good match (55%+), or recognized with 40%+;
   - ★ some resemblance (30%+), or recognized;
   - no stars: try again. When it looked like another word, Learn says which.
4. **Next word** (Enter), **Try again** (R), **Watch again** (W). A streak counts signs in a row with
   2+ stars; "learned" counts words signed with 2+ stars at least once. Pick a category to practise.

Learn needs recordings: it uses your own samples as the teacher. Words with no samples are left out.

## Conversation mode

Split screen for a Deaf signer (left) and a hearing person (right), shown as one two-way chat:
- The signer signs a sentence. After a short pause (or the open-palms gesture, or **Send now**) it
  becomes a chat message and is read aloud (**Speak aloud** switch).
- The hearing person types or speaks (microphone, needs internet) or taps a quick reply (Yes, No,
  Please repeat, ...). The latest reply is shown in large text on the signer's side, and
  **Show in signs** plays it with the avatar.
- **Clear** starts a new conversation.

## Kiosk mode (exhibitions)

Start it from **Settings → Exhibition → Start kiosk mode**, the monitor icon in the top bar, or
**Ctrl + Shift + K**.
- Full screen with larger text and touch targets. Train and Settings are hidden from visitors.
- An **attract screen** (animated, with rotating tips) shows while nobody is using SignBridge. A touch,
  click, key, or hands held up to the camera for 0.6 s starts it.
- After **60 seconds** with no input and no hands in view, everything resets for the next visitor:
  sentence, transcript, chat, Learn score, open dialogs and speech. It returns to Translate and shows
  the attract screen.
- To leave kiosk mode, **hold** the exit button (top right) for 2 seconds (a quick tap by a visitor does
  nothing), or press Ctrl + Shift + K.

## Emergency phrases

The red **Emergency** button is always in the top bar (also in kiosk mode). One tap opens **HELP,
DOCTOR, PAIN, CALL FAMILY**. The chosen phrase is spoken aloud and shown full screen in huge white
letters on red, with **Say it again** and **Close**.

## Urdu subtitles

**Settings → Recognition & speech → Subtitles → Urdu** adds an Urdu line under the sentence, the
transcript, conversation messages and emergency phrases. It is an offline, word-by-word dictionary
(`src/data/urdu.json`: every vocabulary word and the numbers), shown in the Noto Nastaliq Urdu font
bundled with the app. Word-by-word means it is a reading aid, not a grammatical translation, and the
dictionary is a draft: have a native speaker review it before the exhibition.

## Keyboard shortcuts

Press **?** anywhere for the full list. Highlights: **P** performance panel, **Ctrl + Shift + K** kiosk
mode, **Space** speak the sentence (Translate) or play/pause (Text → Sign), **Enter / R / W** in Learn.

## Accuracy Test

**Train → Accuracy test** (or Settings → *This device & diagnostics*). It answers "which words should I
re-record?" before the exhibition, with numbers you can trust:

- **Every recording is tested as if it were new.** It is left out of the few-shot matcher and recognized
  against all the *other* recordings. The network only votes on recordings it never trained on (it
  remembers which ones it trained on). Testing a recording against itself would always score 100 %.
- **The live rule is used.** Three boundary cuts, the agreement check and your *Confidence needed*
  setting apply, so a "?" here is a "?" on the Translate screen.
- **Left-handed versions** (on by default): each recording is also tested mirrored, as a left-handed
  signer would make it.

The results:
- **Tiles:** overall accuracy, the share shown as "?", wrong words, left-handed accuracy, and the time
  per window.
- **Most confused pairs:** two signs that look alike to the camera, with the direction of each mix-up
  and a **Re-record** button that opens the word in the Training Studio.
- **Accuracy per word,** worst first. Words below 80 % are red, with what they were mistaken for.
  Words with a single recording cannot be tested (leaving it out leaves nothing to match) and are
  listed separately.

Tip: run it after every recording session. Fix the top pairs first: re-record the sign that is misread
most, making the difference (hand shape, place, movement) clear, or add 2–3 more varied samples of both.

## Performance: targets and how they are measured

The Accuracy Test page also has a **Performance targets** table, measured on the laptop it runs on:

| Target | How it is measured |
|---|---|
| Tracking ≥ 30 FPS | FPS sampled every second while the camera runs; median and slowest 5 % |
| Classification < 20 ms per window | Every recognition the worker does, or the **Stress test** (300 signs in a row, network included); 95th percentile |
| Word < 300 ms after the sign ends | Every sign on Translate/Conversation: from the moment the hands stop or drop to the decision; 95th percentile |
| Ready < 3 s after opening | Page opened → hand tracking ready (also: screen shown, first tracked frame) |
| No memory growth over 3 hours | JavaScript heap baseline once a minute (trend in MB/hour after 10 minutes), and live TensorFlow.js tensors before/after the stress test |
| Lower the resolution instead of lagging | Camera quality *Auto*: 720p → 540p → 360p (see Phase 1) |

What was done to meet them (Phase 6):
- **2.6× faster few-shot search.** 22.7 → 8.0 ms per window on a 500-word × 5-sample library. The
  pre-filter keeps its 48 best candidates in a small heap instead of sorting 5,000 pairs, and stops a
  distance early once it cannot win. Features are pre-scaled by √weight once per recording, so every
  distance is a plain sum of squares. Another recording of an already-matched word only has to beat that
  word's best. All exact: the same results, faster. `npm run bench` prints it.
- **Classification ahead of time.** A sign ending in a pause needs 260 ms of stillness before it is
  certain. Classification (~40 ms) now starts as soon as the hands have been still for 100 ms, or have
  dropped, so the word appears the moment the end is confirmed. Without this, a pause-ended word took
  306 ms; a test (`live.test.ts`) keeps it under 300.
- **Faster start.** Only the Translate screen is in the first download; every other screen (Text → Sign
  with Three.js, the studio, settings, tests) loads when first opened. Main bundle: 642 → 591 kB.
- **Bounded memory.** The transcript keeps 200 sentences and the conversation 300 messages, so nothing
  grows over a long day. Measurements use fixed-size buffers, and per-frame work reuses buffers. A test
  runs 40 predictions and checks that no tensor is left behind.

Measured on the development laptop (`npm run bench`, 500 words × 5 samples): feature extraction
0.2 ms per sign; classification **8.0 ms per window** (p95 14 ms); a full decision (3 cuts) 25 ms.
Measure the exhibition laptop on the Accuracy Test page; it is usually slower than the development
machine, and there is headroom for that.

## Automated tests

`npm test` runs 270 tests in 34 files in about 30 seconds, all without a camera (synthetic signs):

| Area | What is checked |
|---|---|
| Feature extraction | Body normalization (position/size invariance), handedness, mirroring, resampling, gap filling, augmentation |
| Segmentation | Start/end by drop, pause and maximum length; blips ignored; end predicted exactly for classifying ahead |
| Recognition | DTW, few-shot index, leave-one-out, left-handed matching, hybrid scores, stability and cooldown, network training/saving/loading, no tensor leaks |
| Pipeline | A continuous stream of 4 signs → segmentation → recognition → "I will go to school tomorrow." |
| Timing | Word < 300 ms after a sign ends (drop and pause), on a simulated clock |
| Accuracy Test | Report: per word, "?", wrong, confused pairs, timings |
| Dataset import | asl-signs: train.csv, real Parquet files, sign matching and aliases, hand slots, left-hand mirroring, video-shape measurement (3:4, 9:16, 16:9), damaged files, a backup the app reads unchanged |
| Language | Tokenizer (phrases, synonyms, lemmas, fingerspelling), sentence builder, gloss → English, Urdu subtitles |
| Storage | IndexedDB library, backup export/import, vocabulary rules |
| Modes | Learn scoring and streaks, kiosk inactivity, conversation store |

## How recognition works

The full, current description is in [docs/ENGINE.md](docs/ENGINE.md). Every tuning number lives in
`src/config/engine.ts`.

1. **Features.** Each sign is resampled to 32 frames. Each frame gives 133 numbers, in body coordinates
   (chest = origin, shoulder width = 1). For each hand:
   - presence, with a missing hand zero-filled and its flag set to 0;
   - wrist position relative to the chest and to the face;
   - hand shape (20 joints relative to the wrist);
   - the bend of all 15 finger joints;
   - wrist velocity and palm direction.

   Plus the distance between the two hands. (`src/features/extract.ts`)
2. **Few-shot recognizer.** The sign is compared with every recording using Dynamic Time Warping, which
   lines up two signs made at different speeds. A cheap pre-filter keeps only the 48 closest candidates
   for the full comparison. A mirrored copy of the sign is compared too, for left-handed signers.
   (`src/recognition/knn.ts`)
   - It starts before the end is confirmed: once the hands are still for 100 ms or drop, the sign is
     classified ahead, and the result is used if the end is then confirmed.
     (`segmenter.ts` → `likelyEnd`, `live.ts`)
3. **Neural network.** A small temporal-convolution network with attention pooling, trained in the
   browser (TensorFlow.js: WebGL, else WebAssembly, else CPU). Every training batch is freshly augmented:
   mirroring, scaling, rotation, landmark noise and time warping. (`src/recognition/model.ts`)
4. **Combination.** score = (w · network + (1 − w) · few-shot) × closeness. The weight w grows with the
   network's measured accuracy *and* with how many held-out samples back that measurement. "Closeness"
   pushes movements unlike any recording (scratching, waving) towards "?". The sign is also classified
   in three slightly different cuts (full, without the first 10 %, without the last 10 %). A word is
   accepted only when its confidence passes the threshold and at least 2 of the 3 cuts agree. The same
   word within 1 s counts as an accidental repeat and is not added twice. (`src/recognition/combine.ts`)
5. **Worker.** Feature extraction, both recognizers and training all run in a Web Worker, so the camera
   view never stutters. The worker reads recordings straight from IndexedDB and updates itself whenever
   samples change.
6. **Gloss → English.** Offline rules add the grammar ASL does not sign:
   - am/is/are and will/did;
   - to, the, a;
   - question word order and verb forms.

   They never add content words, and the raw signed words are always shown too.
   (`src/language/glossToEnglish.ts`)

## Adding, editing and deleting words

- **Add word:** type the word or phrase, pick or type a category, add synonyms (comma-separated; used
  later when typed text is turned into signs), choose one or two hands, and optionally an emoji.
  SignBridge refuses a word or synonym that already belongs to another sign, so translation is never
  ambiguous.
- **Edit** renames a word and changes its details; its samples are kept.
- **Delete** removes the word and all its samples (after confirmation). A deleted built-in word is
  not re-added by later updates.
- **vocabulary.json** (top right) downloads the current word list in the same format as
  `src/data/vocabulary.json`, with live `samplesCount` and `trained` values.

## Backups and moving to another computer

Step-by-step guide for a second laptop (app, recorded signs and training data): [docs/ANOTHER-LAPTOP.md](docs/ANOTHER-LAPTOP.md).

- **Export backup** saves *everything* (words, samples, and trained models once they exist) as one
  compressed `.signbridge` file in your Downloads folder. Make one after every recording session and
  keep a copy on a USB stick.
- **Import** reads a `.signbridge` file, shows what is in it, and asks how to load it:
  - **Merge into my library**: keeps everything on this computer and adds what is new. Samples that are
    already present are skipped, so importing the same file twice is harmless.
  - **Replace everything**: deletes this computer's library first. You must tick a confirmation box.
- Damaged or foreign files are refused with a clear message; damaged entries inside a valid file are
  skipped and counted.
- SignBridge asks the browser to protect its storage from automatic clearing. The dashboard shows how
  much is stored and whether the storage is protected.

## The vocabulary (vocabulary.json)

`src/data/vocabulary.json` contains exactly **500 daily-life ASL words** in 17 categories (Greetings,
Family, People, Food & Drink, Emotions, Questions, Time & Days, Places, Actions/Verbs, School,
Health & Emergency, Home, Colors, Weather, Animals, Transport, Common Phrases), plus fingerspelling
**A–Z** and numbers **0–10**: 537 entries. Each entry has `id`, `word`, `category`, `synonyms`,
`oneOrTwoHanded`, `samplesCount` and `trained`.

The file is generated from a readable table in `scripts/build-vocabulary.mjs`. Edit the table and run
`npm run vocabulary`; the script refuses to write the file if a category count is wrong, an id repeats,
or one synonym would point to two signs. New built-in words appear in the studio on the next start;
your own words, edits and recordings are never overwritten.

**Important:** SignBridge does not ship sign videos or descriptions. Each sign is learned from your
own recordings, so have the signs checked by a fluent ASL signer, ideally a Deaf ASL user, before an
exhibition.

## Project structure

```
SignBridge/
├─ public/
│  ├─ models/                 MediaPipe hand + pose models (offline)
│  └─ mediapipe/wasm/         MediaPipe runtime (generated by npm run setup)
├─ scripts/setup-assets.mjs   offline asset preparation with hash checks
├─ scripts/benchmark.mjs      npm run bench: recognition speed on a 500-word library
├─ scripts/import-asl-signs.mjs  npm run import:asl-signs: Kaggle dataset → backup file
├─ docs/                      exhibition kit: pitch, demo steps, architecture, judges' questions
└─ src/
   ├─ tracking/               the real-time engine
   │  ├─ engine.ts            camera → MediaPipe → left/right → smoothing → guidance → drawing
   │  ├─ camera.ts            webcam access with automatic recovery
   │  ├─ tracker.ts           HandLandmarker (2 hands) + PoseLandmarker, GPU with CPU fallback
   │  ├─ handedness.ts        which hand is the person's left/right (pose wrists → label → position)
   │  ├─ oneEuro.ts           jitter filter that stays responsive during fast movement
   │  ├─ adaptive.ts          lowers resolution / pose rate when the laptop cannot keep up
   │  ├─ quality.ts           on-screen guidance ("Move back", "Need more light", ...)
   │  ├─ overlay.ts           draws the camera picture and skeleton in the same frame
   │  ├─ perf.ts              allocation-free timing statistics
   │  └─ types.ts             the TrackingFrame data contract used by every later phase
   ├─ features/normalize.ts   body coordinates: chest-centred, shoulder-width scaled
   ├─ features/               sequences → 32 × 133 feature matrices, augmentation
   ├─ recognition/            the recognizer
   │  ├─ segmenter.ts         finds the start and end of each sign automatically
   │  ├─ knn.ts, dtw.ts       few-shot recognizer (k-NN + Dynamic Time Warping)
   │  ├─ model.ts             sequence neural network (TensorFlow.js): train, predict, save, load
   │  ├─ combine.ts           hybrid score, stability check, accept / "?" / repeat decision
   │  ├─ worker.ts            the Web Worker that runs all of the above
   │  ├─ client.ts            main-thread side of the worker
   │  ├─ live.ts              live pipeline on the Translate screen (classifies ahead of the sign end)
   │  ├─ evaluate.ts          the Accuracy Test report (per word, confused pairs, timings)
   │  ├─ benchmark.ts         speed measurement used by npm run bench
   │  └─ endGesture.ts        the open-palms end-of-sentence gesture
   ├─ language/               gloss → English rules, tokenizer (text → signs), sentence builder,
   │                          speech output and speech input
   ├─ avatar/                 Text → Sign playback
   │  ├─ motion.ts            recorded sample → 3D motion in body space
   │  ├─ timeline.ts          clips joined by eased transitions; pose at any time
   │  ├─ player.ts            play/pause, speed, loop, step
   │  ├─ plan.ts              text plan → best recordings (fingerspelling fallback)
   │  └─ renderer.ts          the Three.js avatar
   ├─ training/               recording
   │  ├─ sampleFormat.ts      how a sign is stored (190 numbers per frame, 16-bit on disk)
   │  ├─ sampleQuality.ts     trimming + the quality grade of each recording
   │  ├─ recorder.ts          frame-accurate capture from the engine
   │  └─ useRecorder.ts       countdown → capture → grade → save
   ├─ datasets/aslSigns.ts    asl-signs dataset → SignBridge samples (matching, conversion, backup)
   ├─ learn/scoring.ts        Learn mode stars, streaks and the shuffled deck
   ├─ conversation/store.ts   the two-way chat of Conversation mode
   ├─ kiosk/                  inactivity timer and the reset for the next visitor
   ├─ data/urdu.json          offline word-by-word Urdu dictionary (draft)
   ├─ storage/                IndexedDB library (words, samples, models) and the backup file format
   ├─ vocabulary/             word types, status rules (ready/weak), list filtering
   ├─ data/vocabulary.json    the 537-entry ASL vocabulary (generated)
   ├─ render/                 skeleton drawing for the body view and sample replays
   ├─ components/             camera stage, avatar, emergency, kiosk attract screen, Training Studio parts
   ├─ pages/                  Translate, Text → Sign, Conversation, Learn, Train, Settings, Accuracy Test
   ├─ state/settings.ts       saved preferences
   └─ lib/                    diagnostics log, console filter, shortcuts, downloads, metrics + statistics
```

## How Phase 1 works

1. **One pass per camera frame.** `requestVideoFrameCallback` fires once per new webcam frame (never per
   screen refresh), and only the newest frame is processed, so a slow frame never builds a backlog or lag.
2. **Hands every frame, pose every 2nd–3rd frame.** The pose only anchors the body (face, shoulders,
   chest), so it can run less often. Both run on the GPU. If the GPU is missing, or is measured to be slower
   than the CPU on this laptop, SignBridge switches to the CPU by itself.
3. **Left vs right.** Each hand is matched to the nearest wrist of the body pose, which survives crossed
   hands. MediaPipe's own handedness label (swapped, because our frames are not mirrored) and the
   position in the picture are the fallbacks.
4. **Smoothing.** A One Euro filter removes jitter when the hand is still but follows fast movement.
5. **Body coordinates.** Every point can be expressed relative to the chest in shoulder widths. The
   "What the model sees" card shows this live: step closer, back or sideways and it barely changes. Later
   phases build all recognition features on it.
6. **Adaptive quality.** If tracking falls below 24 fps because the laptop is busy, the camera
   resolution steps down 720p → 540p → 360p, then pose runs less often. It steps back up after 20 s of
   headroom. A camera that is slow only because the room is dark triggers "Need more light" instead.
7. **No leaks.** Per-frame data goes into preallocated buffers and one reused frame object.

## Troubleshooting

| Problem | Fix |
|---|---|
| "Camera permission is blocked" | Click the camera icon at the right of Chrome's address bar → Allow. SignBridge restarts by itself. |
| "The camera is busy" | Close Zoom, Teams or the Windows Camera app. SignBridge keeps retrying. |
| "No camera found" / unplugged | Plug the webcam in. SignBridge starts as soon as Windows sees it. |
| "Camera needs a secure address" | Open it via `http://localhost:5180`, not via the PC's IP address or a `file://` path. |
| Low FPS | Press **P** to see the numbers. Close other heavy apps, plug in the charger (battery saver slows the GPU), keep Camera quality on Auto. |
| "Need more light" | Face a window or lamp; avoid a bright window behind you. |
| Port 5180 already used | Vite picks the next free port and prints it in the terminal. |
| Recordings disappeared | Browser data was cleared, or you opened a different address (`localhost:5180` and `127.0.0.1:5180` have separate storage). Import your latest backup. |
| "Not saved: No hands were seen" | Raise your hands into the picture before the countdown ends; check the green checklist first. |
| Every sample says "Very little movement" | Make the movement a bit bigger, or ignore it for signs that really are still. |
| "Word library could not open" | The browser is in private/incognito mode, or storage is blocked. Use a normal Chrome window. |
| Shows "?" too often | Record more samples of those words (5+, slightly varied), retrain, or lower *Confidence needed* in Settings. |
| Wrong words | Check the word's samples in the studio and delete poor ones; two signs that look alike need more samples each. Raise *Confidence needed* if wrong words appear while you are not signing. |
| A sentence ends too early | Increase the sentence pause in Settings (2 or 3 s). |
| Text → Sign shows letter cards | Those letters (or the word's sign) have no recording yet. Record them in the Training Studio. |
| "Speak" is greyed out | Speech input needs internet (Chrome's speech service). Type instead; everything else works offline. |
| The avatar area stays empty | The 3D view needs WebGL. Update Chrome and the graphics driver; the word list still shows each sign. |
| Training is very slow | The panel says which processor trained the model. On "the CPU" (no WebGL), close other tabs; recognition still works without the network. |
| Accuracy Test: "Nothing to test yet" | A word needs at least 2 recordings to be tested (one is left out). Record more samples. |
| Accuracy Test shows two words confused | Re-record the one misread most (button in the pairs list), making the difference clear, then run the test again. |
| A performance target says "Not measured yet" | Use Translate with the camera on for a minute (FPS, word latency), or run the stress test (classification, tensors). The memory trend needs 10 minutes of running. |
| Something else | Settings → *This device & diagnostics* → **Copy log**, and send it to the developer. |

## Credits and licences

- MediaPipe Tasks Vision and models: Google, Apache-2.0
- Inter typeface: Rasmus Andersson, SIL Open Font License 1.1
- Lucide icons: ISC
