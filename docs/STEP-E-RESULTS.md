# Step E: training and measurement on unseen signers

All numbers here are measured, on people the model never saw in training. Where a number is
preliminary or uncertain, it says so.

## How it is measured

- **Data.**
  - Words: Rerun Set (CC0), 137 Basic words, 10 signers.
  - Letters: Mendeley ASL alphabet (CC BY 4.0), 24 letters (no J, Z). Its separate
    "Controlled Evaluation Dataset" is used **only for testing**.
  - Signs outside the vocabulary: the 18 other Rerun signs, used to count false positives.
  - WLASL is not used for training or for any shipped number.
- **Signer split.** Every recording of a person goes to exactly one of:
  - training;
  - validation (chooses when to stop training, and the decision rule);
  - test (only measured).

  For the alphabet, the source video stands in for the signer (the dataset does not name people).
  **This is weak** (found in the folds, see correction 3 below): the videos are not people.
  - Video 1 alone holds 19 of the 24 letters.
  - K, Q and T come only from video 3.
  - Most letters have one source video.

  So letters cannot really be split by signer. The letter numbers that count are measured on the
  separate evaluation pictures, which are never trained on. Whether those show other people than
  the training videos is not stated by the dataset, so it is unverified.
- **What is measured** is the app's own recognizer (`src/recognition/recognizer.ts`): 3 boundary
  cuts, few-shot search plus network, and the mirror image for left-handed signers. The training
  tool runs that same code.
- **Decision rule.**
  - A sign is shown only if its score ≥ the threshold and the 3 cuts agree.
  - The rule is chosen on the VALIDATION signers, under two limits: at most 5% false positives on
    outside signs, and at most 8% wrong words.
  - It is then measured on the TEST signers.

## Decisions made from measurements

1. **Closeness scale stays 1** (`CLOSENESS_SCALE`, `src/recognition/knn.ts`). Run 1 tried 1, 1.5, 2,
   2.5 and 3 on the validation signers. Scale 1 gave the most correct signs within both limits:

   | scale | right | wrong | ? | false positives | threshold |
   |---|---|---|---|---|---|
   | 1 | 333 | 30 | 217 | 3.0% | 0.40 |
   | 1.5–3 | 300 | 29–30 | 250–251 | 3.0% | 0.50 |

2. **Faster few-shot search, same results.** One hand of a one-handed sign is all zeros, so DTW now
   skips a hand that is absent in both signs (`src/recognition/dtw.ts`). A test checks that the
   distances are identical. Measured with the training tool (WebGL laptop, same split):
   - median time per sign: 85 ms → 40 ms;
   - p95: 201 ms → 69 ms.

   Per window (one cut, sign plus mirror image), `npm run bench` on 161 words × 12 recordings:
   19.6 ms → 7.6 ms.
3. **Hands recorded without a body** (alphabet pictures) are now placed and sized from measured body
   proportions; see STEP-D-EVIDENCE finding 9. Offline this barely changes the numbers, because the
   alphabet test pictures have no body either. It matters for live signing, which has a body.
4. **Left-handed signers.** Since left-hand alphabet pictures are mirrored on import, the library is
   right-handed. Mirrored test signs (the test signers as if left-handed) then dropped to 249 right of
   2,003, because the network looked only at the sign itself.
   - **Tried first (run 3):** the network scores both the sign and its mirror image and keeps the
     better. Left-handed signs went up to the right-handed level (478 = 478), but letters dropped from
     54.3% to 49.6% top-1, because the mirror image adds wrong guesses.
   - **Kept:** the network sees the mirror image only when the sign is made with the left hand, by
     the same rule the importers use (`isLeftHanded`, `src/features/sequence.ts`; `networkInput`,
     `src/recognition/recognizer.ts`). The few-shot search still compares both. For a one-handed
     sign this gives a left-handed signer exactly the right-handed result, with no cost for
     right-handed signers. The folds below measure it.

5. **Letter pictures were mirror images** (STEP-D-EVIDENCE finding 10), found by comparing them
   with your live letters. Fixed in the importer, so every letter number below that was measured
   before the fix is replaced by the folds. Word numbers are not affected by it.
