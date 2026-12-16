# How the recognition engine works

This is the current description of the whole engine, from the camera to speech (Stage 6, 2026-12-10).
Every tuning number is in **`src/config/engine.ts`**, with a one-line note on how it was measured. The
full measurements are next to the code that uses each number, and in
[PERSONAL-EVALUATION.md](PERSONAL-EVALUATION.md). Everything runs in the browser and offline, except
speech input (see "Known limits").

## The pipeline

```
camera → hand and body tracking → raw frames (ring buffer)
       → sign detection: where a sign starts and ends
       → the sign's core → features
       → few-shot matcher (your recordings)  +  network (trained in the app)
       → score, "not a word" check, decision ("?" or a word)
       → sentence → English → speech
```

1. **Tracking** (`src/tracking/`). MediaPipe finds the hands (21 points each) and the upper body in
   every camera frame. Each frame is packed into 190 numbers (`training/sampleFormat.ts`), the same
   format as your stored recordings.

2. **Sign detection** (`recognition/activity.ts`, `segmenter.ts`). There is no button. A hand counts as
   *raised* when it is less than `RAISED_LIMIT` shoulder widths below the chest; its speed is measured
   at the hand's centre (`LIVE_SPEED_POINT`).
   - A sign **starts** after 3 frames with a hand raised. After a sign ended with the hands still up,
     the hands must also move.
   - It **ends** when the hands drop (140 ms), when they are held still for 600 ms once they have moved
     in signing space for 0.3 s, or after 1.6 s of stillness while they are still getting ready (a held
     sign). It also ends at 3.5 s. All in `DEFAULT_SEGMENTER`.
   - The classification starts ahead, as soon as the end is likely, so the word appears when the end is
     confirmed (`likelyEnd`, `live.ts`).
   - A sign that begins while the hands are still up from the last one is marked (`fromHeld`). See
     "late start" in step 7.

3. **The sign's core** (`signCore.ts`, `DEFAULT_SIGN_CORE`). Still frames at the start and end (hands
   coming up, held still, going down) are dropped. Your recordings are trimmed the same way, so both are
   compared from the same start to the same end.

4. **Features** (`features/extract.ts`). The sign is resampled to 32 frames. Every frame gives 65
   numbers per hand, plus 3 for the two hands together:
   - presence;
   - wrist position relative to the chest and to the face;
   - hand shape (20 joints);
   - the bend of 15 finger joints;
   - velocity;
   - palm direction.

   Positions are in body units (chest = origin, shoulder width = 1), so where you stand and how far you
   are from the camera do not matter. `DEFAULT_GROUP_WEIGHTS` sets how much each group counts when two
   signs are compared.

5. **Few-shot matcher** (`recognition/knn.ts`).
   - **Comparing:** the sign is compared with recordings by Dynamic Time Warping, which lines up signs
     made at different speeds. A cheap summary first keeps the `CANDIDATES` closest recordings for the
     full comparison.
   - **Three cuts:** the sign is matched three times: whole, without its first 10 %, and without its
     last 10 % (`VARIANT_CUTS`). A mirrored copy is matched too, for left-handed signing.
   - **Which recordings:** a word with `PERSONAL_PRIORITY_MIN` (3) or more of your recordings is matched
     by yours only. Other words use other people's recordings, at `DATASET_TEMPLATE_FACTOR` times their
     distance (`templatePolicy.ts`, `datasets/origin.ts`).
   - **Closeness:** a distance becomes a "closeness" from 1 to 0, measured against the library's
     typical distance between repeats of a sign (`REFERENCE_SHARE`). A word whose own takes vary a lot
     gets its own room (`WORD_SPREAD_QUANTILE`).

6. **Network** (`recognition/model.ts`, trained by Retrain). A small temporal network trained in the
   browser on all recordings of the recognized words, with yours used 3 times (`OWN_SAMPLE_REPEATS`).
   Its weight in the score grows with its measured accuracy (`blendWeight` in `combine.ts`).

7. **Score and decision** (`recognition/combine.ts`, `live.ts`).
   - **Score:** `(w · network + (1 − w) · few-shot) × closeness`. A movement unlike any recording scores
     low even if the network is sure.
   - **"Not a word" check:** if one of your recordings of a sign outside the vocabulary (letters, MY) is
     closer than a word's own recordings, that word's score is lowered.
   - **The bar:** the Settings threshold (`DEFAULT_THRESHOLD`, 75 %) times a share:
     - `IN_APP_NETWORK_SHARE` (0.65) for words a network trained in the app voted on;
     - `FEW_SHOT_THRESHOLD_SHARE` (0.65) for words scored by the matcher alone;
     - at least `OTHERS_ONLY_SHARE` (0.78) for a word only other people recorded.
   - **Agreement:** 2 of the 3 cuts must name the same word (`MIN_AGREEMENT`).
   - **Repeats:** the same word again within 1 s is not added twice (`REPEAT_COOLDOWN_MS`).
   - **Late start:** a "?" sign begun with the hands still up is tried once more without its first
     quarter (`LATE_START_SHARE`), because it starts with the move from the last sign.
   - **Fast sign-and-drop** (`fastDrop.ts`): a two-handed "?" sign that ended with the hands dropping
     is tried again without its exit (the frames of the hands going down, `EXIT_DOWN_SPEED`), then as
     the window of its best "So far" guess (the peak). Same rule and bar; shown only for one of your
     two-handed words (`TWO_HANDED_WORD_SHARE`), when both hands were up (`FAST_DROP_BOTH_HANDS`) and
     moved (`FAST_DROP_MIN_MOVE_MS`). One-handed signs never take this path.

