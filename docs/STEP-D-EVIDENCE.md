# Step D: where the training data comes from, and what was checked

Every number here was measured on this computer (December 2026). Nothing was uploaded.

## Sources and licences

| Store (`D:\datasets\processed\store\`) | Made from | Licence | Ships in the app? |
|---|---|---|---|
| `asl-signs-rerun.ndjson` | Google ISLR **Rerun Set** (Kaggle), landmarks in Parquet | CC0 | **Yes** |
| `asl-signs-rerun-other.ndjson` | the 18 Rerun signs outside Basic ASL | CC0 | No (false-positive test only) |
| `mendeley-asl-alphabet.ndjson` | Mendeley ASL alphabet pictures, `Dataset_Original/Train` | CC BY 4.0 (credit Elisa Cabana Garceran del Vall) | **Yes** |
| `mendeley-asl-alphabet-eval.ndjson` | the same dataset's separate `Controlled Evaluation Dataset` | CC BY 4.0 | No (test only) |
| `wlasl.ndjson` | WLASL videos | C-UDA (no redistribution) | **No, local only** |

WLASL samples, and any model trained on them, stay on this computer. `scripts/build-starter.mjs`
refuses a sample whose source is not CC0 / CC BY, and a model whose `trainedOnStores` includes another store.
`npm run local:wlasl` makes a backup of the WLASL samples for the owner's own library. It writes to
`D:\datasets\local-only\` and refuses any path inside the project (see FINAL-REPORT, section 3).

## How samples are made

- **Rerun Set:** `labels.parqet` gives path, sign and usage; the signer is the folder name. The
  recordings are MediaPipe Holistic landmarks; `src/datasets/aslSigns.ts` turns them into the app's
  own frame format. Left-dominant signers (2455, 11672, 34304) are mirrored to right-dominant.
- **WLASL** videos and **Mendeley** pictures go through the app's **own** MediaPipe Tasks models in
  the browser (`tools/dataset-tool.html`), then the same `FrameAssembler` the live camera uses
  (`src/tracking/assemble.ts`). So no second conversion is involved.

## Findings

1. **Rerun recordings are short.** The median is 22 frames. In the latest build, 364 recordings were
   rejected as too short (17%) and 32 for hands leaving the picture. The quality rules are the app's
   own; they were not loosened to keep more data.
2. **Video shape (aspect).** Rerun stores coordinates normalised to an unknown video size. One aspect
   for all signers (measured 0.860 from hand shapes) was compared with one per signer, on 3 pairs of
   held-out signers (few-shot top-1 / top-3):

   | held-out pair | per signer | one for all |
   |---|---|---|
   | 1 | 28.5% / 46.9% | 27.8% / 47.2% |
   | 2 | 23.0% / 39.0% | 23.9% / 39.4% |
   | 3 | 22.6% / 41.3% | 22.1% / 40.9% |

   There is no difference, so the simpler "one for all" is the default.
3. **WLASL:** 495 of 497 clips were processed. Clip 20978 has no picture size; 63788 failed. 412
   samples were kept. 59 clips had no hands: every one of the "aslsearch" sub-source clips checked
   shows no sign at all. Glosses "hurt" and "i" are not used, because PAIN and ME already take those
   words.
4. **Aliases** (Rerun's names → the app's words), checked on Lifeprint and then with data:
   - Lifeprint: HURT and PAIN are one sign, so `owie → hurt → PAIN`.
   - Lifeprint: TOILET is the same sign as BATHROOM, so `potty → toilet → BATHROOM`.
   - Data check: WLASL clips (other signers) classified with Rerun templates only (few-shot):
     - "pain" clips rank the true word 1, 2, 4 and 16 of 137.
     - "bathroom" clips rank it 1, 1, 3, 3, 4 and 6.
     - Chance would be about 69, so this fits, but it is only 10 clips.
5. **Mendeley pictures are 192×192 close crops of one hand**, with no body in view. MediaPipe still
   reported a "body" in 11–55% of them, with shoulders about 0.1 apart around the wrist: a false
   detection. These are ignored (the count is stored as `falseBodiesIgnored`). Picture samples
   therefore have no body. Live signing does have one, so hand position is the expected difference
   (see the live check below).
6. **Mendeley signers are not named.** The pictures are frames cut from videos
   (`A2.mp4-img-866.jpg`), so the video stands in for the signer: frames of one video are never
   split between training and testing. Most letters come from "video 1".
7. **The Mendeley evaluation set** is a separate recording, with a different wall and the hand often
   cut off at the bottom of the picture. Many of its pictures have no usable hand. In a first run of
   60 per letter, 328 of 1,440 were kept, so it was run again with 300 per letter.
8. **Cross-dataset baseline.** Few-shot alone, with about 13 Rerun recordings per word as templates,
   on 29 WLASL clips of 6 shared words: top-1 24.1%, top-3 41.4%, median rank 4. This is why the
   trained network and more Rerun data matter.
9. **Letters were in the wrong place and the wrong size (fixed).** With no body in view, the
   features placed the hand at the chest centre and assumed a palm is 0.4 shoulder widths long.
   Measured with a body in view:
   - Palm (wrist → middle knuckle) ÷ shoulder width: median **0.27** (Rerun Set, 11,714 frames;
     WLASL letters 0.28).
   - Where the signing wrist sits (from the shoulder midpoint, shoulder widths, y down): x 0.54,
     y 0.12 (Rerun words) and **x 0.61, y 0.23** (60 WLASL letter clips, a local check only).
   - Before the fix, the Mendeley letters sat at x 0.00, y −0.23, beside nobody's shoulder.

   Fix (`src/features/sequence.ts`, feature version 2): a hand without a body is scaled by palm =
   0.27 shoulder widths and placed at x 0.6, y 0.2 on its own side. The importer now also mirrors
   left-hand pictures (875 + 734 of them), as it does for Rerun's left-handed signers, so all letter
   templates are right-handed.

   Check against WLASL's letter clips (they show a body; this stands in for live signing):

   | Feature group, WLASL letter → nearest Mendeley letter | before | after |
   |---|---|---|
   | hand position | 0.625 | 0.245 |
   | hand shape | 0.933 | 0.924 |
   | palm direction | 0.665 | 0.655 |
   | movement | 1.580 | 1.580 |

   **Still different, and not fixable in the importer:** the pictures are stills, so they have no
   movement, while a live letter has the hand arriving and settling. The live check below measures
   how much that matters for your signing.
10. **The letter pictures were mirror images (fixed).** Found with your live letters (see the live
    check). The palm of the imported letters faced the other way from yours and from WLASL's:

    | Palm direction (x right, y down, z away), letter A | x | y | z |
    |---|---|---|---|
    | your 2 live recordings | 0.09 … 0.12 | 0.03 … 0.07 | −0.99 |
    | 3 WLASL clips | 0.11 … 0.28 | 0.01 … 0.20 | −0.75 … −0.96 |
    | Mendeley video 1, before the fix | about the same | flipped | about +0.98 |
    | Mendeley video 1, after the fix | 0.17 | 0.07 | −0.98 |

    The sideways part stayed the same while up/down and towards/away flipped. That is what a mirror
    image does.
    - **Cause:** on these hand-only crops, MediaPipe's "Left"/"Right" label comes out the other way
      round from what it gives in live video. The importer trusted it, so it mirrored the wrong
      pictures.
    - **Test:** for each real letter recording, is the right letter the nearest one among 24, with 25
      Mendeley pictures per letter as templates?

      | Mendeley templates | your 5 letters | 57 WLASL letter clips | palm difference |
      |---|---|---|---|
      | before the fix | 0 right (1 in top 3) | 8 right (16 in top 3) | 1.055 |
      | after the fix | **5 right** (5 in top 3) | **25 right** (42 in top 3) | 0.004 |
      | evaluation set, after the fix | 3 right (4 in top 3) | 19 right (37 in top 3) | 0.007 |

    - **Fix:** `withHandLabelsReversed` (`src/datasets/sources.ts`, with a test), used by
      `scripts/build-dataset.mjs` before the live engine's own left/right step. Most pictures turn out
      to be left hands (3,668 of 4,549 training and 845 of 1,590 evaluation pictures). They are
      mirrored to right hands as before.
    - **Same numbers of pictures kept:** 4,549 and 1,590. Every training run before this fix used
      mirror-image letters, so its letter numbers are replaced (STEP-E-RESULTS).
    - **Checked per source video, after the fix:** for each picture, which is nearer to the real
      letters (WLASL clips and your recordings): the picture as stored, or its mirror image?
      - As stored: 500 of 577 pictures checked (up to 15 per letter per video).
      - Exceptions, where the mirror image is nearer:
        - O (videos 2 and 13): a round shape, so its mirror image is nearly the same;
        - P (videos 1 and 2) and Q (video 3): both point down.

      MediaPipe's label is less reliable for these shapes. **Not corrected**: the only reference
      for correcting them is WLASL, which must not shape the shipped data.
    - **Not a mirror problem:** video 12's C has the palm facing the other way sideways from
      video 1's C. A mirror image keeps the sideways part, so this is how that video's signer made C.

## Letters with no data

- **Z:** there is no source. Record it with the Studio's "Record yourself" chip, then Bulk record.
- **J:** only 3 WLASL clips, and those are local only (no redistribution). The shipped app needs
  J recorded the same way as Z.

## Live check (your own recordings against the dataset ones)

Record a few signs in the Training Studio, then **Export backup** there (it saves a `.signbridge`
file; it stays on this computer).
`npm run datasets:compare-live -- --backup <file.signbridge>` compares each of your recordings with
the dataset recordings of the same word. A ratio near 1 means you look like just another dataset
signer. The breakdown names the feature group that differs (`src/training/liveCompare.ts`).
### Results: 13 of your recordings (hello, thank-you, yes, letters A and B)

These were measured after finding 10's fix, against the word store with about 47 Rerun recordings
per word. "Ratio" is your distance to the nearest dataset recording, divided by the usual distance
between two dataset signers.

| word | your recordings | ratio | what differs most |
|---|---|---|---|
| hello | 2 | 1.21, 1.25 | movement (0.26–0.34 vs 0.22) |
| yes | 3 | 1.18, 1.28, 1.42 | hand position (up to 0.33 vs 0.06) |
| thank-you | 3 | 1.20, 1.70, 2.11 | your other hand in view (dataset: one hand) |

- **Words: you look like one more dataset signer**, a little further away than they are from each
  other. Two differences are real and are not an importer fault:
  - Your hand sits further out to the side than the Rerun signers' hands do (for "yes", x −0.86 to
    −0.93 shoulder widths, against a Rerun median of −0.56). Your palm also looks larger compared
    with your shoulders (0.28–0.44, against 0.27). Both fit sitting closer to the camera.
  - In two "thank-you" recordings your other hand was partly in view.

  These are the differences the user's own recordings are for: they count more than dataset ones.
- **Letters: the ratio means nothing for still pictures.** Every picture without a body is placed at
  the same spot and has no movement, so two pictures from different videos can be almost identical
  (between-signer distance about 0). Ratio 69–75 for A only says your A is not a still picture.
  The test that does mean something is finding 10's table: the right letter first for 5 of 5.
- **Letter B** cannot be compared this way: all its pictures come from one video.
- Your hand position for A differs from the pictures' fixed spot by 0.57–0.63. Distances the
  network has not seen are expected here: your own recordings close that gap.