6. **The network gets a measured share, not a formula.** Fold 1 (run before fixes 5 and 6, with
   about 32 Rerun recordings per word) showed, for words on the test signers:

   | | top-1 | top-3 |
   |---|---|---|
   | few-shot search alone | 41.3% | 60.8% |
   | network alone | **60.1%** | **82.6%** |
   | the two together, as the app mixed them | 51.7% | 71.0% |

   - **Why:** the app gave the network a weight of 0.2 (`networkWeight`: at 61% validation
     accuracy the formula gives its minimum). That formula suits a network trained in the app on a
     few of the user's recordings. It does not suit the pre-trained one, which is measured on
     hundreds of held-out signs.
   - **Change:** the training tool now tries weights 0.2, 0.35, 0.5, 0.65 and 0.8 on the
     validation signers, under the same limits as the threshold. It keeps the one with the most
     right signs and saves it with the model (`networkWeight` in the model file). The app uses that
     weight (`blendWeight`, `src/recognition/combine.ts`). A network trained in the app has none,
     so it keeps the formula.
   - The few-shot search is still needed: it gates outside signs through closeness, and it covers
     words the user adds.

## First runs (preliminary: about 13 Rerun recordings per word)

Test signers: Rerun 15662 and 2455, plus the Mendeley evaluation set.

| run | change | words top-1 / top-3 | letters top-1 / top-3 | outside signs shown |
|---|---|---|---|---|
| 1 | baseline | 44.1 / 67.6 | 56.3 / 71.5 | 2 of 52 (3.8%) |
| 2 | letter placement, left hands mirrored, faster search | 44.6 / 67.1 | 54.3 / 72.6 | 1 of 52 (1.9%) |
| 3 | network also scores every mirror image (not kept) | 44.6 / 67.3 | 49.6 / 71.6 | 0 of 52 |

Biggest letter confusions (run 2, the evaluation set):

- F shown as B: 196
- D shown as C: 167
- C and O, both ways: 93
- E shown as S: 69
- A and T, both ways: 81
- M and N, both ways: 67

These are far from the goal (80%+ on Basic words), and the folds below use about 3× more data.
The letter numbers above were measured on mirror-image letters (decision 5).

## Signer folds (5 folds, 2 test signers each)

Letters: 4,549 Mendeley pictures for training; the 1,590 evaluation pictures are for testing only.
Words: the two experiments below used 6,425 Rerun recordings (about 47 per word, from 9,075 of the
12,560 files, while the download was still running). The 5 folds use the complete download.

| fold | test signers | validation signers |
|---|---|---|
| 1 | 15662, 2455 | 6927, 11696, Mendeley video 2 |
| 2 | 6927, 11672 | 14938, 23662, video 12 (first run: video 3) |
| 3 | 11696, 34304 | 32536, 48118, video 12 |
| 4 | 14938, 23662 | 15662, 2455, video 2 |
| 5 | 32536, 48118 | 11672, 34304, video 2 (first run: video 3) |

### Fold 1, after fixes 5 and 6 (40.7 minutes)

Network: 52,929 numbers; best epoch 27; 57.5% on the validation signers.

| test signers | top-1 | top-3 |
|---|---|---|
| words (1,468 signs): the recognizer | **63.4%** | **83.4%** |
| words: network alone | 65.0% | 86.5% |
| words: few-shot alone | 44.3% | 62.1% |
| letters (1,590 evaluation pictures): the recognizer | 46.6% | 66.5% |
| letters: network alone | 45.6% | 59.4% |
| letters: few-shot alone | 42.6% | 68.7% |

Network weight, tried on the validation signers (at each weight's own best threshold, with 2 of 3
cuts agreeing):

| weight | top-1 | right | wrong | "?" | outside signs shown |
|---|---|---|---|---|---|
| 0.2 (the old formula) | 52.0% | 297 | 28 | 816 | 3.5% |
| 0.35 | 54.5% | 346 | 21 | 774 | 3.5% |
| **0.5 (chosen)** | 56.4% | **366** | 12 | 763 | 3.5% |
| 0.65 | 56.8% | 362 | 20 | 759 | 4.7% |
| 0.8 | 56.8% | 325 | 10 | 806 | 1.2% |

On the test signers, at the chosen rule (threshold 0.55, 2 of 3 cuts):
- words: 316 right, 9 wrong, 1,143 "?";
- letters: 604 right, 170 wrong, 816 "?";
- the same signs as if left-handed: 920 right, 179 wrong, exactly as right-handed;
- outside signs: 4 of 163 shown (2.5%), "cow" as YESTERDAY twice and "horse" as UP twice;
- time per sign, during training and a download: median 65 ms, 95% 176 ms.

**What this says:**
- **Words improved** from 51.7% to 63.4% first guesses (the network's share, and 47 instead of 32
  recordings per word).
- **The rule is very cautious.** It shows a word for only 22% of word signs, so live signing
  would show "?" most of the time.
- **Letters went down** from 55.7% to 46.6%. Their biggest new mistakes are with the WORD "same"
  (D ×96, O ×52, E ×40). As mirror images, letters looked unlike every real sign, which made them
  easy to tell apart from words. That earlier number was flattered by the bug.
