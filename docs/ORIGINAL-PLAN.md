# The original SignBridge improvement plan

The owner's plan, kept word for word. HANDOFF.md says which steps are done. Note: the project folder
is the one that contains `docs/` (it was `E:\SignMate`, not a `SignBridge/` subfolder).

---

You are a senior ML + web engineer. Improve my project SignBridge so that it reliably recognizes basic ASL signs, translates Sign → Text and Text → Sign, and is trained on real data from Kaggle. Use the web (Google, Kaggle, docs) to verify every fact before relying on it. Do not guess dataset formats, licences or library APIs.
0. Project facts (already analysed, verify them yourself first)

* Folder: `SignBridge/` (Vite + React 19 + TypeScript, TensorFlow.js, MediaPipe Tasks Vision, Three.js). Runs fully offline in Chrome. Start with `npm install`, `npm run dev` (port 5180).
* Pipeline: webcam → MediaPipe hands + pose → 133 features per frame, 32 frames per sign (`src/features/extract.ts`) → hybrid recognizer: few-shot k-NN + DTW (`src/recognition/knn.ts`) combined with a small TF.js network (`src/recognition/model.ts`) in a Web Worker (`worker.ts`) → decision rules in `combine.ts` / `live.ts` (confidence threshold default 55%, 2 of 3 cuts must agree, otherwise shows "?").
* Text → Sign: `src/language/tokenizer.ts` + `src/avatar/*`; the 3D avatar replays recorded samples of each word, and fingerspells unknown words.
* Vocabulary: 537 words in `src/data/vocabulary.json`. Samples live in the browser's IndexedDB, not in the project folder.
* An importer already exists: `npm run import:asl-signs -- <folder>` (`scripts/import-asl-signs.mjs`, `src/datasets/aslSigns.ts`). It matches only 147 of the 250 signs of Kaggle's `asl-signs` dataset and writes a `.signbridge` backup that must be imported by hand (Train → Import → Merge → Retrain).

1. Diagnosis I expect (confirm or correct it with evidence)
The app currently recognizes almost nothing because:

1. No training data ships with the app. A fresh browser has zero samples, so the matcher has nothing to compare with and every sign gives "?". The README expects me to record or import data manually.
2. No pre-trained model ships with the app. The network is trained in the browser only after samples exist.
3. 537 words is too many for a first version: most words would have 0–5 samples. Basic ASL needs a smaller, well-covered vocabulary.
4. Alphabet A–Z is not in `asl-signs`, so fingerspelling (names, unknown words) has no data.
5. Domain gap risk: `asl-signs` landmarks come from an older MediaPipe pipeline and the importer has to guess the video aspect ratio; the live app uses the newer MediaPipe Tasks models. If coordinates differ, imported data will not match live signing.
6. Strict decision rules (55% confidence, 2-of-3 agreement, "closeness" gate) are tuned for a clean library and will reject almost everything when data is thin or mismatched.

2. Tasks (do them in this order; report after each step)
Step A — Baseline

1. Run `npm install`, `npm run typecheck`, `npm test` (270 tests must pass). Report failures.
2. Run the app, open Translate with the camera, and record what happens (tracking OK? FPS? what shows when I sign?). Confirm the "empty library" diagnosis.
3. Add a clear empty-state message on the Translate screen ("No signs loaded yet — load the starter library") instead of a silent "?".

Step B — Get the data from Kaggle (ask me before anything big)

1. Search Kaggle and the web for the current page of Google – Isolated Sign Language Recognition (`asl-signs`). Tell me: download size, disk space needed, licence/competition rules, and whether I must accept rules while logged in.
2. I will log in to Kaggle myself. Never ask for or type my password. Guide me to either (a) download from the Data tab in the browser, or (b) create an API token (`kaggle.json`) and use `kaggle competitions download -c asl-signs`. Never commit credentials. If the full dataset is too large for my laptop/internet, propose downloading only the needed parquet files for the chosen words (using `train.csv`).
3. For A–Z fingerspelling, search Kaggle for a suitable alphabet dataset (for example an "ASL Alphabet" image dataset) and verify its licence. Plan: run MediaPipe HandLandmarker on the images to produce landmark samples in SignBridge's sample format (static letters only; J and Z need motion, so mark them as limited or record them myself). Do not invent data for letters you cannot source.
4. Present the plan with sizes and licences and wait for my OK before downloading.

