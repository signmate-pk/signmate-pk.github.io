# SignBridge handoff: state on 2026-12-06, 15:20

This file lets a new Claude session (on another laptop) continue exactly where the last one stopped.
Read it fully before doing anything. The owner's original plan, word for word, is in
[docs/ORIGINAL-PLAN.md](docs/ORIGINAL-PLAN.md). The project folder is the folder that holds this file.
It is now `D:\SignMate`, with the training data in `D:\datasets` (on the old laptop: `E:\`).

## 0. Where things stand now (read this first)

Sections 2–7 below are from 15:10 and kept for their facts. This section replaces their status.

| Step | Status |
|---|---|
| A–C | Done. "Basic ASL": 137 Rerun words + 24 Mendeley letters are recognizable (`basic` in `vocabulary.json`). |
| D. Importers, live comparison, starter library | Done. Evidence and every measured finding: [docs/STEP-D-EVIDENCE.md](docs/STEP-D-EVIDENCE.md). The owner's 5 live signs found that the letter pictures were mirror images (finding 10, fixed). |
| E. Offline training, signer-held-out numbers | **Done.** 5 signer folds with network weight 0.5 (`fold-1`, `fold-2-w05`, `fold-3`, `fold-4`, `fold-5-w05`), pooled in `D:\datasets\processed\models\pooled-w05.json`. Unseen signers: words 57.3% / 73.3% top-1 / top-3, letters 51.9% / 66.2%. Rule chosen on validation: threshold 0.6, 2 of 3 cuts. That is now the default (`settings.ts`, `SETTINGS_VERSION` 3). At it, 15.4% of word signs are shown right, 1.1% wrong, and 3.1% of outside signs are shown as a word. The goal of 80% is **not** reached. Speed: 7.9 ms mean per window (target < 20 ms). The shipped network is `fold-5-all` with weight 0.5. The "other"-class experiment was not kept. Details: [docs/STEP-E-RESULTS.md](docs/STEP-E-RESULTS.md). |
| F. Live checks | Checked in the pane on a clean profile (`http://first.localhost:5180`): first launch installs the starter (161 words, 1,932 recordings, model). In-app Retrain kept the pre-trained network ("no held-out recordings of yours"). Text → Sign of "Hello, my name is Ali. Thank you. I need help." gives 4 signed and 4 fingerspelled words; the avatar's arms and letters look right. Live signing needs the owner in Chrome (the pane has no camera). |
| G. Final report | Written: [docs/FINAL-REPORT.md](docs/FINAL-REPORT.md). Add the owner's live results (Step F) when they exist. |
| I. 50 everyday words, your recordings first (2026-12-06) | **Done.** Exactly 50 words in `src/vocabulary/active.ts` (`MAX_ACTIVE_WORDS`, tested): 7 priority words (hello, please, thank-you, help, water, apple, yes) + 43. 15 words are in `DROPPED_AFTER_TRAINING`. J and Z are no longer active. Re-scored without retraining (`active-k-w50`, pooled `pooled-active-w50.json`): unseen signers top-1 77.2%, top-3 86.8%; at the unchanged rule (0.75, 2 of 3) 28.7% right, 0.3% wrong, 4.7% of outside signs shown. For the same 48 words the 65-word set had 78.5% / 89.4% / 20.0%, so first guesses did not improve (network not retrained); more signs are shown. Personal recordings: `datasets/origin.ts` (`countPersonal`, `templateFactor`: starter ×1.5 once a word has ≥ 3 own recordings, else ×1.15); the library snapshot has `personal` counts (memory only); "YOURS n" badges (`components/PersonalBadge.tsx`) in the Training Studio and the Accuracy Test; the Accuracy Test has a "Your recordings" tally (`report.personal`, `scoreOf`), the words below 80% at the top and an All / Below 80% / With yours filter. Docs: ACTIVE-VOCABULARY, STEP-E-RESULTS "The 50-word everyday set". |
| H. Active vocabulary, 65 words (2026-12-05) | **Done.** Live translation, the Accuracy Test and Retrain match only the 65 words in `src/vocabulary/active.ts` (11 priority words + 54; reasons in [docs/ACTIVE-VOCABULARY.md](docs/ACTIVE-VOCABULARY.md)). 67 were chosen and trained (folds `active-1`…`active-5`); MAN and TOMORROW were then dropped without retraining (`DROPPED_AFTER_TRAINING`: the network still has their outputs, the recognizer ignores them). The other words stay in the library for Text → Sign. Measured that way (`pooled-active-drop.json`): unseen signers top-1 76.0%, top-3 88.2%; at the default rule (threshold 0.75, 2 of 3 cuts, `SETTINGS_VERSION` 4) 18.2% right, 0.3% wrong, 3.3% of outside signs shown. 90% is **not** reached. Words with no network score (recorded but not retrained) need 0.65 × the threshold (`fewShotThreshold`). Every number: STEP-E-RESULTS, "The 67-word active vocabulary". |

Data now: all downloads are complete. Rerun: 12,560 files (6.29 GB), 8,900 recordings of the 137
words in the store (37–80 per word) and 720 outside signs. Mendeley and WLASL are complete.

**The starter library** (`public/starter/`, version 2) was built with:
`npm run starter:build -- --model processed/models/active-5-all --network-weight 0.65 --measured pooled-active-w50`.
The script refuses a model that knows a word outside the active list, except the words in
`DROPPED_AFTER_TRAINING`. When the network is next trained on the 50 words, empty that list.

**Dev servers:** the no-live-reload tools server (`signbridge-tools`, port 5182) now keeps its
pre-bundled dependencies in `node_modules/.vite-tools`. Before, it shared `node_modules/.vite` with
`START.bat`'s server; each re-bundled React when the other started, and an open page then showed
"Invalid hook call". If START.bat's page ever shows that error, stop START.bat and start it again.

**Next steps, in order:**
1. Owner: record 3–5 samples each of HELP and NAME (Training Studio → "Record yourself"), then
   the weakest active words: brother, pain, airplane, sleep, home, like, mother, bed, yes. Then
   press Retrain (it trains the network on exactly the active words) and run the Accuracy Test:
   the "Your recordings" tile is the webcam number (target 80%).
2. Owner: run `START.bat` and sign at least 20 active words live in Chrome with both hands.
3. Add the live results to FINAL-REPORT.

**Local only, never ship:**
- `D:\datasets\processed\store\wlasl.ndjson`, and any model trained on it. None so far: every
  offline training run uses only `asl-signs-rerun` and `mendeley-asl-alphabet`.
- `D:\datasets\local-only\wlasl-words.signbridge`: the WLASL recordings as a backup the owner may
  import into their own library (`npm run local:wlasl`; the script refuses to write inside the
  project). After importing it, a network retrained in the app and any exported backup contain
  WLASL data, so keep both on this computer.
- The J clips.
- The owner's backup file `signbridge-backup-2026-12-03-2129.signbridge`: their private
  recordings. It has been moved out of the project folder; do not look for it.
- The new `active-*` fold models were trained only on the Rerun Set, like every earlier run.

## 1. The owner's rules (still apply, word for word)

- "Be honest: real measured numbers only; say clearly when something failed or is uncertain."
- "Ask me before large downloads, installing system software, or anything needing my Kaggle login."
- "Never request my passwords or tokens in chat. Do not upload my recordings or data anywhere."
- "I will log in to Kaggle myself. Never ask for or type my password." / "Never commit credentials."
- "Respect dataset licences and Kaggle competition rules; note any restriction on redistributing the data inside the app."
- "Keep the app offline at runtime (no network calls after setup)."
- "Do not invent data for letters you cannot source."
- "Make small, reviewable changes; explain each one in simple English. If a step is blocked, tell me what you need and continue with the next one that is not blocked."
- Report after each step and wait for the owner's OK before the next one.
- For web browsing the owner prefers **Claude in Chrome** (their own Chrome, `mcp__claude-in-chrome__*` tools) over the built-in browser pane.

## 2. Status of the plan

| Step | Status |
|---|---|
| A. Baseline | **Done**, except the live webcam check. Claude's built-in browser pane blocks the camera, so the owner has to test the camera in Chrome. Diagnosis confirmed from the code: no samples and no model ship with the app, and samples live in the browser (IndexedDB), so a fresh browser shows "?". An empty-library message was added. |
| B. Data | **Done; downloads still running.** The plan was approved, the owner signed in to Kaggle, and the scripts were written. See section 3. |
| C. Basic ASL vocabulary | **Not started.** The owner said "wait for downloads" before Step C. Step C does not actually need the data, so ask whether to start it now. |
| D. Import + domain gap + starter library | Not started |
| E. Offline-trained model, signer-held-out evaluation | Not started |
| F. End-to-end checks of both directions | Not started |
| G. Final report | Not started |

Checks at handoff: `npm run typecheck` is clean, and `npm test` passes **288/288 tests in 36 files**.

### Decisions the owner made (2026-12-03)

- Total dataset budget is **about 10 GB**.
- The vocabulary must have **common everyday words AND all 26 letters A–Z** (J and Z included, which need motion).
- **Skip the asl-signs competition data.** The owner chose not to join the competition, and Kaggle answers 403 without it. Its rule 7.B also forbids redistribution to non-participants. The free **Rerun Set** is used instead.
- The plan is the free-data plan in section 3, approved as "Approve plan".

## 3. Training data

All data goes in a folder called `datasets` **next to** the project folder (`<project>\..\datasets`).
The word lists and per-word counts live in [scripts/data/dataset-plan.json](scripts/data/dataset-plan.json), the single source of truth.

| Part | Source | Licence | What we take | Size | At handoff |
|---|---|---|---|---|---|
| asl-signs **Rerun Set** | Kaggle `sohier/461054610546105` | **CC0**: may ship in the app | 157 signs × 80 recordings, 7–10 of the 10 signers per word: **12,560 parquet files** | ≈ 6.2 GB | **391 / 12,560** |
| **WLASL** videos | Kaggle `risangbaskoro/wlasl-processed` | **C-UDA 1.0, no commercial use**: keep local, **do not ship** | 76 glosses (46 basics, numbers one–ten, 20 letters including J), up to 30 clips each: **497 mp4** | ≈ 0.23 GB | **497 / 497, all checked complete** |
| **ASL alphabet** pictures | Mendeley Data, DOI 10.17632/97yd3b5f5h.1 | **CC BY 4.0**: may ship, credit Elisa Cabana Garceran del Vall | 24 static letters (no J, Z), 192×192 images, one zip of **3,488,894,106 bytes** | 3.25 GB | **1,193 / 3,327 MB** (still in parts) |

Letter coverage:
- 24 static letters come from Mendeley.
- **J** comes from WLASL (4 clips).
- **Z has no source**, so the owner must record it (do not invent it).

Numbers one–ten come only from WLASL, with 5–8 clips each. `npm run datasets:pick` lists every WLASL gloss with fewer than 10 clips.

Folder layout:

```
datasets/
  asl-signs-rerun/  labels.parqet (columns path, sign, Usage), sign_to_prediction_index_map.json,
                    _wanted.txt, test_landmark_files/<signer>/<id>.parquet   (signer = folder name)
  wlasl/            WLASL_v0.3.json, missing.txt, wlasl_class_list.txt, _wanted.txt,
                    _clips.json (frame ranges, signer, split per clip), videos/<id>.mp4
  mendeley-asl-alphabet/  asl-fingerspelling-images.zip   (asl-fingerspelling-images.zip.parts/000-015 while downloading)
```

### Download speed (measured)

- WLASL came in at about 50 files a minute.
- Kaggle then throttled the Rerun files to about **9–10 a minute**: an HTTP 429 every ~13 s, with Retry-After of 5–15 s. That is about 20 hours for the rest.
- The alphabet zip comes from Amazon S3 at about 74 KB/s per connection, so it uses 16 connections (about 0.5 MB/s in total).
- The `_wanted.txt` lists are **interleaved by word**, so stopping early still leaves every word with about the same number of recordings. For example, the first 6,280 lines give 40 per word.

### How to continue the downloads (owner's choice)

- **A.** Let the old laptop finish, then copy `E:\datasets` next to the project on the new laptop.
- **B.** Stop the old laptop, copy the partial `E:\datasets`, and run `GET-DATASETS.bat` on the new laptop. It:
  - skips complete files;
  - downloads cut-off files again (parquet `PAR1` and MP4 box checks);
  - continues the alphabet zip from its parts (same 16-part layout).
- **C.** Copy nothing and run `GET-DATASETS.bat`, which downloads everything.

Kaggle sign-in is per laptop. `GET-DATASETS.bat` runs `python -m kaggle auth login` when needed, and the owner signs in in the browser.

**Never** download on both laptops at the same time with the same Kaggle account.

## 4. What was changed (files)

Step A:
- `src/recognition/emptyLibrary.ts` (+ `.test.ts`, 4 tests): the "No signs loaded yet" notice and when to show it.
- `src/components/translate/PredictionCard.tsx`: shows the notice with numbered steps and a button to the Training Studio.
- `src/styles/translate.css`: styles for that.

Step B:
- `src/datasets/downloadPlan.ts` (+ `.test.ts`, 14 tests) contains:
  - `isSafeRelativePath`;
  - `entriesFromLabels` (labels rows to entries, signer from the folder);
  - `pickRecordings` (signer-balanced, uses `varietyOrder`);
  - `wlaslClips`, `parseMissingList`, `pickWlasl`;
  - `interleaveByWord`, `estimateGB`.
- `scripts/data/dataset-plan.json`: seed 1, the word lists, per-word counts and licences.
- `scripts/pick-dataset-files.mjs` (`npm run datasets:pick`): reads the index files and writes the `_wanted.txt` lists and `wlasl/_clips.json`. It downloads nothing.
- `scripts/kaggle_download.py`: resumable single-file Kaggle downloader with 4 workers. It shares one 429 pause across all workers, re-downloads cut-off files, writes failures to `_failed.txt` and exits with code 1 on failures.
- `scripts/download_large_file.py`: resumable download over many HTTP range connections, with a size check and joining of the parts.
- `GET-DATASETS.bat`: one-click data setup. `GET-DATASETS.bat pick-only` stops before the big downloads (tested).
- `START.bat`: now checks the Node.js version.
- `docs/ANOTHER-LAPTOP.md` (guide for people), `docs/ORIGINAL-PLAN.md`, this file, and README links.
- `package.json`: the `datasets:pick` script.

## 5. Facts already checked (no need to research again)

**App**
- Pipeline: MediaPipe Tasks hands + pose give 133 features × 32 frames (`src/features/extract.ts`). The hybrid k-NN/DTW (`knn.ts`, `dtw.ts`) and the TF.js network (`model.ts`) run in a Web Worker.
- The decision rules (threshold 0.55, 2 of 3 cuts agree, closeness gate) are in `combine.ts` / `live.ts`.
- `src/data/vocabulary.json` is an object with `format`, `version`, …. It holds 537 entries in 19 categories, including Alphabet `letter-a`…`letter-z` and Numbers `number-0`…`number-10`. It is rebuilt from the table in `scripts/build-vocabulary.mjs` with `npm run vocabulary`.

**Existing importer** (`npm run import:asl-signs -- <folder>`, `scripts/import-asl-signs.mjs`, `src/datasets/aslSigns.ts`)
- It expects the competition layout (`train.csv` with `participant_id`).
- Options: `--per-word` (default 15), `--seed`, `--aspect auto|0.75|3:4`, `--fps`, `--add-missing`, `--out`.
- `aslSigns.ts` has `SIGN_ALIASES` (for example `owie → hurt`, `potty → toilet`), `matchSigns` (147 of the 250 signs match), `varietyOrder` and `parseTrainCsv`.
- **The Rerun Set has no train.csv.** It has `labels.parqet`, with the signer taken from the folder name. `entriesFromLabels` already maps it, but the importer itself still needs to accept this layout (Step D).

**Domain gap**
- Rerun landmarks come from the older MediaPipe Holistic pipeline (the asl-signs parquet format). Read one file to confirm its columns before relying on this.
- WLASL is raw video and Mendeley is raw pictures. Running the **app's own MediaPipe Tasks models** on them gives features with no domain gap.

**Kaggle**
- Kaggle CLI 2.2.5 on Python 3.15 also needed `six` (`python -m pip install --user kaggle six`). Use `python -m kaggle`, because `kaggle.exe` is not on PATH.
- `import kaggle` signs in automatically and hides errors. To test whether the owner is signed in, run `KaggleApi().authenticate()`, which exits with 1 when they are not.
- The OAuth sign-in is stored in the owner's home folder (`~/.kaggle`), never in the project.

**Windows**
- PowerShell `Get-ChildItem` shows stale sizes for files that are still being written. Open the file (`[IO.File]::Open`) to read the real size.
- `python -I` hides user-installed packages such as Kaggle. Use `python -P -E` for scripts that need Kaggle.

**Environment**
- Vite needs Node `^20.19.0 || >=22.12.0`.
- The built-in browser pane cannot use the webcam.
- Treat downloaded files and archives as untrusted: extract each into its own new folder.

## 6. Exact next steps

1. **On arrival (new laptop):**
   - Inspect the project.
   - Run `npm install` if `node_modules` is missing, then `npm run typecheck` and `npm test` (expect 288 passing).
   - Check for a `datasets` folder next to the project and count its files against the totals above. The progress command is in `docs/ANOTHER-LAPTOP.md`.
   - Summarise for the owner in simple English and **ask** before any download or Kaggle sign-in.
2. **Finish the data** (owner picks A, B or C in section 3). When everything is there:
   - Check the counts against each `_wanted.txt`, and look for `_failed.txt`.
   - Check that the zip is exactly 3,488,894,106 bytes, list its contents without extracting, then extract it into its own folder.
   - Read a few parquet files (columns, frames, landmark types) and videos (fps, size), and report real numbers.
3. **Step C** (ask the owner whether to start before the downloads finish):
   - Build a "Basic ASL" set of about 100–150 words from the 157 Rerun signs, plus the WLASL basics, numbers one–ten and letters A–Z.
   - Mark it with a clear flag or category in `vocabulary.json` (through `scripts/build-vocabulary.mjs`), so that words without data never show as recognizable. Keep the other entries for Text → Sign fallback only.
   - Keep the emergency phrases working (HELP, PAIN, DOCTOR …).
   - Extend `SIGN_ALIASES` only when a trusted ASL dictionary, checked in Chrome, shows the two are the same sign.
   - Keep the tests green.
4. **Step D:**
   - Make the importer read the Rerun layout. Make samples from the WLASL videos (use the `_clips.json` frame ranges) and the Mendeley pictures with the app's own MediaPipe models.
   - Compare against 5 live samples the owner records, and fix the importer rather than lowering thresholds.
   - Ship a compact starter library that loads on first launch, with the owner's own samples weighted higher.
   - **Ship only CC0 / CC BY data.** WLASL-derived samples stay local (open question below).
5. **Step E:**
   - Train offline on the same 32×133 features, splitting by signer: the Rerun Set has 10 signers and WLASL has a signer id per clip.
   - Report top-1/top-3 accuracy on unseen signers, per-word accuracy and the most confused pairs.
   - Export in the format `model.ts` loads, keep inference under 20 ms, and recalibrate the decision rules on held-out signers.
6. **Step F:** end-to-end Sign → Text (the owner signs live in Chrome, at least 20 signs) and Text → Sign checks. `npm test`, `npm run typecheck` and `npm run build` must stay green.
7. **Step G:** the final report, as described in docs/ORIGINAL-PLAN.md.

## 7. Open questions for the owner

- Start Step C now, or wait until the downloads finish?
- Finish the downloads on the old laptop, or move the partial data (section 3, A/B/C)?
- **Z** has no dataset, so the owner needs to record it (and J too if WLASL's 4 clips are not enough).
- WLASL is non-commercial and must not be redistributed. Numbers and several basics come only from WLASL. Should they be used for local training and testing only, with the owner recording their own samples for the shipped starter library? Ask before shipping anything WLASL-derived (including a model trained on it).