- **The other big letter confusions** are A→T 234, D→F 106, N→M 86 and E→M 46.
- **The network underfits:** 68% even on its training signers at the last epoch. Next: a wider
  network on this same split (`exp-wide`, widths 96/128/128).

### A wider network (same split as fold 1)

Widths 96/128/128 instead of 48/64/64: 177,377 numbers instead of 52,929.

| | standard | wide |
|---|---|---|
| validation signers: network alone | 57.5% | 58.0% |
| validation: right / wrong at the chosen rule | 366 / 12 | 405 / 32 |
| test words: recognizer, top-1 / top-3 | 63.4% / 83.4% | **67.0% / 84.9%** |
| test letters: recognizer, top-1 / top-3 | 46.6% / 66.5% | **51.8% / 69.0%** |
| chosen network weight | 0.5 | 0.65 |
| test outside signs shown at the chosen rule | 2.5% | **8.6%** (14 of 163) |
| time per sign (median, 95%) | 65 ms, 176 ms (busy laptop) | 54 ms, 84 ms |

- **Kept: the wide network**, for the model trained offline. The validation signers point the
  same way, but only slightly. Fold 1's test signers helped make this choice, so the other four
  folds are the cleaner measurement.
- **Not changed:** a network retrained inside the app keeps the standard widths, because it learns
  from far fewer recordings.
- **Warning from the last row:** the rule chosen on fold 1's 85 validation outside signs (4.7%
  shown) let 8.6% through on the test signers. 85 signs are too few to set a threshold on. The
  pooled rule below uses all 5 folds' validation signers.

### All 5 folds

Complete download: 8,900 Rerun recordings for the 137 words (37–80 per word, median 66, each word
from 8–10 signers); 720 outside signs; the wide network. Fold 5 also trains the shipped model on
every signer.

**A first run of fold 1 on the complete data** (38.6 minutes) led to two corrections before the
5 folds were run:

| fold 1, complete data | top-1 | top-3 |
|---|---|---|
| words (2,036 signs): recognizer | 67.9% | 82.4% |
| words: network alone | 70.5% | 88.7% |
| letters: recognizer | 48.9% | 70.3% |

1. **Choosing the network weight by "most right signs" was too greedy.** It took 0.35 for 410
   right and 30 wrong, over 0.5 with 408 right and 14 wrong. It now takes the most right minus wrong
   (within the same limits), which is 0.5 here.
2. **The final model needs about 50 epochs, not 30.** Averaged over 10 epochs, validation accuracy
   rose until about epoch 50 (53.5% → 54.6% → 55.8%) and then stayed level (55.8%). The best single
   epoch was 50 of 60.

Also seen: the network alone beats the whole recognizer (70.5% against 67.9% top-1, 88.7% against
82.4% top-3). The few-shot part still has two jobs:
- **closeness:** it keeps outside movements from being shown;
- **the user's own words:** it handles words the user adds.

3. **Folds 2 and 5 first held out Mendeley video 3, the only source of K, Q and T.** With no
   training pictures of those letters:
   - all 590 validation pictures of video 3 were counted wrong (0 of 590 right);
   - the choices made on the validation set were spoiled. Fold 2 picked network weight 0.2, and
     its validation set had more wrong signs than right ones (149 right, 194 wrong at its rule).
     Its words then scored 29.6% first guesses, against 48.0% for its network alone.
   - the test letters K, Q and T could not be recognized in those two folds either.

   **Fix:**
   - The training tool now stops before training when a held-out signer has a word that no
     training signer has (`wordsMissingFromTraining`, `src/training/offlineEval.ts`, with a test).
     Run on the old fold 2 setup, it stopped and named K, Q and T.
   - Folds 2 and 5 were run again with video 12 and video 2, whose letters other videos also
     have.
   - The spoiled runs are kept as `fold-2-video3-validation` and `fold-5-video3-validation`.

#### Results per fold

Test signers only. Top-1 / top-3 in %.

| fold | words: recognizer | words: network alone | letters: recognizer | outside signs shown | weight, threshold chosen |
|---|---|---|---|---|---|
| 1 | 70.1 / 83.6 | 70.9 / 89.3 | 51.4 / 67.9 | 2.6% of 151 | 0.5, 0.60 |
| 2 | 37.5 / 58.6 | 50.7 / 70.0 | 48.6 / 62.3 | 1.5% of 133 | 0.35, 0.50 |
| 3 | 63.9 / 80.6 | 61.6 / 82.2 | 54.3 / 65.5 | 12.9% of 116 | 0.5, 0.55 |
| 4 | 56.8 / 73.0 | 58.6 / 77.9 | 53.3 / 67.1 | 4.4% of 159 | 0.5, 0.55 |
| 5 | 41.6 / 58.4 | 48.4 / 68.0 | 49.5 / 65.5 | 5.6% of 161 | 0.35, 0.50 |

