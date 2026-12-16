import { describe, expect, it } from "vitest";
import { LearnSession, rateAttempt, shuffled } from "./scoring";

const ranked = (...ids: string[]) => ids.map((wordId, i) => ({ wordId, score: 1 - i * 0.2 }));

describe("rateAttempt", () => {
  it("gives 3 stars to a close attempt that is recognized as the word", () => {
    const attempt = rateAttempt("hello", 0.9, ranked("hello", "thank-you"));
    expect(attempt.stars).toBe(3);
    expect(attempt.lookedLike).toBeNull();
  });

  it("caps a close attempt at 2 stars when it reads as another word", () => {
    const attempt = rateAttempt("hello", 0.85, ranked("thank-you", "hello"));
    expect(attempt.stars).toBe(2);
    expect(attempt.lookedLike).toBe("thank-you");
  });

  it("steps down with closeness", () => {
    expect(rateAttempt("hello", 0.6, ranked("other")).stars).toBe(2);
    expect(rateAttempt("hello", 0.45, ranked("hello")).stars).toBe(2);
    expect(rateAttempt("hello", 0.45, ranked("other")).stars).toBe(1);
    expect(rateAttempt("hello", 0.1, ranked("hello")).stars).toBe(1);
    expect(rateAttempt("hello", 0.1, ranked("other")).stars).toBe(0);
  });

  it("handles an empty ranking", () => {
    const attempt = rateAttempt("hello", 0.2, []);
    expect(attempt.stars).toBe(0);
    expect(attempt.lookedLike).toBeNull();
    expect(attempt.message.length).toBeGreaterThan(0);
  });
});

describe("LearnSession", () => {
  it("counts stars, streaks and learned words", () => {
    const session = new LearnSession();
    session.record("a", 3);
    session.record("b", 2);
    let snap = session.record("a", 3);
    expect(snap).toMatchObject({ attempts: 3, totalStars: 8, streak: 3, bestStreak: 3, learned: 2 });

    snap = session.record("c", 1); // breaks the streak, not learned
    expect(snap).toMatchObject({ streak: 0, bestStreak: 3, learned: 2 });

    snap = session.record("c", 2);
    expect(snap).toMatchObject({ streak: 1, bestStreak: 3, learned: 3 });
  });

  it("resets for the next visitor", () => {
    const session = new LearnSession();
    session.record("a", 3);
    expect(session.reset()).toEqual({ attempts: 0, totalStars: 0, streak: 0, bestStreak: 0, learned: 0 });
  });
});

describe("shuffled", () => {
  it("keeps every card exactly once and leaves the input alone", () => {
    const cards = ["a", "b", "c", "d", "e"];
    let seed = 7;
    const random = () => ((seed = (seed * 16807) % 2147483647) - 1) / 2147483646;
    const deck = shuffled(cards, random);
    expect([...deck].sort()).toEqual(cards);
    expect(cards).toEqual(["a", "b", "c", "d", "e"]);
  });
});
