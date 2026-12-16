# SignBridge: final report (Step G)

_State on 2026-12-04. Every number below was measured on this computer. Where something is
unfinished or uncertain, it says so._

## In short

- **Before:** the app shipped with no recordings and no trained model, so a new browser showed "?"
  for every sign.
- **Now:** it ships a starter library of 137 everyday words and 24 letters, with a network trained
  offline on openly licensed data. It loads on first launch, fully offline.
- **Accuracy on people it never saw:** the first guess is right for **57% of words** and **52% of
  letters**, and the right word is in the top 3 for 73% of words (5 signer folds, pooled).
- **The goal (80%+ on Basic words with near-zero false positives) is not reached.** At the
  calibrated threshold:
  - 3.1% of signs outside the vocabulary are shown as a word;
  - the app shows a word for only 15% of word signs, and "?" for the rest.

  Your own recordings count more than the dataset's and should raise this for you, but that is not
  measured.
- **Live signing in Chrome (Step F) still needs you.** The built-in browser pane has no camera.

## Update 2026-12-06: 50 everyday words, your recordings first

Recognition now matches **exactly 50 everyday words**. HELLO, PLEASE, THANK YOU, HELP, WATER, APPLE
and YES are always in. 15 weak or look-alike words were dropped (LATER, FINE, WE, DOG, HOT, PIZZA,
BAD, AUNT, MAD, NEED, MAKE, WAIT, TOY, plus MAN and TOMORROW earlier), and J and Z are no longer
matched live. Words you create are matched on top of the 50. List and reasons:
[ACTIVE-VOCABULARY.md](ACTIVE-VOCABULARY.md).

| people the app never saw | 65 words | 50 words |
|---|---|---|
| first guess right | 76.0% | **77.2%** (same 48 words: 78.5% → 77.2%) |
| right word in the top 3 | 88.2% | **86.8%** |
| shown right / wrong at threshold 0.75 | 18.2% / 0.3% | **28.7% / 0.3%** |
| outside signs shown as a word | 3.3% | **4.7%** |

- **More signs are shown**, still almost never wrong. **The first guess did not improve**, most
  likely because the shipped network was not retrained for exactly these 50 words. Retrain in the
  app does that.
- **80% is not reached for new people.** With 3–5 of your own recordings per word, the earlier
  simulation gave about 80%.
- **Your recordings come first.** Once a word has 3 or more of yours, a starter recording of it
  must be a third closer to win (otherwise 15%). This changed the simulated top-1 by under 1 point.
- **You can see which words have your recordings:** "YOURS n" badges in the Training Studio and the
  Accuracy Test. The Accuracy Test also has a "Your recordings" score (target 80%), lists the words
  below 80% at the top, and has a filter.
- **Nothing you recorded was changed:** the counts come from the sample ids, in memory.

## Update 2026-12-05: 65 active words

Recognition now matches **65 everyday words** instead of 161.

- **Which words:** the 11 priority words plus 54 more that are distinct and well recognized.
- **Taken apart:** look-alike pairs such as CRY/EYE, MY/PLEASE, SAME/STAY and SAD/SLEEP.
- **Dropped afterwards:** MAN and TOMORROW, the two weakest, at your request.
- **Text → Sign** still plays every recorded word and fingerspells the rest.

The list and the reasons are in [ACTIVE-VOCABULARY.md](ACTIVE-VOCABULARY.md).

| people the app never saw | before (161 words) | now (65 words) |
|---|---|---|
| first guess right | 57.3% | **76.0%** |
| right word in the top 3 | 73.3% | **88.2%** |
| shown right / wrong at the default threshold | 15.4% / 1.1% (at 0.6) | 18.2% / 0.3% (at 0.75) |
| outside signs shown as a word | 3.1% | 3.3% (removed look-alikes included) |

- **90% is not reached for new people.** With 5 of your own recordings per word (simulated),
  first guesses rise to about 80%.
- **New starter library (version 2):**
  - a network trained on 63 words, weight 0.65, default threshold 0.75;
  - its MAN and TOMORROW outputs are ignored.
- **HELP, NAME, J and Z** have no shippable data. Record them yourself (Training Studio →
  "Record yourself").
  - Until you press Retrain, the app scores them by the few-shot matcher alone.
  - Such words need 0.49 instead of 0.75 to be shown (measured; STEP-E-RESULTS).