Step C — Choose a focused vocabulary

* Build a "Basic ASL" set of about 100–150 words that exist in `asl-signs` (greetings, family, yes/no, please/thank you, sorry, help, eat/drink, go/come, want/need, feelings, numbers 1–10, common questions, emergency words such as HELP, PAIN, DOCTOR). Keep emergency phrases working.
* Put them in a clearly marked basic category/flag so that words without data do not appear as "recognizable". Keep the other 537-word entries only for Text → Sign fingerspelling/fallback, not for recognition.
* Extend `SIGN_ALIASES` in `src/datasets/aslSigns.ts` where a dataset sign is truly the same ASL sign. Verify each alias on the web (for example on a trusted ASL dictionary) and keep unit tests green.

Step D — Import and fix the domain gap

1. Run the importer with more data per word (try `--per-word 30` to `40`, several `--seed` values, keep samples from as many different `participant_id`s as possible).
2. Validate the coordinate convention. Record 5 live samples of one sign myself in the Training Studio and compare them with the imported samples of the same word (feature distributions, left/right hand slots, x/y scale, mirroring, the guessed aspect ratio). If they disagree, fix the importer (aspect ratio, coordinate flips, hand slot assignment) rather than lowering thresholds. Show me the evidence.
3. Make imported data load automatically on first launch: ship a compact starter library (`public/` asset or first-run import) so a fresh browser already recognizes the Basic ASL words. Keep my own recordings on top of it, and give my own samples higher weight than dataset samples.

Step E — Train a better, pre-trained model

1. Train offline (Python with TensorFlow/Keras or Node + TF.js) on the Basic ASL set using the exact same 32×133 features as the app. Try: stronger augmentation (mirror, scale, rotation, noise, time-warp, dropped hands), a small 1D-conv/GRU/Transformer, label smoothing, and ensembling with the existing k-NN. Keep inference under 20 ms per window on a Core i5 / integrated GPU, and the model small (a few MB).
2. Split by signer (`participant_id`), never randomly, so the accuracy is honest. Report top-1 and top-3 accuracy on unseen signers, per-word accuracy, and the most confused pairs. Do not claim numbers you did not measure.
3. Export in a format the app can load (check `src/recognition/model.ts` for the save/load format) and ship it in `public/models/`, loaded at startup. The in-browser Retrain must still work and must not overwrite the pre-trained model unless it is better on held-out samples.
4. Recalibrate the decision rules (confidence threshold, agreement rule, closeness gate) on a signer-held-out validation set, not by guessing. Target: unseen-signer top-1 as high as honestly achievable (aim for 80%+ on the Basic ASL words, report the real value), and false positives on random movements (waving, scratching, idle hands) near zero.

Step F — Sign → Text and Text → Sign must be verified end to end

* Sign → Text: a live test of at least 20 basic signs with my webcam; show the recognized word, confidence, latency (< 300 ms after the sign ends), the sentence bar and the English sentence. Make left-handed and right-handed signing both work.
* Text → Sign: type or speak sentences (for example "Hello, my name is Ali. Thank you. I need help."). Confirm each known word plays a real recorded sign (imported samples are fine), unknown words are fingerspelled with the alphabet data from Step B, and the avatar blends smoothly. Fix visible problems in the avatar (wrong hand, mirrored signs, jitter).
* Add automated tests for anything you change. `npm test` and `npm run typecheck` must stay green, and `npm run build` must work.

Step G — Final report
Give me: what was wrong, what you changed (files), the dataset(s) used with licences, the measured accuracy on unseen signers, known limitations, and the exact commands/steps for me to run the final app (`START.bat` on Windows). Also list anything you could not verify.
3. Rules

* Be honest: real measured numbers only; say clearly when something failed or is uncertain.
* Ask me before large downloads, installing system software, or anything needing my Kaggle login.
* Never request my passwords or tokens in chat. Do not upload my recordings or data anywhere.
* Respect dataset licences and Kaggle competition rules; note any restriction on redistributing the data inside the app.
* Keep the app offline at runtime (no network calls after setup).
* Make small, reviewable changes; explain each one in simple English. If a step is blocked, tell me what you need and continue with the next one that is not blocked.

Start with Step A and report before going further.
