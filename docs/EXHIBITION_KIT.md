# SignBridge Exhibition Kit

**Breaking the silence, one sign at a time.**

This kit has everything for the exhibition day:
1. a 2-minute pitch script;
2. the live demo, step by step, with backup plans;
3. a simple architecture diagram;
4. the 8 questions judges are most likely to ask, with clear answers;
5. a setup checklist for the day.

Numbers marked **[from your Accuracy Test]** come from *your* laptop and *your* recordings. Fill them in
the evening before (Train → Accuracy test). Judges respect measured numbers, and they can ask to see
the page.

---

## 1. Two-minute pitch script

*(About 280 words at a calm speaking pace. Stage directions are in italics.)*

**[0:00 Hook]**
*Sign HELLO to the camera. The word appears and SignBridge says it out loud.*
"I just said hello without making a sound, and the computer understood me."

**[0:10 Problem]**
"Around 70 million Deaf people worldwide use sign language. Most hearing people don't know it. At a
doctor's office, a shop, or in an emergency, that gap can be serious. Human interpreters are rare and
expensive, and most apps need the internet or only know the alphabet."

**[0:30 Solution]**
"SignBridge is a two-way translator that runs on an ordinary laptop with its webcam, completely
offline."
*Sign ME, GO, SCHOOL, TOMORROW, then hold both open palms toward the camera.*
"It reads whole signs as I make them, builds the sentence, and turns it into natural English: 'I will
go to school tomorrow.'"
*Type "Thank you, see you tomorrow" on Text → Sign.*
"It works the other way too. A hearing person types or speaks, and a 3D avatar signs it back, using
real recorded signs."

**[1:05 How it works]**
"The camera never sees 'pixels' as signs. Google's MediaPipe finds 21 points on each hand plus the
body. We turn those into 133 numbers per moment, measured from the chest, so it works for any skin tone,
background or distance. Two recognizers vote:
- a few-shot matcher that learns a new word from just 3 to 5 examples;
- a neural network we train right here in the browser.

If neither is sure, it shows a question mark instead of guessing."

**[1:35 Proof]**
*Press P for the performance panel, or open the Accuracy Test.*
"It tracks at 30 frames a second and recognizes a sign in about 8 milliseconds. On our own test, which
checks every recording as if it were new, it is **[from your Accuracy Test: XX %]** accurate on
**[N]** words. This page also tells us which signs look alike, so we know what to re-record."

**[1:50 Close]**
"There's an emergency button, a learning game for visitors, and a split-screen conversation mode.
SignBridge: breaking the silence, one sign at a time. Want to try it?"

---

## 2. Live demo, step by step