#### First pooling: each fold with its own weight

`npm run train:pool -- --reports fold-1,fold-2,fold-3,fold-4,fold-5` chooses one rule on all 5
folds' validation signers, then measures it on all 10 test signers. With each fold's own weight it
chose threshold 0.55:

- words: 54.3% top-1, 70.9% top-3 (network alone 58.3% / 77.6%);
- letters: 51.4% / 65.7%;
- outside signs shown: 36 of 720 (5.0%).

#### Network weight for the shipped model

Each fold chose its weight on its own validation signers: 0.5 in folds 1, 3 and 4, and 0.35 in
folds 2 and 5. Fold 5 also trained the shipped model, which therefore carries 0.35.

Summed over all 5 folds' validation signers (right minus wrong, each weight at its own best
threshold):

| weight | 0.2 | 0.35 | **0.5** | 0.65 | 0.8 |
|---|---|---|---|---|---|
| right − wrong | 2,047 | 2,682 | **2,776** | 2,472 | 2,265 |

So the shipped model uses **0.5**. Folds 2 and 5 were then run again with weight 0.5 fixed
(`fold-2-w05`, `fold-5-w05`), so that the pooled numbers and the threshold match what ships.

| fold, weight 0.5 | words: recognizer | words: network alone | letters | outside signs shown |
|---|---|---|---|---|
| 2 | 43.9 / 62.3 (was 37.5 / 58.6) | 50.3 / 71.3 | 49.1 / 64.3 | 3.0% of 133 |
| 5 | 50.0 / 66.2 (was 41.6 / 58.4) | 56.5 / 74.8 | 51.6 / 66.2 | 4.3% of 161 |

#### Final result: weight 0.5 in all 5 folds (what ships)

`npm run train:pool -- --reports fold-1,fold-2-w05,fold-3,fold-4,fold-5-w05 --out pooled-w05`.
The rule chosen on the pooled validation signers is **threshold 0.6, 2 of 3 cuts agree**. It is
now the app's default (`src/state/settings.ts`).

On the pooled test signers (none trained on by their fold's model):

| | signs | top-1 | top-3 | at the rule: right | wrong | "?" |
|---|---|---|---|---|---|---|
| words | 8,900 | **57.3%** | **73.3%** | 15.4% | 1.1% | 83.5% |
| letters (1,590 pictures × 5 models) | 7,950 | **51.9%** | **66.2%** | 36.4% | 7.0% | 56.6% |
| words and letters as if left-handed | | | | 25.3% | 3.9% | 70.8% |

- **Outside signs:** 22 of 720 were shown as a word (3.1%).

The trade-off (test signers, 2 of 3 cuts):

| threshold | words right | words wrong | letters right | letters wrong | outside signs shown |
|---|---|---|---|---|---|
| 0.50 | 27.4% | 3.4% | 45.6% | 15.7% | 9.6% (69 of 720) |
| 0.55 | 22.0% | 2.1% | 42.9% | 10.5% | 6.1% (44) |
| **0.60** | **15.4%** | **1.1%** | **36.4%** | **7.0%** | **3.1% (22)** |
| 0.65 | 10.1% | 0.5% | 21.9% | 4.2% | 1.4% (10) |
| 0.70 | 6.7% | 0.3% | 12.7% | 2.7% | 0.7% (5) |

**Per word** (first guess, each word signed by the 10 test signers):

- **Spread:** 8 words are recognized ≥ 80% of the time, 50 words 60–80%, 56 words 40–60%, and
  23 words under 40%.
- **Hardest:** person 8.1%, after 17.1%, go 18.0%, there 22.6%, hate 22.6%, why 24.2%, fish and
  store 29.9%.
- **Easiest:** apple 91.5%, see 87.9%, bird 87.8%, brown 85.3%, water 83.3%, better 82.0%, first
  80.6%, wake-up 80.0%.

**Per letter** (the evaluation pictures, all 5 models):

- **Best:** W 97.1%, C 81.5%, G 80.6%, A 80.3%, L 75.4%, F 73.3%, M 70.9%.
- **Worst:**
  - V 0% (the set has only 1 picture of V);
  - D 0.4%;
  - R 1.1%;
  - H 4.3%;
  - K 5.7%;
  - P 7.5%;
  - U 8.6%;
  - X 12.6%.
- **Why D fails:**
  - The evaluation D's are real D's, framed low with the wrist cut off.
  - D's only training video shows the hand large and upright.
  - So D is shown as F (214 times), C (180), I (85) or O (75).

**Most common first-guess mistakes:**

- D→F 214, N→M 208, D→C 180, A→T 100, D→I 85, Q→P 76, E→M 75;
- letters mistaken for words: P→"pen" 90, B→"morning" 73.

**What this says, honestly:**

- **The goal is not reached.** The goal was 80%+ on Basic words with near-zero false positives.
  - On new people, the first guess is right 57% of the time, and the right word is in the top 3
    73% of the time.
  - With few false positives (3.1% at threshold 0.6), only 15.4% of word signs are shown. The rest
    show "?". Only 8 of the 137 words reach 80% even as a first guess.
- **People differ a lot.** Fold 1's test signers get 70%, fold 2's get 44%. Ten signers is a small
  sample, so a new person can land anywhere in that range.
- **These numbers are for a stranger with no recordings of their own.** In the app, your own
  recordings count more than the dataset's. Offline numbers cannot show how much that helps.

#### Speed

- **Per window** (one cut: few-shot search over the sign and its mirror image, plus the network).
  The app's stress test, on the starter library (161 words, 1,932 recordings, WebGL in the built-in
  browser), over 300 signs:
  - mean 7.9 ms, 95% 9.8 ms;
  - **meets the target of < 20 ms**;
  - no memory left behind (tensors 9 → 9).
