# The active vocabulary (50 words)

Live translation, the Accuracy Test and Retrain use 50 everyday words, not all 161 starter words
(137 words and 24 letters). The list is in `src/vocabulary/active.ts`, and a test keeps it at
exactly 50 (`MAX_ACTIVE_WORDS`).

History: 67 words were chosen first (2026-12-04). MAN and TOMORROW were dropped next (65 words,
2026-12-05). Then the owner asked for exactly 50 everyday words, with HELLO, PLEASE, THANK YOU, HELP,
WATER, APPLE and YES always in (2026-12-06).

**Words outside the list are still in the library.** Text → Sign still plays them, the letters still
fingerspell, and recordings are never deleted. They are only left out when the app matches a sign.
A word you create yourself is always matched, on top of the 50. To bring a built-in word back, add
its id to `active.ts`; a test then fails until another word is taken out.

## Why fewer words

With all 161 words, the first guess was right for 57.3% of words signed by people the app had never
seen (docs/STEP-E-RESULTS.md). Two things pulled that down:

- **Look-alike pairs.** EYE was taken for NOSE 23 times, YELLOW for CALL 23 times, ANIMAL for HAVE 24
  times. Pairs like these are hard to tell apart from hand landmarks.
- **Every extra word dilutes the scores.** It takes a share of the probability from the right word,
  so fewer signs pass the confidence threshold.

## How the words were chosen

1. **The 7 priority words** stay, as asked: HELLO, PLEASE, THANK YOU, HELP, WATER, APPLE, YES.
2. **Only words with clean dataset recordings** were considered: the 137 Rerun Set words (CC0). The
   38 Basic words without shippable data (SORRY, LOVE, EAT, ME, YOU...) were not, because the starter
   library has nothing to recognize them from. HELP and NAME are the two exceptions: you record them.
3. **Everyday use first.** Greetings, feelings, needs and health, core actions, time, family, common
   things.
4. **Measured on held-out signers.** Each word's first-guess accuracy comes from 5 signer folds.
5. **At most one word of each look-alike pair.** When a pair had one high-use word, that word was
   kept. When both were weak or low-use, both were left out.

**Honesty note.** The words were picked partly by how well they did for the same 10 Rerun signers
that the folds test on. So the numbers are a little optimistic for brand-new signers.

## The 50 words

First guess = the share of a word's signs, by people the app never saw, where the 50-word
recognizer's first guess was right (weight 0.65, the shipped network). "—" means no shippable data:
record these yourself.

| group | words (first guess with 50 words) |
|---|---|
| priority | hello 81%, please 85%, thank-you 78%, help —, water 89%, apple 90%, yes 73% |
| phrases | no 77%, name —, goodbye 75%, better 77%, all 80% |
| feelings | happy 75%, like 70% |
| needs, health, emergency | sleep 69%, sick 78%, hungry 72%, thirsty 72%, pain 64%, bathroom 75%, police 72%, food 81%, drink 74% |
| actions | see 88%, look 80%, find 82%, finish 83%, open 72%, talk 76%, wake-up 85% |
| time | now 77%, first 77%, yesterday 81%, time 78% |
| family and people | father 72%, mother 71%, brother 62%, uncle 73%, boy 79%, girl 76% |
| things and places | home 70%, room 79%, table 87%, tv 84%, bed 71%, car 72%, airplane 66% |
| animals | bird 84% |
| colours | brown 88%, orange 80% |

The four weakest: BROTHER 62% (taken for THIRSTY, FIRST, CAR), PAIN 64% (GIRL, BATHROOM), AIRPLANE
66% (HOME) and SLEEP 69%. PAIN and SLEEP stay because they matter in daily life. NO and NAME stay
as everyday words. J and Z (fingerspelling) are no longer matched live: the active list has only
words.

## Dropped after training (15 words)

These were in the shipped network but are no longer matched. First guesses with 65 words, and what
each was most often taken for:

| word | first guess | taken for | why |
|---|---|---|---|
| MAN | 50% (67 words) | FATHER, BOY | weakest word (dropped 2026-12-05) |
| TOMORROW | 48% (67 words) | GIRL, AUNT | weakest word (dropped 2026-12-05) |
| LATER | 58% | NEED, FIRST, TOY | weak; WAKE UP was taken for it 7 times |
| FINE | 59% | TALK, OPEN | weak |
| WE | 62% | TIME, THIRSTY | weak; THIRSTY was taken for it 6 times |
| DOG | 63% | PAIN, WAIT | look-alike of PAIN (kept) |
| HOT | 65% | BAD, FINISH, MAD | weak, look-alike of BAD |
| PIZZA | 66% | THANK YOU, BETTER | weak, less everyday |
| BAD | 67% | THANK YOU, HOT | look-alike of THANK YOU (kept) |
| AUNT | 67% | YESTERDAY, BROTHER | look-alike of YESTERDAY (kept) |
| MAD | 68% | SLEEP | look-alike of SLEEP (kept), 11 times each way |
| NEED | 69% | BATHROOM | look-alike of BATHROOM (kept) |
| MAKE | 71% | CAR | look-alike of CAR (kept), 9 and 7 times |
| WAIT | 71% | HAPPY | look-alike of HAPPY (kept) |
| TOY | 72% | TIME, MAKE | less everyday |