- **Limitation:** a network retrained in the app uses the weight from its formula, while the 0.75
  threshold was calibrated for the starter network.
- Every number: [STEP-E-RESULTS.md](STEP-E-RESULTS.md), section "The 67-word active vocabulary".

## 1. What was wrong

1. **Nothing to recognize with.** No samples and no model shipped with the app, and recordings
   live in the browser's own storage. So a fresh browser had an empty library.
2. **Letter pictures were imported as mirror images.** On hand-only crops, MediaPipe labels left
   and right the other way round from live video. Your 5 live letters found this: before the fix,
   0 of 5 matched the right letter; after it, 5 of 5. See STEP-D-EVIDENCE, finding 10.
3. **Letters were in the wrong place and the wrong size.** A hand with no body in view was put at
   the chest centre with a palm 0.4 shoulder widths long. Measured with a body, the palm is 0.27
   and a fingerspelling wrist sits out to the side (finding 9).
4. **The network got too little say.** A formula gave the pre-trained network a weight of 0.2.
   Measured on held-out signers, 0.5 is better: in fold 1, words went from 51.7% to 63.4% first
   guesses (STEP-E-RESULTS, decision 6).
5. **Two of the five folds first held out the only source of K, Q and T** (Mendeley video 3). That
   spoiled what those folds chose. The training tool now refuses such a split (correction 3).
6. **Few-shot search was slow.** It now skips a hand that is absent in both signs: median time per
   sign 85 → 40 ms, with identical results.

## 2. What changed (files)

**Recognition**
- `src/recognition/combine.ts`, `recognizer.ts`, `model.ts`: the network's weight comes from the
  model file when the training tool measured it. Left-handed signs go to the network as mirror
  images.
- `knn.ts`, `dtw.ts`: faster search.
- `retrain.ts`, `worker.ts`, `RetrainDialog.tsx`: Retrain replaces the pre-trained network only
  when it does better on your own held-out recordings.
- `emptyLibrary.ts`, `PredictionCard.tsx`: a notice when the library is empty.

**Features**
- `src/features/sequence.ts`, `extract.ts`: feature version 2. A hand without a body is placed
  and sized from measured proportions.

**Local-only WLASL file**
- `scripts/build-local-wlasl.mjs` (`npm run local:wlasl`), `src/datasets/localOnly.ts`: the
  WLASL words as a backup for the owner's own library, written outside the project.

**Data import** (development tools; they do not run in the app)
- `src/datasets/` (`aslSigns.ts`, `sources.ts`, `origin.ts`, `downloadPlan.ts`): importers.
- `scripts/build-dataset.mjs`, `import-asl-signs.mjs`, `pick-dataset-files.mjs`,
  `kaggle_download.py`, `download_large_file.py`, `GET-DATASETS.bat`.
- `tools/dataset-tool.html`, `src/tools/datasetTool.ts`: run the app's own MediaPipe on pictures and
  videos.

**Training and measuring**
- `src/training/offlineEval.ts`, `pool.ts`: signer split, top-1/top-3, the decision rule chosen on
  validation signers, pooling of folds, and the guard against unlearnable held-out words.
- `tools/train-tool.html`, `src/tools/trainTool.ts`, `trainWorker.ts`: the training tool.
- `scripts/pool-folds.mjs` (`npm run train:pool`).
- `src/training/liveCompare.ts`, `scripts/compare-live.mjs`: compares your recordings with the
  dataset's.

**Starter library**
- `scripts/build-starter.mjs` (`npm run starter:build`), `src/training/starterMeta.ts`: builds
  `public/starter/`. It refuses any sample or model that is not CC0 / CC BY.
- `src/storage/starter.ts`, `library.ts`, `useLibrary.ts`: install it on first launch without
  overwriting your data.
- `src/components/StarterCredits.tsx`, `SettingsPage.tsx`: dataset credits.

**Vocabulary**
- `scripts/build-vocabulary.mjs`, `src/data/vocabulary.json`, `src/vocabulary/`: the "Basic ASL"
  set. A word counts as recognizable only when data exists for it.

**Settings**
- `src/state/settings.ts`: recognition threshold from the held-out measurement. An old saved
  default is replaced once.