- **`npm run bench -- 161 12`** (few-shot only, Node, idle machine): one window mean 6.4 ms,
  95% 8.1 ms. With 500 words × 5 recordings: mean 8.8 ms, 95% 14.8 ms.
- **A whole decision** (3 cuts, network included), measured by the training tool: median 42.8 ms,
  95% 53.2 ms. This runs once per sign, after it ends.
- **Model size:** 177,377 numbers (709 KB). The whole starter library file is 11.2 MB.

#### Tried and not kept: an "other" class in the network

**The problem:** false positives are what limit the rule. The network must pick one of its words
even for a movement that is none of them.

**The idea:** give the network one more class, "other", trained on signs outside the vocabulary.

**The test (`exp-other`):** same split as fold 1, 40 recordings per outside sign.

- It trained on 9 of the 18 outside signs: bee, cloud, duck, farm, frog, helicopter, lion, pig and
  tiger.
- False positives were counted only on the other 9, which it never saw: boat, cow, elephant,
  firefighter, giraffe, horse, mouse, refrigerator and toothbrush (`otherClassPlan`,
  `src/training/offlineEval.ts`, with a test).
- Fold 1 was measured on the same 9 signs for the comparison.

| fold 1's test signers | without "other" (fold 1) | with "other" |
|---|---|---|
| words top-1 / top-3 | 70.1% / 83.6% | 72.1% / 89.0% |
| weight and rule chosen on validation | 0.5, threshold 0.60 | 0.8, threshold 0.80 |
| words right / wrong at that rule | 467 / 23 of 2,036 | 507 / 25 of 2,036 |
| the 9 unseen outside signs shown | 2 of 75 | 1 of 75 |

**Not kept:**

- The gain at the rule is 2 percentage points. A difference of 1 outside sign in 75 is noise.
- It also came with a different network weight (0.8), so it cannot be credited to the new class.
- Keeping it would cost 5 more folds and a second kind of network: one retrained in the app would
  have no "other" class.

The option stays in the training tool (`otherPerSign`, off by default) for a future try with more
outside signs.

## The 67-word active vocabulary (2026-12-05)

Live translation, the Accuracy Test and Retrain now match only 67 everyday words
(`src/vocabulary/active.ts`). Why and how they were chosen: [ACTIVE-VOCABULARY.md](ACTIVE-VOCABULARY.md).
63 of them have shippable recordings. HELP, NAME, J and Z have none, so they are recognized only
from your own recordings.

**How it was measured.** The same 5 signer folds and the same 10 test signers as above, but every
network was trained on the 63 words only.

- **Outside signs:** the 18 other Rerun signs as before (720), plus the recordings of the 74 Rerun
  words that were taken out (4,666), counted in validation too. These are the hardest outside signs,
  because they include the removed look-alikes.
- **Honesty note:** the words were partly chosen from how well they did for these same test
  signers. So the numbers below are a little optimistic for brand-new people.

### Per fold (each fold with the weight and rule its own validation signers chose)