**Before visitors arrive**
- Open SignBridge (`npm run preview`, then <http://localhost:5180>). Go to **Translate** and check that
  the status pill says *GPU · 30 fps* (or close to it).
- Press **P**: FPS should be about 30, and "Sign end → word" should be under 300 ms after a few signs.
- Sign your 5 demo words once each (warm-up). Have the demo sentence ready: **ME GO SCHOOL TOMORROW**.

| # | Show | Do | What the audience sees |
|---|---|---|---|
| 1 | Tracking | Stand ~1.5 m from the camera, raise both hands | Colored skeletons on both hands (teal = right, purple = left). "Live tracking" shows both hands and the body. |
| 2 | Sign → Text | Sign **ME GO SCHOOL TOMORROW**, then both open palms | Each word pops into the sentence bar. The English sentence is shown, spoken, and moved to the transcript. |
| 3 | "?" honesty | Scratch your head or wave randomly | "?" instead of a wrong word. |
| 4 | Text → Sign | Text → Sign, type *Thank you, see you tomorrow* | The avatar signs word by word with the word highlighted; unknown words are fingerspelled. Try 0.5× speed. |
| 5 | Conversation | Conversation, sign a sentence; a judge types a reply | A two-way chat. The reply is shown big for the signer; **Show in signs** plays it on the avatar. |
| 6 | Learn | Learn, let a visitor copy the avatar | Up to 3 stars and a streak counter. |
| 7 | Emergency | Red **Emergency** button → DOCTOR | A full-screen red "Please call a doctor", spoken aloud. |
| 8 | Engineering | Press **P**; open Train → Accuracy test | Live FPS, tracking, recognition and latency numbers; accuracy per word, confused pairs, all targets measured. |

**Kiosk mode** (when you step away): **Ctrl + Shift + K**. Visitors see an attract screen. After 60 s
without anyone it resets itself. To leave, hold the top-right button for 2 s.

**If something goes wrong**

| Problem | Quick fix |
|---|---|
| A word is not recognized | Sign it a little slower and bigger, facing the camera; the guidance banner says what is wrong. |
| Many "?" | Better light on your hands (not behind you); step back so the shoulders are in view. |
| FPS low | Plug in the charger (battery saver slows the GPU), close other apps, keep Camera quality on Auto. |
| Camera stops | Unplug and replug: SignBridge reconnects by itself. |
| Anything strange | Reload the page (F5). Everything is saved in the browser; nothing is lost. |

---

## 3. Architecture

A printable version is in [`architecture.svg`](architecture.svg).

```mermaid
flowchart LR
  subgraph Browser["Chrome on the laptop (100% offline)"]
    direction LR
    CAM[Webcam] --> MP["MediaPipe<br/>2 hands + upper body<br/>(GPU)"]
    MP --> TF["Tracking frame<br/>left/right, smoothing,<br/>guidance"]
    TF --> SEG["Segmenter<br/>finds start & end<br/>of each sign"]
    SEG --> W
    subgraph W["Web Worker (never blocks the camera)"]
      FE["Features<br/>32 × 133, body-relative"] --> KNN["Few-shot<br/>k-NN + DTW"]
      FE --> NN["Neural network<br/>TensorFlow.js"]
      KNN --> CMB["Combine + confidence<br/>+ stability → word or ?"]
      NN --> CMB
    end
    CMB --> SB["Sentence builder<br/>gloss → English"]
    SB --> OUT["Text · Speech · Urdu"]
    TXT["Typed / spoken text"] --> TOK["Tokenizer<br/>phrases, synonyms,<br/>fingerspelling"]
    TOK --> AV["3D avatar<br/>(Three.js) replays<br/>recorded signs"]
    DB[("IndexedDB<br/>words · samples · model")]
    DB --- W
    DB --- AV
  end
```

In one sentence: the camera's picture becomes hand and body **points**. Points become **features**
measured from the chest, features become a **word** (two recognizers vote), and words become an
**English sentence**. The reverse direction replays **recorded signs** on an avatar.

---

## 4. The 8 questions judges are most likely to ask

**1. How does SignBridge actually understand a sign?**
It never looks at the video as pictures. Google's MediaPipe finds 21 points on each hand and the
shoulders, face and arms, 30 times a second. We convert each moment into 133 numbers:
- where each hand is relative to the chest and face, measured in shoulder widths;
- the hand shape and finger bends;
- the palm direction and speed.

A sign becomes a short "movie" of these numbers (32 moments). The segmenter cuts the signs
automatically: a sign starts when the hands rise and ends when they pause or drop, so nobody presses a
button.

**2. Why two recognizers instead of one neural network?**
A neural network needs many examples per word, and a classroom has no big dataset. Our first
recognizer is a few-shot matcher: it compares the new sign with every recording using Dynamic Time
Warping, which lines up a fast and a slow version of the same sign. It works after just 3–5
recordings. The second is a small neural network (temporal convolutions with attention) trained in the
browser with augmentation: mirroring, scaling, rotation, noise and time-stretching. As it proves itself
on held-out samples, its vote counts more. Both must also agree across three slightly different cuts of
the sign, or the app shows "?".

**3. How accurate is it, and how do you know?**
**[from your Accuracy Test: XX %]** on **[N]** words, measured with leave-one-out testing. Every
recording is tested as if it were new: it is removed from the matcher, and the network only votes on
recordings it never trained on. Testing on training data would always look perfect, so we don't do that.
The same test checks left-handed versions **[YY %]**, and lists the most confused pairs, e.g.
**[pair]**, which tells us exactly what to re-record. When unsure it shows "?": better no answer than a
wrong one.

**4. Will it work for anyone: different skin tones, clothes, backgrounds, left-handed signers?**
Yes, because it uses points, not pixels. Skin tone, clothing and background don't change the hand's
joint positions. Everything is measured from the person's own chest in shoulder widths, so distance
and height don't matter either. For left-handed signers, every sign is also matched mirrored; the
Accuracy Test measures this. **[If you imported the asl-signs dataset:]** "Our templates come from
many Deaf signers in Google's asl-signs dataset, not just from us, and the Accuracy Test measures how
well it works across different people." The honest limit: words that only we recorded have learned
our style, so a very different signing style needs a few extra recordings from more people.

**5. How is it fast enough on a normal laptop?**
We measured every target on the Accuracy Test page:
- tracking at about 30 FPS on the GPU;
- **8 ms** per recognition window on a 500-word library (target < 20 ms);
- the word appears **under 300 ms** after the sign ends.

Two tricks made the difference. The matcher keeps only its 48 best candidates with a tiny heap and
stops a comparison early when it can't win, which made it 2.6× faster. And classification starts as
soon as the hands go still, so the word is ready when the end is confirmed. Heavy work runs in a
background worker, so the camera never stutters. If the laptop slows down, it lowers the camera
resolution instead of lagging.

**6. Does it need the internet? What about privacy?**
No internet at all after setup: the models and code are on the laptop, and exhibition Wi-Fi doesn't
matter. No video is ever stored or sent anywhere. We store only the landmark points of the recordings
in the browser, and they can be exported as one backup file. (Only optional speech *input* uses
Chrome's online service; typing always works.)

**7. How does Text → Sign work, and why an avatar instead of videos?**
The typed sentence is tokenized:
- phrases like "thank you" become one sign;
- synonyms map to a sign ("hi" → HELLO);
- word forms are reduced ("going" → GO);
- grammar words ASL doesn't sign are dropped;
- unknown words are fingerspelled.

The avatar then replays the real recorded hand movements of each sign, blending smoothly between them.
An avatar works for any new word the moment it's recorded, needs no video files, and has adjustable
speed (0.5×–2×), which helps learners.

**8. What are the limitations, and what would you do next?**
- It is a strong word-level translator, not yet a full ASL grammar engine. ASL uses facial expressions
  and space for grammar; we use the face only as a position reference.
- The vocabulary is what we recorded.

Next steps:
- recordings from many Deaf signers to make it person-independent;
- facial-expression features for questions and negation;
- sign-order grammar for ASL output;
- Pakistan Sign Language: the system is language-independent, it just needs recordings.

---

## 5. Exhibition-day checklist

**The day before**
- [ ] `npm run build` on a computer with internet. Copy the whole `SignBridge` folder to the exhibition
      laptop (or build there).
- [ ] Import your latest `.signbridge` backup on the exhibition laptop. Keep a copy on a USB stick.
- [ ] Recommended: import the asl-signs dataset too (README → *Training with the asl-signs dataset*),
      so recognition has learned from many signers.
- [ ] Train → **Retrain**, then **Accuracy test**. Re-record the top confused pairs. Write the numbers
      into the pitch above.
- [ ] Settings: Camera quality **Auto**, Speak finished sentences **on**, the voice you like, Large
      text **on** for a projector.
- [ ] Practise the pitch twice with a timer (2 minutes).

**On the day**
- [ ] Charger plugged in. Battery saver **off**. Windows power mode **Best performance**.
- [ ] Wi-Fi off (it proves the offline claim, and nothing can interrupt).
- [ ] Light **in front** of the signer, not behind. Plain background is nice but not required.
- [ ] `npm run preview` → <http://localhost:5180>. Allow the camera.
- [ ] Use Translate for a minute, then check Accuracy test → **Performance targets** (all green), and
      run the **Stress test**.
- [ ] Kiosk mode (**Ctrl + Shift + K**) whenever you leave the table.