- **The shipped network was not retrained.** It still has outputs for these words, and the
  recognizer ignores them, as it does for every word it does not match (`DROPPED_AFTER_TRAINING` in
  `active.ts`).
- **Their recordings now count as outside signs** in the measurement.
- **Text → Sign still plays all of them.**

## Look-alike pairs taken apart

Counts are first guesses that went to the other word, both directions added, with 161 words.

| pair | count | kept |
|---|---|---|
| ANIMAL / HAVE | 39 | neither |
| EYE / NOSE | 35 | neither |
| CALL / YELLOW | 29 | neither |
| PEN / PENCIL | 26 | neither |
| SAME / STAY | 22 | neither |
| HOME / THINK | 22 | HOME |
| SHOES / YES | 21 | YES |
| CAN / YES | 20 | YES |
| CRY / EYE | 20 | neither |
| GO / OUTSIDE | 19 | neither |
| LOOK / READ | 19 | LOOK |
| MAKE / MILK | 18 | neither (MAKE dropped later) |
| MY / PLEASE | 18 | PLEASE |
| GRANDMOTHER / MOTHER | 18 | MOTHER |
| RED / THIRSTY | 18 | THIRSTY |
| HUNGRY / WHITE | 18 | HUNGRY |
| CALL / NOW | 15 | NOW |
| ICE CREAM / ORANGE | 15 | ORANGE |
| TASTE / WAIT, TASTE / THANK YOU | 14, 13 | THANK YOU (WAIT dropped later) |
| UP / WHERE | 14 | neither |
| CLEAN / TABLE | 13 | TABLE |
| FATHER / GRANDFATHER | 13 | FATHER |
| CHOCOLATE / FINE | 11 | neither (FINE dropped later) |
| GREEN / PAIN | 11 | PAIN |
| SAD / SLEEP | 10 | SLEEP |
| BLUE / HELLO | 10 | HELLO |
| HAT / SICK | 9 | SICK |
| LIKE / SHIRT | 8 (SHIRT also took HUNGRY and BAD) | LIKE |

## Your own recordings come first

The app tells your recordings from the starter library's by their id (`datasets/origin.ts`):
dataset recordings keep their dataset id, yours get a random one.

- **In matching:** a starter recording must be 15% closer than one of yours to win. Once a word has
  3 or more of your recordings, a starter recording of it must be a third closer (factor 1.5). Your
  recordings are never weighted down.
- **In Retrain:** each of your recordings is used 3 times per epoch.
- **In the Training Studio:** a "YOURS n" badge on every word with your recordings (filled once there
  are 3 or more), and "n yours, m starter" above the samples.
- **In the Accuracy Test:** a "Your recordings" tile (target 80%), a "Your recordings" column, the
  words below 80% at the top with Re-record links, and a filter: All / Below 80% / With yours. A word
  is judged on your recordings when it has any; otherwise on its starter recordings, which are tested
  without the network and so score lower than live ("starter only").

The counts are made in memory from the sample ids. Nothing in your stored data is changed.

## Results

People the app never saw (5 signer folds, 10 test signers, 3,256 signs of the 48 words with data).
Weight 0.65 and threshold 0.75 were chosen again on the validation signers, so Settings did not
change.

| | 65 words | 50 words | the same 48 words, 65 → 50 |
|---|---|---|---|
| first guess right | 76.0% | **77.2%** | 78.5% → 77.2% |
| right word in the top 3 | 88.2% | **86.8%** | 89.4% → 86.9% |
| shown right at the threshold | 18.2% | **28.7%** | 20.0% → 28.8% |
| shown as a wrong word | 0.3% | **0.3%** | |
| outside signs shown as a word | 3.3% | **4.7%** of 6,364 | |

- **More signs are shown, still almost never wrong.** With fewer words, more signs pass the
  threshold: 28.7% instead of 18.2%.
- **The first guess did not improve.** For the same 48 words it fell by 1.3 points (top-3 by 2.5).
  The likely reason: the shipped network was trained on 63 words and was not retrained for these
  50. Retrain in the app trains it on exactly your active words.
- **Signs of the 15 dropped words** are shown as a word only 0.6% of the time. Other removed words:
  5.6%; signs outside the store: 4.4%.
- **Per signer,** first guesses run from 47.4% to 93.6%.
- **80% is not reached for new people** (77.2%). With 3–5 of your own recordings per word, the
  65-word simulation gave about 80% first guesses. That simulation was not re-run for 50 words.

Every number, and how it was measured: [STEP-E-RESULTS.md](STEP-E-RESULTS.md), section "The 50-word
everyday set".