| fold | weight, rule | top-1 / top-3 | few-shot alone | network alone | right / wrong at the rule | outside signs shown |
|---|---|---|---|---|---|---|
| 1 | 0.5, 0.60 | 84.9 / 95.4 | 62.0 | 84.1 | 27.3% / 0.0% | 7.2% of 1,234 |
| 2 | 0.35, 0.55 | 55.8 / 77.2 | 34.8 | 69.6 | 12.1% / 0.3% | 2.4% of 935 |
| 3 | 0.65, 0.70 | 78.3 / 92.1 | 59.0 | 76.4 | 35.9% / 1.1% | 9.6% of 866 |
| 4 | 0.5, 0.70 | 72.6 / 86.2 | 44.4 | 78.0 | 19.1% / 0.3% | 3.5% of 1,129 |
| 5 | 0.8, 0.85 | 68.9 / 80.6 | 43.9 | 73.0 | 18.8% / 0.2% | 2.9% of 1,222 |

All rules need 2 of 3 cuts to agree.

### One weight and rule for all folds (what ships)

The saved fold networks were scored again at 4 network weights. For each weight the rule was chosen
on all folds' validation signers together, then measured on all test signers (4,234 signs):

| weight | rule | top-1 | top-3 | right | wrong | outside signs shown |
|---|---|---|---|---|---|---|
| 0.35 | 0.60 | 69.2% | 84.2% | 15.6% | 0.3% | 3.1% |
| 0.5 | 0.70 | 72.7% | 86.3% | 13.7% | 0.2% | 2.2% |
| **0.65** | **0.75** | **75.0%** | **87.7%** | **17.6%** | **0.3%** | **3.2%** |
| 0.8 | 0.85 | 75.9% | 88.6% | 17.0% | 0.2% | 3.0% |

- **The choice:** weight 0.65 gave the most right minus wrong on the validation signers. The
  shipped network is `active-5-all` (fold 5's split, trained on all its non-test signers):
  `npm run starter:build -- --model processed/models/active-5-all --network-weight 0.65 --measured pooled-active`.
- **The default threshold** is now 0.75 (`settings.ts`, `SETTINGS_VERSION` 4). Saved settings that
  still hold an old default (0.55 or 0.6) are moved to 0.75 once; a value you chose is kept.
- **Outside signs at 0.75:** 3.9% of the 18 other signs and 3.1% of the removed words.
- **Per signer**, top-1 at weight 0.65 runs from 49.2% (signer 32536) to 88.1% (signer 15662).

The trade-off at weight 0.65 (test signers, 2 of 3 cuts):

| threshold | right | wrong | outside signs shown |
|---|---|---|---|
| 0.50 | 49.1% | 4.0% | 26.6% |
| 0.60 | 41.7% | 2.3% | 17.6% |
| 0.65 | 36.9% | 1.4% | 13.1% |
| 0.70 | 28.6% | 0.7% | 7.3% |
| **0.75** | **17.6%** | **0.3%** | **3.2%** |

### How much came from the smaller vocabulary

The 161-word recognizer (weight 0.5, the folds above) scored on only these 63 words, for the same
test signers: top-1 66.8%, top-3 80.0%.

- **From 57.3% to 66.8% (+9.5 points):** choosing words that were already easier.
- **From 66.8% to 72.7% (+5.9 points), at the same weight 0.5:** taking the other words out, so
  they no longer compete, with networks trained on fewer classes.
- **From 72.7% to 75.0% (+2.3 points):** network weight 0.65 instead of 0.5.

### With your own recordings (simulated)

The real test is your own signing, which this cannot measure. As a stand-in, each test signer's own
recordings of a word were used as "your recordings":

- the first 0, 1, 3 or 5 of them were added to the few-shot matcher;
- the rest were tested;
- the network was not retrained (it never saw that signer).

Each fold uses its own weight and rule. Only test signers with more than 5 recordings of a word
count (1,314 signs). Dataset recordings weigh ×1.15, as in the app.

| your recordings per word | top-1 | top-3 | right | wrong | outside signs shown |
|---|---|---|---|---|---|
| 0 | 75.0% | 88.9% | 23.5% | 0.5% | 5.0% |
| 1 | 75.4% | 89.0% | 34.5% | 0.5% | 7.0% |
| 3 | 78.2% | 90.3% | 38.2% | 0.5% | 6.6% |
| 5 | 79.8% | 91.3% | 40.9% | 0.4% | 6.3% |

- **3 to 5 recordings help:** about 5 points of top-1, and words are shown far more often (23.5% → 40.9%).
- **1 recording can hurt.** In fold 2 it dropped top-1 from 61.5% to 50.3%. Record 3 to 5, not 1.
- **The best fold reached 90.5% top-1** with 5 recordings (fold 1). The others stayed between 66% and 86%.
- **The dataset weight ×1.15 was kept.** ×1, ×1.3 and ×1.5 changed top-1 by at most 1 point.
- **Not simulated:** pressing Retrain after recording. That adds your recordings to the network too.

### Words with no network score: their own threshold

A word the network does not know is scored by the few-shot matcher alone. That happens for a word
you recorded but have not retrained yet (HELP, NAME, J, Z, or a word you created), and in the
Accuracy Test for recordings the network trained on. Such scores sit lower, because the network's
share is missing, so 0.75 almost never let them through.

- **Measured on the starter library:** each active-word recording was left out and matched by the
  few-shot matcher alone. The recordings of the 98 inactive words served as outside signs.
- **Chosen on one half of the signers, tested on the other**, with the live rule's limits (outside
  signs ≤ 5%, wrong ≤ 8%). The two halves chose 0.48 and 0.49.