**Text → Sign and avatar**
- `src/language/tokenizer.ts`, `src/avatar/plan.ts`, `TextToSignPage.tsx`,
  `SignPlaybackDialog.tsx`: a phrase with no recording is split into its words; words with no
  recording are fingerspelled.
- `src/avatar/arm.ts`, `motion.ts`, `renderer.ts`: arms of real proportions for letters with no
  body; the resting arm is drawn while one hand fingerspells.

**Docs:** `HANDOFF.md`, `docs/STEP-D-EVIDENCE.md`, `docs/STEP-E-RESULTS.md`, this report.

Tests for each change are next to the files (`*.test.ts`).

## 3. Datasets and licences

| Data | Licence | Used for | In the app? |
|---|---|---|---|
| Google Isolated Sign Language Recognition, **Rerun Set** (Kaggle) | CC0 | 137 words: training, testing | **Yes** (landmarks only) |
| the Rerun Set's 18 other signs | CC0 | counting false positives | No |
| **ASL alphabet pictures**, Mendeley Data, DOI 10.17632/97yd3b5f5h.1 | CC BY 4.0, credit Elisa Cabana Garceran del Vall | 24 letters: training | **Yes** (landmarks only, credited in the app) |
| the same dataset's Controlled Evaluation Dataset | CC BY 4.0 | letter testing only | No |
| **WLASL** videos | C-UDA (no redistribution) | local checks only (letter palm direction, two aliases) | **No** |

**Local only, never shipped:**

- `D:\datasets\processed\store\wlasl.ndjson` (412 samples, 74 words);
- the WLASL J clips;
- your backup file `signbridge-backup-2026-12-03-2129.signbridge`. Please move it out of the
  project folder.

No model was trained on WLASL. Every offline training run used only the Rerun Set and the Mendeley
alphabet.

### Optional, on this computer only: the WLASL words

`npm run local:wlasl` writes `D:\datasets\local-only\wlasl-words.signbridge`, with a README beside
it:

- 412 recordings of 74 words from 46 signers, 3.1 MB;
- includes help, name, you, me, want, eat, good, sorry, love, what, J and the numbers 1–10;
- written outside the project folder, and the script refuses a path inside it, so it can never
  ship.

**To use it:** Train → Import → choose the file → "Merge into my library". The app treats these as
dataset recordings: your own recordings win a close call, and Retrain never measures on them.

**After importing,** a network you retrain in the app and any backup you export contain WLASL data.
Keep them on this computer.

**Checked in a test profile in the built-in browser:**

- **The import:** 412 recordings added, and 204 words ready instead of 161.
- **Text → Sign:** "Hello, my name is Ali. Thank you. I need help." now has 7 signed words and only
  Ali fingerspelled (before: 4 and 4). HELP plays correctly.

**What it does for Sign → Text, measured honestly:**

- **The method:** each WLASL signer was left out in turn. Their signs were recognized against the
  starter library plus the other signers' WLASL recordings, with the shipped network.
- **The new words** (272 signs): first guess right 15.8%, right word in the top 3 50.0%.
  - At threshold 0.6 they are shown right only 3.7% of the time, and wrong 1.1%.
  - The network does not know these words, and each has only 4–13 recordings, all from different
    people.
- **The numbers:** never shown right at 0.6, and shown as a wrong word 7.8% of the time.
- **Outside signs** shown as a word did not go up: 2.8% without the file, 1.9% with it.

So for recognizing strangers it adds little. What it does give is a starting point: once you record
these words yourself, your recordings count more and sit next to theirs.

## 4. Measured accuracy on unseen signers

How it was measured, and every number: [STEP-E-RESULTS.md](STEP-E-RESULTS.md).

- **Method:** 5 folds. In each fold, 2 Rerun signers are tested and never trained on, and 2 others
  choose the rule.
- **Letters:** tested on the separate evaluation pictures, never trained on.

