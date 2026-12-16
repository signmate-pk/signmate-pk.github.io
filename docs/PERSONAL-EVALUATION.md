# Personal evaluation tools

These tools measure the recognizer on **your own recordings**, the trusted yardstick for the engine.
They read a backup file (Library → Export backup) and run the exact code live recognition runs
(`src/recognition/recognizer.ts`, the live decision rule from `combine.ts`).

**Privacy:** the backup and every report stay **outside the project**. By default reports go to
`<backup folder>/reports/`. The scripts refuse to write inside the project. Nothing is uploaded.

## Commands

```powershell
npm run personal:audit -- E:\datasets\personal\<backup>.signbridge
npm run personal:eval -- E:\datasets\personal\<backup>.signbridge
npm run personal:eval -- E:\datasets\personal\<backup>.signbridge --cv --folds 3 --epochs 60
npm run personal:eval -- E:\datasets\personal\<backup>.signbridge --save-baseline
```

- **personal:audit:** for each recognized word, how many of your recordings vs starter (dataset)
  recordings it has, recording sessions, frame rate, quality, and what the stored network was trained on.
- **personal:eval:** tests every recording as if it were new (left out of the few-shot matcher; the
  network votes only on recordings it never trained on), for several engine settings side by side.
  It reports per-word precision / recall / F1, confusion matrices (with a `?` column) and threshold sweeps.
  - The settings are `before` (the engine up to 2026-12-09), `personal-first, no guard`, and `live`
    (what live recognition does now).
  - It also tests signs outside the vocabulary: all your recordings of other signs (letters, words
    not matched while signing) and every 3rd starter recording of the library's other words. These
    should come out as `?`.
  - `--cv` trains a network per fold, as Retrain does, and tests it only on recordings it never saw.
    It uses TF.js's WebAssembly backend from `node_modules` and takes about 20 minutes.
    `--cv-personal` also trains on your recordings only.
  - `--save-baseline` saves the result of the live configuration as
    `<backup folder>/reports/baseline-<backup name>.json`.
- **Regression test:** off by default. With `SIGNBRIDGE_PERSONAL_BACKUP` set to the backup path,
  `npm test` checks that the live configuration does no worse than the saved baseline
  (`src/personal/regression.test.ts`).

  ```powershell
  $env:SIGNBRIDGE_PERSONAL_BACKUP = "E:\datasets\personal\<backup>.signbridge"; npx vitest run src/personal/regression.test.ts
  ```

## The "new day" test

`personal:eval` also runs a "new day" test. Each of your words recorded in 2 or more sessions (20+
minutes apart) is tested one session at a time, against that word's recordings from the other
sessions only. The few-shot matcher runs alone, because a retrained network has usually seen these
recordings. This is the closest offline estimate of how a word holds up on another day or in
another room. It needs your recordings from at least two sessions.

## The live replay

A stored recording is not what the Translate screen classifies. Live, sign detection first decides
where each sign starts and ends, and only that piece is recognized. `personal:eval` also replays
every recording through the same detection code (`liveReplay.ts`, `activity.ts`, `segmenter.ts`),
with a few frames before and after where the hands are out of view ("absent") or lowered in view
("low"). Each piece it cuts out is then decided as live. This is the number closest to what you see
on camera, at the frame rate you recorded at. It does not cover a new day or room (see above), or
two signs made back to back.

## Reading the numbers

- **shown right / ? / wrong:** what the Translate screen would do with the sign. A `?` is not wrong:
  it lowers recall, never precision.
- **best guess right:** top-1, ignoring the threshold.
- **outside signs shown:** signs that are not in the vocabulary but were shown as a word (false
  alarms). The starter network trained on most starter recordings, so for those it cannot vote and
  the number describes the few-shot matcher alone.
- If most of your words were recorded in a single session, the numbers are optimistic for a new day,
  room or light. Record a few signs on another day to test that honestly.

## Engine rules these tools chose

| rule | where | what |
|---|---|---|
| personal-first matching | `templatePolicy.ts` | A word with 3+ of your recordings is matched by yours alone. Its starter recordings stay stored but are not matched. |
| starter network kept out of your words | `templatePolicy.ts` (`networkVotes`) | The starter network was trained on other people. It votes only on words you have not recorded 3+ times. A network trained in the app votes on every word. |
| "not a word" examples | `combine.ts` (`penalizeOutside`), `knn.ts` (`nearestOutside`) | Your recordings of signs outside the vocabulary (letters, other words) lower the score of any word they are closer to than that word's own recordings. |
| calibrated in-app network | `combine.ts` (`IN_APP_NETWORK_SHARE`) | A word that a network trained in the app voted on is accepted at 0.65 × the Settings threshold. That is the same share as a word scored by the few-shot matcher alone. Scores themselves are not changed. |
| Retrain data | `retrain.ts` (mode `all`) | All recordings of the recognized words, yours repeated 3 times. This measured better than yours alone. |
| hand-to-face distance | `extract.ts` (`DEFAULT_GROUP_WEIGHTS.face`) | When the few-shot matcher compares two signs, where the hand is relative to the face counts 3 times as much as before (1.5 instead of 0.5). This cut false alarms on signs outside the vocabulary by about a quarter and cost none of yours. Halving or doubling any other feature group changed nothing beyond noise. |