- **At 0.49 on the other half:** 13.8–17.7% right, 2.3–3.5% wrong, 3.9–5.7% of outside signs shown.
  At 0.75: 4.8% right, 0.1% wrong. First guesses were right 48.3% of the time.
- **What ships:** such words need 0.65 × the Settings threshold, which is 0.49 at the default 0.75
  (`fewShotThreshold`, `src/recognition/combine.ts`). Live translation and the Accuracy Test use
  it; the offline tools do not, because there every word has a network score.
- **The app's Accuracy Test** on the starter library (63 words, 1,512 tests with the left-handed
  copies): before this, 6% right, 94% "?", 0.1% wrong. After: 17% right, 80% "?", 3% wrong.

### Per word (weight 0.65, rule 0.75, test signers)

- **Spread of top-1:** 3 words ≥ 90%, 18 words 80–90%, 26 words 70–80%, 16 words under 70%.
- **Best:** see 92%, brown 92%, water 90%, please 89%, apple 89%, table 88%, bird 86%, now 86%.
- **Weakest, and what they are taken for:**

  | word | top-1 | taken for |
  |---|---|---|
  | tomorrow | 48% | girl, aunt |
  | man | 50% | father, boy |
  | later | 57% | need, toy |
  | fine | 58% | talk, open |
  | we | 62% | time, thirsty |
  | pain | 64% | dog, bathroom |
  | aunt | 64% | yesterday, brother |
  | dog, bad, hot | 65% | pain; hot; bad |
  | pizza | 66% | thank-you, better |
  | need | 67% | bathroom |
  | mad / sleep | 68% / 69% | each other (11 times each way) |

- **The priority words:** please 89%, water 90%, apple 89%, no 82%, hello 81% (shown at the rule
  only 5% of the time), yes 81%, thank-you 70% (taken for bad and wait).

### Tried again and not kept: the "other" class

The network got an "other" class trained on 37 of the removed words. Fold 1's test signers were
then measured on outside signs it never saw (689):

- top-1 84.3% against 84.9% without it;
- at threshold 0.6: 26.4% right and 5.5% of outside signs shown, against 27.3% and 7.1%.

That is within noise, and a network retrained in the app would have no such class. Not kept.

### Dropping MAN and TOMORROW (65 words, what ships)

The owner then dropped the two weakest words, MAN (50%) and TOMORROW (48%). The networks were not
retrained, so the shipped network still has outputs for them, and the recognizer ignores those
outputs. Measured exactly that way:

- the saved fold networks were scored again with both words out of the few-shot matcher;
- their 133 test recordings (and their validation recordings) counted as outside signs.

The scripts were `node_modules/.cache/active-refold-drop.mjs` and `pooled-active-drop.json`.

| test signers | 67 words | 65 words |
|---|---|---|
| signs | 4,234 | 4,101 |
| weight and rule chosen on validation | 0.65, 0.75 | 0.65, 0.75 (unchanged) |
| top-1 / top-3 | 75.0% / 87.7% | **76.0% / 88.2%** |
| right / wrong at the rule | 17.6% / 0.3% | **18.2% / 0.3%** |
| outside signs shown | 3.2% | **3.3%** of 5,519 |

- **MAN and TOMORROW signs** are shown as some other word 1.5% of the time (2 of 133). The 18 other
  Rerun signs: 3.6%. The other removed words: 3.3%.
- **Per signer**, top-1 runs from 49.9% to 89.1%.
- **Per word:** FATHER and BOY stayed at 75% and 73%. GIRL rose from 77% to 79%, and AUNT from
  64% to 67% (both were taken for TOMORROW before).
- **Weakest words now:** later 58%, fine 59%, we 62%, dog 63%, pain 64%, hot 65%, pizza 66%, bad
  67%, aunt 67%, sleep 67%, mad 68%, need 69%. 14 words are under 70%.
