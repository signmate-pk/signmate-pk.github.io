import { describe, expect, it } from "vitest";
import { MAX_TRANSCRIPT, SentenceBuilder, type FinishedSentence } from "./sentence";

const word = (text: string, at: number) => ({ wordId: text, word: text, confidence: 0.9, at });

describe("SentenceBuilder", () => {
  it("builds the sentence live: raw signs and English", () => {
    const builder = new SentenceBuilder();
    ["me", "go", "school", "tomorrow"].forEach((w, i) => builder.add(word(w, i * 500)));
    const snapshot = builder.getSnapshot();
    expect(snapshot.gloss).toBe("ME GO SCHOOL TOMORROW");
    expect(snapshot.english).toBe("I will go to school tomorrow.");
  });

  it("undoes the last word and clears", () => {
    const builder = new SentenceBuilder();
    builder.add(word("me", 0));
    builder.add(word("happy", 100));
    builder.add(word("happy", 200));
    builder.undo();
    expect(builder.getSnapshot().gloss).toBe("ME HAPPY");
    builder.clear();
    expect(builder.getSnapshot().words).toHaveLength(0);
  });

  it("finishes after the pause, moving the sentence to the transcript", () => {
    const builder = new SentenceBuilder();
    const finished: FinishedSentence[] = [];
    builder.onFinish((sentence) => finished.push(sentence));
    builder.add(word("me", 1000));
    builder.add(word("happy", 1500));
    builder.tick(2900, false);
    expect(finished).toHaveLength(0);
    builder.tick(3000, false);
    expect(finished).toHaveLength(1);
    expect(finished[0]).toMatchObject({ english: "I am happy.", gloss: "ME HAPPY", reason: "pause" });
    expect(builder.getSnapshot().transcript).toHaveLength(1);
    expect(builder.getSnapshot().words).toHaveLength(0);
  });

  it("does not finish while someone is still signing", () => {
    const builder = new SentenceBuilder();
    builder.add(word("me", 0));
    builder.tick(1400, true); // signing the next word
    builder.tick(2500, false);
    expect(builder.getSnapshot().transcript).toHaveLength(0);
    builder.tick(2950, false);
    expect(builder.getSnapshot().transcript).toHaveLength(1);
  });

  it("finishes on the end gesture and ignores an empty sentence", () => {
    const builder = new SentenceBuilder();
    expect(builder.finish("gesture", 0)).toBeNull();
    builder.add(word("hello", 0));
    expect(builder.finish("gesture", 100)?.english).toBe("Hello.");
  });

  it("keeps a bounded transcript over a long day (oldest sentences drop off)", () => {
    const builder = new SentenceBuilder();
    for (let i = 0; i < MAX_TRANSCRIPT + 25; i += 1) {
      builder.add(word("hello", i * 10));
      builder.finish("manual", i * 10 + 5);
    }
    const transcript = builder.getSnapshot().transcript;
    expect(transcript).toHaveLength(MAX_TRANSCRIPT);
    expect(transcript[0].id).toBe(26);
    expect(transcript.at(-1)?.id).toBe(MAX_TRANSCRIPT + 25);
  });

  it("uses the configured pause", () => {
    const builder = new SentenceBuilder();
    builder.pauseMs = 3000;
    builder.add(word("yes", 0));
    builder.tick(2000, false);
    expect(builder.getSnapshot().transcript).toHaveLength(0);
    builder.tick(3000, false);
    expect(builder.getSnapshot().transcript).toHaveLength(1);
  });
});