| live sign detection | `segmenter.ts` (`DEFAULT_SEGMENTER`), `activity.ts` (`LIVE_SPEED_POINT`) | Hands count as still below 0.1 shoulder widths a second (was 0.35). A sign ended by holding still needs 600 ms of stillness (was 260 ms). The speed follows the whole hand, not only the wrist. On the live replay this took your recordings from 8 to 93–102 of 123 shown right, with 0 wrong. |
| sign core | `signCore.ts`, used in `recognizer.ts`, `worker.ts`, `evaluate.ts` | Before matching, the few-shot matcher drops the still frames at the start and end of a sign: hands held up and not moving, or hands coming up from the lap or going down. Your recordings are trimmed in the same way. The network still sees the whole sign, which measured fewer false alarms. |

| each word's own room | `knn.ts` (`wordReference`, `WORD_SPREAD_QUANTILE`) | A word matched by 3 or more of your recordings gets its own "close enough" distance. Some signs are made differently each time, so this room is how far apart your own recordings of the word are (3 out of 4 of them must have another recording at least this close), never less than the library's. Measured: CAR 4 → 7 of 8, all your words up, and no more outside signs shown. The Accuracy Test leaves the tested recording out of this room. |
| higher bar for words only others recorded | `combine.ts` (`OTHERS_ONLY_SHARE`), `knn.ts` (`othersOnly`) | A word matched by other people's recordings only (none of yours) is shown only at 0.78 of the Settings threshold or more (58.5% at 75%) instead of 0.65 (48.75%). These 11 words caused 31 of the 48 signs outside the vocabulary shown as a word. On the 15:23 backup: outside signs shown 48 → 39 of 1,353 (live cut 60 → 44 of 1,332); other people's clips of those words recognized 79 → 72 of 132; your takes, live replay and new-day test unchanged. Your takes of 8 words matched against other people's recordings only (19:28 backup): 8 right / 12 wrong → 7 right / 10 wrong. Chosen by you (×1.2 of the old bar); the Accuracy page and Settings texts still name only the 48.75% bar (UI left untouched). |
| fast sign-and-drop | `fastDrop.ts`, `live.ts`, `knn.ts` (`twoHanded`) | A two-handed sign that came out "?" after the hands dropped is tried again without the frames of the hands going down, then as the window of its best "So far" guess, at the same bar. Only your nine two-handed words can be shown this way; one-handed signs never take this path. Your two-handed takes played as a fast sign-and-drop with a frame of the drop still tracked: 34–37 → 47–49 of 50 at 1–2× speed, 0 wrong; live replay 48 → 49 of 50. Signs outside the vocabulary shown: 44 of 1,353 either way. A lower bar for the best guess (35–45 %) measured worse. |
| late start | `live.ts` (`LATE_START_SHARE`), `segmenter.ts` (`fromHeld`) | A sign begun while your hands are still up from the sign before starts with the move from that sign's end into this one, which none of your recordings has. When such a sign comes out "?", it is tried once more without its first quarter and shown if that passes the same bar. On the 15:23 backup, 150 pairs of your takes back to back with the hands held up between them, both words shown: 0.7 s 47 → 76, 1 s 58 → 125, 1.5 s 58 → 127 (hands lowered: 140 either way; single takes: unchanged). The price: one pair more shown wrong (BROTHER after SEE shown as HELP), and with your own letters and MY taken out of the library, a sign outside the vocabulary right after a held sign was shown as a word 5 → 16 of 105 times (with your library as it is: 0 → 1). Not tested on camera. |
| finger bends count less | `extract.ts` (`DEFAULT_GROUP_WEIGHTS.angles`) | When the few-shot matcher compares two signs, the finger bends count 1.0 instead of 1.5. They use the depth the tracker guesses for each joint, which changes with the camera angle and from day to day; the hand shape already describes the fingers. On the 15:23 backup, signs outside the vocabulary shown as a word fell from 55 to 48 of 1,353 (64 to 60 of 1,332 when cut by live detection), with nothing else changed. 0.5 cut them further (44, 52) and removed the 3 wrong words of the new-day test, but turned one of your CAR takes into "?". |
| getting ready is not a sign | `segmenter.ts` (`moveMs`, `holdMs`), `activity.ts` (`raisedSpeed`) | Holding the hands still ends a sign after 600 ms only once they have moved in signing space for 0.3 s. Before that, the hands are getting ready, and a still hold ends the sign only after 1.6 s (a sign made without moving). Hands coming up into view do not count as that movement. Live replay of the 15:23 backup with the hands out of view between signs: 161 → 176 of 186 right, takes cut in two 14 → 2, 0 wrong (hands lowered: 170 → 175). Two signs in a row with a 1 s rest: both words shown 106–114 → 140 of 150. Signs outside the vocabulary shown: unchanged. |
| stable, stricter calibration | `knn.ts` (`MAX_CALIBRATION`, `REFERENCE_SHARE`) | The library's "close enough" distance is measured on every recording (before: every 2nd once there were more than 300, which moved it 38% when 3 recordings were added). It is set at 0.85 of the measured typical distance, which cut outside signs shown from 65–67 to 44–45 of 464 and cost at most 1 of your recordings. |

All of them run in live recognition, the Accuracy Test and these tools (`recognizer.ts`, `worker.ts`).

## Code

| file | what |
|---|---|
| `src/personal/metrics.ts` | precision / recall / F1, macro-F1, confusion matrix, Markdown/CSV |
| `src/personal/sessions.ts` | recording sessions (20-minute gaps) |
| `src/personal/audit.ts` | the audit |
| `src/personal/evaluate.ts` | evaluation, cross-validation, live configuration, baseline comparison |
| `src/recognition/templatePolicy.ts` | which recordings the few-shot matcher uses; where the network votes |
| `src/recognition/liveReplay.ts` | replays a recording through live sign detection |
| `src/recognition/signCore.ts` | the sign core: the moving part of a sign |
| `scripts/personal-*.mjs` | the command-line tools |