- **The app's Accuracy Test** (61 words with recordings, 1,464 tests): 17% right, 80% "?", 3% wrong.
- **The starter manifest** was rebuilt with these numbers; its recordings and network are unchanged
  (version 2 is kept): `npm run starter:build -- --model processed/models/active-5-all
  --network-weight 0.65 --measured pooled-active-drop`.

### The 50-word everyday set (what ships, 2026-12-06)

The owner asked for exactly 50 everyday words, with HELLO, PLEASE, THANK YOU, HELP, WATER, APPLE and
YES always in (word list and reasons: [ACTIVE-VOCABULARY.md](ACTIVE-VOCABULARY.md)). 13 more words
were dropped, plus J and Z, again without retraining:

- the saved fold networks were scored once more with 17 words out of the few-shot matcher;
- their recordings counted as outside signs.

The script was `active-refold-drop.mjs <fold> <17 words> w50`, which took about 50 minutes per fold,
5 folds in parallel. The outputs were pooled in `pooled-active-w50.json`.

| weight | rule chosen on validation | top-1 / top-3 | right / wrong at the rule | outside signs shown |
|---|---|---|---|---|
| 0.35 | 0.65 | 70.5% / 84.3% | 24.6% / 0.5% | 4.4% |
| 0.5 | 0.7 | 74.7% / 85.7% | 25.7% / 0.3% | 4.1% |
| **0.65** | **0.75** | **77.2% / 86.8%** | **28.7% / 0.3%** | **4.7%** |
| 0.8 | 0.85 | 78.3% / 87.6% | 25.6% / 0.2% | 3.7% |

Validation chose weight 0.65 and threshold 0.75 again (right − wrong), so the app's settings are
unchanged.

**Compared with 65 words** (3,256 test signs; for the same 48 words the 65-word numbers are in
brackets):

- top-1 77.2% (78.5%), top-3 86.8% (89.4%): **no better, slightly worse.**
- Right at the rule 28.7% (20.0%), wrong 0.3%: **many more signs are shown.**
- Outside signs shown: 4.7% of 6,364. The outside store gave 4.4%, the other removed words 5.6%,
  and the 17 words just dropped 0.6%.
- Per signer, top-1 runs from 47.4% to 93.6%.
- Spread of top-1: 1 word ≥ 90%, 16 words 80–90%, 27 words 70–80%, 4 words under 70% (brother 62%,
  pain 64%, airplane 66%, sleep 69%).
- Biggest falls: now 86% → 77%, brother 70% → 62%, yes 81% → 73%, bathroom 83% → 75%, first 85% →
  77%. Biggest rises: wake-up 76% → 85%, thank-you 70% → 78%, boy 73% → 79%, talk 70% → 76%.

Why the first guess did not improve is not proven. The network was trained on 63 words and is used
as is: its outputs for dropped words are ignored, not spread over the others. The few-shot
matcher's share now spreads over fewer words, so it weighs more against the network, and alone it
is weaker. Retraining the network on exactly the 50 words was not done offline. The app's Retrain
does it on the user's own computer.

**The app's Accuracy Test** on the starter library (48 words with recordings, 1,152 tests with the
left-handed copies, tools browser): 27% right, 68% "?", 5% wrong (65 words: 17%, 80%, 3%). Starter
recordings are tested by the few-shot matcher alone, so this is far below live use.

**The user's own recordings now weigh more** once a word has 3 or more of them: a starter recording
of that word must be a third closer to win (factor 1.5, otherwise 1.15). In the own-recordings
simulation above, ×1.5 against ×1.15 changed top-1 by less than 1 point. The gain comes from the
recordings themselves.

The starter manifest was rebuilt with these numbers; its recordings and network are unchanged
(version 2 kept): `npm run starter:build -- --model processed/models/active-5-all
--network-weight 0.65 --measured pooled-active-w50`.

### What this says, honestly

- **90% is not reached for people the app has never seen**, and neither is 80%. With the 50 words,
  top-1 is 77.2% and top-3 86.8%. At the rule, 28.7% of signs are shown, almost never wrong (0.3%).
  The rest show "?". (With 65 words: 76.0%, 88.2%, 18.2% shown.)
- **With 5 of your own recordings per word (simulated),** top-1 is about 80%. Only the best pair of
  signers passed 90%.
- **The few-shot matcher alone is much weaker** (48% first guesses on other people's signing). So
  the Accuracy Test, which cannot use the network on recordings it trained on, shows much lower
  numbers than live translation.
- **What would help most next:**
  - your own recordings of the weakest words, then Retrain;
  - more signers in the training data.