8. **Sentence** (`language/sentence.ts`). Accepted words collect into a sentence. It closes after a
   pause without signing (`DEFAULT_SENTENCE_PAUSE_MS`, a Setting) or the end gesture: both open palms
   held for `END_GESTURE_HOLD_MS`. Raised hands that moved within `SENTENCE_HOLD_MS` keep it open.

9. **English and speech** (`language/`).
   - `glossToEnglish.ts` adds the grammar ASL does not sign, offline, and never adds content words.
   - `speech.ts` speaks with the computer's own voices, in chunks (`MAX_CHUNK`), with watchdogs.
   - `speechSession.ts` handles speech input (Chrome's service), with silent restarts (`MAX_RESTARTS`).

The worker (`recognition/worker.ts`) does the heavy part of steps 3 to 7 (features, matching, network,
scores) off the main thread, reading your recordings from IndexedDB, so the camera view never
stutters. The decision itself is taken in `live.ts`.

## Where the settings live

| what | where |
|---|---|
| every engine tuning number | `src/config/engine.ts` |
| why each value was chosen (full measurements) | next to the code that uses it, named in the file's note; `docs/PERSONAL-EVALUATION.md` |
| your own choices: threshold, left-handed signing, sentence pause, end gesture | Settings screen (`state/settings.ts`); the defaults come from `config/engine.ts` |
| which words are active (50; the 44 with recordings are recognized) | `src/vocabulary/active.ts` |

Change a number in `config/engine.ts` only after measuring it, and update its note.

## Measuring

All tools read a backup (Library → Export backup) and write reports **outside the project**. See
[PERSONAL-EVALUATION.md](PERSONAL-EVALUATION.md) for details.

```powershell
npm run personal:eval -- E:\datasets\personal\<backup>.signbridge
npm run personal:eval -- E:\datasets\personal\<backup>.signbridge --cv --folds 3 --epochs 60
```

- Accuracy on your recordings, other people's clips, and signs outside the vocabulary.
- The **live replay**: each recording cut by live sign detection first.
- The **new-day test**: words recorded on 2+ days, each day tested against the others.
- `npm test` with `SIGNBRIDGE_PERSONAL_BACKUP` set runs the personal regression test against the
  saved baseline.
- `npm run check:ui` confirms the UI files are unchanged.
- **Live log** (`recognition/liveLog.ts`, dev server only): open the app as
  `http://localhost:5180/?livelog#/translate`. Each two-handed sign is saved to
  `E:\datasets\personal\live-logs\live-<date>.jsonl` (`scripts/live-log-dev-plugin.mjs`) with its
  scores, runner-up, "So far" guesses, the fast sign-and-drop result or what blocked it, hand
  tracking, and its frames for an offline replay. It changes no decision; one-handed signs are not logged.

### Numbers now (15:23 backup, 186 of your takes, threshold 75 %)

| test | result |
|---|---|
| your takes (Accuracy Test) | 180 of 186 right, 0 wrong |
| live replay, hands out of view / lowered | 177 / 176 of 186, 0 wrong |
| your two-handed takes as a fast sign-and-drop, one frame caught on the way down, 1× / 1.5× / 2× speed | 49 / 48 / 47 of 50, 0 wrong (stand-in built from your takes) |
| other people's clips of your words | 72 of 137 right, 1 wrong |
| other people's signs outside the vocabulary shown as a word | 39 of 1,353 (44 of 1,332 after live cutting) |
| new-day test | 10 of 42 right, 3 wrong |
| two of your takes in a row, hands held up 0.7 / 1 / 1.5 s | both words 76 / 125 / 127 of 150 |

None of these were measured on a live camera.

## Known limits

- **A new day.** Most of your words were recorded in one session. Words recorded on two days are
  matched across days only 10 of 42 times. Sessions differ in how the sign was made (hand height,
  the second hand missing in up to 40 % of frames), not in camera or resolution (plan A).
- **Words you did not record.** 11 words (BETTER, BIRD, BROWN, DRINK, FATHER, ORANGE, SICK, TALK, TV,
  UNCLE, WAKE-UP) rely on other people's recordings. They cause most false alarms and, signed by you,
  are more often wrong than right. Six active words have no recordings at all (NAME, ALL, FOOD,
  FINISH, ROOM, BED) and are never shown.
- **Very fast signs.** A sign whose hands are up for less than about half a second (at your recording
  frame rate) is dropped as too short before it is matched: at twice your recorded speed, 17 of 136
  one-handed and 2 of 50 two-handed takes. In the stand-in, a one-handed sign whose last frame catches
  the hand on its way down is usually "?" (32 of 136 right); the fast sign-and-drop retry is kept to
  two-handed signs on purpose.
- **Two-handed false alarms are hard to measure.** Only 1 of the 1,353 outside clips shows two hands,
  so the stress test with mixed hands of your own takes stands in for them.
- **Look-alike pairs.** BROTHER/HELP and LIKE/PLEASE can still be confused. LIKE recorded on one day
  is closer to MY than to LIKE recorded on another day. MY is not an active word.
- **Speech input** uses Chrome's online service; typing works offline.
- **Signs back to back** with the hands held up between: both words are shown in 28 of 150 pairs at
  0.3 s and 76 of 150 at 0.7 s, against 140 of 150 when the hands are lowered in between.