- **The shipped settings:** network weight 0.5 in every fold. The rule was chosen on the pooled
  validation signers: threshold 0.6 (now the app's default), and 2 of 3 cuts must agree.

| unseen signers | signs | top-1 | top-3 | shown right | shown wrong | "?" |
|---|---|---|---|---|---|---|
| words | 8,900 | **57.3%** | **73.3%** | 15.4% | 1.1% | 83.5% |
| letters | 7,950 | **51.9%** | **66.2%** | 36.4% | 7.0% | 56.6% |
| as if left-handed | | | | 25.3% | 3.9% | 70.8% |
| signs outside the vocabulary | 720 | | | shown as a word: 3.1% | | |

- **The trade-off:** at threshold 0.55 the app would show 22% of word signs (2.1% wrong) but 6.1%
  of outside signs. At 0.65 it shows 10% (0.5% wrong) and 1.4% of outside signs. You can change
  it in Settings → "Confidence needed".
- **Per word:** 8 of 137 words reach 80% first guesses (apple, see, bird, brown, water, better,
  first, wake-up). The hardest are person 8%, after 17% and go 18%.
- **Per letter:**
  - best: W 97%, C 82%, G 81%, A 80%;
  - worst: D 0.4%, R 1%, H 4%, K 6%, P 8%.
- **Most confused:** D→F, N→M, D→C, A→T, and P mistaken for the word "pen".
- **People differ a lot:** words top-1 ranges from 44% to 70% per pair of test signers.
- **Speed:**
  - one window takes 7.9 ms on average (9.8 ms for 95%), under the 20 ms target;
  - a whole decision, after a sign ends, takes about 43 ms;
  - the model has 177,377 numbers (709 KB).

## 5. Known limitations

- **Accuracy is far from the goal** (section 4).
- **Start-up is slightly slow:** hand tracking was ready 3.11 s after opening, in the built-in
  browser, against a target of 3 s.
- **No shippable data for 38 Basic words, J, Z and the numbers.** Some of them are very common:
  - **Everyday words:** sorry, sister, baby, family, woman, friend, doctor, nurse, deaf, hearing,
    me, you, more, tired, love, what, how, when, which, again, hospital, come, eat, work, learn,
    know, understand, want, help, stop, meet, school, emergency, medicine, cold, good, slow down,
    name.
  - **Letters J and Z, and numbers 1–10.**

  They only exist in WLASL, which may not ship. Record them yourself (Training Studio →
  "Record yourself" chip → Bulk record). Until then, Text → Sign fingerspells them, unless you
  import the local-only WLASL file (section 3), which also lets it sign them.
- **Weak letters:** D (0.4%), R, H, P, K and V. Each comes from very few source videos. D's
  training video shows the hand large and upright, while other people's D's often look different.
  Record these yourself.
- **Letters come from still pictures,** so they have no movement. A live letter has the hand
  arriving and settling.
- **Text → Sign** shows signs in English word order, one sign per word. It is not ASL grammar.
- **A network retrained in the app** uses the smaller standard size and is checked against your
  own held-out recordings, not against held-out signers.

## 6. Not verified

- **Live signing in Chrome with both hands** (Step F): needs you, because the built-in browser
  pane cannot use a camera. Your 5 earlier live signs were used for the import checks.
- **How much your own recordings help:** not measured offline.
- **Live speed targets:** tracking ≥ 30 FPS and a word < 300 ms after the sign ends need the
  camera. The Accuracy Test page measures them once you have signed on Translate in Chrome.
- **Whether the Mendeley evaluation pictures show different people** from the training pictures:
  the dataset does not say.
- **O, P and Q letter pictures:** a few may still be mirror images. The only reference for checking
  them is WLASL, which must not shape the shipped data.
- **Some choices used fold 1's test signers** (the wider network). The other 4 folds are the
  cleaner measurement.

## 7. How to run the final app

1. Install Node.js LTS (version 22.12 or newer) from https://nodejs.org, once.
2. Double-click `START.bat` in `D:\SignMate`.
   - The first run installs the app (`npm install`), which needs internet once.
   - After that it works offline.
3. Chrome opens `http://localhost:5180`. Allow the camera.
4. On first launch the app adds the starter library: 161 words, 1,932 recordings and the trained
   network. 65 of the words are recognized live (Training Studio → "Recognized" chip); the rest are
   played by Text → Sign.
5. Record your own signs in the Training Studio, 3–5 of each: HELP, NAME, J and Z first (the
   "Record yourself" chip), then the weakest active words (STEP-E-RESULTS, "Per word"). Then press
   **Retrain**.

Checks (2026-12-05): `npm test` (49 files), `npm run typecheck` and `npm run build` all pass.
